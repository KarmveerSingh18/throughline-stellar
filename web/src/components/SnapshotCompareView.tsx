import { useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  Clock3,
  ExternalLink,
  LoaderCircle,
  Send,
} from 'lucide-react';
import type { DemoPublicInfo, SnapshotDiff, SnapshotSummary } from '../lib/api';
import {
  captureModeLabel,
  categoryLabel,
  formatNumberString,
  reasonLabel,
  shortAddr,
  stellarExpertUrl,
} from '../lib/format';

const isZero = (s: string) => s === '0';
const isNeg = (s: string) => s.startsWith('-');
const fmt = (s: string) => formatNumberString(s);
const dateShort = (v: string) =>
  new Date(v).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function SnapshotCompareView({
  snapshots,
  network,
  assetCode,
  fromId,
  toId,
  diff,
  busy,
  demoInfo,
  isViewingDemoAsset,
  onFromChange,
  onToChange,
  onCompare,
  onDemoTransfer,
}: {
  snapshots: SnapshotSummary[];
  network: string;
  assetCode: string;
  fromId: string;
  toId: string;
  diff: SnapshotDiff | null;
  busy: boolean;
  demoInfo?: DemoPublicInfo;
  isViewingDemoAsset: boolean;
  onFromChange: (id: string) => void;
  onToChange: (id: string) => void;
  onCompare: () => void;
  onDemoTransfer: (
    direction: 'charlie_to_alice' | 'alice_to_charlie' | 'alice_to_bob' | 'bob_to_alice',
    amount: string
  ) => Promise<void>;
}) {
  const [direction, setDirection] = useState<
    'charlie_to_alice' | 'alice_to_charlie' | 'alice_to_bob' | 'bob_to_alice'
  >('charlie_to_alice');
  const [amount, setAmount] = useState('10.0000000');

  const fromSnap = snapshots.find((s) => s.id === fromId);
  const toSnap = snapshots.find((s) => s.id === toId);
  const captureModeChanged =
    fromSnap && toSnap && fromSnap.captureMode !== toSnap.captureMode;

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h3>Compare ownership snapshots</h3>
          <p>
            Exact integer deltas across supply, categories, individual holders, LP exposure, and unresolved buckets
          </p>
        </div>
      </div>

      <div className="compare-controls">
        <label>
          FROM SNAPSHOT
          <select value={fromId} onChange={(e) => onFromChange(e.target.value)}>
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.ledger.toLocaleString()} · {dateShort(s.capturedAt)} ({captureModeLabel(s.captureMode)})
              </option>
            ))}
          </select>
        </label>
        <div className="compare-arrow">
          <ArrowUpDown size={18} />
        </div>
        <label>
          TO SNAPSHOT
          <select value={toId} onChange={(e) => onToChange(e.target.value)}>
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.ledger.toLocaleString()} · {dateShort(s.capturedAt)} ({captureModeLabel(s.captureMode)})
              </option>
            ))}
          </select>
        </label>
        <button className="button primary" onClick={onCompare} disabled={busy || !fromId || !toId}>
          {busy ? <LoaderCircle size={14} className="spin" /> : <ArrowUpDown size={14} />}
          Compare
        </button>
      </div>

      {isViewingDemoAsset && demoInfo?.transfersEnabled && (
        <div className="demo-transfer-box">
          <div style={{ flex: '1 1 200px', fontSize: 11, color: '#9eb3c9' }}>
            <strong style={{ color: '#e6eff8', display: 'block', marginBottom: 3 }}>
              Controlled Testnet Demo Transfer ({assetCode})
            </strong>
            Executes a real Stellar Testnet payment, records the tx hash, and captures a fresh reconciled snapshot.
          </div>
          <label>
            ROUTE
            <select
              value={direction}
              onChange={(e) =>
                setDirection(
                  e.target.value as
                    | 'charlie_to_alice'
                    | 'alice_to_charlie'
                    | 'alice_to_bob'
                    | 'bob_to_alice'
                )
              }
            >
              <option value="charlie_to_alice">Charlie → Alice</option>
              <option value="alice_to_charlie">Alice → Charlie</option>
              <option value="alice_to_bob">Alice → Bob</option>
              <option value="bob_to_alice">Bob → Alice</option>
            </select>
          </label>
          <label>
            AMOUNT ({assetCode})
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="10.0000000"
              style={{ width: 130 }}
            />
          </label>
          <button
            className="button primary"
            disabled={busy}
            onClick={() => void onDemoTransfer(direction, amount)}
          >
            {busy ? <LoaderCircle size={14} className="spin" /> : <Send size={14} />}
            Send & re-capture
          </button>
        </div>
      )}

      {captureModeChanged && (
        <div className="capture-warning" style={{ marginTop: 14 }}>
          <Clock3 size={15} />
          <span>
            <strong>Capture mode changed ({captureModeLabel(fromSnap!.captureMode)} → {captureModeLabel(toSnap!.captureMode)}):</strong>{' '}
            Some observed deltas may reflect differences in adapter coverage or truncation rather than actual on-chain balance transfers.
          </span>
        </div>
      )}

      {diff && (
        <>
          <div className="diff-summary">
            <DiffCard label="TOTAL SUPPLY" item={diff.totalSupply} />
            <DiffCard label="ATTRIBUTED OWNERSHIP" item={diff.attributedTotal} />
            <DiffCard label="UNRESOLVED BALANCE" item={diff.unresolvedTotal} />
          </div>

          <div className={`causal-note ${diff.transactionEvidence ? 'verified' : ''}`}>
            <strong>Causal evidence:</strong> {diff.causalNote}
            {diff.transactionEvidence && (
              <div style={{ marginTop: 6 }}>
                <a
                  className="tx-link"
                  href={stellarExpertUrl(network, 'tx', diff.transactionEvidence.txHash)!}
                  target="_blank"
                  rel="noreferrer"
                >
                  View tx {shortAddr(diff.transactionEvidence.txHash, 10, 8)} on Stellar Expert{' '}
                  <ExternalLink size={11} />
                </a>
              </div>
            )}
          </div>

          <h3 className="subsection-title">Category movement</h3>
          <div className="diff-list">
            {Object.entries(diff.categories).map(([key, item]) => (
              <div className="diff-row" key={key}>
                <span>{categoryLabel(key)}</span>
                <strong
                  className={
                    isZero(item.deltaStroops) ? '' : isNeg(item.deltaStroops) ? 'neg' : 'pos'
                  }
                >
                  {isZero(item.deltaStroops) ? '0.0000000' : fmt(item.deltaFormatted)}
                </strong>
                <small>
                  {fmt(item.beforeFormatted)} → {fmt(item.afterFormatted)}
                </small>
              </div>
            ))}
          </div>

          <h3 className="subsection-title">
            Individual holder changes ({diff.holderDeltas.length})
          </h3>
          {diff.holderDeltas.length === 0 ? (
            <div className="table-empty">No attributed holder balance changed between these two snapshots.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>OWNER</th>
                    <th>CATEGORY</th>
                    <th>CHANGE</th>
                    <th className="align-right">BEFORE</th>
                    <th className="align-right">AFTER</th>
                    <th className="align-right">DELTA</th>
                  </tr>
                </thead>
                <tbody>
                  {diff.holderDeltas.map((h) => (
                    <tr key={`${h.owner}|${h.category}|${h.sourceId}`}>
                      <td>
                        <strong className="mono">{shortAddr(h.owner, 10, 8)}</strong>
                        <small>{shortAddr(h.sourceId, 8, 6)}</small>
                      </td>
                      <td>{categoryLabel(h.category)}</td>
                      <td>
                        <span className={`status-tag ${h.changeType}`}>{h.changeType}</span>
                      </td>
                      <td className="align-right mono">{fmt(h.beforeFormatted)}</td>
                      <td className="align-right mono">{fmt(h.afterFormatted)}</td>
                      <td
                        className="align-right mono"
                        style={{
                          color: isNeg(h.deltaStroops) ? '#e0a16f' : '#75cba0',
                          fontWeight: 600,
                        }}
                      >
                        {fmt(h.deltaFormatted)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {diff.liquidityPoolDeltas.length > 0 && (
            <>
              <h3 className="subsection-title">
                Liquidity pool exposure changes ({diff.liquidityPoolDeltas.length})
              </h3>
              <div className="diff-list">
                {diff.liquidityPoolDeltas.map((lp) => (
                  <div className="diff-row" key={`${lp.owner}|${lp.sourceId}`}>
                    <span>
                      <strong className="mono">{shortAddr(lp.owner, 8, 6)}</strong> in pool{' '}
                      <span className="mono">{shortAddr(lp.sourceId, 8, 6)}</span>
                    </span>
                    <strong className={isNeg(lp.deltaStroops) ? 'neg' : 'pos'}>
                      {fmt(lp.deltaFormatted)}
                    </strong>
                    <small>
                      {fmt(lp.beforeFormatted)} → {fmt(lp.afterFormatted)}
                    </small>
                  </div>
                ))}
              </div>
            </>
          )}

          {diff.unresolvedDeltas.length > 0 && (
            <>
              <h3 className="subsection-title">
                Unresolved bucket changes ({diff.unresolvedDeltas.length})
              </h3>
              <div className="diff-list">
                {diff.unresolvedDeltas.map((u) => (
                  <div className="diff-row" key={`${u.reason}|${u.sourceId}`}>
                    <span>
                      {reasonLabel(u.reason)}{' '}
                      <small style={{ marginLeft: 6 }}>({shortAddr(u.sourceId, 8, 6)})</small>
                    </span>
                    <strong className={isNeg(u.deltaStroops) ? 'neg' : 'pos'}>
                      {fmt(u.deltaFormatted)}
                    </strong>
                    <small>
                      {fmt(u.beforeFormatted)} → {fmt(u.afterFormatted)}
                    </small>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function DiffCard({
  label,
  item,
}: {
  label: string;
  item: { beforeFormatted: string; afterFormatted: string; deltaFormatted: string; deltaStroops: string };
}) {
  const zero = isZero(item.deltaStroops);
  const neg = isNeg(item.deltaStroops);
  return (
    <div className="diff-metric">
      <span>{label}</span>
      <strong>{fmt(item.afterFormatted)}</strong>
      <small className={zero ? '' : neg ? 'negative' : 'positive'}>
        {!zero && (neg ? <ArrowDownRight size={13} /> : <ArrowUpRight size={13} />)}{' '}
        {zero ? 'No change' : `${fmt(item.deltaFormatted)} vs previous`}
      </small>
    </div>
  );
}
