import { Check, CheckCircle2, Download, ExternalLink, FileCheck2, LockKeyhole } from 'lucide-react';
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
      <section className="panel">
        <div className="receipt-heading">
          <div className="receipt-stamp">
            <FileCheck2 size={22} />
          </div>
          <div>
            <div className="eyebrow">VERIFIABLE CAPTURE RECORD</div>
            <h2>Reconciliation receipt</h2>
            <p>Snapshot {snapshot.id}</p>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center' }}>
            <button className="button secondary compact" onClick={downloadJson}>
              <Download size={13} /> Export JSON
            </button>
            <span className={`receipt-result ${isReconciled ? 'pass' : 'fail'}`}>
              {isReconciled ? 'RECONCILED' : 'REVIEW REQUIRED'}
            </span>
          </div>
        </div>

        <div className="receipt-grid">
          <Detail label="Asset" value={snapshot.assetCanonical} mono />
          <Detail label="Network" value={snapshot.network} />
          <Detail label="Ledger" value={`#${snapshot.ledger.toLocaleString()}`} mono />
          <Detail label="Capture time" value={formatUtc(snapshot.capturedAt)} />
          <Detail label="Capture mode" value={captureModeLabel(snapshot.captureMode)} />
          <Detail label="Policy version" value={report.captureMetadata?.policyVersion ?? '—'} />
          <Detail
            label="Ledger range"
            value={`${report.captureMetadata?.startLedger ?? '—'} → ${report.captureMetadata?.endLedger ?? '—'}`}
            mono
          />
          <Detail
            label="Ledger drift"
            value={report.captureMetadata?.ledgerDrifted ? 'Detected' : 'None observed'}
          />
          <Detail label="SAC contract ID" value={snapshot.sacContractId ? shortAddr(snapshot.sacContractId, 8, 6) : '—'} mono />
        </div>

        <h3 className="subsection-title">Supply reconciliation (exact base units)</h3>
        <div className="receipt-equation">
          <div>
            <span>Total supply</span>
            <strong>
              {formatNumberString(snapshot.totalSupplyFormatted)} {snapshot.assetCode} ({snapshot.totalSupplyStroops} stroops)
            </strong>
          </div>
          <div>
            <span>Attributed ownership</span>
            <strong>
              {formatNumberString(snapshot.attributedTotalFormatted)} {snapshot.assetCode} ({report.attributedTotalStroops} stroops)
            </strong>
          </div>
          <div>
            <span>Unresolved ownership</span>
            <strong>
              {formatNumberString(snapshot.unresolvedTotalFormatted)} {snapshot.assetCode} ({report.unresolvedTotalStroops} stroops)
            </strong>
          </div>
          <div className="equation-final">
            <span>Discrepancy (total − attributed − unresolved)</span>
            <strong>{formatNumberString(snapshot.discrepancyStroops)} stroops</strong>
          </div>
        </div>

        {snapshot.transactionEvidence && (
          <>
            <h3 className="subsection-title">Attached transaction evidence</h3>
            <div className="causal-note verified">
              <strong>{snapshot.transactionEvidence.description}</strong>
              <div style={{ marginTop: 6 }}>
                <a
                  className="tx-link"
                  href={stellarExpertUrl(snapshot.network, 'tx', snapshot.transactionEvidence.txHash)!}
                  target="_blank"
                  rel="noreferrer"
                >
                  {snapshot.transactionEvidence.txHash} (ledger #{snapshot.transactionEvidence.ledger}){' '}
                  <ExternalLink size={11} />
                </a>
              </div>
            </div>
          </>
        )}

        <h3 className="subsection-title">Data quality & rejected records</h3>
        {rejected.length === 0 ? (
          <div className="no-warnings">
            <CheckCircle2 size={16} /> 0 duplicate, negative, or malformed records detected.
          </div>
        ) : (
          <ul className="warning-list">
            {rejected.map((r, i) => (
              <li key={`${r.id}-${i}`}>
                [{r.kind.toUpperCase()}] {r.id} ({r.adapterName}): {r.amountStroops} stroops — {r.reason}
              </li>
            ))}
          </ul>
        )}

        <h3 className="subsection-title">Warnings & capture consistency notes</h3>
        {report.warnings.length ? (
          <ul className="warning-list">
            {report.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        ) : (
          <div className="no-warnings">
            <CheckCircle2 size={16} /> No adapter warnings were recorded.
          </div>
        )}

        <h3 className="subsection-title">Adapter coverage</h3>
        <div className="coverage-list">
          {coverage.map((c) => (
            <div className="coverage-row" key={c.adapterName}>
              <div className={`coverage-icon ${c.status}`}>
                <Check size={14} />
              </div>
              <div className="coverage-main">
                <strong>{c.adapterName}</strong>
                <span>
                  {c.attributedCount} attributed · {c.unresolvedCount} unresolved ·{' '}
                  {c.truncated ? 'truncated' : 'complete scan'}
                </span>
                {c.warnings.map((w, i) => (
                  <small key={i}>{w}</small>
                ))}
              </div>
              <span className={`coverage-status ${c.status}`}>{c.status}</span>
            </div>
          ))}
        </div>

        <h3 className="subsection-title">Data sources</h3>
        <ul style={{ margin: 0, paddingLeft: 20, fontSize: 10, color: '#8ba0b8', lineHeight: 1.8 }}>
          {(report.captureMetadata?.dataSources ?? []).map((src) => (
            <li className="mono" key={src}>
              {src}
            </li>
          ))}
        </ul>

        <div className="receipt-foot">
          <LockKeyhole size={14} />
          <span>
            {report.captureMetadata?.policySummary ??
              'Economic ownership attribution under explicit rules — not a legal ownership determination. A zero discrepancy alone does not prove historical snapshot consistency.'}
          </span>
        </div>
      </section>

      <UnresolvedPanel snapshot={snapshot} onInspectUnresolved={onInspectUnresolved} />
    </>
  );
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="detail-row">
      <span>{label}</span>
      <strong className={mono ? 'mono' : ''}>{value}</strong>
    </div>
  );
}
