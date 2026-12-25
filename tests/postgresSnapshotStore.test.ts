/**
 * Unit tests for PostgresSnapshotStore and createSnapshotStore using an in-memory mocked pool.
 * No live Neon/PostgreSQL connection is required.
 */
import { describe, expect, it } from 'vitest';
import { serializeReconciliationReport } from '../src/core/serialization.js';
import { parseCanonicalAsset } from '../src/core/validation.js';
import { parseAssetAmount } from '../src/precision.js';
import { reconcileOwnership } from '../src/reconcile.js';
import {
  PostgresSnapshotStore,
  type PgPoolLike,
  type PgQueryResult,
} from '../src/services/postgresSnapshotStore.js';
import {
  JsonFileSnapshotStore,
  StoreCorruptionError,
  type StoredSnapshot,
} from '../src/services/snapshotStore.js';
import { createSnapshotStore } from '../src/services/snapshotStoreFactory.js';
import { ATTRIBUTION_POLICY_SUMMARY, ATTRIBUTION_POLICY_VERSION } from '../src/types.js';

const ISSUER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

function makeSnapshot(
  id: string,
  code: string,
  ledger: number,
  capturedAt: string,
  amount = '1000.0000000'
): StoredSnapshot {
  const asset = parseCanonicalAsset(`${code}:${ISSUER}`);
  const report = reconcileOwnership({
    asset,
    ledger,
    totalSupply: parseAssetAmount(amount),
    captureMetadata: {
      captureMode: 'best_effort_current',
      captureModeReason: 'Fixture',
      network: 'fixture',
      startLedger: ledger,
      endLedger: ledger,
      ledgerDrifted: false,
      capturedAt,
      dataSources: ['fixture'],
      policyVersion: ATTRIBUTION_POLICY_VERSION,
      policySummary: ATTRIBUTION_POLICY_SUMMARY,
    },
    adapters: [
      {
        adapterName: 'fixture',
        status: 'ok',
        attributed: [
          {
            id: `direct:${asset.canonical}:GALICE`,
            owner: 'GALICE',
            amount: parseAssetAmount(amount),
            category: 'direct_wallet',
            sourceId: 'trustline',
            attributed: true,
          },
        ],
        unresolved: [],
        warnings: [],
      },
    ],
  });
  const serialized = serializeReconciliationReport(report);
  return {
    id,
    assetCanonical: asset.canonical,
    assetCode: asset.code,
    assetIssuer: asset.issuer,
    network: 'fixture',
    ledger,
    capturedAt,
    captureMode: 'best_effort_current',
    reconciled: serialized.reconciled,
    discrepancyStroops: serialized.discrepancyStroops,
    totalSupplyStroops: serialized.totalSupplyStroops,
    totalSupplyFormatted: serialized.totalSupplyFormatted,
    attributedTotalFormatted: serialized.attributedTotalFormatted,
    attributedPercent: serialized.attributedPercent,
    unresolvedTotalFormatted: serialized.unresolvedTotalFormatted,
    unresolvedPercent: serialized.unresolvedPercent,
    holderCount: serialized.attributedEntries.length,
    unresolvedCount: serialized.unresolvedEntries.length,
    report: serialized,
  };
}

interface MockRow {
  id: string;
  asset_canonical: string;
  ledger: number;
  captured_at: string;
  payload: StoredSnapshot | string;
}

function createMockPool() {
  const rows = new Map<string, MockRow>();
  const ddlCalls: string[] = [];
  let closed = false;
  let nextError: Error | null = null;

  const pool: PgPoolLike = {
    async query<R = Record<string, unknown>>(
      text: string,
      values: unknown[] = []
    ): Promise<PgQueryResult<R>> {
      if (nextError) {
        const err = nextError;
        nextError = null;
        throw err;
      }
      const sql = text.trim();
      if (sql.startsWith('CREATE TABLE') || sql.startsWith('CREATE INDEX')) {
        ddlCalls.push(sql);
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO snapshots')) {
        const [id, assetCanonical, , , , ledger, capturedAt, , , , payloadJson] = values as [
          string,
          string,
          string,
          string,
          string,
          number,
          string,
          string,
          boolean,
          string,
          string,
        ];
        rows.set(id, {
          id,
          asset_canonical: assetCanonical,
          ledger,
          captured_at: capturedAt,
          payload: JSON.parse(payloadJson) as StoredSnapshot,
        });
        return { rows: [] };
      }
      if (sql.includes('WHERE id = $1')) {
        const found = rows.get(values[0] as string);
        return { rows: (found ? [{ id: found.id, payload: found.payload }] : []) as R[] };
      }
      if (sql.includes('DISTINCT ON (asset_canonical)')) {
        const sorted = Array.from(rows.values()).sort(
          (a, b) => b.captured_at.localeCompare(a.captured_at) || b.ledger - a.ledger
        );
        const seen = new Set<string>();
        const latest: MockRow[] = [];
        for (const r of sorted) {
          if (seen.has(r.asset_canonical)) continue;
          seen.add(r.asset_canonical);
          latest.push(r);
          if (latest.length >= (values[0] as number)) break;
        }
        return { rows: latest.map((r) => ({ id: r.id, payload: r.payload })) as R[] };
      }
      if (sql.includes('WHERE asset_canonical = $1')) {
        const filtered = Array.from(rows.values())
          .filter((r) => r.asset_canonical === values[0])
          .sort((a, b) => b.captured_at.localeCompare(a.captured_at) || b.ledger - a.ledger);
        const limited = sql.includes('LIMIT 1') ? filtered.slice(0, 1) : filtered;
        return { rows: limited.map((r) => ({ id: r.id, payload: r.payload })) as R[] };
      }
      const all = Array.from(rows.values()).sort(
        (a, b) => b.captured_at.localeCompare(a.captured_at) || b.ledger - a.ledger
      );
      return { rows: all.map((r) => ({ id: r.id, payload: r.payload })) as R[] };
    },
    async end() {
      closed = true;
    },
  };

  return {
    pool,
    rows,
    ddlCalls,
    isClosed: () => closed,
    failNextWith: (err: Error) => {
      nextError = err;
    },
  };
}

