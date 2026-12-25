import { CheckCircle2, Clock3, Download, ExternalLink, LockKeyhole } from 'lucide-react';
import type { StoredSnapshot } from '../lib/api';
import {
  captureModeLabel,
  formatNumberString,
  formatUtc,
  shortAddr,
  stellarExpertUrl,
} from '../lib/format';
import { UnresolvedPanel } from './UnresolvedPanel';

export function ReceiptView({
  snapshot,
  onInspectUnresolved,
}: {
  snapshot: StoredSnapshot;
  onInspectUnresolved: (reason?: string) => void;
}) {
  const report = snapshot.report;
  const isReconciled = Boolean(snapshot.reconciled && snapshot.discrepancyStroops === '0');
  const isExact = snapshot.captureMode === 'exact_ledger_snapshot';
  const coverage = report.adapterCoverage ?? [];
  const rejected = report.rejectedEntries ?? [];

  const downloadJson = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${snapshot.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="obs-eyebrow">Verifiable Capture Record · {snapshot.assetCode}</div>
          <h1>Reconciliation receipt</h1>
          <p className="mono" style={{ fontSize: 11 }}>
            {snapshot.id}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button type="button" className="btn" onClick={downloadJson}>
            <Download size={13} /> Export JSON
          </button>
          <span className={`status-mark ${isReconciled ? 'mint' : 'crimson'}`}>
            {isReconciled ? 'Reconciled' : 'Review Required'}
          </span>
        </div>
      </div>

      <article className="receipt-sheet">
        <div className="receipt-top">
          <div>
            <div className="obs-eyebrow" style={{ marginBottom: 6 }}>
              Supply Conservation Equation
            </div>
            <div className="serif" style={{ fontSize: 28 }}>
              total supply = attributed + unresolved
            </div>
          </div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
            Ledger #{snapshot.ledger.toLocaleString()} · {formatUtc(snapshot.capturedAt)}
          </div>
        </div>

        <div className="receipt-eq-grid">
          <div className="receipt-eq-cell">
            <span>Total Supply</span>
            <strong>{formatNumberString(snapshot.totalSupplyFormatted)}</strong>
            <small>{snapshot.totalSupplyStroops} stroops</small>
          </div>
          <div className="receipt-eq-cell">
            <span>Attributed Ownership</span>
            <strong style={{ color: 'var(--mint)' }}>
              {formatNumberString(snapshot.attributedTotalFormatted)}
            </strong>
            <small>{report.attributedTotalStroops} stroops</small>
          </div>
          <div className="receipt-eq-cell">
            <span>Unresolved Balance</span>
            <strong style={{ color: 'var(--amber)' }}>
              {formatNumberString(snapshot.unresolvedTotalFormatted)}
            </strong>
            <small>{report.unresolvedTotalStroops} stroops</small>
          </div>
          <div className="receipt-eq-cell">
            <span>Discrepancy</span>
            <strong
              style={{
                color: snapshot.discrepancyStroops === '0' ? 'var(--mint)' : 'var(--crimson)',
              }}
            >
              {formatNumberString(snapshot.discrepancyStroops)}
            </strong>
            <small>stroops (exact)</small>
          </div>
        </div>

        {!isExact && (
          <div className="caveat-line" style={{ marginTop: 22 }}>
            <Clock3 size={15} />
            <span>
              <strong>{captureModeLabel(snapshot.captureMode)}:</strong>{' '}
              {report.captureMetadata?.captureModeReason ??
                'A zero discrepancy alone does not guarantee a single frozen historical ledger snapshot.'}
            </span>
          </div>
        )}

        <div className="receipt-meta-grid" style={{ marginTop: 22 }}>
          <div className="kv-row">
            <span>Asset</span>
            <strong className="mono">{snapshot.assetCanonical}</strong>
          </div>
          <div className="kv-row">
            <span>Network</span>
            <strong>{snapshot.network}</strong>
          </div>
          <div className="kv-row">
            <span>Capture Mode</span>
            <strong>{captureModeLabel(snapshot.captureMode)}</strong>
          </div>
          <div className="kv-row">
            <span>Policy Version</span>
            <strong className="mono">{report.captureMetadata?.policyVersion ?? '—'}</strong>
          </div>
          <div className="kv-row">
            <span>Ledger Range</span>
            <strong className="mono">
              {report.captureMetadata?.startLedger ?? '—'} → {report.captureMetadata?.endLedger ?? '—'}
            </strong>
          </div>
          <div className="kv-row">
            <span>Ledger Drift</span>
            <strong>{report.captureMetadata?.ledgerDrifted ? 'Detected' : 'None observed'}</strong>
          </div>
          <div className="kv-row">
            <span>SAC Contract</span>
            <strong className="mono">
              {snapshot.sacContractId ? shortAddr(snapshot.sacContractId, 8, 6) : '—'}
            </strong>
          </div>
          <div className="kv-row">
            <span>Attributed Records</span>
            <strong className="mono">{snapshot.holderCount}</strong>
          </div>
          <div className="kv-row">
            <span>Unresolved Records</span>
            <strong className="mono">{snapshot.unresolvedCount}</strong>
          </div>
        </div>

        {snapshot.transactionEvidence && (
          <div style={{ marginTop: 28 }}>
            <div className="obs-eyebrow" style={{ marginBottom: 8 }}>
              Attached Transaction Evidence
            </div>
            <div className="caveat-line mint">
              <span>
                <strong>{snapshot.transactionEvidence.description}</strong>
                <span style={{ display: 'block', marginTop: 5 }}>
                  <a
                    className="explorer-link"
                    href={stellarExpertUrl(
                      snapshot.network,
                      'tx',
                      snapshot.transactionEvidence.txHash
                    )!}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {snapshot.transactionEvidence.txHash} (ledger #
                    {snapshot.transactionEvidence.ledger}) <ExternalLink size={11} />
                  </a>
                </span>
              </span>
            </div>
          </div>
        )}

        <section className="surface-block" style={{ marginTop: 28 }}>
          <div className="block-head">
            <h3>Adapter coverage</h3>
          </div>
          <div className="table-scroll">
            <table className="obs-table">
              <thead>
                <tr>
                  <th>Adapter</th>
                  <th>Status</th>
                  <th className="num-col">Attributed</th>
                  <th className="num-col">Unresolved</th>
                  <th>Scan</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {coverage.map((c) => (
                  <tr key={c.adapterName}>
                    <td className="mono">{c.adapterName}</td>
                    <td>
                      <span
                        className={`status-mark ${c.status === 'ok' ? 'mint' : 'amber'}`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="num-col">{c.attributedCount}</td>
                    <td className="num-col">{c.unresolvedCount}</td>
                    <td>{c.truncated ? 'Truncated' : 'Complete'}</td>
                    <td style={{ color: 'var(--muted)', maxWidth: 320, whiteSpace: 'normal' }}>
                      {c.warnings[0] ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="surface-block">
          <div className="block-head">
            <h3>Data quality & warnings</h3>
          </div>
          {rejected.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--mint)' }}>
              <CheckCircle2 size={14} /> 0 duplicate, negative, or malformed records rejected.
            </div>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--amber)', fontSize: 12, lineHeight: 1.7 }}>
              {rejected.map((r, i) => (
                <li key={`${r.id}-${i}`} className="mono">
                  [{r.kind.toUpperCase()}] {r.id} ({r.adapterName}): {r.amountStroops} stroops — {r.reason}
                </li>
              ))}
            </ul>
          )}

          {report.warnings.length > 0 && (
            <ul style={{ margin: '12px 0 0', paddingLeft: 18, color: 'var(--muted)', fontSize: 12, lineHeight: 1.7 }}>
              {report.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </section>

        <section className="surface-block">
          <div className="block-head">
            <h3>Data sources</h3>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--muted)', fontSize: 11, lineHeight: 1.8 }}>
            {(report.captureMetadata?.dataSources ?? []).map((src) => (
              <li className="mono" key={src}>
                {src}
              </li>
            ))}
          </ul>
        </section>

        <div
          style={{
            marginTop: 20,
            paddingTop: 18,
            borderTop: '1px solid var(--rule)',
            display: 'flex',
            gap: 10,
            alignItems: 'flex-start',
            fontSize: 11,
            color: 'var(--faint)',
            lineHeight: 1.6,
          }}
        >
          <LockKeyhole size={13} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            {report.captureMetadata?.policySummary ??
              'Economic ownership attribution under explicit rules — not a legal ownership determination. A zero discrepancy alone does not prove historical snapshot consistency.'}
          </span>
        </div>
      </article>

      <UnresolvedPanel snapshot={snapshot} onInspectUnresolved={onInspectUnresolved} />
    </>
  );
}
