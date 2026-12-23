import { formatAssetAmount, formatBpsPercent, parseStroops } from '../precision.js';
import type {
  AdapterCoverage,
  AssetRef,
  CaptureMetadata,
  CategoryTotals,
  OwnershipCategory,
  OwnershipEntry,
  ReconciliationReport,
  RejectedEntry,
  UnresolvedEntry,
  UnresolvedReason,
} from '../types.js';

export interface SerializedOwnershipEntry {
  id: string;
  owner: string;
  /** Exact integer base units encoded as a decimal string */
  amountStroops: string;
  /** Exact human-readable decimal string derived via bigint math */
  amountFormatted: string;
  percentOfSupply: string;
  category: Exclude<OwnershipCategory, 'unresolved'>;
  sourceId: string;
  attributed: true;
  metadata?: Record<string, string | number | boolean>;
}

export interface SerializedUnresolvedEntry {
  id: string;
  amountStroops: string;
  amountFormatted: string;
  percentOfSupply: string;
  reason: UnresolvedReason;
  sourceId: string;
  candidates?: string[];
  detail: string;
}

export interface SerializedRejectedEntry {
  id: string;
  adapterName: string;
  kind: RejectedEntry['kind'];
  amountStroops: string;
  amountFormatted: string;
  reason: string;
}

export interface SerializedCategoryTotals {
  direct_wallet: string;
  claimable_balance: string;
  liquidity_pool_share: string;
  lending_protocol_supply: string;
  contract_balance: string;
  unresolved: string;
}

export interface SerializedReconciliationReport {
  asset: AssetRef;
  ledger: number;
  totalSupplyStroops: string;
  totalSupplyFormatted: string;
  attributedTotalStroops: string;
  attributedTotalFormatted: string;
  attributedPercent: string;
  unresolvedTotalStroops: string;
  unresolvedTotalFormatted: string;
  unresolvedPercent: string;
  discrepancyStroops: string;
  discrepancyFormatted: string;
  reconciled: boolean;
  duplicateIds: string[];
  negativeEntries: string[];
  malformedEntries: string[];
  rejectedEntries: SerializedRejectedEntry[];
  adapterCoverage: AdapterCoverage[];
  captureMetadata?: CaptureMetadata;
  byCategoryStroops: SerializedCategoryTotals;
  byCategoryFormatted: SerializedCategoryTotals;
  byCategoryPercent: SerializedCategoryTotals;
  warnings: string[];
  attributedEntries: SerializedOwnershipEntry[];
  unresolvedEntries: SerializedUnresolvedEntry[];
}

