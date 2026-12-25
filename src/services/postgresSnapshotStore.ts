import pg from 'pg';
import {
  assertSafeId,
  isValidStoredSnapshot,
  StoreCorruptionError,
  toSnapshotSummary,
  type SnapshotStore,
  type SnapshotSummary,
  type StoredSnapshot,
} from './snapshotStore.js';

const { Pool } = pg;

export interface PgQueryResult<R = Record<string, unknown>> {
  rows: R[];
}

export interface PgPoolLike {
  query<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<PgQueryResult<R>>;
  end(): Promise<void>;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS snapshots (
    id TEXT PRIMARY KEY,
    asset_canonical TEXT NOT NULL,
    asset_code TEXT NOT NULL,
    asset_issuer TEXT NOT NULL,
    network TEXT NOT NULL,
    ledger BIGINT NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL,
    capture_mode TEXT NOT NULL,
    reconciled BOOLEAN NOT NULL,
    discrepancy_stroops TEXT NOT NULL,
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_snapshots_asset_captured
    ON snapshots (asset_canonical, captured_at DESC, ledger DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_snapshots_captured
    ON snapshots (captured_at DESC, ledger DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_snapshots_network
    ON snapshots (network)`,
];

function isLocalConnection(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

export function createPgPool(databaseUrl: string): PgPoolLike {
  const local = isLocalConnection(databaseUrl);
  return new Pool({
    connectionString: databaseUrl,
    // Verify TLS certificates for remote databases (e.g., Neon PostgreSQL).
    // Only skip TLS for explicit localhost connections.
    ssl: local ? undefined : { rejectUnauthorized: true },
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
}

function parsePayloadRow(id: string, payload: unknown): StoredSnapshot {
  const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!isValidStoredSnapshot(parsed)) {
    throw new StoreCorruptionError(
      `Snapshot record "${id}" in PostgreSQL failed schema validation.`
    );
  }
  return parsed;
}

/**
 * PostgreSQL-backed SnapshotStore for persistent deployments (e.g., Neon + Render).
 * Stores the complete original StoredSnapshot JSON in JSONB without dropping fields
 * and preserves exact stringified integer base-unit representations.
 */
export class PostgresSnapshotStore implements SnapshotStore {
  private readonly pool: PgPoolLike;
  private initPromise: Promise<void> | null = null;

  constructor(pool: PgPoolLike) {
    this.pool = pool;
  }

  /**
   * Idempotently creates the snapshots table and indexes.
   * Safe to call concurrently during startup.
   */
  async init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        for (const sql of SCHEMA_STATEMENTS) {
          await this.pool.query(sql);
        }
      })().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async save(snapshot: StoredSnapshot): Promise<void> {
    await this.init();
    assertSafeId(snapshot.id);

    await this.pool.query(
      `INSERT INTO snapshots (
        id,
        asset_canonical,
        asset_code,
        asset_issuer,
        network,
        ledger,
        captured_at,
        capture_mode,
        reconciled,
        discrepancy_stroops,
        payload
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        asset_canonical = EXCLUDED.asset_canonical,
        asset_code = EXCLUDED.asset_code,
        asset_issuer = EXCLUDED.asset_issuer,
        network = EXCLUDED.network,
        ledger = EXCLUDED.ledger,
        captured_at = EXCLUDED.captured_at,
        capture_mode = EXCLUDED.capture_mode,
        reconciled = EXCLUDED.reconciled,
        discrepancy_stroops = EXCLUDED.discrepancy_stroops,
        payload = EXCLUDED.payload`,
      [
        snapshot.id,
        snapshot.assetCanonical,
        snapshot.assetCode,
        snapshot.assetIssuer,
        snapshot.network,
        snapshot.ledger,
        snapshot.capturedAt,
        snapshot.captureMode,
        snapshot.reconciled,
        snapshot.discrepancyStroops,
        JSON.stringify(snapshot),
      ]
    );
  }

  async getById(id: string): Promise<StoredSnapshot | null> {
    await this.init();
    assertSafeId(id);

    const res = await this.pool.query<{ id: string; payload: unknown }>(
      `SELECT id, payload FROM snapshots WHERE id = $1 LIMIT 1`,
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;
    return parsePayloadRow(row.id, row.payload);
  }

  async listAll(): Promise<SnapshotSummary[]> {
    await this.init();

    const res = await this.pool.query<{ id: string; payload: unknown }>(
      `SELECT id, payload
       FROM snapshots
       ORDER BY captured_at DESC, ledger DESC`
    );
    return res.rows.map((row) => toSnapshotSummary(parsePayloadRow(row.id, row.payload)));
  }

  async listByAsset(assetCanonical: string): Promise<SnapshotSummary[]> {
    await this.init();

    const res = await this.pool.query<{ id: string; payload: unknown }>(
      `SELECT id, payload
       FROM snapshots
       WHERE asset_canonical = $1
       ORDER BY captured_at DESC, ledger DESC`,
      [assetCanonical]
    );
    return res.rows.map((row) => toSnapshotSummary(parsePayloadRow(row.id, row.payload)));
  }

  async listRecentAssets(limit = 10): Promise<SnapshotSummary[]> {
    await this.init();

    const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 10;
    const res = await this.pool.query<{ id: string; payload: unknown }>(
      `SELECT id, payload
       FROM (
         SELECT DISTINCT ON (asset_canonical) id, payload, captured_at, ledger
         FROM snapshots
         ORDER BY asset_canonical, captured_at DESC, ledger DESC
       ) latest
       ORDER BY captured_at DESC, ledger DESC
       LIMIT $1`,
      [safeLimit]
    );
    return res.rows.map((row) => toSnapshotSummary(parsePayloadRow(row.id, row.payload)));
  }

  async getLatestByAsset(assetCanonical: string): Promise<StoredSnapshot | null> {
    await this.init();

    const res = await this.pool.query<{ id: string; payload: unknown }>(
      `SELECT id, payload
       FROM snapshots
       WHERE asset_canonical = $1
       ORDER BY captured_at DESC, ledger DESC
       LIMIT 1`,
      [assetCanonical]
    );
    const row = res.rows[0];
    if (!row) return null;
    return parsePayloadRow(row.id, row.payload);
  }
}
