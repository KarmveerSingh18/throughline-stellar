export const ATTRIBUTION_POLICY_VERSION = 'throughline-policy-v1';

export const ATTRIBUTION_POLICY_SUMMARY =
  'Economic ownership attribution (not legal ownership) under explicit rules: ' +
  'direct classic trustlines → account; claimable balances with a single unconditional claimant → claimant (flagged unclaimed); ' +
  'multi-claimant or conditional claimable balances → unresolved with candidate list; ' +
  'built-in AMM liquidity pool reserves → pro-rata share holders using integer floor math, remainder dust → unresolved; ' +
  'unenumerated Soroban contract balances and unindexed lending positions → unresolved.';

export type CaptureMode =
  | 'exact_ledger_snapshot'
  | 'best_effort_current'
  | 'event_indexed'
  | 'incomplete';

export type OwnershipCategory =
  | 'direct_wallet'
  | 'claimable_balance'
  | 'liquidity_pool_share'
  | 'lending_protocol_supply'
  | 'contract_balance'
  | 'unresolved';

export type UnresolvedReason =
  | 'claimable_balance_multiple_claimants'
  | 'claimable_balance_conditional_predicate'
  | 'claimable_balance_truncated'
  | 'direct_holders_truncated'
  | 'liquidity_pool_truncated'
  | 'liquidity_pool_share_gap'
  | 'liquidity_pool_rounding_dust'
  | 'contract_balance_unenumerated'
  | 'lending_protocol_unindexed_suppliers'
  | 'missing_ownership_data'
  | 'supply_gap';

export interface AssetRef {
  code: string;
  issuer: string;
  /** Canonical Horizon form: "CODE:ISSUER" or "native" */
  canonical: string;
  /** Number of decimal places (7 for Stellar classic assets) */
  decimals: number;
}

export interface OwnershipEntry {
  /** Stable unique identifier to detect duplicate attribution */
  id: string;
  /** Account (G...) or contract (C...) that economically owns this slice */
  owner: string;
  /** Exact amount in base integer units (stroops for 7-decimal Stellar assets) */
  amount: bigint;
  /** How this slice is held */
  category: Exclude<OwnershipCategory, 'unresolved'>;
  /** Source ledger object (e.g., pool ID, claimable balance ID, Blend pool ID, or 'trustline') */
  sourceId: string;
  /** Whether this is economically attributed via a look-through rule */
  attributed: true;
  /** Optional metadata for auditability */
  metadata?: Record<string, string | number | boolean>;
}

export interface UnresolvedEntry {
  /** Stable unique identifier */
  id: string;
  /** Exact amount in base integer units (stroops) */
  amount: bigint;
  reason: UnresolvedReason;
  /** Source ledger object or scope where attribution stopped */
  sourceId: string;
  /** Candidate addresses if known (e.g. multi-claimant CB), never split or double-counted */
  candidates?: string[];
  detail: string;
}

export interface RejectedEntry {
  id: string;
  adapterName: string;
  kind: 'duplicate' | 'negative' | 'malformed';
  amount: bigint;
  reason: string;
}

export interface AdapterCoverage {
  adapterName: string;
  status: 'ok' | 'partial' | 'unavailable';
  ledger?: number;
  attributedCount: number;
  unresolvedCount: number;
  truncated: boolean;
  warnings: string[];
  metadata?: Record<string, unknown>;
}

export interface CaptureMetadata {
  captureMode: CaptureMode;
  captureModeReason: string;
  network: 'testnet' | 'mainnet' | 'fixture';
  horizonUrl?: string;
  rpcUrl?: string;
  startLedger: number;
  endLedger: number;
  ledgerDrifted: boolean;
  ledgerClosedAt?: string;
  capturedAt: string;
  dataSources: string[];
  policyVersion: string;
  policySummary: string;
}

export interface AdapterResult {
  adapterName: string;
  status: 'ok' | 'partial' | 'unavailable';
  ledger?: number;
  attributed: OwnershipEntry[];
  unresolved: UnresolvedEntry[];
  warnings: string[];
  metadata?: Record<string, unknown>;
}

export interface AssetSupplySnapshot {
  asset: AssetRef;
  horizonLedger: number;
  ledgerClosedAt?: string;
  contractId?: string;
  /** Trustline balances held by authorized classic accounts (disjoint from CB/LP/contracts) */
  authorizedBalances: bigint;
  authorizedToMaintainLiabilities: bigint;
  unauthorizedBalances: bigint;
  claimableBalancesAmount: bigint;
  liquidityPoolsAmount: bigint;
  contractsAmount: bigint;
  /** Sum of all disjoint buckets reported by Horizon /assets */
  totalSupply: bigint;
  numAuthorizedAccounts: number;
  numClaimableBalances: number;
  numLiquidityPools: number;
  numContracts: number;
}

export interface CategoryTotals {
  direct_wallet: bigint;
  claimable_balance: bigint;
  liquidity_pool_share: bigint;
  lending_protocol_supply: bigint;
  contract_balance: bigint;
  unresolved: bigint;
}

export interface ReconciliationReport {
  asset: AssetRef;
  ledger: number;
  totalSupply: bigint;
  attributedTotal: bigint;
  unresolvedTotal: bigint;
  /** totalSupply - (attributedTotal + unresolvedTotal). Must be 0n to reconcile. */
  discrepancy: bigint;
  reconciled: boolean;
  duplicateIds: string[];
  negativeEntries: string[];
  malformedEntries?: string[];
  rejectedEntries?: RejectedEntry[];
  adapterCoverage?: AdapterCoverage[];
  captureMetadata?: CaptureMetadata;
  byCategory: CategoryTotals;
  warnings: string[];
  attributedEntries: OwnershipEntry[];
  unresolvedEntries: UnresolvedEntry[];
}
