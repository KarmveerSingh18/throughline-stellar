import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Filter,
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
    <section className="panel">
      <div className="panel-header">
        <div>
          <h3>Ownership records & source evidence</h3>
          <p>
            Server-paginated explorer across attributed holders and unresolved balances. Click any row to inspect calculation evidence.
          </p>
        </div>
      </div>

      <div className="table-toolbar">
        <div className="search-box">
          <Search size={15} />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search address, source ID, candidate, or unresolved reason…"
            onKeyDown={(e) => e.key === 'Enter' && onApply()}
          />
        </div>
        <label className="filter-select">
          <Filter size={13} />
          <select value={status} onChange={(e) => onStatusChange(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="attributed">Attributed</option>
            <option value="unresolved">Unresolved</option>
          </select>
          <ChevronDown size={13} />
        </label>
        <label className="filter-select">
          <select value={category} onChange={(e) => onCategoryChange(e.target.value)}>
            <option value="all">All categories</option>
            <option value="direct_wallet">Direct wallet</option>
            <option value="claimable_balance">Claimable balance</option>
            <option value="liquidity_pool_share">Liquidity pool</option>
            <option value="lending_protocol_supply">Blend V2 supply</option>
            <option value="contract_balance">Contract balance</option>
            <option value="unresolved">Unresolved</option>
          </select>
          <ChevronDown size={13} />
        </label>
        <button className="button secondary compact" onClick={onApply}>
          Apply
        </button>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>OWNER / UNRESOLVED REASON</th>
              <th>CATEGORY</th>
              <th>STATUS</th>
              <th className="align-right">BALANCE ({snapshot.assetCode})</th>
              <th className="align-right">% SUPPLY</th>
              <th>SOURCE OBJECT</th>
              <th className="align-right">LEDGER</th>
            </tr>
          </thead>
          <tbody>
            {holders?.items.map((row) => (
              <tr
                key={row.id}
                className="clickable"
                onClick={() => setActiveRow((curr) => (curr?.id === row.id ? null : row))}
              >
                <td>
                  <strong className={row.status === 'attributed' ? 'mono' : ''}>
                    {row.status === 'attributed'
                      ? shortAddr(row.ownerOrReason, 10, 7)
                      : reasonLabel(row.ownerOrReason)}
                  </strong>
                  <small>
                    {row.status === 'unresolved'
                      ? row.detail
                      : row.detail}
                  </small>
                </td>
                <td>{categoryLabel(row.category)}</td>
                <td>
                  <span className={`status-tag ${row.status}`}>{row.status}</span>
                </td>
                <td className="align-right mono">{formatNumberString(row.amountFormatted)}</td>
                <td className="align-right mono">{row.percentOfSupply}%</td>
                <td>
                  <span className="mono source-id">{shortAddr(row.sourceId, 8, 6)}</span>
                </td>
                <td className="align-right mono">#{row.ledger.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading && <div className="table-empty">Loading ownership records…</div>}
        {!loading && holders?.items.length === 0 && (
          <div className="table-empty">No records match the current search and filter criteria.</div>
        )}
      </div>

      <div className="table-footer">
        <span>
          {holders
            ? `${holders.total.toLocaleString()} record${holders.total === 1 ? '' : 's'} · Page ${holders.page} of ${holders.totalPages}`
            : 'Loading…'}
        </span>
        <div className="pager">
          <button
            className="icon-button"
            disabled={!holders || holders.page <= 1}
            onClick={() => onPageChange((holders?.page ?? 1) - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            className="icon-button"
            disabled={!holders || holders.page >= holders.totalPages}
            onClick={() => onPageChange((holders?.page ?? 1) + 1)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      {activeRow && (
        <div className="evidence-drawer">
          <div className="evidence-head">
            <strong>
              Evidence record —{' '}
              {activeRow.status === 'attributed'
                ? shortAddr(activeRow.ownerOrReason, 10, 8)
                : reasonLabel(activeRow.ownerOrReason)}
            </strong>
            <button className="icon-button" onClick={() => setActiveRow(null)} aria-label="Close evidence">
              <X size={14} />
            </button>
          </div>
          <div className="detail-row">
            <span>Record ID</span>
            <strong className="mono">{activeRow.id}</strong>
          </div>
          <div className="detail-row">
            <span>{activeRow.status === 'attributed' ? 'Attributed Owner' : 'Unresolved Reason'}</span>
            <strong className="mono">
              {activeRow.ownerOrReason}{' '}
              <button
                className="copy-link"
                onClick={() => copy('owner', activeRow.ownerOrReason)}
                title="Copy value"
              >
                {copiedId === 'owner' ? <Check size={12} /> : <Copy size={12} />}
              </button>
              {activeRow.status === 'attributed' &&
                stellarExpertUrl(snapshot.network, 'account', activeRow.ownerOrReason) && (
                  <a
                    className="tx-link"
                    href={stellarExpertUrl(snapshot.network, 'account', activeRow.ownerOrReason)!}
                    target="_blank"
                    rel="noreferrer"
                    style={{ marginLeft: 8 }}
                  >
                    Explorer <ExternalLink size={11} />
                  </a>
                )}
            </strong>
          </div>
          <div className="detail-row">
            <span>Exact Amount</span>
            <strong className="mono">
              {formatNumberString(activeRow.amountFormatted)} {snapshot.assetCode} ({activeRow.amountStroops} stroops · {activeRow.percentOfSupply}%)
            </strong>
          </div>
          <div className="detail-row">
            <span>Source Object</span>
            <strong className="mono">
              {activeRow.sourceId}
              {activeRow.category === 'liquidity_pool_share' &&
                stellarExpertUrl(snapshot.network, 'pool', activeRow.sourceId) && (
                  <a
                    className="tx-link"
                    href={stellarExpertUrl(snapshot.network, 'pool', activeRow.sourceId)!}
                    target="_blank"
                    rel="noreferrer"
                    style={{ marginLeft: 8 }}
                  >
                    Pool <ExternalLink size={11} />
                  </a>
                )}
            </strong>
          </div>
          <div className="detail-row">
            <span>Attribution / Unresolved Detail</span>
            <strong>{activeRow.detail}</strong>
          </div>
          {activeRow.candidates && activeRow.candidates.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 10, color: '#a5b6c8' }}>
                Candidate claimants (NOT split or double-counted):
              </div>
              <div className="candidate-list">
                {activeRow.candidates.map((cand) => (
                  <span className="candidate-pill" key={cand}>
                    {cand}
                  </span>
                ))}
              </div>
            </div>
          )}
          {activeRow.metadata && Object.keys(activeRow.metadata).length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 10, color: '#78899d', marginBottom: 4 }}>Source Metadata</div>
              {Object.entries(activeRow.metadata).map(([k, v]) => (
                <div className="detail-row" key={k}>
                  <span className="mono">{k}</span>
                  <strong className="mono">{String(v)}</strong>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
