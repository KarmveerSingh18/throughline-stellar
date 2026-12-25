import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { AssetOverview } from './components/AssetOverview';
import { BlendCoverageView } from './components/BlendCoverageView';
import { HolderExplorerView } from './components/HolderExplorerView';
import { ReceiptView } from './components/ReceiptView';
import { SnapshotCompareView } from './components/SnapshotCompareView';
import {
  api,
  type HealthResponse,
  type HoldersPageResponse,
  type SnapshotDiff,
  type SnapshotSummary,
  type StoredSnapshot,
} from './lib/api';
import { formatNumberString, shortAddr } from './lib/format';

type ViewKey = 'overview' | 'dashboard' | 'holders' | 'compare' | 'receipt' | 'blend';

const fmt = (value?: string) => (value !== undefined ? formatNumberString(value) : '—');
const pctExact = (value?: string) => (value !== undefined ? `${value}%` : '—');

const NAV_ITEMS: Array<{ key: ViewKey; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'dashboard', label: 'Assets' },
  { key: 'holders', label: 'Explorer' },
  { key: 'compare', label: 'Compare' },
  { key: 'receipt', label: 'Receipt' },
  { key: 'blend', label: 'Blend' },
];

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

  const doCompare = useCallback(
    async (fId?: string, tId?: string) => {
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
    },
    [fromId, toId]
  );

  const handleDemoTransfer = async (
    direction: 'charlie_to_alice' | 'alice_to_charlie' | 'alice_to_bob' | 'bob_to_alice',
    amount: string
  ) => {
    const previousId = selected?.id ?? toId;
    setBusy(true);
    setError('');
    setNotice(
      `Submitting real Stellar Testnet payment (${direction.replace('_to_', ' → ')} ${amount})…`
    );
    try {
      const res = await api.executeDemoTransfer(direction, amount);
      setNotice(
        `Confirmed tx ${res.transaction?.txHash.slice(0, 10)}… and captured ledger #${res.snapshot.ledger}.`
      );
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

  const openHolders = (cat?: string) => {
    setStatus(cat === 'unresolved' ? 'unresolved' : 'all');
    setCategory(cat ?? 'all');
    setQuery('');
    setPage(1);
    setActiveView('holders');
  };

  const inspectUnresolved = (reason?: string) => {
    setStatus('unresolved');
    setCategory('unresolved');
    setQuery(reason ?? '');
    setPage(1);
    setActiveView('holders');
  };

  const openCompare = (fId?: string, tId?: string) => {
    if (fId) setFromId(fId);
    if (tId) setToId(tId);
    setActiveView('compare');
    if (fId && tId) {
      void doCompare(fId, tId);
    }
  };

  useEffect(() => {
    if (activeView === 'compare' && !diff && fromId && toId) {
      void doCompare(fromId, toId);
    }
  }, [activeView, diff, fromId, toId, doCompare]);

  const assetSnapshots = useMemo(
    () =>
      selected ? snapshots.filter((s) => s.assetCanonical === selected.assetCanonical) : snapshots,
    [snapshots, selected]
  );

  return (
    <div className="obs-shell">
      <header className="obs-header">
        <div className="obs-header-inner">
          <button
            type="button"
            className="obs-brand"
            onClick={() => setActiveView('overview')}
          >
            <span className="obs-wordmark">Throughline</span>
            <span className="obs-submark">Observatory</span>
          </button>

          <nav className="obs-nav" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`obs-tab ${activeView === item.key ? 'active' : ''}`}
                onClick={() => setActiveView(item.key)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="obs-header-right">
            <span className={`live-dot-wrap ${health ? '' : 'offline'}`}>
              <span className={`pulse-dot ${health ? '' : 'offline'}`} />
              {health
                ? `${health.network.toUpperCase()}${selected ? ` · #${selected.ledger.toLocaleString()}` : ''}`
                : 'API OFFLINE'}
            </span>
            <button
              type="button"
              className="btn-icon"
              title="Refresh data"
              onClick={() => void load(selected?.id)}
              disabled={busy}
            >
              <RefreshCw size={13} className={busy ? 'spin' : ''} />
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void doCapture()}
              disabled={busy || !(assetInput.trim() || health?.demo.assetCanonical)}
            >
              {busy ? <LoaderCircle size={13} className="spin" /> : <Activity size={13} />}
              Capture
            </button>
          </div>
        </div>
      </header>

      <main className="main-wrap">
        {error && (
          <div className="strip-alert error" role="alert">
            <CircleAlert size={15} />
            <span>{error}</span>
            <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
              <X size={14} />
            </button>
          </div>
        )}

        {notice && (
          <div className="strip-alert info" role="status">
            <CheckCircle2 size={15} />
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice">
              <X size={14} />
            </button>
          </div>
        )}

        {activeView === 'dashboard' && (
          <>
            <div className="page-head">
              <div>
                <div className="obs-eyebrow">Asset Index</div>
                <h1>Inspect a Stellar asset</h1>
                <p>
                  Enter a classic asset in CODE:ISSUER format to run a live look-through capture against Horizon using exact integer arithmetic.
                </p>
              </div>
            </div>

            <section className="surface-block" style={{ borderTop: 0, paddingTop: 0 }}>
              <div className="capture-row">
                <input
                  className="obs-input"
                  value={assetInput}
                  onChange={(e) => setAssetInput(e.target.value)}
                  placeholder="CODE:G... (e.g., THRL:GARWCI...)"
                  onKeyDown={(e) => e.key === 'Enter' && void doCapture()}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void doCapture()}
                  disabled={busy || !assetInput.trim()}
                >
                  <Search size={13} /> Capture asset
                </button>
                {health?.demo.assetCanonical && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void doCapture(health.demo.assetCanonical!)}
                    disabled={busy}
                  >
                    Capture demo {health.demo.assetCode ?? 'THRL'}
                  </button>
                )}
              </div>
              <p style={{ fontSize: 12, color: 'var(--muted)', maxWidth: 720, lineHeight: 1.6 }}>
                Throughline computes <strong style={{ color: 'var(--ink-2)' }}>economic ownership attribution</strong> — not legal ownership — using exact <span className="mono">bigint</span> stroop math so{' '}
                <span className="mono">totalSupply = attributed + unresolved</span>.
              </p>
            </section>

            <section className="surface-block">
              <div className="block-head">
                <div>
                  <h2>Recently captured assets</h2>
                  <p>Latest stored snapshot per Stellar asset</p>
                </div>
              </div>

              {recentAssets.length === 0 ? (
                <p style={{ color: 'var(--muted)', fontSize: 13 }}>
                  No captures stored yet. Run <span className="mono">npm run demo:seed</span> or capture an asset above.
                </p>
              ) : (
                <div className="asset-index-grid">
                  {recentAssets.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className="asset-index-card"
                      onClick={() => {
                        void selectSnapshot(item.id);
                        setActiveView('overview');
                      }}
                    >
                      <div className="asset-index-top">
                        <strong>{item.assetCode}</strong>
                        <span className={`status-mark ${item.reconciled ? 'mint' : 'crimson'}`}>
                          {item.reconciled ? 'Reconciled' : 'Check'}
                        </span>
                      </div>
                      <div className="mono" style={{ fontSize: 10, color: 'var(--faint)' }}>
                        {shortAddr(item.assetIssuer, 10, 8)} · {item.network}
                      </div>
                      <div className="asset-index-stats">
                        <div>
                          <span>TOTAL SUPPLY</span>
                          <strong>{fmt(item.totalSupplyFormatted)}</strong>
                        </div>
                        <div>
                          <span>LEDGER</span>
                          <strong>#{item.ledger.toLocaleString()}</strong>
                        </div>
                        <div>
                          <span>ATTRIBUTED</span>
                          <strong style={{ color: 'var(--mint)' }}>
                            {pctExact(item.attributedPercent)}
                          </strong>
                        </div>
                        <div>
                          <span>UNRESOLVED</span>
                          <strong style={{ color: 'var(--amber)' }}>
                            {pctExact(item.unresolvedPercent)}
                          </strong>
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
          <div className="empty-obs">
            <div className="obs-eyebrow">Awaiting Snapshot</div>
            <h2>No captures yet</h2>
            <p>
              Ensure the API is running (<span className="mono">npm run api:dev</span>) and capture a Stellar Testnet asset snapshot to open the observatory.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setActiveView('dashboard')}
            >
              Inspect an asset
            </button>
          </div>
        )}

        {selected && activeView === 'overview' && (
          <AssetOverview
            snapshot={selected}
            assetSnapshots={assetSnapshots}
            copiedKey={copiedKey}
            onCopy={copyText}
            onSelectSnapshot={(id) => void selectSnapshot(id)}
            onOpenHolders={openHolders}
            onInspectUnresolved={inspectUnresolved}
            onOpenReceipt={() => setActiveView('receipt')}
            onOpenCompare={openCompare}
          />
        )}

        {selected && activeView === 'holders' && (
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

        {selected && activeView === 'compare' && (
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

        {selected && activeView === 'receipt' && (
          <ReceiptView snapshot={selected} onInspectUnresolved={inspectUnresolved} />
        )}
      </main>

      <footer className="obs-footer">
        <span>THROUGHLINE · STELLAR OWNERSHIP OBSERVATORY</span>
        <span>
          {lastUpdated ? `LAST SYNC ${lastUpdated.toLocaleTimeString()}` : 'AWAITING API'}
        </span>
      </footer>
    </div>
  );
}

export default App;
