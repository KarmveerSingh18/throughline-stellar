import type {
  AdapterResult,
  AssetRef,
  CategoryTotals,
  OwnershipEntry,
  ReconciliationReport,
  UnresolvedEntry,
} from './types.js';

export interface ReconcileInput {
  asset: AssetRef;
  ledger: number;
  totalSupply: bigint;
  adapters: AdapterResult[];
  /**
   * When true, any positive gap between totalSupply and (attributed + unresolved)
   * is explicitly emitted as an unresolved 'supply_gap' entry so nothing is discarded.
   * Keep false during strict tests that want to assert exact adapter coverage directly.
   */
  captureSupplyGapAsUnresolved?: boolean;
}

export function reconcileOwnership(input: ReconcileInput): ReconciliationReport {
  const { asset, ledger, totalSupply, adapters, captureSupplyGapAsUnresolved = false } = input;

  const attributedEntries: OwnershipEntry[] = [];
  const unresolvedEntries: UnresolvedEntry[] = [];
  const warnings: string[] = [];
  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];
  const negativeEntries: string[] = [];

  for (const adapter of adapters) {
    warnings.push(...adapter.warnings);

    for (const entry of adapter.attributed) {
      if (seenIds.has(entry.id)) {
        duplicateIds.push(entry.id);
        continue;
      }
      seenIds.add(entry.id);

      if (entry.amount < 0n) {
        negativeEntries.push(entry.id);
        continue;
      }
      attributedEntries.push(entry);
    }

    for (const entry of adapter.unresolved) {
      if (seenIds.has(entry.id)) {
        duplicateIds.push(entry.id);
        continue;
      }
      seenIds.add(entry.id);

      if (entry.amount < 0n) {
        negativeEntries.push(entry.id);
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
    discrepancy === 0n && duplicateIds.length === 0 && negativeEntries.length === 0;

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
    byCategory,
    warnings,
    attributedEntries,
    unresolvedEntries,
  };
}
