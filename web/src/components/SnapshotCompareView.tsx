import { useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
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
    <>
      <div className="page-head">
        <div>
          <div className="obs-eyebrow">Ledger Investigation · {assetCode}</div>
          <h1>Snapshot comparison</h1>
          <p>
            Exact integer deltas across total supply, category allocations, individual holders, LP shares, and unresolved balances.
          </p>
        </div>
      </div>

      <div className="timeline-controls">
        <label>
          FROM SNAPSHOT
          <select
            className="obs-select"
            value={fromId}
            onChange={(e) => onFromChange(e.target.value)}
          >
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.ledger.toLocaleString()} · {dateShort(s.capturedAt)} ({captureModeLabel(s.captureMode)})
              </option>
            ))}
          </select>
        </label>
        <div style={{ paddingBottom: 8, color: 'var(--faint)' }}>
          <ArrowRight size={16} />
        </div>
        <label>
          TO SNAPSHOT
          <select
            className="obs-select"
            value={toId}
            onChange={(e) => onToChange(e.target.value)}
          >
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.ledger.toLocaleString()} · {dateShort(s.capturedAt)} ({captureModeLabel(s.captureMode)})
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn btn-primary"
          onClick={onCompare}
          disabled={busy || !fromId || !toId}
        >
          {busy ? <LoaderCircle size={13} className="spin" /> : null}
          Compare
        </button>
      </div>

      {isViewingDemoAsset && demoInfo?.transfersEnabled && (
        <div className="demo-transfer-strip">
          <div style={{ flex: '1 1 240px', fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
            <strong style={{ color: 'var(--ink)', display: 'block', marginBottom: 2 }}>
              Controlled Testnet Transfer ({assetCode})
            </strong>
            Executes a real Stellar Testnet payment, attaches the transaction hash, and recaptures a fresh snapshot.
          </div>
          <label>
            ROUTE
            <select
              className="obs-select"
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
              className="obs-input"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="10.0000000"
              style={{ width: 132 }}
            />
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void onDemoTransfer(direction, amount)}
          >
            {busy ? <LoaderCircle size={13} className="spin" /> : <Send size={13} />}
            Send & re-capture
          </button>
        </div>
      )}

      {captureModeChanged && (
        <div className="caveat-line" style={{ marginTop: 18 }}>
          <Clock3 size={15} />
          <span>
            <strong>
              Capture mode changed ({captureModeLabel(fromSnap!.captureMode)} →{' '}
              {captureModeLabel(toSnap!.captureMode)}):
            </strong>{' '}
            Some deltas may reflect adapter coverage or truncation differences rather than on-chain transfers.
          </span>
        </div>
      )}

      {diff && (
        <>
          <div className="diff-trio">
            <DiffStat label="TOTAL SUPPLY" item={diff.totalSupply} />
            <DiffStat label="ATTRIBUTED OWNERSHIP" item={diff.attributedTotal} />
            <DiffStat label="UNRESOLVED BALANCE" item={diff.unresolvedTotal} />
          </div>

          <div
            className={`caveat-line ${diff.transactionEvidence ? 'mint' : ''}`}
            style={{ marginBottom: 8 }}
          >
            <span>
              <strong>
                {diff.transactionEvidence ? 'Transaction Evidence:' : 'Inferred Snapshot Delta:'}
              </strong>{' '}
              {diff.causalNote}
              {diff.transactionEvidence && (
                <span style={{ display: 'block', marginTop: 6 }}>
                  <a
                    className="explorer-link"
                    href={stellarExpertUrl(network, 'tx', diff.transactionEvidence.txHash)!}
                    target="_blank"
                    rel="noreferrer"
                  >
                    tx {shortAddr(diff.transactionEvidence.txHash, 12, 8)} on Stellar Expert{' '}
                    <ExternalLink size={11} />
                  </a>
                </span>
              )}
            </span>
          </div>

          <section className="surface-block">
            <div className="block-head">
              <div>
                <h2>Category movement</h2>
                <p>Net change across each disjoint ownership bucket</p>
              </div>
            </div>
            <div>
              {Object.entries(diff.categories).map(([key, item]) => (
                <div className="delta-row" key={key}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                    <span className={`swatch ${key}`} style={{ marginTop: 0 }} />
                    {categoryLabel(key)}
                  </span>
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
          </section>

          <section className="surface-block">
            <div className="block-head">
              <div>
                <h2>Individual holder changes ({diff.holderDeltas.length})</h2>
                <p>Attributed accounts whose balance changed between ledgers</p>
              </div>
            </div>
            {diff.holderDeltas.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontSize: 12 }}>
                No attributed holder balance changed between these two snapshots.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="obs-table">
                  <thead>
                    <tr>
                      <th>Owner</th>
                      <th>Category</th>
                      <th>Change</th>
                      <th className="num-col">Before</th>
                      <th className="num-col">After</th>
                      <th className="num-col">Delta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diff.holderDeltas.map((h) => (
                      <tr key={`${h.owner}|${h.category}|${h.sourceId}`}>
                        <td>
                          <strong className="mono">{shortAddr(h.owner, 10, 8)}</strong>
                          <small className="mono">{shortAddr(h.sourceId, 8, 6)}</small>
                        </td>
                        <td>{categoryLabel(h.category)}</td>
                        <td>
                          <span className="status-mark">{h.changeType}</span>
                        </td>
                        <td className="num-col">{fmt(h.beforeFormatted)}</td>
                        <td className="num-col">{fmt(h.afterFormatted)}</td>
                        <td
                          className="num-col"
                          style={{
                            color: isNeg(h.deltaStroops) ? 'var(--amber)' : 'var(--mint)',
                            fontWeight: 500,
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
          </section>

          {diff.liquidityPoolDeltas.length > 0 && (
            <section className="surface-block">
              <div className="block-head">
                <div>
                  <h2>Liquidity pool exposure changes ({diff.liquidityPoolDeltas.length})</h2>
                </div>
              </div>
              {diff.liquidityPoolDeltas.map((lp) => (
                <div className="delta-row" key={`${lp.owner}|${lp.sourceId}`}>
                  <span>
                    <strong className="mono">{shortAddr(lp.owner, 8, 6)}</strong> in pool{' '}
                    <span className="mono" style={{ color: 'var(--muted)' }}>
                      {shortAddr(lp.sourceId, 8, 6)}
                    </span>
                  </span>
                  <strong className={isNeg(lp.deltaStroops) ? 'neg' : 'pos'}>
                    {fmt(lp.deltaFormatted)}
                  </strong>
                  <small>
                    {fmt(lp.beforeFormatted)} → {fmt(lp.afterFormatted)}
                  </small>
                </div>
              ))}
            </section>
          )}

          {diff.unresolvedDeltas.length > 0 && (
            <section className="surface-block">
              <div className="block-head">
                <div>
                  <h2>Unresolved bucket changes ({diff.unresolvedDeltas.length})</h2>
                </div>
              </div>
              {diff.unresolvedDeltas.map((u) => (
                <div className="delta-row" key={`${u.reason}|${u.sourceId}`}>
                  <span>
                    {reasonLabel(u.reason)}{' '}
                    <small className="mono" style={{ color: 'var(--faint)', marginLeft: 6 }}>
                      {shortAddr(u.sourceId, 8, 6)}
                    </small>
                  </span>
                  <strong className={isNeg(u.deltaStroops) ? 'neg' : 'pos'}>
                    {fmt(u.deltaFormatted)}
                  </strong>
                  <small>
                    {fmt(u.beforeFormatted)} → {fmt(u.afterFormatted)}
                  </small>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </>
  );
}

function DiffStat({
  label,
  item,
}: {
  label: string;
  item: {
    beforeFormatted: string;
    afterFormatted: string;
    deltaFormatted: string;
    deltaStroops: string;
  };
}) {
  const zero = isZero(item.deltaStroops);
  const neg = isNeg(item.deltaStroops);
  return (
    <div className="diff-trio-item">
      <span>{label}</span>
      <strong>{fmt(item.afterFormatted)}</strong>
      <div className={`diff-delta ${zero ? '' : neg ? 'neg' : 'pos'}`}>
        {!zero && (neg ? <ArrowDownRight size={13} /> : <ArrowUpRight size={13} />)}
        {zero ? 'No change' : `${fmt(item.deltaFormatted)} vs previous`}
      </div>
    </div>
  );
}
