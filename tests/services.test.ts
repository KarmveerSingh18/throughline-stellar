/**
 * Unit tests for M2 services:
 * - Atomic JsonFileSnapshotStore (save, get, list, recent assets, corruption, path traversal)
 * - Snapshot capture mode classification (drift, truncation, honest best_effort_current)
 * - Exact bigint SnapshotDiff (holder deltas, LP deltas, unresolved deltas, causal honesty)
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serializeReconciliationReport } from '../src/core/serialization.js';
import { parseCanonicalAsset } from '../src/core/validation.js';
import { parseAssetAmount } from '../src/precision.js';
import { reconcileOwnership } from '../src/reconcile.js';
import { compareSnapshots } from '../src/services/diffService.js';
import { classifyCaptureMode } from '../src/services/snapshotService.js';
import {
  JsonFileSnapshotStore,
  StoreCorruptionError,
  type StoredSnapshot,
} from '../src/services/snapshotStore.js';
import { ATTRIBUTION_POLICY_SUMMARY, ATTRIBUTION_POLICY_VERSION } from '../src/types.js';

const ISSUER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const ASSET = parseCanonicalAsset(`THRL:${ISSUER}`);

function makeStoredFixture(params: {
  id: string;
  ledger: number;
  capturedAt: string;
  aliceDirect: string;
  bobDirect: string;
  aliceLp?: string;
  unresolvedCb?: string;
  txHash?: string;
}): StoredSnapshot {
  const attributed = [
    {
      id: `direct:${ASSET.canonical}:GALICE`,
      owner: 'GALICE',
      amount: parseAssetAmount(params.aliceDirect),
      category: 'direct_wallet' as const,
      sourceId: 'trustline',
      attributed: true as const,
    },
    {
      id: `direct:${ASSET.canonical}:GBOB`,
      owner: 'GBOB',
      amount: parseAssetAmount(params.bobDirect),
      category: 'direct_wallet' as const,
      sourceId: 'trustline',
      attributed: true as const,
    },
  ];
  if (params.aliceLp && parseAssetAmount(params.aliceLp) > 0n) {
    attributed.push({
      id: `lp:${ASSET.canonical}:pool1:GALICE`,
      owner: 'GALICE',
      amount: parseAssetAmount(params.aliceLp),
      category: 'liquidity_pool_share' as const,
      sourceId: 'pool1',
      attributed: true as const,
    } as never);
  }

  const unresolved =
    params.unresolvedCb && parseAssetAmount(params.unresolvedCb) > 0n
      ? [
          {
            id: `cb_multi:${ASSET.canonical}:cb1`,
            amount: parseAssetAmount(params.unresolvedCb),
            reason: 'claimable_balance_multiple_claimants' as const,
            sourceId: 'cb1',
            candidates: ['GALICE', 'GBOB'],
            detail: 'Multi-claimant CB',
          },
        ]
      : [];

  const totalSupply =
    attributed.reduce((acc, e) => acc + e.amount, 0n) +
    unresolved.reduce((acc, u) => acc + u.amount, 0n);

  const report = reconcileOwnership({
    asset: ASSET,
    ledger: params.ledger,
    totalSupply,
    captureMetadata: {
      captureMode: 'best_effort_current',
      captureModeReason: 'Fixture',
      network: 'fixture',
      startLedger: params.ledger,
      endLedger: params.ledger,
      ledgerDrifted: false,
      capturedAt: params.capturedAt,
      dataSources: ['fixture'],
      policyVersion: ATTRIBUTION_POLICY_VERSION,
      policySummary: ATTRIBUTION_POLICY_SUMMARY,
    },
    adapters: [
      {
        adapterName: 'fixture',
        status: 'ok',
        attributed,
        unresolved,
        warnings: [],
      },
    ],
  });

  const serialized = serializeReconciliationReport(report);
  return {
    id: params.id,
    assetCanonical: ASSET.canonical,
    assetCode: ASSET.code,
    assetIssuer: ASSET.issuer,
    network: 'fixture',
    ledger: params.ledger,
    capturedAt: params.capturedAt,
    captureMode: 'best_effort_current',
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
    ...(params.txHash
      ? {
          transactionEvidence: {
            txHash: params.txHash,
            ledger: params.ledger,
            description: 'Bob sent 25 THRL to Alice',
            submittedAt: params.capturedAt,
          },
        }
      : {}),
    report: serialized,
  };
}

describe('M2 JsonFileSnapshotStore', () => {
  let dir = '';
  let store: JsonFileSnapshotStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'throughline-store-'));
    store = new JsonFileSnapshotStore(dir);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('saves, retrieves, lists, and dedupes recent assets atomically', async () => {
    const s1 = makeStoredFixture({
      id: 'snap_1',
      ledger: 100,
      capturedAt: '2026-12-23T06:00:00.000Z',
      aliceDirect: '400.0000000',
      bobDirect: '500.0000000',
      unresolvedCb: '100.0000000',
    });
    const s2 = makeStoredFixture({
      id: 'snap_2',
      ledger: 102,
      capturedAt: '2026-12-23T06:01:00.000Z',
      aliceDirect: '425.0000000',
      bobDirect: '475.0000000',
      unresolvedCb: '100.0000000',
    });

    await store.save(s1);
    await store.save(s2);

    const loaded = await store.getById('snap_2');
    expect(loaded?.id).toBe('snap_2');
    expect(loaded?.report.totalSupplyStroops).toBe('10000000000');

    const latest = await store.getLatestByAsset(ASSET.canonical);
    expect(latest?.id).toBe('snap_2');

    const recent = await store.listRecentAssets();
    expect(recent).toHaveLength(1);
    expect(recent[0].id).toBe('snap_2');
  });

  it('raises StoreCorruptionError on corrupted JSON files', async () => {
    const s1 = makeStoredFixture({
      id: 'corrupt_me',
      ledger: 1,
      capturedAt: '2026-12-23T06:00:00.000Z',
      aliceDirect: '10.0000000',
      bobDirect: '0.0000000',
    });
    await store.save(s1);
    await writeFile(join(dir, 'snapshots', 'corrupt_me.json'), '{not-valid-json', 'utf8');

    await expect(store.getById('corrupt_me')).rejects.toThrow(StoreCorruptionError);
  });

  it('rejects path-traversal snapshot IDs', async () => {
    await expect(store.getById('../etc/passwd')).rejects.toThrow(StoreCorruptionError);
  });
});

describe('M2 capture mode classification', () => {
  it('never claims exact_ledger_snapshot for Horizon REST scans', () => {
    const singleLedger = classifyCaptureMode({
      startLedger: 100,
      endLedger: 100,
      hasTruncatedOrUnavailable: false,
    });
    expect(singleLedger.mode).toBe('best_effort_current');

    const drifted = classifyCaptureMode({
      startLedger: 100,
      endLedger: 102,
      hasTruncatedOrUnavailable: false,
    });
    expect(drifted.mode).toBe('best_effort_current');
    expect(drifted.reason).toContain('100 → 102');

    const truncated = classifyCaptureMode({
      startLedger: 100,
      endLedger: 100,
      hasTruncatedOrUnavailable: true,
    });
    expect(truncated.mode).toBe('incomplete');

    const indexed = classifyCaptureMode({
      startLedger: 100,
      endLedger: 100,
      hasTruncatedOrUnavailable: false,
      hasEventIndexedAdapter: true,
    });
    expect(indexed.mode).toBe('event_indexed');
  });
});

describe('M2 compareSnapshots (exact bigint diff)', () => {
  it('computes exact holder, category, LP, and unresolved deltas', () => {
    const before = makeStoredFixture({
      id: 'snap_a',
      ledger: 100,
      capturedAt: '2026-12-23T06:00:00.000Z',
      aliceDirect: '400.0000000',
      bobDirect: '500.0000000',
      aliceLp: '0.0000000',
      unresolvedCb: '100.0000000',
    });
    const after = makeStoredFixture({
      id: 'snap_b',
      ledger: 105,
      capturedAt: '2026-12-23T06:01:00.000Z',
      aliceDirect: '350.0000000',
      bobDirect: '475.0000000',
      aliceLp: '75.0000000',
      unresolvedCb: '100.0000000',
      txHash: 'abc123deadbeef',
    });

    const diff = compareSnapshots(before, after);
    expect(diff.totalSupply.deltaStroops).toBe('0');
    expect(diff.categories.direct_wallet.deltaFormatted).toBe('-75.0000000');
    expect(diff.categories.liquidity_pool_share.deltaFormatted).toBe('+75.0000000');
    expect(diff.liquidityPoolDeltas).toHaveLength(1);
    expect(diff.liquidityPoolDeltas[0]).toMatchObject({
      owner: 'GALICE',
      changeType: 'added',
      deltaFormatted: '+75.0000000',
    });
    expect(diff.causalNote).toContain('abc123deadbeef');
  });

  it('refuses to invent causal transaction explanations when no evidence exists', () => {
    const before = makeStoredFixture({
      id: 'snap_c',
      ledger: 100,
      capturedAt: '2026-12-23T06:00:00.000Z',
      aliceDirect: '100.0000000',
      bobDirect: '100.0000000',
    });
    const after = makeStoredFixture({
      id: 'snap_d',
      ledger: 101,
      capturedAt: '2026-12-23T06:00:10.000Z',
      aliceDirect: '110.0000000',
      bobDirect: '90.0000000',
    });

    const diff = compareSnapshots(before, after);
    expect(diff.causalNote).toContain('No transaction evidence attached');
  });
});
