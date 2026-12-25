import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Copy,
  ExternalLink,
  FileCheck2,
} from 'lucide-react';
import type { CategoryMap, SnapshotSummary, StoredSnapshot } from '../lib/api';
import {
  captureModeLabel,
  categoryLabel,
  formatAssetFromStroops,
  formatNumberString,
  formatUtc,
  reasonLabel,
  shortAddr,
  stellarExpertUrl,
} from '../lib/format';
import { useReveal } from '../lib/motion';

const fmt = (value?: string) => (value !== undefined ? formatNumberString(value) : '—');
const pct = (value?: string) => (value !== undefined ? `${value}%` : '—');

const CATEGORY_ORDER: Array<keyof CategoryMap> = [
  'direct_wallet',
  'claimable_balance',
  'liquidity_pool_share',
  'lending_protocol_supply',
  'contract_balance',
  'unresolved',
];

const CATEGORY_DESC: Record<keyof CategoryMap, string> = {
  direct_wallet: 'Classic Stellar G-accounts holding a direct trustline balance for this asset.',
  claimable_balance: 'Single-claimant, unconditional claimable balances attributed cleanly to one owner.',
  liquidity_pool_share: 'Pro-rata underlying reserves computed from pool shares using exact integer math.',
  lending_protocol_supply: 'Verified suppliers discovered in tracked Blend V2 lending pools.',
  contract_balance: 'Smart contract balances attributed through an explicit, audited adapter.',
  unresolved: 'Multi-claimant, conditional, unenumerated, or rounding balances intentionally left unassigned.',
};

type FlowNode = {
  id: string;
  kind: 'root' | 'category' | 'entry' | 'unresolved';
  label: string;
  sublabel: string;
  category: keyof CategoryMap | 'root';
  amountFormatted: string;
  percent: string;
  sourceId?: string;
  detail: string;
  candidates?: string[];
  explorerKind?: 'account' | 'pool' | 'contract';
  explorerId?: string;
  x: number;
  y: number;
};

