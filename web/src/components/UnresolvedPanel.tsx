import { ArrowRight } from 'lucide-react';
import type { StoredSnapshot } from '../lib/api';
import { formatAssetFromStroops, formatNumberString, reasonLabel } from '../lib/format';

export function UnresolvedPanel({
  snapshot,
  onInspectUnresolved,
}: {
  snapshot: StoredSnapshot;
  onInspectUnresolved?: (reason?: string) => void;
}) {
  const entries = snapshot.report.unresolvedEntries;
  if (entries.length === 0) return null;

  const grouped = new Map<
    string,
    { reason: string; count: number; totalStroops: bigint; sampleDetail: string }
  >();
  for (const e of entries) {
    const prev = grouped.get(e.reason);
    const amt = BigInt(e.amountStroops);
    grouped.set(e.reason, {
      reason: e.reason,
      count: (prev?.count ?? 0) + 1,
      totalStroops: (prev?.totalStroops ?? 0n) + amt,
      sampleDetail: prev?.sampleDetail ?? e.detail,
    });
  }

  const rows = Array.from(grouped.values()).sort((a, b) =>
    b.totalStroops > a.totalStroops ? 1 : b.totalStroops < a.totalStroops ? -1 : 0
  );

  return (
    <section className="surface-block" style={{ marginTop: 28 }}>
      <div className="block-head">
        <div>
          <h3>Unresolved ownership breakdown</h3>
          <p>Balances intentionally left unresolved rather than inventing or double-counting owners</p>
        </div>
        {onInspectUnresolved && (
          <button className="btn-quiet" onClick={() => onInspectUnresolved()}>
            Inspect all <ArrowRight size={12} />
          </button>
        )}
      </div>
      <div className="unresolved-grid" style={{ marginTop: 18 }}>
        {rows.map((r) => (
          <div className="unresolved-item" key={r.reason}>
            <div className="mono" style={{ fontSize: 10, color: 'var(--faint)' }}>
              {r.count} record{r.count === 1 ? '' : 's'}
            </div>
            <div className="unresolved-item-amt">
              {formatNumberString(formatAssetFromStroops(r.totalStroops, snapshot.report.asset.decimals))}
            </div>
            <div className="unresolved-item-title">{reasonLabel(r.reason)}</div>
            <p className="unresolved-item-detail">{r.sampleDetail}</p>
            {onInspectUnresolved && (
              <button
                className="btn-quiet"
                style={{ color: 'var(--amber)' }}
                onClick={() => onInspectUnresolved(r.reason)}
              >
                Filter <ArrowRight size={12} />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
