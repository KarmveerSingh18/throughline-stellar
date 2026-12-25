import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { UpstreamHttpError } from '../core/http.js';
import {
  clampPagination,
  parseCanonicalAsset,
  ValidationError,
} from '../core/validation.js';
import { compareSnapshots } from '../services/diffService.js';
import type { DemoTransferService } from '../services/demoTransferService.js';
import { captureAssetSnapshot } from '../services/snapshotService.js';
import {
  StoreCorruptionError,
  type SnapshotStore,
  type StoredSnapshot,
} from '../services/snapshotStore.js';
import { ATTRIBUTION_POLICY_VERSION } from '../types.js';

export interface AppDependencies {
  store: SnapshotStore;
  horizonUrl: string;
  sorobanRpcUrl: string;
  network: 'testnet' | 'mainnet';
  allowedOrigins?: string[];
  demoService?: DemoTransferService;
  captureFn?: typeof captureAssetSnapshot;
  getTrackedBlend?: () => Promise<unknown>;
}

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
];

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

export function parseAllowedOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map(normalizeOrigin)
    .filter((origin) => origin.length > 0 && origin !== '*');
}

const CaptureBodySchema = z.object({
  asset: z.string().min(3).max(80),
  network: z.enum(['testnet', 'mainnet']).optional(),
});

const DemoTransferSchema = z.object({
  direction: z.enum(['charlie_to_alice', 'alice_to_charlie', 'alice_to_bob', 'bob_to_alice']),
  amount: z.string().regex(/^\d+(\.\d{1,7})?$/, 'Amount must be a positive decimal with up to 7 decimals'),
});

export interface HolderRow {
  id: string;
  status: 'attributed' | 'unresolved';
  category: string;
  ownerOrReason: string;
  amountStroops: string;
  amountFormatted: string;
  percentOfSupply: string;
  sourceId: string;
  detail: string;
  candidates?: string[];
  metadata?: Record<string, string | number | boolean>;
  ledger: number;
}

function buildHolderRows(snapshot: StoredSnapshot): HolderRow[] {
  const rows: HolderRow[] = [];

  for (const e of snapshot.report.attributedEntries) {
    rows.push({
      id: e.id,
      status: 'attributed',
      category: e.category,
      ownerOrReason: e.owner,
      amountStroops: e.amountStroops,
      amountFormatted: e.amountFormatted,
      percentOfSupply: e.percentOfSupply,
      sourceId: e.sourceId,
      detail:
        e.category === 'direct_wallet'
          ? 'Direct classic trustline balance'
          : e.category === 'claimable_balance'
            ? 'Single unconditional claimant (currently unclaimed)'
            : e.category === 'liquidity_pool_share'
              ? `Pro-rata AMM share (${e.metadata?.poolShares ?? '?'} / ${e.metadata?.totalPoolShares ?? '?'})`
              : e.category === 'lending_protocol_supply'
                ? 'Blend V2 supplied position (bTokens converted via bRate)'
                : 'Verified contract balance',
      metadata: e.metadata,
      ledger: Number(e.metadata?.lastModifiedLedger ?? snapshot.ledger),
    });
  }

  for (const u of snapshot.report.unresolvedEntries) {
    rows.push({
      id: u.id,
      status: 'unresolved',
      category: 'unresolved',
      ownerOrReason: u.reason,
      amountStroops: u.amountStroops,
      amountFormatted: u.amountFormatted,
      percentOfSupply: u.percentOfSupply,
      sourceId: u.sourceId,
      detail: u.detail,
      candidates: u.candidates,
      ledger: snapshot.ledger,
    });
  }

  rows.sort((a, b) => {
    const diff = BigInt(b.amountStroops) - BigInt(a.amountStroops);
    if (diff !== 0n) return diff > 0n ? 1 : -1;
    return a.id.localeCompare(b.id);
  });

  return rows;
}

