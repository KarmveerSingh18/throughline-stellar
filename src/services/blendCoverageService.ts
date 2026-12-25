import { Networks } from '@stellar/stellar-sdk';
import { makeAssetRef } from '../adapters/assetStats.js';
import { inspectBlendPoolReserve } from '../adapters/blend.js';
import { lookupKnownContractSacBalance } from '../adapters/sorobanSac.js';
import { formatAssetAmount, formatBpsPercent } from '../precision.js';

export interface BlendTrackedReport {
  status: 'ok' | 'partial';
  poolId: string;
  reserveAssetId: string;
  reserveLabel: string;
  latestLedger: number;
  reserveDecimals: number;
  rateDecimals: number;
  bSupply: string;
  bRate: string;
  poolTotalSupplyStroops: string;
  poolTotalSupplyFormatted: string;
  poolTotalLiabilitiesFormatted: string;
  poolSacBalanceFormatted: string;
  poolSacBalanceLedger: number;
  backstopCreditFormatted: string;
  attributedStroops: string;
  attributedFormatted: string;
  attributedPercent: string;
  unresolvedStroops: string;
  unresolvedFormatted: string;
  unresolvedPercent: string;
  reconciledToPoolSupply: boolean;
  retentionWindow: number;
  oldestLedger: number;
  scannedFromLedger: number;
  eventsScanned: number;
  truncated: boolean;
  suppliersDiscovered: number;
  nestedContractSupplierCount: number;
  positions: Array<{
    userId: string;
    addressType: 'contract' | 'wallet';
    supplyBTokens: string;
    collateralBTokens: string;
    totalUnderlyingStroops: string;
    totalUnderlyingFormatted: string;
    percentOfPool: string;
  }>;
  warnings: string[];
  fetchedAt: string;
}

const DEFAULT_BLEND_POOL =
  process.env.BLEND_POOL_ID ?? 'CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF';
const DEFAULT_BLEND_USDC =
  process.env.BLEND_RESERVE_ASSET_ID ?? 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU';

export function createTrackedBlendProvider(rpcUrl: string, cacheTtlMs = 60_000) {
  let cached: { at: number; report: BlendTrackedReport } | null = null;

  return async (): Promise<BlendTrackedReport> => {
    if (cached && Date.now() - cached.at < cacheTtlMs) {
      return cached.report;
    }

    const res = await inspectBlendPoolReserve({
      rpcUrl,
      networkPassphrase: Networks.TESTNET,
      poolId: DEFAULT_BLEND_POOL,
      reserveAssetId: DEFAULT_BLEND_USDC,
      asset: makeAssetRef('USDC', 'GARWCI6CACQR36RTFP42XQVWANZGU4PLUN3L2KNNEXNX2DHQ6NIKJRDP', 7),
      eventLookbackLedgers: 100_000,
      maxEventPages: 5,
    });

    const sacBal = await lookupKnownContractSacBalance(
      rpcUrl,
      DEFAULT_BLEND_USDC,
      DEFAULT_BLEND_POOL
    );

    const decimals = res.reserveDecimals;
    const total = res.poolTotalSupply;
    const attributed = res.adapterResult.attributed.reduce((acc, e) => acc + e.amount, 0n);
    const unresolved = res.adapterResult.unresolved.reduce((acc, u) => acc + u.amount, 0n);

    const activePositions = res.discoveredUserPositions
      .filter((p) => p.totalUnderlying > 0n)
      .sort((a, b) => (b.totalUnderlying > a.totalUnderlying ? 1 : b.totalUnderlying < a.totalUnderlying ? -1 : 0));

    const nestedContractSupplierCount = activePositions.filter((p) =>
      p.userId.startsWith('C')
    ).length;

    const report: BlendTrackedReport = {
      status: unresolved > 0n ? 'partial' : 'ok',
      poolId: DEFAULT_BLEND_POOL,
      reserveAssetId: DEFAULT_BLEND_USDC,
      reserveLabel: 'Blend TestnetV2 — USDC Reserve',
      latestLedger: res.poolLatestLedger,
      reserveDecimals: decimals,
      rateDecimals: res.poolRateDecimals,
      bSupply: formatAssetAmount(res.poolBSupply, decimals),
      bRate: res.poolBRate.toString(),
      poolTotalSupplyStroops: total.toString(),
      poolTotalSupplyFormatted: formatAssetAmount(total, decimals),
      poolTotalLiabilitiesFormatted: formatAssetAmount(res.poolTotalLiabilities, decimals),
      poolSacBalanceFormatted: formatAssetAmount(sacBal.balance, decimals),
      poolSacBalanceLedger: sacBal.ledger,
      backstopCreditFormatted: formatAssetAmount(res.backstopCredit, decimals),
      attributedStroops: attributed.toString(),
      attributedFormatted: formatAssetAmount(attributed, decimals),
      attributedPercent: formatBpsPercent(attributed, total),
      unresolvedStroops: unresolved.toString(),
      unresolvedFormatted: formatAssetAmount(unresolved, decimals),
      unresolvedPercent: formatBpsPercent(unresolved, total),
      reconciledToPoolSupply: attributed + unresolved === total,
      retentionWindow: res.eventDiscovery.retentionWindow,
      oldestLedger: res.eventDiscovery.oldestLedger,
      scannedFromLedger: res.eventDiscovery.scannedFromLedger,
      eventsScanned: res.eventDiscovery.eventsScanned,
      truncated: res.eventDiscovery.truncated,
      suppliersDiscovered: res.eventDiscovery.discoveredSuppliers.length,
      nestedContractSupplierCount,
      positions: activePositions.map((p) => ({
        userId: p.userId,
        addressType: p.userId.startsWith('C') ? 'contract' : 'wallet',
        supplyBTokens: p.supplyBTokens.toString(),
        collateralBTokens: p.collateralBTokens.toString(),
        totalUnderlyingStroops: p.totalUnderlying.toString(),
        totalUnderlyingFormatted: formatAssetAmount(p.totalUnderlying, decimals),
        percentOfPool: formatBpsPercent(p.totalUnderlying, total),
      })),
      warnings: res.adapterResult.warnings,
      fetchedAt: new Date().toISOString(),
    };

    cached = { at: Date.now(), report };
    return report;
  };
}
