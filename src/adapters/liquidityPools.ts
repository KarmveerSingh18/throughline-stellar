import { fetchJsonWithRetry, type FetchRetryOptions } from '../core/http.js';
import { validateAssetRef } from '../core/validation.js';
import { parseAssetAmount, proRataFloor } from '../precision.js';
import type { AdapterResult, AssetRef, OwnershipEntry, UnresolvedEntry } from '../types.js';

export interface LiquidityPoolsOptions {
  horizonUrl: string;
  asset: AssetRef;
  pageLimit?: number;
  maxPoolPages?: number;
  maxHolderPagesPerPool?: number;
  expectedPoolsTotal?: bigint;
  httpOptions?: FetchRetryOptions;
}

export interface LiquidityPoolSnapshot {
  id: string;
  totalShares: string;
  reserveAmount: string;
  lastModifiedLedger: number;
  shareHolders: Array<{
    accountId: string;
    shares: string;
    lastModifiedLedger: number;
  }>;
  holdersTruncated?: boolean;
}

/**
 * Pure look-through attribution for built-in Stellar liquidity pools.
 * Uses exact integer floor division and places any remainder dust explicitly
 * into `unresolved` so total pool reserve is conserved with zero double-counting.
 */
export function normalizeLiquidityPools(
  asset: AssetRef,
  pools: LiquidityPoolSnapshot[]
): { attributed: OwnershipEntry[]; unresolved: UnresolvedEntry[]; totalPoolReserves: bigint } {
  const attributed: OwnershipEntry[] = [];
  const unresolved: UnresolvedEntry[] = [];
  let totalPoolReserves = 0n;

  for (const pool of pools) {
    const reserveAmount = parseAssetAmount(pool.reserveAmount, asset.decimals);
    const totalShares = parseAssetAmount(pool.totalShares, asset.decimals);
    if (reserveAmount === 0n) continue;

    totalPoolReserves += reserveAmount;

    if (totalShares === 0n) {
      unresolved.push({
        id: `lp_zero_shares:${asset.canonical}:${pool.id}`,
        amount: reserveAmount,
        reason: 'liquidity_pool_share_gap',
        sourceId: pool.id,
        detail: 'Liquidity pool reports positive reserve but zero total_shares.',
      });
      continue;
    }

    let allocatedAmount = 0n;
    let discoveredShares = 0n;

    for (const holder of pool.shareHolders) {
      const shares = parseAssetAmount(holder.shares, asset.decimals);
      if (shares === 0n) continue;

      discoveredShares += shares;
      const underlyingAmount = proRataFloor(reserveAmount, shares, totalShares);
      allocatedAmount += underlyingAmount;

      if (underlyingAmount > 0n) {
        attributed.push({
          id: `lp:${asset.canonical}:${pool.id}:${holder.accountId}`,
          owner: holder.accountId,
          amount: underlyingAmount,
          category: 'liquidity_pool_share',
          sourceId: pool.id,
          attributed: true,
          metadata: {
            poolShares: holder.shares,
            totalPoolShares: pool.totalShares,
            poolReserve: pool.reserveAmount,
            lastModifiedLedger: holder.lastModifiedLedger,
          },
        });
      }
    }

    const remainder = reserveAmount - allocatedAmount;
    const shareGap = totalShares - discoveredShares;

    if (shareGap > 0n) {
      unresolved.push({
        id: `lp_gap:${asset.canonical}:${pool.id}`,
        amount: remainder,
        reason: pool.holdersTruncated ? 'liquidity_pool_truncated' : 'liquidity_pool_share_gap',
        sourceId: pool.id,
        detail: `Pool has ${shareGap} stroop-equivalents of unenumerated LP shares (including any rounding dust).`,
      });
    } else if (remainder > 0n) {
      unresolved.push({
        id: `lp_dust:${asset.canonical}:${pool.id}`,
        amount: remainder,
        reason: 'liquidity_pool_rounding_dust',
        sourceId: pool.id,
        detail: `Integer floor-division rounding dust across ${pool.shareHolders.length} liquidity providers.`,
      });
    }
  }

  return { attributed, unresolved, totalPoolReserves };
}

interface HorizonLiquidityPoolRecord {
  id: string;
  total_shares: string;
  total_trustlines: string;
  last_modified_ledger: number;
  reserves: Array<{ asset: string; amount: string }>;
}

interface HorizonLiquidityPoolsResponse {
  _links: { next?: { href: string } };
  _embedded: { records: HorizonLiquidityPoolRecord[] };
}

interface HorizonAccountRecord {
  id: string;
  last_modified_ledger: number;
  balances: Array<{
    asset_type: string;
    liquidity_pool_id?: string;
    balance: string;
  }>;
}

interface HorizonAccountsResponse {
  _links: { next?: { href: string } };
  _embedded: { records: HorizonAccountRecord[] };
}