export function AssetOverview({
  snapshot,
  assetSnapshots,
  copiedKey,
  onCopy,
  onSelectSnapshot,
  onOpenHolders,
  onInspectUnresolved,
  onOpenReceipt,
  onOpenCompare,
}: {
  snapshot: StoredSnapshot;
  assetSnapshots: SnapshotSummary[];
  copiedKey: string;
  onCopy: (key: string, text: string) => void;
  onSelectSnapshot: (id: string) => void;
  onOpenHolders: (category?: string) => void;
  onInspectUnresolved: (reason?: string) => void;
  onOpenReceipt: () => void;
  onOpenCompare: (fromId?: string, toId?: string) => void;
}) {
  const report = snapshot.report;
  const isReconciled = Boolean(snapshot.reconciled && snapshot.discrepancyStroops === '0');
  const isExact = snapshot.captureMode === 'exact_ledger_snapshot';

  const distReveal = useReveal<HTMLElement>(0.12);
  const flowReveal = useReveal<HTMLElement>(0.12);
  const unresolvedReveal = useReveal<HTMLElement>(0.12);
  const activityReveal = useReveal<HTMLElement>(0.12);

  // Active category in Section 2 distribution story
  const activeCategories = useMemo(() => {
    return CATEGORY_ORDER.filter((key) => {
      const stroops = report.byCategoryStroops[key];
      return stroops && BigInt(stroops) > 0n;
    }).map((key) => ({
      key,
      label: categoryLabel(key),
      desc: CATEGORY_DESC[key],
      stroops: report.byCategoryStroops[key],
      formatted: report.byCategoryFormatted[key],
      percent: report.byCategoryPercent[key],
    }));
  }, [report.byCategoryFormatted, report.byCategoryPercent, report.byCategoryStroops]);

  const [selectedCat, setSelectedCat] = useState<keyof CategoryMap | null>(null);
  const [hoveredCat, setHoveredCat] = useState<keyof CategoryMap | null>(null);
  const focusedCatKey = hoveredCat ?? selectedCat ?? activeCategories[0]?.key ?? 'direct_wallet';
  const focusedCat =
    activeCategories.find((c) => c.key === focusedCatKey) ?? activeCategories[0] ?? null;

  // Group unresolved entries by reason (Section 4)
  const unresolvedGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        reason: string;
        count: number;
        totalStroops: bigint;
        sampleDetail: string;
        candidates: string[];
      }
    >();
    for (const e of report.unresolvedEntries) {
      const prev = map.get(e.reason);
      const amt = BigInt(e.amountStroops);
      map.set(e.reason, {
        reason: e.reason,
        count: (prev?.count ?? 0) + 1,
        totalStroops: (prev?.totalStroops ?? 0n) + amt,
        sampleDetail: prev?.sampleDetail ?? e.detail,
        candidates: prev?.candidates.length ? prev.candidates : e.candidates ?? [],
      });
    }
    return Array.from(map.values()).sort((a, b) =>
      b.totalStroops > a.totalStroops ? 1 : b.totalStroops < a.totalStroops ? -1 : 0
    );
  }, [report.unresolvedEntries]);

  // Build readable ownership relationship graph (Section 3)
  const { nodes, edges } = useMemo(() => {
    const list: FlowNode[] = [];
    const links: Array<{ from: string; to: string; color: string }> = [];

    const rootY = 175;
    list.push({
      id: 'root',
      kind: 'root',
      label: snapshot.assetCode,
      sublabel: `Ledger #${snapshot.ledger.toLocaleString()}`,
      category: 'root',
      amountFormatted: snapshot.totalSupplyFormatted,
      percent: '100.00',
      sourceId: snapshot.assetCanonical,
      detail: `${captureModeLabel(snapshot.captureMode)}. ${
        report.captureMetadata?.captureModeReason ??
        'Total supply sourced from Horizon asset statistics.'
      }`,
      x: 20,
      y: rootY,
    });

    const catColor: Record<keyof CategoryMap, string> = {
      direct_wallet: 'var(--cat-direct)',
      claimable_balance: 'var(--cat-cb)',
      liquidity_pool_share: 'var(--cat-lp)',
      lending_protocol_supply: 'var(--cat-blend)',
      contract_balance: 'var(--cat-contract)',
      unresolved: 'var(--cat-unresolved)',
    };

    // Up to 5 non-zero categories in column 2
    const cats = activeCategories.slice(0, 5);
    const col2Gap = 76;
    const col2Start = Math.max(24, rootY - ((cats.length - 1) * col2Gap) / 2);

    const topAttributedByCat = new Map<string, typeof report.attributedEntries>();
    for (const entry of report.attributedEntries) {
      const arr = topAttributedByCat.get(entry.category) ?? [];
      arr.push(entry);
      topAttributedByCat.set(entry.category, arr);
    }
    for (const [k, arr] of topAttributedByCat) {
      arr.sort((a, b) => {
        const d = BigInt(b.amountStroops) - BigInt(a.amountStroops);
        return d > 0n ? 1 : d < 0n ? -1 : 0;
      });
      topAttributedByCat.set(k, arr);
    }

    // Column 3 leaf slots (keep clean, max 6 nodes)
    const leafNodes: Array<{ node: FlowNode; parentId: string; color: string }> = [];

    cats.forEach((cat, idx) => {
      const cy = col2Start + idx * col2Gap;
      const catId = `cat-${cat.key}`;
      list.push({
        id: catId,
        kind: cat.key === 'unresolved' ? 'unresolved' : 'category',
        label: cat.label,
        sublabel: `${cat.percent}% of supply`,
        category: cat.key,
        amountFormatted: cat.formatted,
        percent: cat.percent,
        detail: cat.desc,
        x: 245,
        y: cy,
      });
      links.push({ from: 'root', to: catId, color: catColor[cat.key] });

      if (cat.key === 'unresolved') {
        const topU = unresolvedGroups[0];
        if (topU) {
          const totalDec = formatAssetFromStroops(topU.totalStroops, report.asset.decimals);
          leafNodes.push({
            parentId: catId,
            color: catColor.unresolved,
            node: {
              id: `leaf-u-${topU.reason}`,
              kind: 'unresolved',
              label: reasonLabel(topU.reason).slice(0, 22),
              sublabel: `${topU.count} unresolved record${topU.count === 1 ? '' : 's'}`,
              category: 'unresolved',
              amountFormatted: totalDec,
              percent:
                BigInt(snapshot.totalSupplyStroops) > 0n
                  ? ((Number(topU.totalStroops) / Number(snapshot.totalSupplyStroops)) * 100).toFixed(2)
                  : '0.00',
              detail: topU.sampleDetail,
              candidates: topU.candidates,
              x: 495,
              y: 0,
            },
          });
        }
      } else {
        const entries = topAttributedByCat.get(cat.key) ?? [];
        const limit = cat.key === 'direct_wallet' ? 2 : 1;
        entries.slice(0, limit).forEach((entry) => {
          leafNodes.push({
            parentId: catId,
            color: catColor[cat.key],
            node: {
              id: `leaf-${entry.id}`,
              kind: 'entry',
              label: shortAddr(entry.owner, 6, 4),
              sublabel: categoryLabel(entry.category),
              category: cat.key,
              amountFormatted: entry.amountFormatted,
              percent: entry.percentOfSupply,
              sourceId: entry.sourceId,
              detail: `Attributed to ${entry.owner} via source ${entry.sourceId}.`,
              explorerKind: entry.category === 'liquidity_pool_share' ? 'pool' : 'account',
              explorerId: entry.category === 'liquidity_pool_share' ? entry.sourceId : entry.owner,
              x: 495,
              y: 0,
            },
          });
        });
      }
    });

    const visibleLeaves = leafNodes.slice(0, 6);
    const leafGap = 62;
    const leafStart = Math.max(18, rootY - ((visibleLeaves.length - 1) * leafGap) / 2);
    visibleLeaves.forEach((item, idx) => {
      item.node.y = leafStart + idx * leafGap;
      list.push(item.node);
      links.push({ from: item.parentId, to: item.node.id, color: item.color });
    });

    return { nodes: list, edges: links };
  }, [activeCategories, report, snapshot, unresolvedGroups]);

  const [selectedNodeId, setSelectedNodeId] = useState<string>('root');
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? nodes[0];

  const totalSupplyDecimal = Number(snapshot.totalSupplyFormatted) || 0;
  const activeCount = report.adapterCoverage.filter((c) => c.status === 'ok').length;

  return (
    <>
      {/* OPENING — THE ASSET */}
      <section className="obs-hero">
        <div className="obs-eyebrow">
          <span className="idx">01</span>
          <span>Ownership Observatory</span>
          <span>·</span>
          <span>{captureModeLabel(snapshot.captureMode)}</span>
        </div>

        <div className="hero-grid">
          <div>
            <div className="hero-title-row">
              <h1 className="hero-asset-code">{snapshot.assetCode}</h1>
              <span className="hero-net-tag">Stellar {snapshot.network}</span>
            </div>

            <div className="hero-ledger-meta">
              <div className="hero-meta-line">
                <span className="k">Issuer</span>
                <span className="v">{shortAddr(snapshot.assetIssuer, 12, 8)}</span>
                <button
                  className="btn-quiet"
                  onClick={() => onCopy('issuer', snapshot.assetIssuer)}
                  title="Copy issuer address"
                >
                  {copiedKey === 'issuer' ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
              {snapshot.sacContractId && (
                <div className="hero-meta-line">
                  <span className="k">SAC</span>
                  <span className="v">{shortAddr(snapshot.sacContractId, 10, 8)}</span>
                  <button
                    className="btn-quiet"
                    onClick={() => onCopy('sac', snapshot.sacContractId!)}
                    title="Copy SAC contract ID"
                  >
                    {copiedKey === 'sac' ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              )}
              <div className="hero-meta-line">
                <span className="k">Ledger</span>
                <span className="v">#{snapshot.ledger.toLocaleString()}</span>
                <span style={{ color: 'var(--faint)' }}>·</span>
                <span className="v">{formatUtc(snapshot.capturedAt)}</span>
              </div>
              <div className="hero-meta-line" style={{ marginTop: 6 }}>
                <span className="k">Snapshot</span>
                <select
                  className="obs-select"
                  value={snapshot.id}
                  onChange={(e) => onSelectSnapshot(e.target.value)}
                >
                  {assetSnapshots.map((s) => (
                    <option key={s.id} value={s.id}>
                      #{s.ledger.toLocaleString()} · {captureModeLabel(s.captureMode)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="hero-supply-block">
            <div className="hero-supply-label">Total Observed Supply</div>
            <div className="hero-supply-figure">{fmt(snapshot.totalSupplyFormatted)}</div>
            <div className="hero-supply-sub">
              {snapshot.assetCode} · {formatNumberString(snapshot.totalSupplyStroops)} stroops
            </div>
          </div>
        </div>

        <div className="hero-equation-strip">
          <div className="eq-cell mint">
            <span>Attributed Ownership</span>
            <strong>{fmt(snapshot.attributedTotalFormatted)}</strong>
          </div>
          <div className="eq-cell amber">
            <span>Unresolved Balance</span>
            <strong>{fmt(snapshot.unresolvedTotalFormatted)}</strong>
          </div>
          <div className={`eq-cell ${snapshot.discrepancyStroops === '0' ? 'mint' : 'crimson'}`}>
            <span>Discrepancy</span>
            <strong>{formatNumberString(snapshot.discrepancyStroops)} stroops</strong>
          </div>
          <div className="eq-cell">
            <span>Sources Checked</span>
            <strong>
              {activeCount}/{report.adapterCoverage.length} OK
            </strong>
          </div>
          <div className="eq-status">
            <span className={`status-mark ${isReconciled ? 'mint' : 'crimson'}`}>
              {isReconciled ? <CheckCircle2 size={12} /> : <CircleAlert size={12} />}
              {isReconciled ? 'Reconciled' : 'Discrepancy'}
            </span>
          </div>
        </div>

        {!isExact && (
          <div className="caveat-line" style={{ marginTop: 22 }}>
            <Clock3 size={15} />
            <span>
              <strong>{captureModeLabel(snapshot.captureMode)}:</strong>{' '}
              {report.captureMetadata?.captureModeReason ??
                'Live Horizon queries reflect current state rather than a single frozen ledger pin. A zero discrepancy alone does not guarantee historical snapshot consistency.'}
            </span>
          </div>
        )}
      </section>

      {/* SECTION 2 — WHERE DOES THE SUPPLY LIVE? */}
      <section
        ref={distReveal.ref}
        className={`obs-section reveal ${distReveal.visible ? 'in' : ''}`}
      >
        <div className="obs-eyebrow">
          <span className="idx">02</span>
          <span>Supply Distribution</span>
        </div>

        <div className="dist-story">
          <div className="dist-sticky">
            <h2 className="section-heading">Where does the supply live?</h2>
            <p className="section-lede">
              Every stroop of {snapshot.assetCode} is assigned to exactly one disjoint bucket so no balance is double-counted and uncertainty stays visible.
            </p>

            <div className="dist-bar-frame">
              <div className="dist-bar" role="group" aria-label="Ownership distribution bar">
                {activeCategories.map((cat) => {
                  const isFocused = focusedCat?.key === cat.key;
                  const widthPct = distReveal.visible ? Math.max(Number(cat.percent), 1.5) : 0;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      className={`dist-seg ${cat.key} ${isFocused ? 'selected' : 'dimmed'}`}
                      style={{ width: `${widthPct}%` }}
                      aria-label={`${cat.label}: ${fmt(cat.formatted)} ${snapshot.assetCode} (${cat.percent}%)`}
                      onMouseEnter={() => setHoveredCat(cat.key)}
                      onMouseLeave={() => setHoveredCat(null)}
                      onClick={() => setSelectedCat(cat.key)}
                    />
                  );
                })}
              </div>
              <div className="dist-axis">
                <span>0%</span>
                <span>{fmt(snapshot.totalSupplyFormatted)} {snapshot.assetCode}</span>
                <span>100%</span>
              </div>
            </div>

            {focusedCat && (
              <div className="dist-callout">
                <div className="dist-callout-label">
                  <span className={`swatch ${focusedCat.key}`} style={{ marginTop: 0 }} />
                  <span>{focusedCat.label}</span>
                </div>
                <div className="dist-callout-value">{pct(focusedCat.percent)}</div>
                <div className="mono" style={{ fontSize: 13, color: 'var(--ink-2)' }}>
                  {fmt(focusedCat.formatted)} {snapshot.assetCode}
                </div>
                <p className="dist-callout-desc">{focusedCat.desc}</p>
                <div style={{ marginTop: 14 }}>
                  <button
                    className="btn-quiet"
                    onClick={() =>
                      focusedCat.key === 'unresolved'
                        ? onInspectUnresolved()
                        : onOpenHolders(focusedCat.key)
                    }
                  >
                    Inspect in Holder Explorer <ArrowRight size={12} />
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="dist-rows">
            {activeCategories.map((cat) => {
              const isFocused = focusedCat?.key === cat.key;
              return (
                <button
                  key={cat.key}
                  type="button"
                  className={`dist-row ${isFocused ? 'active' : ''}`}
                  onMouseEnter={() => setHoveredCat(cat.key)}
                  onMouseLeave={() => setHoveredCat(null)}
                  onClick={() => setSelectedCat(cat.key)}
                >
                  <span className={`swatch ${cat.key}`} />
                  <div>
                    <div className="dist-row-title">{cat.label}</div>
                    <div className="dist-row-desc">{cat.desc}</div>
                  </div>
                  <div className="dist-row-num">
                    <strong>{fmt(cat.formatted)}</strong>
                    <span>{pct(cat.percent)}</span>
                  </div>
                </button>
              );
            })}

            {activeCategories.length === 0 && (
              <div style={{ padding: '24px 0', color: 'var(--muted)', fontSize: 13 }}>
                No non-zero ownership categories were reported in this snapshot.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 3 — FOLLOW THE OWNERSHIP */}
      <section
        ref={flowReveal.ref}
        className={`obs-section reveal ${flowReveal.visible ? 'in' : ''}`}
      >
        <div className="obs-eyebrow">
          <span className="idx">03</span>
          <span>Ownership Flow</span>
        </div>
        <h2 className="section-heading">Follow the ownership</h2>
        <p className="section-lede">
          Select any node to inspect its attributed balance, source object, or why it remains unresolved.
        </p>

        <div className="flow-layout">
          <div className="flow-canvas">
            <svg
              className="flow-svg"
              viewBox="0 0 690 390"
              role="img"
              aria-label="Ownership relationship flow diagram"
            >
              {edges.map((edge) => {
                const from = nodes.find((n) => n.id === edge.from);
                const to = nodes.find((n) => n.id === edge.to);
                if (!from || !to) return null;
                const x1 = from.x + (from.kind === 'root' ? 140 : 170);
                const y1 = from.y + 24;
                const x2 = to.x;
                const y2 = to.y + 24;
                const midX = (x1 + x2) / 2;
                const isLit = selectedNode?.id === from.id || selectedNode?.id === to.id;
                return (
                  <path
                    key={`${edge.from}-${edge.to}`}
                    d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={edge.color}
                    strokeOpacity={isLit ? 0.9 : 0.34}
                    strokeWidth={isLit ? 2 : 1.25}
                  />
                );
              })}

              {nodes.map((node) => {
                const w = node.kind === 'root' ? 140 : 170;
                const isActive = selectedNode?.id === node.id;
                const strokeColor =
                  node.kind === 'unresolved'
                    ? 'var(--amber)'
                    : node.kind === 'root'
                      ? 'var(--ink-2)'
                      : 'var(--rule-strong)';
                return (
                  <g
                    key={node.id}
                    className={`flow-node ${isActive ? 'active' : ''}`}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => setSelectedNodeId(node.id)}
                  >
                    <rect
                      width={w}
                      height={48}
                      rx={2}
                      fill={isActive ? 'var(--surface-3)' : 'var(--bg)'}
                      stroke={isActive ? 'var(--ink)' : strokeColor}
                      strokeDasharray={node.kind === 'unresolved' ? '4 3' : undefined}
                      strokeWidth={isActive ? 1.4 : 1}
                    />
                    <text
                      x={10}
                      y={20}
                      fill={node.kind === 'unresolved' ? 'var(--amber)' : 'var(--ink)'}
                      fontSize={11}
                      fontFamily="var(--font-mono)"
                      fontWeight={500}
                    >
                      {node.label}
                    </text>
                    <text
                      x={10}
                      y={36}
                      fill="var(--muted)"
                      fontSize={10}
                      fontFamily="var(--font-mono)"
                    >
                      {fmt(node.amountFormatted)} · {node.percent}%
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <aside className="flow-inspector">
            <div className="obs-eyebrow" style={{ marginBottom: 8 }}>
              <span>{selectedNode?.kind === 'unresolved' ? 'Unresolved Node' : 'Selected Evidence'}</span>
            </div>
            <div className="flow-inspector-title">{selectedNode?.label}</div>
            <div
              className={`flow-inspector-amt ${
                selectedNode?.kind === 'unresolved' ? 'amber' : ''
              }`}
            >
              {fmt(selectedNode?.amountFormatted)} {snapshot.assetCode} ({selectedNode?.percent}%)
            </div>
            <p style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6, margin: '0 0 16px' }}>
              {selectedNode?.detail}
            </p>

            {selectedNode?.sourceId && (
              <div className="kv-row">
                <span>Source</span>
                <strong className="mono">{shortAddr(selectedNode.sourceId, 10, 6)}</strong>
              </div>
            )}

            {selectedNode?.candidates && selectedNode.candidates.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 9,
                    letterSpacing: '0.1em',
                    color: 'var(--faint)',
                    textTransform: 'uppercase',
                  }}
                >
                  Candidate claimants (unassigned)
                </div>
                <div className="candidate-list">
                  {selectedNode.candidates.map((cand) => (
                    <span className="candidate-chip" key={cand}>
                      {shortAddr(cand, 6, 4)}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 18 }}>
              {selectedNode?.explorerKind &&
                selectedNode.explorerId &&
                stellarExpertUrl(snapshot.network, selectedNode.explorerKind, selectedNode.explorerId) && (
                  <a
                    className="explorer-link"
                    href={stellarExpertUrl(snapshot.network, selectedNode.explorerKind, selectedNode.explorerId)!}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Stellar Expert <ExternalLink size={11} />
                  </a>
                )}
              <button
                className="btn-quiet"
                onClick={() =>
                  selectedNode?.kind === 'unresolved'
                    ? onInspectUnresolved()
                    : onOpenHolders(
                        selectedNode?.category && selectedNode.category !== 'root'
                          ? selectedNode.category
                          : undefined
                      )
                }
              >
                Open in Explorer <ArrowRight size={12} />
              </button>
            </div>
          </aside>
        </div>
      </section>

      {/* SECTION 4 — WHAT REMAINS UNRESOLVED? */}
      <section
        ref={unresolvedReveal.ref}
        className={`obs-section reveal ${unresolvedReveal.visible ? 'in' : ''}`}
      >
        <div className="obs-eyebrow">
          <span className="idx">04</span>
          <span>Explicit Uncertainty</span>
        </div>
        <h2 className="section-heading">What remains unresolved?</h2>
        <p className="section-lede">
          Rather than guessing owners or double-counting candidate claimants, Throughline quarantines ambiguous, conditional, and unenumerated balances as first-class records.
        </p>

        {unresolvedGroups.length === 0 ? (
          <div className="caveat-line mint" style={{ marginTop: 28 }}>
            <CheckCircle2 size={15} />
            <span>
              <strong>0 unresolved records</strong> in this capture. All{' '}
              {fmt(snapshot.totalSupplyFormatted)} {snapshot.assetCode} was attributed directly under the active policy.
            </span>
          </div>
        ) : (
          <div className="unresolved-grid">
            {unresolvedGroups.map((group) => {
              const dec = formatAssetFromStroops(group.totalStroops, report.asset.decimals);
              const share =
                totalSupplyDecimal > 0
                  ? ((Number(dec) / totalSupplyDecimal) * 100).toFixed(2)
                  : '0.00';
              return (
                <div className="unresolved-item" key={group.reason}>
                  <div className="mono" style={{ fontSize: 10, color: 'var(--faint)' }}>
                    {group.count} record{group.count === 1 ? '' : 's'} · {share}% of supply
                  </div>
                  <div className="unresolved-item-amt">
                    {fmt(dec)} <span style={{ fontSize: 16, color: 'var(--muted)' }}>{snapshot.assetCode}</span>
                  </div>
                  <div className="unresolved-item-title">{reasonLabel(group.reason)}</div>
                  <p className="unresolved-item-detail">{group.sampleDetail}</p>
                  <button
                    className="btn-quiet"
                    style={{ color: 'var(--amber)' }}
                    onClick={() => onInspectUnresolved(group.reason)}
                  >
                    Filter unresolved records <ArrowRight size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 5 — RECENT OWNERSHIP ACTIVITY */}
      <section
        ref={activityReveal.ref}
        className={`obs-section reveal ${activityReveal.visible ? 'in' : ''}`}
      >
        <div className="obs-eyebrow">
          <span className="idx">05</span>
          <span>Snapshot Timeline</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <h2 className="section-heading">Recent ownership activity</h2>
            <p className="section-lede">
              Stored captures for {snapshot.assetCode}. Open any pair in Snapshot Comparison or inspect the Reconciliation Receipt.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn" onClick={onOpenReceipt}>
              <FileCheck2 size={13} /> Receipt
            </button>
            {assetSnapshots.length >= 2 && (
              <button
                className="btn"
                onClick={() => onOpenCompare(assetSnapshots[1].id, assetSnapshots[0].id)}
              >
                Compare latest <ArrowRight size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="activity-list">
          {assetSnapshots.slice(0, 6).map((snap, idx) => {
            const older = assetSnapshots[idx + 1];
            const txUrl =
              snap.id === snapshot.id && snapshot.transactionEvidence?.txHash
                ? stellarExpertUrl(snapshot.network, 'tx', snapshot.transactionEvidence.txHash)
                : null;
            return (
              <div className="activity-row" key={snap.id}>
                <div className="activity-ledger">
                  #{snap.ledger.toLocaleString()}
                </div>
                <div className="activity-main">
                  <strong>
                    {captureModeLabel(snap.captureMode)}
                    {snap.hasTransactionEvidence ? ' · Tx evidence attached' : ''}
                  </strong>
                  <span>
                    {formatUtc(snap.capturedAt)} · {fmt(snap.attributedTotalFormatted)} attributed ({pct(snap.attributedPercent)}) · {fmt(snap.unresolvedTotalFormatted)} unresolved
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  {txUrl && (
                    <a className="explorer-link" href={txUrl} target="_blank" rel="noreferrer">
                      tx <ExternalLink size={11} />
                    </a>
                  )}
                  {older && (
                    <button
                      className="btn-quiet"
                      onClick={() => onOpenCompare(older.id, snap.id)}
                    >
                      Diff <ArrowRight size={11} />
                    </button>
                  )}
                  <button
                    className="btn-quiet"
                    style={{ color: snap.id === snapshot.id ? 'var(--mint)' : undefined }}
                    onClick={() => onSelectSnapshot(snap.id)}
                  >
                    {snap.id === snapshot.id ? 'Active' : 'Load'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
