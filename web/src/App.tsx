import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  Copy,
  Database,
  FileCheck2,
  Home,
  Layers3,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
  Waves,
  X,
} from 'lucide-react';
import { BlendCoverageView } from './components/BlendCoverageView';
import { HolderExplorerView } from './components/HolderExplorerView';
import { ReceiptView } from './components/ReceiptView';
import { SnapshotCompareView } from './components/SnapshotCompareView';
import { UnresolvedPanel } from './components/UnresolvedPanel';
import {
  api,
  type HealthResponse,
  type HoldersPageResponse,
  type SnapshotDiff,
  type SnapshotSummary,
  type StoredSnapshot,
} from './lib/api';
import {
  captureModeLabel,
  categoryLabel,
  formatNumberString,
  shortAddr,
} from './lib/format';

type ViewKey = 'dashboard' | 'overview' | 'holders' | 'compare' | 'receipt' | 'blend';

const fmt = (value?: string) => (value !== undefined ? formatNumberString(value) : '—');
const pctExact = (value?: string) => (value !== undefined ? `${value}%` : '—');
const dateShort = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [recentAssets, setRecentAssets] = useState<SnapshotSummary[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [selected, setSelected] = useState<StoredSnapshot | null>(null);
  const [holders, setHolders] = useState<HoldersPageResponse | null>(null);
  const [diff, setDiff] = useState<SnapshotDiff | null>(null);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [assetInput, setAssetInput] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [category, setCategory] = useState('all');
  const [page, setPage] = useState(1);
  const [activeView, setActiveView] = useState<ViewKey>('overview');
  const [busy, setBusy] = useState(false);
  const [holdersBusy, setHoldersBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((curr) => (curr === key ? '' : curr)), 1400);
  };

  const load = useCallback(async (snapshotId?: string) => {
    setBusy(true);
    setError('');
    try {
      const [h, recentRes, list] = await Promise.all([
        api.health(),
        api.recentAssets(),
        api.listSnapshots(),
      ]);
      setHealth(h);
      setRecentAssets(recentRes.assets);
      setSnapshots(list.snapshots);
      setLastUpdated(new Date());

      const id = snapshotId ?? list.snapshots[0]?.id;
      if (id) {
        const snap = await api.getSnapshot(id);
        setSelected(snap);
        setAssetInput((prev) => prev || snap.assetCanonical);
        const sameAsset = list.snapshots.filter((s) => s.assetCanonical === snap.assetCanonical);
        setFromId((v) => v || sameAsset.at(-1)?.id || id);
        setToId((v) => v || id);
      } else {
        setSelected(null);
        if (h.demo.assetCanonical) {
          setAssetInput((prev) => prev || h.demo.assetCanonical!);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to connect to the Throughline API.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selectSnapshot = async (id: string) => {
    if (!id) return;
    setBusy(true);
    setError('');
    try {
      const snap = await api.getSnapshot(id);
      setSelected(snap);
      setPage(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load snapshot.');
    } finally {
      setBusy(false);
    }
  };

  const loadHolders = useCallback(async () => {
    if (!selected) return;
    setHoldersBusy(true);
    try {
      const res = await api.getHolders(selected.id, {
        search: query,
        status,
        category,
        page,
        pageSize: 15,
      });
      setHolders(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load holders.');
    } finally {
      setHoldersBusy(false);
    }
  }, [selected, query, status, category, page]);

  useEffect(() => {
    if (activeView === 'holders' && selected) {
      void loadHolders();
    }
  }, [activeView, loadHolders, selected]);

  const doCapture = async (targetAsset?: string) => {
    const asset = (targetAsset ?? assetInput ?? health?.demo.assetCanonical ?? '').trim();
    if (!asset) {
      setError('Enter an asset identifier in CODE:ISSUER format.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice(`Capturing current ownership state for ${asset} from Stellar Testnet…`);
    try {
      const snap = await api.captureSnapshot(asset, 'testnet');
      setNotice(`Capture saved: ${snap.id} at ledger #${snap.ledger.toLocaleString()}.`);
      await load(snap.id);
      setActiveView('overview');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Snapshot capture failed.');
      setNotice('');
    } finally {
      setBusy(false);
    }
  };

  const doCompare = useCallback(async (fId?: string, tId?: string) => {
    const f = fId ?? fromId;
    const t = tId ?? toId;
    if (!f || !t) return;
    setBusy(true);
    setError('');
    try {
      setDiff(await api.compareSnapshots(f, t));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Comparison failed.');
    } finally {
      setBusy(false);
    }
  }, [fromId, toId]);

  const handleDemoTransfer = async (
    direction: 'charlie_to_alice' | 'alice_to_charlie' | 'alice_to_bob' | 'bob_to_alice',
    amount: string
  ) => {
    const previousId = selected?.id ?? toId;
    setBusy(true);
    setError('');
    setNotice(`Submitting real Stellar Testnet payment (${direction.replace('_to_', ' → ')} ${amount})…`);
    try {
      const res = await api.executeDemoTransfer(direction, amount);
      setNotice(`Confirmed tx ${res.transaction?.txHash.slice(0, 10)}… and captured ledger #${res.snapshot.ledger}.`);
      await load(res.snapshot.id);
      setFromId(previousId || res.snapshot.id);
      setToId(res.snapshot.id);
      if (previousId) {
        setDiff(await api.compareSnapshots(previousId, res.snapshot.id));
      }
      setActiveView('compare');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Demo transfer failed.');
      setNotice('');
    } finally {
      setBusy(false);
    }
  };

  const inspectUnresolved = (reason?: string) => {
    setStatus('unresolved');
    setCategory('unresolved');
    setQuery(reason ?? '');
    setPage(1);
    setActiveView('holders');
  };

  useEffect(() => {
    if (activeView === 'compare' && !diff && fromId && toId) {
      void doCompare(fromId, toId);
    }
  }, [activeView, diff, fromId, toId, doCompare]);

  const report = selected?.report;
  const coverage = report?.adapterCoverage ?? [];
  const categories = report?.byCategoryFormatted;
  const categoryPct = report?.byCategoryPercent;
  const assetSnapshots = useMemo(
    () =>
      selected ? snapshots.filter((s) => s.assetCanonical === selected.assetCanonical) : snapshots,
    [snapshots, selected]
  );

  const topHolders = useMemo(
    () =>
      [...(report?.attributedEntries ?? [])]
        .sort((a, b) => {
          const diffAmt = BigInt(b.amountStroops) - BigInt(a.amountStroops);
          return diffAmt > 0n ? 1 : diffAmt < 0n ? -1 : 0;
        })
        .slice(0, 5),
    [report]
  );

  const isReconciled = Boolean(selected?.reconciled && selected.discrepancyStroops === '0');
  const navLabels: Record<ViewKey, string> = {
    dashboard: 'Dashboard',
    overview: 'Asset overview',
    holders: 'Holder explorer',
    compare: 'Snapshot comparison',
    receipt: 'Reconciliation receipt',
    blend: 'Blend coverage',
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Waves size={20} />
          </div>
          <div>
            <div className="brand-name">throughline</div>
            <div className="brand-sub">OWNERSHIP INTELLIGENCE</div>
          </div>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <button
          className={`nav-item ${activeView === 'dashboard' ? 'active' : ''}`}
          onClick={() => setActiveView('dashboard')}
        >
          <Home size={16} /> Dashboard
        </button>
        <button
          className={`nav-item ${activeView === 'overview' ? 'active' : ''}`}
          onClick={() => setActiveView('overview')}
        >
          <Layers3 size={16} /> Asset overview
        </button>
        <button
          className={`nav-item ${activeView === 'holders' ? 'active' : ''}`}
          onClick={() => setActiveView('holders')}
        >
          <Wallet size={16} /> Holder explorer
        </button>
        <button
          className={`nav-item ${activeView === 'compare' ? 'active' : ''}`}
          onClick={() => setActiveView('compare')}
        >
          <ArrowUpDown size={16} /> Snapshot comparison
        </button>
        <button
          className={`nav-item ${activeView === 'receipt' ? 'active' : ''}`}
          onClick={() => setActiveView('receipt')}
        >
          <FileCheck2 size={16} /> Reconciliation receipt
        </button>
        <button
          className={`nav-item ${activeView === 'blend' ? 'active' : ''}`}
          onClick={() => setActiveView('blend')}
        >
          <Database size={16} /> Blend coverage
        </button>

        <div className="sidebar-bottom">
          <div className="network-card">
            <div className="network-top">
              <span className={`status-dot ${health ? '' : 'offline'}`} />
              {health ? `${health.network.toUpperCase()} CONNECTED` : 'API UNREACHABLE'}
            </div>
            <div className="network-name">
              {health?.network === 'mainnet' ? 'Stellar Mainnet' : 'Stellar Testnet'}
            </div>
            <div className="network-url">
              {health?.horizonUrl.replace(/^https?:\/\//, '') ?? 'localhost:3001'}
            </div>
          </div>
          <div className="sidebar-foot">
            <span>THROUGHLINE v0.1</span>
            <span className="live-indicator">
              <span /> {health ? 'LIVE' : 'OFFLINE'}
            </span>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="crumb-sep">/</span>
            <strong>{navLabels[activeView]}</strong>
          </div>
          <div className="top-actions">
            <div className={`ledger-pill ${health ? '' : 'offline'}`}>
              <span className={`status-dot ${health ? '' : 'offline'}`} />
              {health ? `Stellar ${health.network === 'mainnet' ? 'Mainnet' : 'Testnet'}` : 'API Offline'}
            </div>
            <button
              className="icon-button"
              title="Refresh data"
              onClick={() => void load(selected?.id)}
              disabled={busy}
            >
              <RefreshCw size={15} className={busy ? 'spin' : ''} />
            </button>
            <div className="avatar">TL</div>
          </div>
        </header>

        <div className="content-wrap">
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                STELLAR ASSET INTELLIGENCE <span className="eyebrow-line" />
              </div>
              <h1>{navLabels[activeView]}</h1>
              <p className="page-description">
                Trace economic ownership under explicit policy. Reconcile every stroop. Surface uncertainty openly.
              </p>
            </div>
            <div className="heading-actions">
              <button
                className="button secondary"
                onClick={() => void load(selected?.id)}
                disabled={busy}
              >
                <RefreshCw size={14} /> Refresh
              </button>
              <button
                className="button primary"
                onClick={() => void doCapture()}
                disabled={busy || !(assetInput.trim() || health?.demo.assetCanonical)}
              >
                {busy ? <LoaderCircle size={14} className="spin" /> : <Activity size={14} />}
                Capture live snapshot
              </button>
            </div>
          </div>

          {error && (
            <div className="alert error">
              <CircleAlert size={16} />
              <span>{error}</span>
              <button onClick={() => setError('')} aria-label="Dismiss error">
                <X size={15} />
              </button>
            </div>
          )}

          {notice && (
            <div className="alert info">
              <CheckCircle2 size={16} />
              <span>{notice}</span>
              <button onClick={() => setNotice('')} aria-label="Dismiss notice">
                <X size={15} />
              </button>
            </div>
          )}

          {activeView === 'dashboard' && (
            <>
              <section className="panel">
                <PanelHeader
                  title="Inspect a Stellar asset"
                  subtitle="Enter a classic asset in CODE:ISSUER format to run a live look-through capture against Horizon"
                />
                <div className="capture-bar">
                  <div className="search-box">
                    <Search size={15} />
                    <input
                      value={assetInput}
                      onChange={(e) => setAssetInput(e.target.value)}
                      placeholder="CODE:G... (e.g., THRL:GARWCI...)"
                      onKeyDown={(e) => e.key === 'Enter' && void doCapture()}
                    />
                  </div>
                  <button
                    className="button primary"
                    onClick={() => void doCapture()}
                    disabled={busy || !assetInput.trim()}
                  >
                    <Activity size={14} /> Capture asset
                  </button>
                  {health?.demo.assetCanonical && (
                    <button
                      className="button secondary"
                      onClick={() => void doCapture(health.demo.assetCanonical!)}
                      disabled={busy}
                    >
                      Capture demo {health.demo.assetCode ?? 'THRL'}
                    </button>
                  )}
                </div>
                <p className="causal-note">
                  <strong>Methodology:</strong> Throughline computes economic ownership attribution — not legal
                  ownership — using exact integer (<span className="mono">bigint</span>) arithmetic. Every balance
                  is classified as attributed or explicitly unresolved with a documented reason so{' '}
                  <span className="mono">totalSupply = attributed + unresolved</span>.
                </p>
              </section>

              <section className="panel">
                <PanelHeader
                  title="Recently inspected assets"
                  subtitle="Latest stored capture for each Stellar asset"
                />
                {recentAssets.length === 0 ? (
                  <div className="table-empty">
                    No captures stored yet. Run <span className="mono">npm run demo:seed</span> or capture an asset above.
                  </div>
                ) : (
                  <div className="recent-grid">
                    {recentAssets.map((item) => (
                      <button
                        key={item.id}
                        className="recent-card"
                        onClick={() => {
                          void selectSnapshot(item.id);
                          setActiveView('overview');
                        }}
                      >
                        <div className="recent-card-top">
                          <strong>{item.assetCode}</strong>
                          <span className={`status-tag ${item.reconciled ? 'attributed' : 'unresolved'}`}>
                            {item.reconciled ? 'RECONCILED' : 'FAILED'}
                          </span>
                        </div>
                        <div className="mono" style={{ fontSize: 10, color: '#7c90a6' }}>
                          {shortAddr(item.assetIssuer, 10, 8)}
                        </div>
                        <div className="recent-card-meta">
                          <div>
                            TOTAL SUPPLY
                            <strong>{fmt(item.totalSupplyFormatted)}</strong>
                          </div>
                          <div>
                            ATTRIBUTED
                            <strong>{pctExact(item.attributedPercent)}</strong>
                          </div>
                          <div>
                            UNRESOLVED
                            <strong>{pctExact(item.unresolvedPercent)}</strong>
                          </div>
                          <div>
                            LEDGER
                            <strong>#{item.ledger.toLocaleString()}</strong>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}

          {activeView === 'blend' && <BlendCoverageView />}

          {!selected && !busy && activeView !== 'dashboard' && activeView !== 'blend' && (
            <div className="empty-state">
              <Database size={30} />
              <h2>No snapshots yet</h2>
              <p>
                Ensure the API is running (<span className="mono">npm run api:dev</span>) and capture a Stellar
                testnet asset snapshot to begin inspecting ownership.
              </p>
              <button className="button primary" onClick={() => setActiveView('dashboard')}>
                Inspect an asset
              </button>
            </div>
          )}

          {selected && activeView !== 'dashboard' && activeView !== 'blend' && (
            <>
              <section className="asset-strip">
                <div className="asset-identity">
                  <div className="asset-icon">{selected.assetCode.slice(0, 1)}</div>
                  <div>
                    <div className="asset-name-row">
                      <h2>{selected.assetCode}</h2>
                      <span className="tag testnet">{selected.network.toUpperCase()}</span>
                      <span className="tag neutral">{selected.holderCount} ATTRIBUTED</span>
                      {selected.unresolvedCount > 0 && (
                        <span className="tag amber">{selected.unresolvedCount} UNRESOLVED</span>
                      )}
                    </div>
                    <div className="asset-issuer">
                      Issuer <span className="mono">{shortAddr(selected.assetIssuer, 10, 8)}</span>
                      <button
                        className="copy-link"
                        onClick={() => copyText('issuer', selected.assetIssuer)}
                        title="Copy issuer address"
                      >
                        {copiedKey === 'issuer' ? <Check size={12} /> : <Copy size={12} />}
                      </button>
                      {selected.sacContractId && (
                        <>
                          <span style={{ color: '#3b4e63' }}>·</span>
                          SAC <span className="mono">{shortAddr(selected.sacContractId, 6, 5)}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="asset-meta">
                  <div>
                    <span>SNAPSHOT</span>
                    <select
                      className="snapshot-select"
                      value={selected.id}
                      onChange={(e) => void selectSnapshot(e.target.value)}
                    >
                      {assetSnapshots.map((s) => (
                        <option key={s.id} value={s.id}>
                          #{s.ledger.toLocaleString()} · {dateShort(s.capturedAt)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <span>CAPTURED</span>
                    <strong>{dateShort(selected.capturedAt)}</strong>
                  </div>
                  <div>
                    <span>CAPTURE MODE</span>
                    <strong className="mode-text">{captureModeLabel(selected.captureMode)}</strong>
                  </div>
                </div>
              </section>

              <div className={`reconcile-banner ${isReconciled ? 'good' : 'bad'}`}>
                <div className="reconcile-icon">
                  {isReconciled ? <ShieldCheck size={19} /> : <CircleAlert size={19} />}
                </div>
                <div className="reconcile-copy">
                  <strong>
                    {isReconciled ? 'Supply reconciliation passed' : 'Reconciliation needs attention'}
                  </strong>
                  <span>
                    {isReconciled
                      ? 'Attributed and unresolved balances sum exactly to total supply.'
                      : 'Reported buckets do not reconcile cleanly to total supply.'}
                  </span>
                </div>
                <div className="reconcile-equation">
                  <span>{fmt(selected.totalSupplyFormatted)}</span>
                  <b>=</b>
                  <span>{fmt(selected.attributedTotalFormatted)}</span>
                  <b>+</b>
                  <span>{fmt(selected.unresolvedTotalFormatted)}</span>
                </div>
                <div className="reconcile-discrepancy">
                  <span>DISCREPANCY</span>
                  <strong>
                    {fmt(selected.discrepancyStroops)} <small>stroops</small>
                  </strong>
                </div>
              </div>

              {selected.captureMode !== 'exact_ledger_snapshot' && (
                <div className="capture-warning">
                  <Clock3 size={15} />
                  <span>
                    <strong>{captureModeLabel(selected.captureMode)}:</strong>{' '}
                    {report?.captureMetadata?.captureModeReason ??
                      'A zero discrepancy alone does not guarantee a consistent historical ledger snapshot.'}
                  </span>
                </div>
              )}

              {activeView === 'overview' && (
                <>
                  <div className="metric-grid">
                    <Metric
                      label="TOTAL SUPPLY"
                      value={fmt(selected.totalSupplyFormatted)}
                      suffix={selected.assetCode}
                      icon={<Database size={16} />}
                      note={`${selected.totalSupplyStroops} stroops`}
                    />
                    <Metric
                      label="ATTRIBUTED OWNERSHIP"
                      value={fmt(selected.attributedTotalFormatted)}
                      suffix={selected.assetCode}
                      icon={<Wallet size={16} />}
                      note={`${pctExact(selected.attributedPercent)} of total supply`}
                    />
                    <Metric
                      label="UNRESOLVED BALANCE"
                      value={fmt(selected.unresolvedTotalFormatted)}
                      suffix={selected.assetCode}
                      icon={<CircleAlert size={16} />}
                      note={`${pctExact(selected.unresolvedPercent)} explicitly unresolved`}
                      accent="amber"
                    />
                    <Metric
                      label="RECORDS"
                      value={String(selected.holderCount + selected.unresolvedCount)}
                      suffix="entries"
                      icon={<Layers3 size={16} />}
                      note={`${selected.holderCount} attributed · ${selected.unresolvedCount} unresolved`}
                    />
                  </div>

                  <div className="two-col">
                    <section className="panel">
                      <PanelHeader
                        title="Ownership distribution"
                        subtitle="Disjoint supply share by attribution category (no double-counting)"
                      />
                      <div className="distribution-total">
                        <strong>{pctExact(selected.attributedPercent)}</strong>
                        <span>attributed</span>
                        <span className="distribution-unresolved">
                          {pctExact(selected.unresolvedPercent)} unresolved
                        </span>
                      </div>
                      <div className="stacked-bar">
                        {Object.entries(categoryPct ?? {})
                          .filter(([, v]) => BigInt(v.replace('.', '')) > 0n)
                          .map(([key, value]) => (
                            <div
                              key={key}
                              title={`${categoryLabel(key)}: ${value}%`}
                              style={{ width: `${value}%` }}
                              className={`bar-segment ${key}`}
                            />
                          ))}
                      </div>
                      <div className="legend">
                        {Object.entries(categories ?? {})
                          .filter(([, v]) => v !== '0.0000000')
                          .map(([key, value]) => (
                            <div className="legend-row" key={key}>
                              <span className={`legend-dot ${key}`} />
                              <span>{categoryLabel(key)}</span>
                              <strong>{fmt(value)}</strong>
                              <small>{pctExact(categoryPct?.[key as keyof typeof categoryPct])}</small>
                            </div>
                          ))}
                      </div>
                    </section>

                    <section className="panel">
                      <PanelHeader
                        title="Source coverage"
                        subtitle="Adapter status and truncation checks for this capture"
                      />
                      <div className="coverage-list">
                        {coverage.map((item) => (
                          <div className="coverage-row" key={item.adapterName}>
                            <div className={`coverage-icon ${item.status}`}>
                              {item.status === 'ok' ? <Check size={14} /> : <CircleAlert size={14} />}
                            </div>
                            <div className="coverage-main">
                              <strong>{item.adapterName}</strong>
                              <span>
                                {item.attributedCount} attributed · {item.unresolvedCount} unresolved
                                {item.truncated ? ' · TRUNCATED' : ''}
                              </span>
                              {item.warnings.length > 0 && <small>{item.warnings[0]}</small>}
                            </div>
                            <span className={`coverage-status ${item.status}`}>{item.status}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>

                  <div className="two-col lower-grid">
                    <section className="panel">
                      <PanelHeader
                        title="Largest attributed positions"
                        subtitle="Top economic ownership records"
                        action={
                          <button className="text-action" onClick={() => setActiveView('holders')}>
                            View all <ChevronRight size={14} />
                          </button>
                        }
                      />
                      <div className="position-list">
                        {topHolders.map((h, i) => (
                          <div className="position-row" key={h.id}>
                            <span className="rank">0{i + 1}</span>
                            <div className="position-owner">
                              <strong className="mono">{shortAddr(h.owner, 9, 7)}</strong>
                              <span>{categoryLabel(h.category)}</span>
                            </div>
                            <div className="position-value">
                              <strong>{fmt(h.amountFormatted)}</strong>
                              <span>{pctExact(h.percentOfSupply)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>

                    <section className="panel">
                      <PanelHeader
                        title="Snapshot provenance"
                        subtitle="Ledger bounds, drift check, and attribution policy"
                      />
                      <Detail label="Snapshot ID" value={selected.id} mono />
                      <Detail label="Policy version" value={report?.captureMetadata?.policyVersion ?? '—'} />
                      <Detail
                        label="Ledger range"
                        value={`${report?.captureMetadata?.startLedger ?? '—'} → ${report?.captureMetadata?.endLedger ?? '—'}`}
                        mono
                      />
                      <Detail
                        label="Ledger drift detected"
                        value={report?.captureMetadata?.ledgerDrifted ? 'Yes (best-effort)' : 'No'}
                      />
                      <Detail
                        label="Data sources"
                        value={String(report?.captureMetadata?.dataSources.length ?? 0)}
                      />
                      <button
                        className="button secondary full-width"
                        onClick={() => setActiveView('receipt')}
                      >
                        <FileCheck2 size={15} /> Open reconciliation receipt
                      </button>
                    </section>
                  </div>

                  <div style={{ marginTop: 13 }}>
                    <UnresolvedPanel snapshot={selected} onInspectUnresolved={inspectUnresolved} />
                  </div>
                </>
              )}

              {activeView === 'holders' && (
                <HolderExplorerView
                  snapshot={selected}
                  holders={holders}
                  loading={holdersBusy}
                  query={query}
                  status={status}
                  category={category}
                  onQueryChange={(v) => {
                    setQuery(v);
                    setPage(1);
                  }}
                  onStatusChange={(v) => {
                    setStatus(v);
                    setPage(1);
                  }}
                  onCategoryChange={(v) => {
                    setCategory(v);
                    setPage(1);
                  }}
                  onPageChange={setPage}
                  onApply={() => void loadHolders()}
                />
              )}

              {activeView === 'compare' && (
                <SnapshotCompareView
                  snapshots={assetSnapshots}
                  network={selected.network}
                  assetCode={selected.assetCode}
                  fromId={fromId}
                  toId={toId}
                  diff={diff}
                  busy={busy}
                  demoInfo={health?.demo}
                  isViewingDemoAsset={Boolean(
                    health?.demo.assetCanonical && selected.assetCanonical === health.demo.assetCanonical
                  )}
                  onFromChange={setFromId}
                  onToChange={setToId}
                  onCompare={() => void doCompare()}
                  onDemoTransfer={handleDemoTransfer}
                />
              )}

              {activeView === 'receipt' && (
                <ReceiptView snapshot={selected} onInspectUnresolved={inspectUnresolved} />
              )}
            </>
          )}

          <footer className="footer">
            <span>
              THROUGHLINE <span className="footer-dot">·</span> OWNERSHIP INTELLIGENCE FOR STELLAR
            </span>
            <span>{lastUpdated ? `LAST SYNC ${lastUpdated.toLocaleTimeString()}` : 'AWAITING API'}</span>
          </footer>
        </div>
      </main>
    </div>
  );
}

function Metric({
  label,
  value,
  suffix,
  icon,
  note,
  accent = '',
}: {
  label: string;
  value: string;
  suffix: string;
  icon: React.ReactNode;
  note: string;
  accent?: string;
}) {
  return (
    <div className="metric-card">
      <div className="metric-top">
        <span>{label}</span>
        <span className={`metric-icon ${accent}`}>{icon}</span>
      </div>
      <div className="metric-value">
        {value}
        <small>{suffix}</small>
      </div>
      <div className="metric-note">{note}</div>
    </div>
  );
}

function PanelHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="panel-header">
      <div>
        <h3>{title}</h3>
        <p>{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

function Detail({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="detail-row">
      <span>{label}</span>
      <strong className={mono ? 'mono' : ''}>{value}</strong>
    </div>
  );
}

export default App;
