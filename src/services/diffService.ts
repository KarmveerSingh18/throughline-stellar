import { deserializeReconciliationReport } from '../core/serialization.js';
import { formatAssetAmount } from '../precision.js';
import type { OwnershipCategory, UnresolvedReason } from '../types.js';
import type { StoredSnapshot, TransactionEvidence } from './snapshotStore.js';

export interface AmountDeltaDTO {
  beforeStroops: string;
  afterStroops: string;
  deltaStroops: string;
  beforeFormatted: string;
  afterFormatted: string;
  deltaFormatted: string;
}

export interface HolderDeltaDTO extends AmountDeltaDTO {
  owner: string;
  category: Exclude<OwnershipCategory, 'unresolved'>;
  sourceId: string;
  changeType: 'increased' | 'decreased' | 'added' | 'removed' | 'unchanged';
}

export interface UnresolvedDeltaDTO extends AmountDeltaDTO {
  reason: UnresolvedReason;
  sourceId: string;
}

export interface SnapshotDiff {
  assetCanonical: string;
  assetDecimals: number;
  fromSnapshotId: string;
  toSnapshotId: string;
  fromLedger: number;
  toLedger: number;
  fromCapturedAt: string;
  toCapturedAt: string;
  totalSupply: AmountDeltaDTO;
  attributedTotal: AmountDeltaDTO;
  unresolvedTotal: AmountDeltaDTO;
  categories: Record<OwnershipCategory, AmountDeltaDTO>;
  holderDeltas: HolderDeltaDTO[];
  liquidityPoolDeltas: HolderDeltaDTO[];
  unresolvedDeltas: UnresolvedDeltaDTO[];
  transactionEvidence?: TransactionEvidence;
  causalNote: string;
}

function makeDelta(before: bigint, after: bigint, decimals: number): AmountDeltaDTO {
  const delta = after - before;
  const formattedAbs = formatAssetAmount(delta < 0n ? -delta : delta, decimals);
  const deltaFormatted = delta > 0n ? `+${formattedAbs}` : delta < 0n ? `-${formattedAbs}` : formattedAbs;
  return {
    beforeStroops: before.toString(),
    afterStroops: after.toString(),
    deltaStroops: delta.toString(),
    beforeFormatted: formatAssetAmount(before, decimals),
    afterFormatted: formatAssetAmount(after, decimals),
    deltaFormatted,
  };
}

function absBigInt(v: bigint): bigint {
  return v < 0n ? -v : v;
}

/**
 * Deterministic, exact-bigint comparison between two snapshots of the same asset.
 * Never invents causal explanations for balance changes unless transaction evidence is attached.
 */