export async function fetchLiquidityPools(
  options: LiquidityPoolsOptions
): Promise<AdapterResult> {
  const {
    horizonUrl,
    asset,
    pageLimit = 200,
    maxPoolPages = 5,
    maxHolderPagesPerPool = 10,
    expectedPoolsTotal,
    httpOptions = {},
  } = options;
  validateAssetRef(asset);

  const baseUrl = horizonUrl.replace(/\/$/, '');
  let nextPoolUrl: string | undefined =
    `${baseUrl}/liquidity_pools?reserves=${encodeURIComponent(asset.canonical)}&limit=${pageLimit}&order=asc`;

  const snapshots: LiquidityPoolSnapshot[] = [];
  const warnings: string[] = [];
  let poolPagesFetched = 0;
  let poolsTruncated = false;
  let lastModifiedLedgerMax = 0;

  while (nextPoolUrl && poolPagesFetched < maxPoolPages) {
    const poolResp = await fetchJsonWithRetry<HorizonLiquidityPoolsResponse>(
      nextPoolUrl,
      httpOptions
    );
    const body: HorizonLiquidityPoolsResponse = poolResp.data;
    const records = body._embedded?.records ?? [];
    poolPagesFetched += 1;

    for (const pool of records) {
      const targetReserve = pool.reserves.find((r) => r.asset === asset.canonical);
      if (!targetReserve) continue;

      if (pool.last_modified_ledger > lastModifiedLedgerMax) {
        lastModifiedLedgerMax = pool.last_modified_ledger;
      }

      const shareHolders: LiquidityPoolSnapshot['shareHolders'] = [];
      let nextHolderUrl: string | undefined =
        `${baseUrl}/accounts?liquidity_pool=${encodeURIComponent(pool.id)}&limit=${pageLimit}&order=asc`;
      let holderPages = 0;
      let holdersTruncated = false;

      while (nextHolderUrl && holderPages < maxHolderPagesPerPool) {
        const holderResp = await fetchJsonWithRetry<HorizonAccountsResponse>(
          nextHolderUrl,
          httpOptions
        );
        const hBody: HorizonAccountsResponse = holderResp.data;
        const hRecords = hBody._embedded?.records ?? [];
        holderPages += 1;

        for (const acc of hRecords) {
          const lpBal = acc.balances.find(
            (b) => b.asset_type === 'liquidity_pool_shares' && b.liquidity_pool_id === pool.id
          );
          if (!lpBal) continue;
          shareHolders.push({
            accountId: acc.id,
            shares: lpBal.balance,
            lastModifiedLedger: acc.last_modified_ledger,
          });
        }

        if (hRecords.length < pageLimit || !hBody._links?.next?.href) {
          nextHolderUrl = undefined;
        } else {
          nextHolderUrl = hBody._links.next.href;
        }
      }

      if (nextHolderUrl) {
        holdersTruncated = true;
        warnings.push(`Liquidity pool ${pool.id} share holders truncated after ${holderPages} pages.`);
      }

      snapshots.push({
        id: pool.id,
        totalShares: pool.total_shares,
        reserveAmount: targetReserve.amount,
        lastModifiedLedger: pool.last_modified_ledger,
        shareHolders,
        holdersTruncated,
      });
    }

    if (records.length < pageLimit || !body._links?.next?.href) {
      nextPoolUrl = undefined;
    } else {
      nextPoolUrl = body._links.next.href;
    }
  }

  if (nextPoolUrl) {
    poolsTruncated = true;
    warnings.push(`Liquidity pool listing truncated after ${poolPagesFetched} pages.`);
  }

  const { attributed, unresolved, totalPoolReserves } = normalizeLiquidityPools(asset, snapshots);

  if (expectedPoolsTotal !== undefined && totalPoolReserves !== expectedPoolsTotal) {
    const gap = expectedPoolsTotal - totalPoolReserves;
    if (gap > 0n) {
      unresolved.push({
        id: `lp_total_gap:${asset.canonical}`,
        amount: gap,
        reason: poolsTruncated ? 'liquidity_pool_truncated' : 'supply_gap',
        sourceId: 'horizon:/liquidity_pools',
        detail: `Discovered ${totalPoolReserves} stroops across ${snapshots.length} pools; ${gap} stroops unaccounted.`,
      });
    } else {
      warnings.push(
        `Liquidity pool reserve sum (${totalPoolReserves}) exceeded /assets snapshot (${expectedPoolsTotal}) by ${-gap} stroops.`
      );
    }
  }

  return {
    adapterName: 'liquidity_pools_horizon',
    status: poolsTruncated || snapshots.some((s) => s.holdersTruncated) ? 'partial' : 'ok',
    ledger: lastModifiedLedgerMax || undefined,
    attributed,
    unresolved,
    warnings,
    metadata: {
      poolCount: snapshots.length,
      lpEntryCount: attributed.length,
      totalPoolReserves: totalPoolReserves.toString(),
      poolsTruncated,
    },
  };
}
