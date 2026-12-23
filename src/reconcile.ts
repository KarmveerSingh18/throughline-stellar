import type {
  AdapterCoverage,
  AdapterResult,
  AssetRef,
  CaptureMetadata,
  CategoryTotals,
  OwnershipCategory,
  OwnershipEntry,
  ReconciliationReport,
  RejectedEntry,
  UnresolvedEntry,
} from './types.js';

export interface ReconcileInput {
  asset: AssetRef;
  ledger: number;
  totalSupply: bigint;
  adapters: AdapterResult[];
  captureMetadata?: CaptureMetadata;
  /**
   * When true, any positive gap between totalSupply and (attributed + unresolved)
   * is explicitly emitted as an unresolved 'supply_gap' entry so nothing is discarded.
   * Keep false during strict tests that want to assert exact adapter coverage directly.
   */
  captureSupplyGapAsUnresolved?: boolean;
}

const VALID_ATTRIBUTED_CATEGORIES = new Set<Exclude<OwnershipCategory, 'unresolved'>>([
  'direct_wallet',
  'claimable_balance',
  'liquidity_pool_share',
  'lending_protocol_supply',
  'contract_balance',
]);

export function reconcileOwnership(input: ReconcileInput): ReconciliationReport {
  const {
    asset,
    ledger,
    totalSupply,
    adapters,
    captureMetadata,
    captureSupplyGapAsUnresolved = false,
  } = input;

  const attributedEntries: OwnershipEntry[] = [];
  const unresolvedEntries: UnresolvedEntry[] = [];
  const warnings: string[] = [];
  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];
  const negativeEntries: string[] = [];
  const malformedEntries: string[] = [];
  const rejectedEntries: RejectedEntry[] = [];
  const adapterCoverage: AdapterCoverage[] = [];

  for (const adapter of adapters) {
    warnings.push(...adapter.warnings);

    const truncated = Boolean(adapter.metadata?.truncated || adapter.metadata?.poolsTruncated);
    adapterCoverage.push({
      adapterName: adapter.adapterName,
      status: adapter.status,
      ledger: adapter.ledger,
      attributedCount: adapter.attributed.length,
      unresolvedCount: adapter.unresolved.length,
      truncated,
      warnings: [...adapter.warnings],
      metadata: adapter.metadata,
    });

    for (const entry of adapter.attributed) {
      if (!entry.id || !entry.owner || !VALID_ATTRIBUTED_CATEGORIES.has(entry.category)) {
        malformedEntries.push(entry.id || '(missing-id)');
        rejectedEntries.push({
          id: entry.id || '(missing-id)',
          adapterName: adapter.adapterName,
          kind: 'malformed',
          amount: typeof entry.amount === 'bigint' ? entry.amount : 0n,
          reason: `Malformed attributed entry (owner="${entry.owner}", category="${entry.category}")`,
        });
        continue;
      }

      if (seenIds.has(entry.id)) {
        duplicateIds.push(entry.id);
        rejectedEntries.push({
          id: entry.id,
          adapterName: adapter.adapterName,
          kind: 'duplicate',
          amount: entry.amount,
          reason: 'Duplicate attribution ID detected; excluded from totals and reconciliation marked failed.',
        });
        continue;
      }
      seenIds.add(entry.id);

      if (entry.amount < 0n) {
        negativeEntries.push(entry.id);
        rejectedEntries.push({
          id: entry.id,
          adapterName: adapter.adapterName,
          kind: 'negative',
          amount: entry.amount,
          reason: 'Negative attributed amount is invalid.',
        });
        continue;
      }
      attributedEntries.push(entry);
    }

    for (const entry of adapter.unresolved) {
      if (!entry.id || !entry.reason || !entry.sourceId) {
        malformedEntries.push(entry.id || '(missing-id)');
        rejectedEntries.push({
          id: entry.id || '(missing-id)',
          adapterName: adapter.adapterName,
          kind: 'malformed',
          amount: typeof entry.amount === 'bigint' ? entry.amount : 0n,
          reason: `Malformed unresolved entry (reason="${entry.reason}", sourceId="${entry.sourceId}")`,
        });
        continue;
      }

      if (seenIds.has(entry.id)) {
        duplicateIds.push(entry.id);
        rejectedEntries.push({
          id: entry.id,
          adapterName: adapter.adapterName,
          kind: 'duplicate',
          amount: entry.amount,
          reason: 'Duplicate unresolved entry ID detected.',
        });
        continue;
      }
      seenIds.add(entry.id);

      if (entry.amount < 0n) {
        negativeEntries.push(entry.id);
        rejectedEntries.push({
          id: entry.id,
          adapterName: adapter.adapterName,
          kind: 'negative',
          amount: entry.amount,
          reason: 'Negative unresolved amount is invalid.',
        });
        continue;
      }
      unresolvedEntries.push(entry);
    }
  }

  const byCategory: CategoryTotals = {
    direct_wallet: 0n,
    claimable_balance: 0n,
    liquidity_pool_share: 0n,
    lending_protocol_supply: 0n,
    contract_balance: 0n,
    unresolved: 0n,
  };

  let attributedTotal = 0n;
  for (const entry of attributedEntries) {
    attributedTotal += entry.amount;
    byCategory[entry.category] += entry.amount;
  }

  let unresolvedTotal = 0n;
  for (const entry of unresolvedEntries) {
    unresolvedTotal += entry.amount;
    byCategory.unresolved += entry.amount;
  }

  let discrepancy = totalSupply - (attributedTotal + unresolvedTotal);

  if (captureSupplyGapAsUnresolved && discrepancy > 0n) {
    const gapEntry: UnresolvedEntry = {
      id: `supply_gap:${asset.canonical}:${ledger}`,
      amount: discrepancy,
      reason: 'supply_gap',
      sourceId: asset.canonical,
      detail: 'Unaccounted positive difference between totalSupply and discovered adapter totals.',
    };
    unresolvedEntries.push(gapEntry);
    unresolvedTotal += discrepancy;
    byCategory.unresolved += discrepancy;
    discrepancy = totalSupply - (attributedTotal + unresolvedTotal);
  }

  const reconciled =
    totalSupply >= 0n &&
    discrepancy === 0n &&
    duplicateIds.length === 0 &&
    negativeEntries.length === 0 &&
    malformedEntries.length === 0;

  return {
    asset,
    ledger,
    totalSupply,
    attributedTotal,
    unresolvedTotal,
    discrepancy,
    reconciled,
    duplicateIds,
    negativeEntries,
    malformedEntries,
    rejectedEntries,
    adapterCoverage,
    captureMetadata,
    byCategory,
    warnings,
    attributedEntries,
    unresolvedEntries,
  };
}
