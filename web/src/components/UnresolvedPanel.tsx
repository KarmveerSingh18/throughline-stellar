import { AlertTriangle, ChevronRight } from 'lucide-react';
import type { StoredSnapshot } from '../lib/api';
import { formatNumberString, reasonLabel } from '../lib/format';
import { formatAssetFromStroops } from '../lib/format';

export function UnresolvedPanel({
  snapshot,
  onInspectUnresolved,
}: {
  snapshot: StoredSnapshot;
  onInspectUnresolved?: (reason?: string) => void;
}) {
  const entries = snapshot.report.unresolvedEntries;
  if (entries.length === 0) return null;

  const grouped = new Map<string, { reason: string; count: number; totalStroops: bigint; sampleDetail: string }>();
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
    <section className="panel">
      <div className="panel-header">
        <div>
          <h3>Unresolved ownership breakdown</h3>
          <p>Balances intentionally left unresolved rather than inventing or double-counting owners</p>
        </div>
        {onInspectUnresolved && (
          <button className="text-action" onClick={() => onInspectUnresolved()}>
            Inspect all <ChevronRight size={14} />
          </button>
        )}
      </div>
      <div className="coverage-list">
        {rows.map((r) => (
          <div className="coverage-row" key={r.reason}>
            <div className="coverage-icon partial">
              <AlertTriangle size={14} />
            </div>
            <div className="coverage-main">
              <strong>{reasonLabel(r.reason)}</strong>
              <span>{r.count} record{r.count === 1 ? '' : 's'} · {r.sampleDetail}</span>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="mono" style={{ fontSize: 11, color: '#e4bd7b', fontWeight: 600 }}>
                {formatNumberString(formatAssetFromStroops(r.totalStroops, snapshot.report.asset.decimals))}
              </div>
              {onInspectUnresolved && (
                <button
                  className="text-action"
                  style={{ fontSize: 10, marginTop: 2 }}
                  onClick={() => onInspectUnresolved(r.reason)}
                >
                  Filter
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