export function createApp(deps: AppDependencies) {
  const {
    store,
    horizonUrl,
    sorobanRpcUrl,
    network,
    allowedOrigins = [],
    demoService,
    captureFn = captureAssetSnapshot,
    getTrackedBlend,
  } = deps;

  const app = new Hono();
  const originAllowlist = new Set(
    [...DEFAULT_DEV_ORIGINS, ...allowedOrigins].map(normalizeOrigin).filter((o) => o && o !== '*')
  );

  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        if (!origin) return null;
        const normalized = normalizeOrigin(origin);
        return originAllowlist.has(normalized) ? normalized : null;
      },
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    })
  );

  app.onError((err, c) => {
    if (err instanceof ValidationError) {
      return c.json({ error: { code: err.code, message: err.message } }, 400);
    }
    if (err instanceof StoreCorruptionError) {
      return c.json({ error: { code: err.code, message: err.message } }, 500);
    }
    if (err instanceof UpstreamHttpError) {
      const status =
        err.code === 'UPSTREAM_RATE_LIMITED'
          ? 429
          : err.code === 'UPSTREAM_TIMEOUT'
            ? 504
            : 502;
      return c.json(
        { error: { code: err.code, message: err.message, upstreamStatus: err.status } },
        status
      );
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    return c.json({ error: { code: 'INTERNAL_ERROR', message } }, 500);
  });

  app.get('/api/health', (c) => {
    return c.json({
      status: 'ok',
      service: 'throughline-api',
      network,
      horizonUrl,
      sorobanRpcUrl,
      policyVersion: ATTRIBUTION_POLICY_VERSION,
      demo: demoService?.getPublicInfo() ?? { enabled: false, transfersEnabled: false },
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/demo/info', (c) => {
    return c.json(demoService?.getPublicInfo() ?? { enabled: false, transfersEnabled: false });
  });

  app.get('/api/assets/recent', async (c) => {
    const limitParam = Number(c.req.query('limit') ?? 10);
    const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 50) : 10;
    const recent = await store.listRecentAssets(limit);
    return c.json({
      assets: recent,
      demoAsset: demoService?.getPublicInfo().assetCanonical ?? null,
    });
  });

  app.get('/api/snapshots', async (c) => {
    const assetParam = c.req.query('asset');
    if (assetParam) {
      const asset = parseCanonicalAsset(assetParam);
      const snapshots = await store.listByAsset(asset.canonical);
      return c.json({ snapshots });
    }
    const snapshots = await store.listAll();
    return c.json({ snapshots });
  });

  // Register static sub-route BEFORE /api/snapshots/:id
  app.get('/api/snapshots/compare', async (c) => {
    const fromId = c.req.query('from');
    const toId = c.req.query('to');
    if (!fromId || !toId) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Both "from" and "to" snapshot IDs are required.' } },
        400
      );
    }

    const [fromSnap, toSnap] = await Promise.all([store.getById(fromId), store.getById(toId)]);
    if (!fromSnap || !toSnap) {
      return c.json(
        {
          error: {
            code: 'NOT_FOUND',
            message: `Snapshot not found: ${!fromSnap ? fromId : toId}`,
          },
        },
        404
      );
    }

    try {
      const diff = compareSnapshots(fromSnap, toSnap);
      return c.json(diff);
    } catch (err) {
      return c.json(
        { error: { code: 'COMPARE_ERROR', message: err instanceof Error ? err.message : String(err) } },
        400
      );
    }
  });

  app.post('/api/snapshots/capture', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON request body.' } },
        400
      );
    }

    const parsed = CaptureBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid input' } },
        400
      );
    }

    const asset = parseCanonicalAsset(parsed.data.asset);
    const snapshot = await captureFn({
      horizonUrl,
      network: parsed.data.network ?? network,
      assetIdentifier: asset.canonical,
      store,
    });

    return c.json(snapshot, 201);
  });

  app.get('/api/assets/:code/:issuer/snapshot', async (c) => {
    const asset = parseCanonicalAsset(`${c.req.param('code')}:${c.req.param('issuer')}`);
    const live = c.req.query('live') === 'true';

    if (!live) {
      const latest = await store.getLatestByAsset(asset.canonical);
      if (latest) {
        return c.json(latest);
      }
    }

    const captured = await captureFn({
      horizonUrl,
      network,
      assetIdentifier: asset.canonical,
      store,
    });
    return c.json(captured);
  });

  app.get('/api/snapshots/:id', async (c) => {
    const id = c.req.param('id');
    const snapshot = await store.getById(id);
    if (!snapshot) {
      return c.json({ error: { code: 'NOT_FOUND', message: `Snapshot "${id}" not found.` } }, 404);
    }
    return c.json(snapshot);
  });

  app.get('/api/snapshots/:id/holders', async (c) => {
    const id = c.req.param('id');
    const snapshot = await store.getById(id);
    if (!snapshot) {
      return c.json({ error: { code: 'NOT_FOUND', message: `Snapshot "${id}" not found.` } }, 404);
    }

    const search = (c.req.query('search') ?? '').trim().toLowerCase();
    const category = (c.req.query('category') ?? 'all').trim();
    const status = (c.req.query('status') ?? 'all').trim();
    const { page, pageSize } = clampPagination(
      c.req.query('page') ? Number(c.req.query('page')) : undefined,
      c.req.query('pageSize') ? Number(c.req.query('pageSize')) : undefined,
      100
    );

    let rows = buildHolderRows(snapshot);

    if (status === 'attributed' || status === 'unresolved') {
      rows = rows.filter((r) => r.status === status);
    }
    if (category && category !== 'all') {
      rows = rows.filter((r) => r.category === category);
    }
    if (search) {
      rows = rows.filter(
        (r) =>
          r.ownerOrReason.toLowerCase().includes(search) ||
          r.sourceId.toLowerCase().includes(search) ||
          r.detail.toLowerCase().includes(search) ||
          (r.candidates?.some((cand) => cand.toLowerCase().includes(search)) ?? false)
      );
    }

    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const items = rows.slice(start, start + pageSize);

    return c.json({
      snapshotId: snapshot.id,
      assetCanonical: snapshot.assetCanonical,
      ledger: snapshot.ledger,
      page: safePage,
      pageSize,
      total,
      totalPages,
      items,
    });
  });

  app.post('/api/demo/transfer', async (c) => {
    if (!demoService || !demoService.isTransferEnabled()) {
      return c.json(
        {
          error: {
            code: 'DEMO_TRANSFERS_DISABLED',
            message:
              'Controlled demo transfers are disabled. Run `npm run demo:seed` locally to configure gitignored `.env.demo` credentials.',
          },
        },
        403
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON request body.' } },
        400
      );
    }

    const parsed = DemoTransferSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid input' } },
        400
      );
    }

    const txEvidence = await demoService.executeTransfer(parsed.data);
    const demoAsset = demoService.getPublicInfo().assetCanonical!;
    const snapshot = await captureFn({
      horizonUrl,
      network: 'testnet',
      assetIdentifier: demoAsset,
      transactionEvidence: txEvidence,
      store,
    });

    return c.json({ transaction: txEvidence, snapshot }, 201);
  });

  app.get('/api/blend/tracked', async (c) => {
    if (!getTrackedBlend) {
      return c.json(
        {
          status: 'unavailable',
          message:
            'Tracked Blend V2 indexer is not enabled in this server configuration. ' +
            'Arbitrary Blend supplier enumeration requires an external event indexer beyond Soroban RPC 7-day retention.',
        },
        503
      );
    }
    const result = await getTrackedBlend();
    return c.json(result);
  });

  return app;
}
