export function shortAddr(value: string, head = 6, tail = 5): string {
  if (!value) return '—';
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function categoryLabel(category: string): string {
  switch (category) {
    case 'direct_wallet':
      return 'Direct Wallet';
    case 'claimable_balance':
      return 'Claimable Balance';
    case 'liquidity_pool_share':
      return 'Liquidity Pool Share';
    case 'lending_protocol_supply':
      return 'Blend V2 Supply';
    case 'contract_balance':
      return 'Verified Contract';
    case 'unresolved':
      return 'Unresolved';
    default:
      return category;
  }
}

export function categoryColor(category: string): string {
  switch (category) {
    case 'direct_wallet':
      return 'var(--cat-direct)';
    case 'claimable_balance':
      return 'var(--cat-cb)';
    case 'liquidity_pool_share':
      return 'var(--cat-lp)';
    case 'lending_protocol_supply':
      return 'var(--cat-blend)';
    case 'contract_balance':
      return 'var(--cat-contract)';
    case 'unresolved':
      return 'var(--cat-unresolved)';
    default:
      return 'var(--text-muted)';
  }
}

export function reasonLabel(reason: string): string {
  const map: Record<string, string> = {
    claimable_balance_multiple_claimants: 'Multi-claimant CB (ambiguous owner)',
    claimable_balance_conditional_predicate: 'Conditional CB predicate',
    claimable_balance_truncated: 'Claimable balances truncated',
    direct_holders_truncated: 'Direct holders truncated',
    liquidity_pool_truncated: 'Liquidity pool shares truncated',
    liquidity_pool_share_gap: 'Unenumerated LP share gap',
    liquidity_pool_rounding_dust: 'Integer rounding dust (LP)',
    contract_balance_unenumerated: 'Unenumerated Soroban contracts',
    lending_protocol_unindexed_suppliers: 'Unindexed Blend suppliers',
    missing_ownership_data: 'Missing ownership data',
    supply_gap: 'Unexplained supply gap',
  };
  return map[reason] ?? reason;
}

export function captureModeLabel(mode: string): string {
  switch (mode) {
    case 'exact_ledger_snapshot':
      return 'Exact Ledger Snapshot';
    case 'best_effort_current':
      return 'Best-Effort Current';
    case 'event_indexed':
      return 'Event-Indexed (Partial)';
    case 'incomplete':
      return 'Incomplete Capture';
    default:
      return mode;
  }
}

export function formatUtc(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function formatNumberString(decimal: string): string {
  const neg = decimal.startsWith('-');
  const unsigned = neg ? decimal.slice(1) : decimal;
  const [whole, frac] = unsigned.split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${withCommas}${frac !== undefined ? `.${frac}` : ''}`;
}
