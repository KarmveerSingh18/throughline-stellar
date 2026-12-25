import { randomUUID } from 'node:crypto';
import { Networks } from '@stellar/stellar-sdk';
import {
  fetchAssetSupplySnapshot,
  fetchHorizonLatestLedger,
} from '../adapters/assetStats.js';
import { fetchClaimableBalances } from '../adapters/claimableBalances.js';
import { fetchDirectHolders } from '../adapters/directHolders.js';
import { fetchLiquidityPools } from '../adapters/liquidityPools.js';
import {
  accountForUnenumeratedContracts,
  deriveSacContractId,
} from '../adapters/sorobanSac.js';
import type { FetchRetryOptions } from '../core/http.js';
import { serializeReconciliationReport } from '../core/serialization.js';
import { parseCanonicalAsset } from '../core/validation.js';
import { reconcileOwnership } from '../reconcile.js';
import {
  ATTRIBUTION_POLICY_SUMMARY,
  ATTRIBUTION_POLICY_VERSION,
  type AdapterResult,
  type CaptureMetadata,
  type CaptureMode,
} from '../types.js';
import type {
  SnapshotStore,
  StoredSnapshot,
  TransactionEvidence,
} from './snapshotStore.js';

export interface CaptureSnapshotOptions {
  horizonUrl: string;
  network?: 'testnet' | 'mainnet';
  assetIdentifier: string;
  decimals?: number;
  maxDirectPages?: number;
  maxClaimablePages?: number;
  maxPoolPages?: number;
  maxHolderPagesPerPool?: number;
  httpOptions?: FetchRetryOptions;
  extraAdapters?: AdapterResult[];
  transactionEvidence?: TransactionEvidence;
  store?: SnapshotStore;
}

export function classifyCaptureMode(params: {
  startLedger: number;
  endLedger: number;
  hasTruncatedOrUnavailable: boolean;
  hasEventIndexedAdapter?: boolean;
}): { mode: CaptureMode; reason: string } {
  const { startLedger, endLedger, hasTruncatedOrUnavailable, hasEventIndexedAdapter } = params;

  if (hasTruncatedOrUnavailable) {
    return {
      mode: 'incomplete',
      reason:
        'One or more adapters were truncated, rate-limited, or unavailable. ' +
        'Unenumerated balances remain explicitly unresolved.',
    };
  }

  if (startLedger !== endLedger) {
    return {
      mode: 'best_effort_current',
      reason:
        `Ledger advanced during capture (${startLedger} → ${endLedger}). ` +
        'Horizon pagination does not guarantee a single consistent ledger snapshot across pages.',
    };
  }

  if (hasEventIndexedAdapter) {
    return {
      mode: 'event_indexed',
      reason:
        `Combined Horizon live scan (ledger ${startLedger}) with checkpointed event-indexed protocol data. ` +
        'Coverage is bounded by the indexer checkpoint and explicitly reported.',
    };
  }

  return {
    mode: 'best_effort_current',
    reason:
      `Horizon reported ledger ${startLedger} before and after capture with no adapter truncation. ` +
      'Classified as best-effort current because Horizon REST endpoints do not provide cryptographic single-ledger snapshot pinning.',
  };
}