export function serializeReconciliationReport(
  report: ReconciliationReport
): SerializedReconciliationReport {
  const decimals = report.asset.decimals;
  const total = report.totalSupply;

  const mapCategories = (fn: (v: bigint) => string): SerializedCategoryTotals => ({
    direct_wallet: fn(report.byCategory.direct_wallet),
    claimable_balance: fn(report.byCategory.claimable_balance),
    liquidity_pool_share: fn(report.byCategory.liquidity_pool_share),
    lending_protocol_supply: fn(report.byCategory.lending_protocol_supply),
    contract_balance: fn(report.byCategory.contract_balance),
    unresolved: fn(report.byCategory.unresolved),
  });

  return {
    asset: report.asset,
    ledger: report.ledger,
    totalSupplyStroops: total.toString(),
    totalSupplyFormatted: formatAssetAmount(total, decimals),
    attributedTotalStroops: report.attributedTotal.toString(),
    attributedTotalFormatted: formatAssetAmount(report.attributedTotal, decimals),
    attributedPercent: formatBpsPercent(report.attributedTotal, total),
    unresolvedTotalStroops: report.unresolvedTotal.toString(),
    unresolvedTotalFormatted: formatAssetAmount(report.unresolvedTotal, decimals),
    unresolvedPercent: formatBpsPercent(report.unresolvedTotal, total),
    discrepancyStroops: report.discrepancy.toString(),
    discrepancyFormatted: formatAssetAmount(report.discrepancy, decimals),
    reconciled: report.reconciled,
    duplicateIds: [...report.duplicateIds],
    negativeEntries: [...report.negativeEntries],
    malformedEntries: [...(report.malformedEntries ?? [])],
    rejectedEntries: (report.rejectedEntries ?? []).map((r) => ({
      id: r.id,
      adapterName: r.adapterName,
      kind: r.kind,
      amountStroops: r.amount.toString(),
      amountFormatted: formatAssetAmount(r.amount, decimals),
      reason: r.reason,
    })),
    adapterCoverage: report.adapterCoverage ?? [],
    captureMetadata: report.captureMetadata,
    byCategoryStroops: mapCategories((v) => v.toString()),
    byCategoryFormatted: mapCategories((v) => formatAssetAmount(v, decimals)),
    byCategoryPercent: mapCategories((v) => formatBpsPercent(v, total)),
    warnings: [...report.warnings],
    attributedEntries: report.attributedEntries.map((e) => ({
      id: e.id,
      owner: e.owner,
      amountStroops: e.amount.toString(),
      amountFormatted: formatAssetAmount(e.amount, decimals),
      percentOfSupply: formatBpsPercent(e.amount, total),
      category: e.category,
      sourceId: e.sourceId,
      attributed: true,
      ...(e.metadata ? { metadata: e.metadata } : {}),
    })),
    unresolvedEntries: report.unresolvedEntries.map((u) => ({
      id: u.id,
      amountStroops: u.amount.toString(),
      amountFormatted: formatAssetAmount(u.amount, decimals),
      percentOfSupply: formatBpsPercent(u.amount, total),
      reason: u.reason,
      sourceId: u.sourceId,
      ...(u.candidates ? { candidates: u.candidates } : {}),
      detail: u.detail,
    })),
  };
}

export function deserializeReconciliationReport(
  dto: SerializedReconciliationReport
): ReconciliationReport {
  const byCategory: CategoryTotals = {
    direct_wallet: parseStroops(dto.byCategoryStroops.direct_wallet),
    claimable_balance: parseStroops(dto.byCategoryStroops.claimable_balance),
    liquidity_pool_share: parseStroops(dto.byCategoryStroops.liquidity_pool_share),
    lending_protocol_supply: parseStroops(dto.byCategoryStroops.lending_protocol_supply),
    contract_balance: parseStroops(dto.byCategoryStroops.contract_balance),
    unresolved: parseStroops(dto.byCategoryStroops.unresolved),
  };

  const attributedEntries: OwnershipEntry[] = dto.attributedEntries.map((e) => ({
    id: e.id,
    owner: e.owner,
    amount: parseStroops(e.amountStroops),
    category: e.category,
    sourceId: e.sourceId,
    attributed: true,
    ...(e.metadata ? { metadata: e.metadata } : {}),
  }));

  const unresolvedEntries: UnresolvedEntry[] = dto.unresolvedEntries.map((u) => ({
    id: u.id,
    amount: parseStroops(u.amountStroops),
    reason: u.reason,
    sourceId: u.sourceId,
    ...(u.candidates ? { candidates: u.candidates } : {}),
    detail: u.detail,
  }));

  return {
    asset: dto.asset,
    ledger: dto.ledger,
    totalSupply: parseStroops(dto.totalSupplyStroops),
    attributedTotal: parseStroops(dto.attributedTotalStroops),
    unresolvedTotal: parseStroops(dto.unresolvedTotalStroops),
    discrepancy: parseStroops(dto.discrepancyStroops),
    reconciled: dto.reconciled,
    duplicateIds: [...dto.duplicateIds],
    negativeEntries: [...dto.negativeEntries],
    malformedEntries: [...(dto.malformedEntries ?? [])],
    rejectedEntries: (dto.rejectedEntries ?? []).map((r) => ({
      id: r.id,
      adapterName: r.adapterName,
      kind: r.kind,
      amount: parseStroops(r.amountStroops),
      reason: r.reason,
    })),
    adapterCoverage: dto.adapterCoverage ?? [],
    captureMetadata: dto.captureMetadata,
    byCategory,
    warnings: [...dto.warnings],
    attributedEntries,
    unresolvedEntries,
  };
}
