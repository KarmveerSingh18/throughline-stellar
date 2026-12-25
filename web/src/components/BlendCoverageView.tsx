import { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { formatNumberString, shortAddr, stellarExpertUrl } from '../lib/format';

interface BlendReport {
  status: 'ok' | 'partial';
  poolId: string;
  reserveAssetId: string;
  reserveLabel: string;
  latestLedger: number;
  bSupply: string;
  bRate: string;
  poolTotalSupplyFormatted: string;
  poolTotalLiabilitiesFormatted: string;
  poolSacBalanceFormatted: string;
  poolSacBalanceLedger: number;
  backstopCreditFormatted: string;
  attributedFormatted: string;
  attributedPercent: string;
  unresolvedFormatted: string;
  unresolvedPercent: string;
  reconciledToPoolSupply: boolean;
  retentionWindow: number;
  oldestLedger: number;
  scannedFromLedger: number;
  eventsScanned: number;
  truncated: boolean;
  suppliersDiscovered: number;
  nestedContractSupplierCount: number;
  positions: Array<{
    userId: string;
    addressType: 'contract' | 'wallet';
    supplyBTokens: string;
    collateralBTokens: string;
    totalUnderlyingFormatted: string;
    percentOfPool: string;
  }>;
  warnings: string[];
  fetchedAt: string;
}

export function BlendCoverageView() {
  const [data, setData] = useState<BlendReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getBlendTracked();
      setData(res as unknown as BlendReport);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load Blend coverage report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="obs-eyebrow">Experimental Coverage · Blend TestnetV2</div>
          <h1>Blend pool coverage</h1>
          <p>
            Explicitly bounded Soroban RPC event scan on the public Blend TestnetV2 pool. This view never claims complete supplier enumeration.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={13} className={loading ? 'spin' : ''} /> Refresh scan
        </button>
      </div>

      {error && (
        <div className="strip-alert error" role="alert">
          <AlertTriangle size={15} />
          <span>{error}</span>
        </div>
      )}

      {loading && !data && (
        <div style={{ padding: '48px 0', color: 'var(--muted)', fontSize: 13 }}>
          <LoaderCircle
            size={16}
            className="spin"
            style={{ verticalAlign: 'middle', marginRight: 8 }}
          />
          Scanning live Blend TestnetV2 pool and Soroban RPC events…
        </div>
      )}

      {data && (
        <>
          <div className="caveat-line">
            <AlertTriangle size={15} />
            <span>
              <strong>Partial RPC coverage only:</strong> Soroban RPC retains{' '}
              <span className="mono">{data.retentionWindow.toLocaleString()}</span> ledgers (~7 days).
              Scanning <span className="mono">{data.eventsScanned}</span> events across{' '}
              <span className="mono">
                #{data.scannedFromLedger.toLocaleString()} → #{data.latestLedger.toLocaleString()}
              </span>{' '}
              discovered <strong>{data.attributedPercent}%</strong> of pool supply; the remaining{' '}
              <strong>{data.unresolvedPercent}%</strong> stays explicitly unresolved.
              {data.truncated && (
                <>
                  {' '}
                  <strong>Scan was truncated.</strong>
                </>
              )}
              {data.nestedContractSupplierCount > 0 && (
                <>
                  {' '}
                  <strong>{data.nestedContractSupplierCount}</strong> discovered supplier(s) are{' '}
                  <span className="mono">C…</span> smart contracts representing nested ownership.
                </>
              )}
            </span>
          </div>

          <div style={{ marginTop: 28 }}>
            <div className="obs-eyebrow" style={{ marginBottom: 4 }}>
              Discovered vs Unresolved Pool Supply
            </div>
            <div className="blend-bar" role="img" aria-label="Blend discovered versus unresolved supply">
              <div
                className="blend-bar-found"
                style={{ width: `${Math.max(Number(data.attributedPercent), 0.5)}%` }}
                title={`RPC-discovered: ${data.attributedPercent}%`}
              />
              <div
                className="blend-bar-gap"
                style={{ width: `${Math.max(Number(data.unresolvedPercent), 0.5)}%` }}
                title={`Unindexed / unresolved: ${data.unresolvedPercent}%`}
              />
            </div>
            <div className="dist-axis">
              <span style={{ color: 'var(--cat-blend)' }}>
                Discovered {data.attributedPercent}% ({formatNumberString(data.attributedFormatted)} USDC)
              </span>
              <span style={{ color: 'var(--amber)' }}>
                Unresolved {data.unresolvedPercent}% ({formatNumberString(data.unresolvedFormatted)} USDC)
              </span>
            </div>
          </div>

          <div className="stat-strip-4">
            <div>
              <span>Pool Total Supply</span>
              <strong>{formatNumberString(data.poolTotalSupplyFormatted)}</strong>
              <small>USDC · Ledger #{data.latestLedger.toLocaleString()}</small>
            </div>
            <div>
              <span>RPC-Discovered</span>
              <strong style={{ color: 'var(--cat-blend)' }}>
                {formatNumberString(data.attributedFormatted)}
              </strong>
              <small>{data.attributedPercent}% of pool supply</small>
            </div>
            <div>
              <span>Unindexed / Unresolved</span>
              <strong style={{ color: 'var(--amber)' }}>
                {formatNumberString(data.unresolvedFormatted)}
              </strong>
              <small>{data.unresolvedPercent}% outside scan window</small>
            </div>
            <div>
              <span>SAC Cash Balance</span>
              <strong>{formatNumberString(data.poolSacBalanceFormatted)}</strong>
              <small>Ledger #{data.poolSacBalanceLedger.toLocaleString()}</small>
            </div>
          </div>

          <div className="two-col-even">
            <section className="surface-block" style={{ borderTop: 0, paddingTop: 0 }}>
              <div className="block-head">
                <h2>Pool parameters & RPC window</h2>
              </div>
              <div className="kv-row">
                <span>Pool contract</span>
                <strong className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {shortAddr(data.poolId, 8, 6)}
                  <a
                    className="explorer-link"
                    href={stellarExpertUrl('testnet', 'contract', data.poolId)!}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink size={11} />
                  </a>
                </strong>
              </div>
              <div className="kv-row">
                <span>Reserve asset</span>
                <strong className="mono">{shortAddr(data.reserveAssetId, 8, 6)}</strong>
              </div>
              <div className="kv-row">
                <span>Total liabilities</span>
                <strong className="mono">
                  {formatNumberString(data.poolTotalLiabilitiesFormatted)} USDC
                </strong>
              </div>
              <div className="kv-row">
                <span>Backstop credit</span>
                <strong className="mono">
                  {formatNumberString(data.backstopCreditFormatted)} USDC
                </strong>
              </div>
              <div className="kv-row">
                <span>Scanned window</span>
                <strong className="mono">
                  #{data.scannedFromLedger.toLocaleString()} → #{data.latestLedger.toLocaleString()}
                </strong>
              </div>
              <div className="kv-row">
                <span>Event scan truncated</span>
                <strong style={{ color: data.truncated ? 'var(--amber)' : 'var(--ink)' }}>
                  {data.truncated ? 'Yes' : 'No'}
                </strong>
              </div>
              <div className="kv-row">
                <span>Pool conservation check</span>
                <strong style={{ color: data.reconciledToPoolSupply ? 'var(--mint)' : 'var(--crimson)' }}>
                  {data.reconciledToPoolSupply ? 'Passed' : 'Failed'}
                </strong>
              </div>
            </section>

            <section className="surface-block" style={{ borderTop: 0, paddingTop: 0 }}>
              <div className="block-head">
                <h2>Discovered suppliers ({data.positions.length})</h2>
                <p>Nested C-contracts are highlighted as unresolved further down the stack</p>
              </div>
              <div className="table-scroll">
                <table className="obs-table">
                  <thead>
                    <tr>
                      <th>Address</th>
                      <th>Type</th>
                      <th className="num-col">Underlying</th>
                      <th className="num-col">% Pool</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.positions.map((p) => (
                      <tr key={p.userId}>
                        <td className="mono">{shortAddr(p.userId, 9, 6)}</td>
                        <td>
                          <span
                            className={`status-mark ${
                              p.addressType === 'contract' ? 'amber' : 'mint'
                            }`}
                          >
                            {p.addressType === 'contract' ? 'C-contract (nested)' : 'G-wallet'}
                          </span>
                        </td>
                        <td className="num-col">
                          {formatNumberString(p.totalUnderlyingFormatted)}
                        </td>
                        <td className="num-col">{p.percentOfPool}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </>
  );
}