describe('PostgresSnapshotStore', () => {
  it('initializes schema idempotently once even under concurrent calls', async () => {
    const mock = createMockPool();
    const store = new PostgresSnapshotStore(mock.pool);
    await Promise.all([store.init(), store.init(), store.init()]);
    expect(mock.ddlCalls.length).toBe(4);
    expect(mock.ddlCalls[0]).toContain('CREATE TABLE IF NOT EXISTS snapshots');
  });

  it('round-trips complete snapshot JSON and upserts duplicate IDs', async () => {
    const mock = createMockPool();
    const store = new PostgresSnapshotStore(mock.pool);
    const snap1 = makeSnapshot('snap_pg_1', 'THRL', 100, '2026-12-25T10:00:00.000Z', '1000.0000001');
    await store.save(snap1);

    const loaded = await store.getById('snap_pg_1');
    expect(loaded).toEqual(snap1);
    expect(loaded?.totalSupplyStroops).toBe('10000000001');

    // Re-saving same ID updates cleanly (no duplicate-key failure)
    const snap1Updated = makeSnapshot('snap_pg_1', 'THRL', 101, '2026-12-25T10:01:00.000Z', '999.0000000');
    await store.save(snap1Updated);
    const reloaded = await store.getById('snap_pg_1');
    expect(reloaded?.ledger).toBe(101);
    expect(reloaded?.totalSupplyFormatted).toBe('999.0000000');
  });

  it('lists, filters by asset, returns recent per asset, and gets latest', async () => {
    const mock = createMockPool();
    const store = new PostgresSnapshotStore(mock.pool);
    const s1 = makeSnapshot('snap_a1', 'THRL', 100, '2026-12-25T10:00:00.000Z');
    const s2 = makeSnapshot('snap_a2', 'THRL', 105, '2026-12-25T10:05:00.000Z');
    const s3 = makeSnapshot('snap_b1', 'USDC', 103, '2026-12-25T10:03:00.000Z');
    await store.save(s1);
    await store.save(s2);
    await store.save(s3);

    expect((await store.listAll()).map((s) => s.id)).toEqual(['snap_a2', 'snap_b1', 'snap_a1']);
    expect((await store.listByAsset(s1.assetCanonical)).map((s) => s.id)).toEqual([
      'snap_a2',
      'snap_a1',
    ]);
    expect((await store.listRecentAssets(10)).map((s) => s.id)).toEqual(['snap_a2', 'snap_b1']);
    expect((await store.getLatestByAsset(s1.assetCanonical))?.id).toBe('snap_a2');
    expect(await store.getById('missing_id')).toBeNull();
  });

  it('rejects invalid IDs, flags corrupt payloads, and propagates database errors', async () => {
    const mock = createMockPool();
    const store = new PostgresSnapshotStore(mock.pool);

    await expect(store.getById('../escape')).rejects.toThrow(StoreCorruptionError);

    mock.rows.set('corrupt_1', {
      id: 'corrupt_1',
      asset_canonical: 'BAD',
      ledger: 1,
      captured_at: '2026-12-25T10:00:00.000Z',
      payload: '{"invalid":true}',
    });
    await expect(store.getById('corrupt_1')).rejects.toThrow(StoreCorruptionError);

    mock.failNextWith(new Error('connection reset by peer'));
    await expect(store.listAll()).rejects.toThrow('connection reset by peer');

    await store.close();
    expect(mock.isClosed()).toBe(true);
  });
});

describe('createSnapshotStore selection', () => {
  it('selects PostgresSnapshotStore when DATABASE_URL is configured', async () => {
    const mock = createMockPool();
    const sel = await createSnapshotStore({
      databaseUrl: 'postgresql://user:pass@ep-example.neon.tech/neondb?sslmode=require',
      dataDir: './data',
      nodeEnv: 'production',
      poolFactory: () => mock.pool,
    });
    expect(sel.kind).toBe('postgres');
    expect(sel.store).toBeInstanceOf(PostgresSnapshotStore);
    expect(mock.ddlCalls.length).toBe(4);
    await sel.close();
    expect(mock.isClosed()).toBe(true);
  });

  it('falls back to JsonFileSnapshotStore in local development when DATABASE_URL is absent', async () => {
    const sel = await createSnapshotStore({
      dataDir: './data',
      nodeEnv: 'development',
    });
    expect(sel.kind).toBe('json');
    expect(sel.store).toBeInstanceOf(JsonFileSnapshotStore);
    await sel.close();
  });

  it('fails startup loudly in production when DATABASE_URL is missing', async () => {
    await expect(
      createSnapshotStore({
        dataDir: './data',
        nodeEnv: 'production',
      })
    ).rejects.toThrow(/DATABASE_URL is required in production/);

    await expect(
      createSnapshotStore({
        dataDir: './data',
        isRender: true,
      })
    ).rejects.toThrow(/DATABASE_URL is required in production/);
  });
});
