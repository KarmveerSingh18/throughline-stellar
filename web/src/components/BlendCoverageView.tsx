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

  if (loading && !data) {
    return (
      <section className="panel">
        <div className="table-empty">
          <LoaderCircle size={18} className="spin" style={{ verticalAlign: 'middle', marginRight: 8 }} />
          Scanning live Blend TestnetV2 pool & Soroban RPC events…
        </div>
      </section>
    );
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h3>Tracked Blend V2 coverage (experimental)</h3>
          <p>
            Explicitly bounded Soroban RPC event scan on the public Blend TestnetV2 pool — never claims full supplier enumeration
          </p>
        </div>
        <button className="button secondary compact" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </div>

      {error && (
        <div className="alert error">
          <AlertTriangle size={15} />
          <span>{error}</span>
        </div>
      )}

      {data && (
        <>
          <div className="capture-warning">
            <AlertTriangle size={15} />
            <span>
              <strong>Partial RPC coverage only:</strong> Soroban RPC retains{' '}
              <span className="mono">{data.retentionWindow.toLocaleString()}</span> ledgers (~7 days).
              Scanning {data.eventsScanned} recent events discovered{' '}
              <strong>{data.attributedPercent}%</strong> of pool supply; the remaining{' '}
              <strong>{data.unresolvedPercent}%</strong> stays explicitly unresolved.{' '}
              {data.nestedContractSupplierCount > 0 && (
                <>
                  Additionally, <strong>{data.nestedContractSupplierCount}</strong> active discovered supplier(s) are themselves <span className="mono">C...</span> smart contracts (nested ownership).
                </>
              )}
            </span>
          </div>

          <div className="metric-grid" style={{ marginTop: 12 }}>
            <div className="metric-card">
              <div className="metric-top"><span>POOL TOTAL SUPPLY</span></div>
              <div className="metric-value">{formatNumberString(data.poolTotalSupplyFormatted)}<small>USDC</small></div>
              <div className="metric-note">Ledger #{data.latestLedger.toLocaleString()}</div>
            </div>
            <div className="metric-card">
              <div className="metric-top"><span>RPC-DISCOVERED SUPPLIERS</span></div>
              <div className="metric-value">{formatNumberString(data.attributedFormatted)}<small>USDC</small></div>
              <div className="metric-note">{data.attributedPercent}% of pool supply</div>
            </div>
            <div className="metric-card">
              <div className="metric-top"><span>UNINDEXED / UNRESOLVED</span></div>
              <div className="metric-value">{formatNumberString(data.unresolvedFormatted)}<small>USDC</small></div>
              <div className="metric-note">{data.unresolvedPercent}% outside scan window</div>
            </div>
            <div className="metric-card">
              <div className="metric-top"><span>POOL SAC CASH BALANCE</span></div>
              <div className="metric-value">{formatNumberString(data.poolSacBalanceFormatted)}<small>USDC</small></div>
              <div className="metric-note">ContractData ledger #{data.poolSacBalanceLedger.toLocaleString()}</div>
            </div>
          </div>

          <div className="two-col" style={{ marginTop: 12 }}>
            <div className="panel" style={{ marginBottom: 0 }}>
              <h3 className="subsection-title" style={{ marginTop: 0 }}>Pool parameters & RPC window</h3>
              <div className="detail-row">
                <span>Pool contract</span>
                <strong className="mono">
                  {shortAddr(data.poolId, 8, 6)}{' '}
                  <a
                    className="tx-link"
                    href={stellarExpertUrl('testnet', 'contract', data.poolId)!}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink size={11} />
                  </a>
                </strong>
              </div>
              <div className="detail-row"><span>Reserve asset</span><strong className="mono">{shortAddr(data.reserveAssetId, 8, 6)}</strong></div>
              <div className="detail-row"><span>Total liabilities</span><strong className="mono">{formatNumberString(data.poolTotalLiabilitiesFormatted)} USDC</strong></div>
              <div className="detail-row"><span>Backstop credit</span><strong className="mono">{formatNumberString(data.backstopCreditFormatted)} USDC</strong></div>
              <div className="detail-row"><span>Scanned ledgers</span><strong className="mono">#{data.scannedFromLedger.toLocaleString()} → #{data.latestLedger.toLocaleString()}</strong></div>
              <div className="detail-row"><span>Event scan truncated</span><strong>{data.truncated ? 'Yes' : 'No'}</strong></div>
              <div className="detail-row"><span>Pool conservation check</span><strong>{data.reconciledToPoolSupply ? 'Passed' : 'Failed'}</strong></div>
            </div>

            <div className="panel" style={{ marginBottom: 0 }}>
              <h3 className="subsection-title" style={{ marginTop: 0 }}>
                Active discovered suppliers ({data.positions.length})
              </h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>ADDRESS</th>
                      <th>TYPE</th>
                      <th className="align-right">UNDERLYING</th>
                      <th className="align-right">% POOL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.positions.map((p) => (
                      <tr key={p.userId}>
                        <td className="mono">{shortAddr(p.userId, 9, 6)}</td>
                        <td>
                          <span className={`status-tag ${p.addressType === 'contract' ? 'unresolved' : 'attributed'}`}>
                            {p.addressType === 'contract' ? 'C-contract (nested)' : 'G-wallet'}
                          </span>
                        </td>
                        <td className="align-right mono">{formatNumberString(p.totalUnderlyingFormatted)}</td>
                        <td className="align-right mono">{p.percentOfPool}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
