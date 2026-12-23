import { PoolV2, type Network } from '@blend-capital/blend-sdk';
import { rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import type { AdapterResult, AssetRef, OwnershipEntry, UnresolvedEntry } from '../types.js';

export interface BlendInvestigationOptions {
  rpcUrl: string;
  networkPassphrase: string;
  poolId: string;
  /** Soroban contract ID of the underlying reserve asset inside Blend */
  reserveAssetId: string;
  /** Optional AssetRef for normalized output */
  asset: AssetRef;
  /** Optional list of known supplier addresses to query directly */
  knownSuppliers?: string[];
  /** How many ledgers back to scan via Soroban RPC getEvents (bounded by node retention!) */
  eventLookbackLedgers?: number;
  /** Max pages of getEvents to fetch during spike */
  maxEventPages?: number;
}

export interface BlendEventDiscovery {
  oldestLedger: number;
  latestLedger: number;
  retentionWindow: number;
  scannedFromLedger: number;
  eventsScanned: number;
  discoveredSuppliers: string[];
  truncated: boolean;
}

/**
 * Scan Blend pool contract events within the Soroban RPC rolling retention window
 * to discover *recent* supplier addresses (`supply` and `supply_collateral` events).
 *
 * NOTE: This CANNOT enumerate historical suppliers whose last interaction occurred
 * before `oldestLedger`.
 */
export async function discoverRecentBlendSuppliers(
  rpcUrl: string,
  poolId: string,
  reserveAssetId: string,
  lookbackLedgers = 100_000,
  maxEventPages = 5
): Promise<BlendEventDiscovery> {
  const server = new rpc.Server(rpcUrl);
  const health = await server.getHealth();
  if (health.status !== 'healthy') {
    throw new Error(`Soroban RPC unhealthy: ${health.status}`);
  }

  const oldestLedger = health.oldestLedger;
  const latestLedger = health.latestLedger;
  const retentionWindow = health.ledgerRetentionWindow;
  const scannedFromLedger = Math.max(oldestLedger, latestLedger - lookbackLedgers);

  const suppliers = new Set<string>();
  let eventsScanned = 0;
  let truncated = false;
  let cursor: string | undefined;
  let pages = 0;

  while (pages < maxEventPages) {
    const req = cursor
      ? {
          cursor,
          filters: [
            {
              type: 'contract' as const,
              contractIds: [poolId],
            },
          ],
          limit: 100,
        }
      : {
          startLedger: scannedFromLedger,
          filters: [
            {
              type: 'contract' as const,
              contractIds: [poolId],
            },
          ],
          limit: 100,
        };

    const res = await server.getEvents(req);
    pages += 1;

    for (const ev of res.events) {
      eventsScanned += 1;
      if (ev.topic.length < 3) continue;

      const eventName = scValToNative(ev.topic[0]);
      if (eventName !== 'supply' && eventName !== 'supply_collateral') continue;

      const topicAsset = scValToNative(ev.topic[1]);
      if (topicAsset !== reserveAssetId) continue;

      const topicUser = scValToNative(ev.topic[2]);
      if (typeof topicUser === 'string' && (topicUser.startsWith('G') || topicUser.startsWith('C'))) {
        suppliers.add(topicUser);
      }
    }

    if (res.events.length < 100 || !res.cursor) {
      cursor = undefined;
      break;
    }
    cursor = res.cursor;
  }

  if (cursor) {
    truncated = true;
  }

  return {
    oldestLedger,
    latestLedger,
    retentionWindow,
    scannedFromLedger,
    eventsScanned,
    discoveredSuppliers: Array.from(suppliers),
    truncated,
  };
}

/**
 * Load a Blend v2 pool, discover recent suppliers via RPC events (plus any known suppliers),
 * query their exact live on-chain positions via `PoolV2.loadUser`, and explicitly report
 * the unindexed remainder of the pool reserve as `unresolved`.
 */
export async function inspectBlendPoolReserve(
  options: BlendInvestigationOptions
): Promise<{
  adapterResult: AdapterResult;
  eventDiscovery: BlendEventDiscovery;
  poolTotalSupply: bigint;
  poolTotalLiabilities: bigint;
  poolBSupply: bigint;
  poolBRate: bigint;
  poolRateDecimals: number;
  reserveDecimals: number;
  backstopCredit: bigint;
  poolLatestLedger: number;
  discoveredUserPositions: Array<{
    userId: string;
    supplyBTokens: bigint;
    collateralBTokens: bigint;
    supplyUnderlying: bigint;
    collateralUnderlying: bigint;
    totalUnderlying: bigint;
  }>;
}> {
  const {
    rpcUrl,
    networkPassphrase,
    poolId,
    reserveAssetId,
    asset,
    knownSuppliers = [],
    eventLookbackLedgers = 100_000,
    maxEventPages = 5,
  } = options;

  const network: Network = { rpc: rpcUrl, passphrase: networkPassphrase };
  const pool = await PoolV2.load(network, poolId);
  const reserve = pool.reserves.get(reserveAssetId);
  if (!reserve) {
    const available = Array.from(pool.reserves.keys()).join(', ');
    throw new Error(
      `Reserve ${reserveAssetId} not found in Blend pool ${poolId}. Available: ${available}`
    );
  }

  const eventDiscovery = await discoverRecentBlendSuppliers(
    rpcUrl,
    poolId,
    reserveAssetId,
    eventLookbackLedgers,
    maxEventPages
  );

  const candidateUsers = Array.from(
    new Set([...knownSuppliers, ...eventDiscovery.discoveredSuppliers])
  );

  const attributed: OwnershipEntry[] = [];
  const unresolved: UnresolvedEntry[] = [];
  const warnings: string[] = [
    `Blend v2 stores positions under unenumerable ContractData key Positions(user). ` +
      `Soroban RPC retention covers only ${eventDiscovery.retentionWindow} ledgers ` +
      `(${eventDiscovery.oldestLedger}..${eventDiscovery.latestLedger}); full supplier enumeration requires an external indexer.`,
  ];

  const discoveredUserPositions: Array<{
    userId: string;
    supplyBTokens: bigint;
    collateralBTokens: bigint;
    supplyUnderlying: bigint;
    collateralUnderlying: bigint;
    totalUnderlying: bigint;
  }> = [];

  let attributedUnderlyingSum = 0n;

  for (const userId of candidateUsers) {
    const poolUser = await pool.loadUser(userId);
    const supplyBTokens = poolUser.getSupplyBTokens(reserve);
    const collateralBTokens = poolUser.getCollateralBTokens(reserve);
    const supplyUnderlying = poolUser.getSupply(reserve);
    const collateralUnderlying = poolUser.getCollateral(reserve);
    const totalUnderlying = supplyUnderlying + collateralUnderlying;

    discoveredUserPositions.push({
      userId,
      supplyBTokens,
      collateralBTokens,
      supplyUnderlying,
      collateralUnderlying,
      totalUnderlying,
    });

    if (totalUnderlying > 0n) {
      attributedUnderlyingSum += totalUnderlying;
      attributed.push({
        id: `blend:${poolId}:${reserveAssetId}:${userId}`,
        owner: userId,
        amount: totalUnderlying,
        category: 'lending_protocol_supply',
        sourceId: poolId,
        attributed: true,
        metadata: {
          reserveAssetId,
          supplyBTokens: supplyBTokens.toString(),
          collateralBTokens: collateralBTokens.toString(),
          supplyUnderlying: supplyUnderlying.toString(),
          collateralUnderlying: collateralUnderlying.toString(),
          poolLatestLedger: reserve.latestLedger,
        },
      });
    }
  }

  const poolTotalSupply = reserve.totalSupply();
  const poolTotalLiabilities = reserve.totalLiabilities();
  const unindexed = poolTotalSupply - attributedUnderlyingSum;

  if (unindexed > 0n) {
    unresolved.push({
      id: `blend_unindexed:${poolId}:${reserveAssetId}`,
      amount: unindexed,
      reason: 'lending_protocol_unindexed_suppliers',
      sourceId: poolId,
      detail:
        `Discovered ${candidateUsers.length} candidate supplier(s) from RPC events/inputs holding ` +
        `${attributedUnderlyingSum} base units; ${unindexed} base units of pool totalSupply ` +
        `(${poolTotalSupply}) belong to unindexed historical suppliers (or rounding/backstop credit).`,
    });
  } else if (unindexed < 0n) {
    warnings.push(
      `Sum of discovered Blend user positions (${attributedUnderlyingSum}) exceeded reserve.totalSupply() (${poolTotalSupply}) — ledger moved between pool and user reads.`
    );
  }

  // Silence unused import lint while keeping xdr import note clear
  void xdr;

  return {
    adapterResult: {
      adapterName: 'blend_v2_testnet',
      status: unindexed > 0n ? 'partial' : 'ok',
      ledger: reserve.latestLedger,
      attributed,
      unresolved,
      warnings,
      metadata: {
        poolId,
        reserveAssetId,
        candidateUsersCount: candidateUsers.length,
        activeSuppliersDiscovered: attributed.length,
        poolTotalSupply: poolTotalSupply.toString(),
        poolTotalLiabilities: poolTotalLiabilities.toString(),
        attributedUnderlyingSum: attributedUnderlyingSum.toString(),
        unindexedUnderlying: unindexed.toString(),
      },
    },
    eventDiscovery,
    poolTotalSupply,
    poolTotalLiabilities,
    poolBSupply: reserve.data.bSupply,
    poolBRate: reserve.data.bRate,
    poolRateDecimals: reserve.rateDecimals,
    reserveDecimals: reserve.config.decimals,
    backstopCredit: reserve.data.backstopCredit,
    poolLatestLedger: reserve.latestLedger,
    discoveredUserPositions,
  };
}