export async function captureAssetSnapshot(
  options: CaptureSnapshotOptions
): Promise<StoredSnapshot> {
  const {
    horizonUrl,
    network = 'testnet',
    assetIdentifier,
    decimals = 7,
    maxDirectPages = 20,
    maxClaimablePages = 10,
    maxPoolPages = 5,
    maxHolderPagesPerPool = 10,
    httpOptions = {},
    extraAdapters = [],
    transactionEvidence,
    store,
  } = options;

  const asset = parseCanonicalAsset(assetIdentifier, decimals);
  const passphrase = network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;

  // 1. Record ledger metadata BEFORE scanning
  const beforeRoot = await fetchHorizonLatestLedger(horizonUrl, httpOptions);

  // 2. Fetch disjoint supply bucket snapshot from Horizon /assets
  const supplySnap = await fetchAssetSupplySnapshot(horizonUrl, asset, httpOptions);
  const sacContractId = supplySnap.contractId ?? deriveSacContractId(asset, passphrase);

  const expectedTrustlineTotal =
    supplySnap.authorizedBalances +
    supplySnap.authorizedToMaintainLiabilities +
    supplySnap.unauthorizedBalances;

  // 3. Query modular adapters in parallel
  const [direct, claimable, pools] = await Promise.all([
    fetchDirectHolders({
      horizonUrl,
      asset,
      maxPages: maxDirectPages,
      expectedTrustlineTotal,
      httpOptions,
    }),
    fetchClaimableBalances({
      horizonUrl,
      asset,
      maxPages: maxClaimablePages,
      expectedClaimableTotal: supplySnap.claimableBalancesAmount,
      httpOptions,
    }),
    fetchLiquidityPools({
      horizonUrl,
      asset,
      maxPoolPages,
      maxHolderPagesPerPool,
      expectedPoolsTotal: supplySnap.liquidityPoolsAmount,
      httpOptions,
    }),
  ]);

  const contractsAdapter = accountForUnenumeratedContracts(
    asset,
    supplySnap.contractsAmount,
    supplySnap.numContracts,
    0n,
    sacContractId
  );

  // 4. Record ledger metadata AFTER scanning to detect mid-capture drift
  const afterRoot = await fetchHorizonLatestLedger(horizonUrl, httpOptions);
  const startLedger = beforeRoot.historyLatestLedger;
  const endLedger = afterRoot.historyLatestLedger;
  const ledgerDrifted = startLedger !== endLedger;

  const allAdapters = [direct, claimable, pools, contractsAdapter, ...extraAdapters];
  const hasTruncatedOrUnavailable = allAdapters.some(
    (a) =>
      a.status === 'unavailable' ||
      Boolean(a.metadata?.truncated) ||
      Boolean(a.metadata?.poolsTruncated)
  );
  const hasEventIndexedAdapter = extraAdapters.some((a) =>
    a.adapterName.toLowerCase().includes('blend')
  );

  const { mode, reason } = classifyCaptureMode({
    startLedger,
    endLedger,
    hasTruncatedOrUnavailable,
    hasEventIndexedAdapter,
  });

  const capturedAt = new Date().toISOString();
  const dataSources = [
    `horizon:${horizonUrl}/assets`,
    `horizon:${horizonUrl}/accounts?asset=...`,
    `horizon:${horizonUrl}/claimable_balances?asset=...`,
    `horizon:${horizonUrl}/liquidity_pools?reserves=...`,
    ...extraAdapters.map((a) => `adapter:${a.adapterName}`),
  ];

  const captureMetadata: CaptureMetadata = {
    captureMode: mode,
    captureModeReason: reason,
    network,
    horizonUrl,
    startLedger,
    endLedger,
    ledgerDrifted,
    ledgerClosedAt: afterRoot.closedAt ?? supplySnap.ledgerClosedAt,
    capturedAt,
    dataSources,
    policyVersion: ATTRIBUTION_POLICY_VERSION,
    policySummary: ATTRIBUTION_POLICY_SUMMARY,
  };

  const report = reconcileOwnership({
    asset,
    ledger: endLedger,
    totalSupply: supplySnap.totalSupply,
    adapters: allAdapters,
    captureMetadata,
  });

  const serialized = serializeReconciliationReport(report);
  const id = `snap_${asset.code.toLowerCase()}_${endLedger}_${randomUUID().slice(0, 8)}`;

  const stored: StoredSnapshot = {
    id,
    assetCanonical: asset.canonical,
    assetCode: asset.code,
    assetIssuer: asset.issuer,
    network,
    ledger: endLedger,
    capturedAt,
    captureMode: mode,
    reconciled: serialized.reconciled,
    discrepancyStroops: serialized.discrepancyStroops,
    totalSupplyStroops: serialized.totalSupplyStroops,
    totalSupplyFormatted: serialized.totalSupplyFormatted,
    attributedTotalFormatted: serialized.attributedTotalFormatted,
    attributedPercent: serialized.attributedPercent,
    unresolvedTotalFormatted: serialized.unresolvedTotalFormatted,
    unresolvedPercent: serialized.unresolvedPercent,
    holderCount: serialized.attributedEntries.length,
    unresolvedCount: serialized.unresolvedEntries.length,
    sacContractId,
    transactionEvidence,
    report: serialized,
  };

  if (store) {
    await store.save(stored);
  }

  return stored;
}