export function compareSnapshots(beforeSnap: StoredSnapshot, afterSnap: StoredSnapshot): SnapshotDiff {
  if (beforeSnap.assetCanonical !== afterSnap.assetCanonical) {
    throw new Error(
      `Cannot compare snapshots of different assets: "${beforeSnap.assetCanonical}" vs "${afterSnap.assetCanonical}".`
    );
  }

  const before = deserializeReconciliationReport(beforeSnap.report);
  const after = deserializeReconciliationReport(afterSnap.report);
  const decimals = after.asset.decimals;

  const categoryKeys: OwnershipCategory[] = [
    'direct_wallet',
    'claimable_balance',
    'liquidity_pool_share',
    'lending_protocol_supply',
    'contract_balance',
    'unresolved',
  ];

  const categories = {} as Record<OwnershipCategory, AmountDeltaDTO>;
  for (const key of categoryKeys) {
    categories[key] = makeDelta(before.byCategory[key], after.byCategory[key], decimals);
  }

  // Aggregate holders by (owner, category, sourceId)
  const holderKey = (owner: string, category: string, sourceId: string) =>
    `${owner}|${category}|${sourceId}`;

  const beforeHolders = new Map<
    string,
    { owner: string; category: Exclude<OwnershipCategory, 'unresolved'>; sourceId: string; amount: bigint }
  >();
  for (const e of before.attributedEntries) {
    const k = holderKey(e.owner, e.category, e.sourceId);
    const prev = beforeHolders.get(k);
    beforeHolders.set(k, {
      owner: e.owner,
      category: e.category,
      sourceId: e.sourceId,
      amount: (prev?.amount ?? 0n) + e.amount,
    });
  }

  const afterHolders = new Map<
    string,
    { owner: string; category: Exclude<OwnershipCategory, 'unresolved'>; sourceId: string; amount: bigint }
  >();
  for (const e of after.attributedEntries) {
    const k = holderKey(e.owner, e.category, e.sourceId);
    const prev = afterHolders.get(k);
    afterHolders.set(k, {
      owner: e.owner,
      category: e.category,
      sourceId: e.sourceId,
      amount: (prev?.amount ?? 0n) + e.amount,
    });
  }

  const allHolderKeys = new Set([...beforeHolders.keys(), ...afterHolders.keys()]);
  const holderDeltas: HolderDeltaDTO[] = [];

  for (const k of allHolderKeys) {
    const b = beforeHolders.get(k);
    const a = afterHolders.get(k);
    const bAmt = b?.amount ?? 0n;
    const aAmt = a?.amount ?? 0n;
    const delta = aAmt - bAmt;
    if (delta === 0n) continue;

    const meta = a ?? b!;
    const changeType: HolderDeltaDTO['changeType'] =
      bAmt === 0n && aAmt > 0n
        ? 'added'
        : aAmt === 0n && bAmt > 0n
          ? 'removed'
          : delta > 0n
            ? 'increased'
            : 'decreased';

    holderDeltas.push({
      owner: meta.owner,
      category: meta.category,
      sourceId: meta.sourceId,
      changeType,
      ...makeDelta(bAmt, aAmt, decimals),
    });
  }

  holderDeltas.sort((x, y) => {
    const diff = absBigInt(BigInt(y.deltaStroops)) - absBigInt(BigInt(x.deltaStroops));
    if (diff !== 0n) return diff > 0n ? 1 : -1;
    return x.owner.localeCompare(y.owner);
  });

  const liquidityPoolDeltas = holderDeltas.filter((h) => h.category === 'liquidity_pool_share');

  // Unresolved deltas keyed by (reason, sourceId)
  const unresKey = (reason: UnresolvedReason, sourceId: string) => `${reason}|${sourceId}`;
  const beforeUnres = new Map<string, { reason: UnresolvedReason; sourceId: string; amount: bigint }>();
  for (const u of before.unresolvedEntries) {
    const k = unresKey(u.reason, u.sourceId);
    beforeUnres.set(k, {
      reason: u.reason,
      sourceId: u.sourceId,
      amount: (beforeUnres.get(k)?.amount ?? 0n) + u.amount,
    });
  }
  const afterUnres = new Map<string, { reason: UnresolvedReason; sourceId: string; amount: bigint }>();
  for (const u of after.unresolvedEntries) {
    const k = unresKey(u.reason, u.sourceId);
    afterUnres.set(k, {
      reason: u.reason,
      sourceId: u.sourceId,
      amount: (afterUnres.get(k)?.amount ?? 0n) + u.amount,
    });
  }

  const allUnresKeys = new Set([...beforeUnres.keys(), ...afterUnres.keys()]);
  const unresolvedDeltas: UnresolvedDeltaDTO[] = [];
  for (const k of allUnresKeys) {
    const b = beforeUnres.get(k);
    const a = afterUnres.get(k);
    const bAmt = b?.amount ?? 0n;
    const aAmt = a?.amount ?? 0n;
    if (bAmt === aAmt) continue;
    const meta = a ?? b!;
    unresolvedDeltas.push({
      reason: meta.reason,
      sourceId: meta.sourceId,
      ...makeDelta(bAmt, aAmt, decimals),
    });
  }

  const txEvidence = afterSnap.transactionEvidence;
  const causalNote = txEvidence
    ? `Recorded transaction evidence attached: ${txEvidence.txHash} (ledger ${txEvidence.ledger}) — ${txEvidence.description}. Other concurrent ledger changes may also contribute to deltas.`
    : 'No transaction evidence attached. Deltas reflect observed balance differences between the two captures without claiming a specific causal transaction.';

  return {
    assetCanonical: afterSnap.assetCanonical,
    assetDecimals: decimals,
    fromSnapshotId: beforeSnap.id,
    toSnapshotId: afterSnap.id,
    fromLedger: beforeSnap.ledger,
    toLedger: afterSnap.ledger,
    fromCapturedAt: beforeSnap.capturedAt,
    toCapturedAt: afterSnap.capturedAt,
    totalSupply: makeDelta(before.totalSupply, after.totalSupply, decimals),
    attributedTotal: makeDelta(before.attributedTotal, after.attributedTotal, decimals),
    unresolvedTotal: makeDelta(before.unresolvedTotal, after.unresolvedTotal, decimals),
    categories,
    holderDeltas,
    liquidityPoolDeltas,
    unresolvedDeltas,
    transactionEvidence: txEvidence,
    causalNote,
  };
}
