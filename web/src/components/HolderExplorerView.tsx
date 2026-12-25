import { useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Search,
  X,
} from 'lucide-react';
import type { HolderRow, HoldersPageResponse, StoredSnapshot } from '../lib/api';
import {
  categoryLabel,
  formatNumberString,
  reasonLabel,
  shortAddr,
  stellarExpertUrl,
} from '../lib/format';

export function HolderExplorerView({
  snapshot,
  holders,
  loading,
  query,
  status,
  category,
  onQueryChange,
  onStatusChange,
  onCategoryChange,
  onPageChange,
  onApply,
}: {
  snapshot: StoredSnapshot;
  holders: HoldersPageResponse | null;
  loading: boolean;
  query: string;
  status: string;
  category: string;
  onQueryChange: (val: string) => void;
  onStatusChange: (val: string) => void;
  onCategoryChange: (val: string) => void;
  onPageChange: (page: number) => void;
  onApply: () => void;
}) {
  const [activeRow, setActiveRow] = useState<HolderRow | null>(null);
  const [copiedId, setCopiedId] = useState('');

  const copy = (label: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(label);
    window.setTimeout(() => setCopiedId((prev) => (prev === label ? '' : prev)), 1400);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="obs-eyebrow">
            Holder Explorer · {snapshot.assetCode} · Ledger #{snapshot.ledger.toLocaleString()}
          </div>
          <h1>Ownership records</h1>
          <p>
            Server-paginated ledger across attributed holders and unresolved balances. Select any row to inspect its exact stroop value, source object, and attribution reason.
          </p>
        </div>
        <div className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
          {snapshot.holderCount} attributed · {snapshot.unresolvedCount} unresolved
        </div>
      </div>

      <div className="toolbar">
        <div className="search-field">
          <Search size={13} />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search address, source ID, candidate, or unresolved reason…"
            onKeyDown={(e) => e.key === 'Enter' && onApply()}
          />
        </div>
        <select
          className="obs-select"
          value={status}
          onChange={(e) => onStatusChange(e.target.value)}
          aria-label="Filter by status"
        >
          <option value="all">All statuses</option>
          <option value="attributed">Attributed</option>
          <option value="unresolved">Unresolved</option>
        </select>
        <select
          className="obs-select"
          value={category}
          onChange={(e) => onCategoryChange(e.target.value)}
          aria-label="Filter by category"
        >
          <option value="all">All categories</option>
          <option value="direct_wallet">Direct wallet</option>
          <option value="claimable_balance">Claimable balance</option>
          <option value="liquidity_pool_share">Liquidity pool</option>
          <option value="lending_protocol_supply">Blend V2 supply</option>
          <option value="contract_balance">Contract balance</option>
          <option value="unresolved">Unresolved</option>
        </select>
        <button type="button" className="btn" onClick={onApply}>
          Apply
        </button>
      </div>

      <div className="table-scroll">
        <table className="obs-table">
          <thead>
            <tr>
              <th>Owner / Unresolved Reason</th>
              <th>Category</th>
              <th>Status</th>
              <th className="num-col">Balance ({snapshot.assetCode})</th>
              <th className="num-col">% Supply</th>
              <th>Source</th>
              <th className="num-col">Ledger</th>
            </tr>
          </thead>
          <tbody>
            {holders?.items.map((row) => {
              const isSelected = activeRow?.id === row.id;
              return (
                <tr
                  key={row.id}
                  className={`clickable ${
                    row.status === 'unresolved' ? 'row-unresolved' : 'row-attributed'
                  } ${isSelected ? 'row-selected' : ''}`}
                  onClick={() => setActiveRow((curr) => (curr?.id === row.id ? null : row))}
                >
                  <td>
                    <strong className={row.status === 'attributed' ? 'mono' : ''}>
                      {row.status === 'attributed'
                        ? shortAddr(row.ownerOrReason, 10, 7)
                        : reasonLabel(row.ownerOrReason)}
                    </strong>
                    <small>{row.detail}</small>
                  </td>
                  <td>{categoryLabel(row.category)}</td>
                  <td>
                    <span
                      className={`status-mark ${
                        row.status === 'attributed' ? 'mint' : 'amber'
                      }`}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="num-col">{formatNumberString(row.amountFormatted)}</td>
                  <td className="num-col">{row.percentOfSupply}%</td>
                  <td className="mono">{shortAddr(row.sourceId, 8, 6)}</td>
                  <td className="num-col">#{row.ledger.toLocaleString()}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {loading && (
        <div style={{ padding: '24px 0', color: 'var(--muted)', fontSize: 12 }}>
          Loading ownership records…
        </div>
      )}
      {!loading && holders?.items.length === 0 && (
        <div style={{ padding: '24px 0', color: 'var(--muted)', fontSize: 12 }}>
          No records match the current search and filter criteria.
        </div>
      )}

      <div className="pager-bar">
        <span>
          {holders
            ? `${holders.total.toLocaleString()} record${holders.total === 1 ? '' : 's'} · Page ${holders.page} of ${holders.totalPages}`
            : 'Loading…'}
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn-icon"
            disabled={!holders || holders.page <= 1}
            onClick={() => onPageChange((holders?.page ?? 1) - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="btn-icon"
            disabled={!holders || holders.page >= holders.totalPages}
            onClick={() => onPageChange((holders?.page ?? 1) + 1)}
            aria-label="Next page"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {activeRow && (
        <div className="evidence-panel">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 16,
              marginBottom: 14,
            }}
          >
            <div>
              <div className="obs-eyebrow" style={{ marginBottom: 4 }}>
                Evidence Detail · {activeRow.status === 'attributed' ? 'Attributed' : 'Unresolved'}
              </div>
              <h3 className="serif" style={{ fontSize: 26, margin: 0 }}>
                {activeRow.status === 'attributed'
                  ? shortAddr(activeRow.ownerOrReason, 12, 8)
                  : reasonLabel(activeRow.ownerOrReason)}
              </h3>
            </div>
            <button
              type="button"
              className="btn-icon"
              onClick={() => setActiveRow(null)}
              aria-label="Close evidence"
            >
              <X size={14} />
            </button>
          </div>

          <div className="kv-row">
            <span>Record ID</span>
            <strong className="mono">{activeRow.id}</strong>
          </div>
          <div className="kv-row">
            <span>{activeRow.status === 'attributed' ? 'Attributed Owner' : 'Unresolved Reason'}</span>
            <strong className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {activeRow.ownerOrReason}
              <button
                type="button"
                className="btn-quiet"
                onClick={() => copy('owner', activeRow.ownerOrReason)}
                title="Copy value"
              >
                {copiedId === 'owner' ? <Check size={12} /> : <Copy size={12} />}
              </button>
              {activeRow.status === 'attributed' &&
                stellarExpertUrl(snapshot.network, 'account', activeRow.ownerOrReason) && (
                  <a
                    className="explorer-link"
                    href={stellarExpertUrl(snapshot.network, 'account', activeRow.ownerOrReason)!}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Explorer <ExternalLink size={11} />
                  </a>
                )}
            </strong>
          </div>
          <div className="kv-row">
            <span>Exact Amount</span>
            <strong className="mono">
              {formatNumberString(activeRow.amountFormatted)} {snapshot.assetCode} ({activeRow.amountStroops} stroops · {activeRow.percentOfSupply}%)
            </strong>
          </div>
          <div className="kv-row">
            <span>Source Object</span>
            <strong className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {activeRow.sourceId}
              {activeRow.category === 'liquidity_pool_share' &&
                stellarExpertUrl(snapshot.network, 'pool', activeRow.sourceId) && (
                  <a
                    className="explorer-link"
                    href={stellarExpertUrl(snapshot.network, 'pool', activeRow.sourceId)!}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Pool <ExternalLink size={11} />
                  </a>
                )}
            </strong>
          </div>
          <div className="kv-row">
            <span>Ledger Reference</span>
            <strong className="mono">#{activeRow.ledger.toLocaleString()}</strong>
          </div>
          <div className="kv-row">
            <span>Attribution Detail</span>
            <strong>{activeRow.detail}</strong>
          </div>

          {activeRow.candidates && activeRow.candidates.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  color: 'var(--amber)',
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                }}
              >
                Candidate claimants (not split or double-counted)
              </div>
              <div className="candidate-list">
                {activeRow.candidates.map((cand) => (
                  <span className="candidate-chip" key={cand}>
                    {cand}
                  </span>
                ))}
              </div>
            </div>
          )}

          {activeRow.metadata && Object.keys(activeRow.metadata).length > 0 && (
            <div style={{ marginTop: 16 }}>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  color: 'var(--faint)',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  marginBottom: 4,
                }}
              >
                Source Metadata
              </div>
              {Object.entries(activeRow.metadata).map(([k, v]) => (
                <div className="kv-row" key={k}>
                  <span className="mono">{k}</span>
                  <strong className="mono">{String(v)}</strong>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
