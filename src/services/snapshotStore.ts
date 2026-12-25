import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SerializedReconciliationReport } from '../core/serialization.js';
import type { CaptureMode } from '../types.js';

export interface TransactionEvidence {
  txHash: string;
  ledger: number;
  description: string;
  source?: string;
  destination?: string;
  amountFormatted?: string;
  submittedAt: string;
}

export interface StoredSnapshot {
  id: string;
  assetCanonical: string;
  assetCode: string;
  assetIssuer: string;
  network: 'testnet' | 'mainnet' | 'fixture';
  ledger: number;
  capturedAt: string;
  captureMode: CaptureMode;
  reconciled: boolean;
  discrepancyStroops: string;
  totalSupplyStroops: string;
  totalSupplyFormatted: string;
  attributedTotalFormatted: string;
  attributedPercent: string;
  unresolvedTotalFormatted: string;
  unresolvedPercent: string;
  holderCount: number;
  unresolvedCount: number;
  sacContractId?: string;
  transactionEvidence?: TransactionEvidence;
  report: SerializedReconciliationReport;
}

export interface SnapshotSummary {
  id: string;
  assetCanonical: string;
  assetCode: string;
  assetIssuer: string;
  network: 'testnet' | 'mainnet' | 'fixture';
  ledger: number;
  capturedAt: string;
  captureMode: CaptureMode;
  reconciled: boolean;
  discrepancyStroops: string;
  totalSupplyFormatted: string;
  attributedTotalFormatted: string;
  attributedPercent: string;
  unresolvedTotalFormatted: string;
  unresolvedPercent: string;
  holderCount: number;
  unresolvedCount: number;
  sacContractId?: string;
  hasTransactionEvidence: boolean;
}

export interface SnapshotStore {
  save(snapshot: StoredSnapshot): Promise<void>;
  getById(id: string): Promise<StoredSnapshot | null>;
  listByAsset(assetCanonical: string): Promise<SnapshotSummary[]>;
  listAll(): Promise<SnapshotSummary[]>;
  listRecentAssets(limit?: number): Promise<SnapshotSummary[]>;
  getLatestByAsset(assetCanonical: string): Promise<StoredSnapshot | null>;
}

export class StoreCorruptionError extends Error {
  readonly code = 'STORE_CORRUPTION_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'StoreCorruptionError';
  }
}

const SAFE_ID_RE = /^[a-zA-Z0-9._-]+$/;

export function assertSafeId(id: string): void {
  if (!SAFE_ID_RE.test(id) || id.includes('..')) {
    throw new StoreCorruptionError(`Invalid snapshot ID format: "${id}"`);
  }
}

export function toSnapshotSummary(s: StoredSnapshot): SnapshotSummary {
  return {
    id: s.id,
    assetCanonical: s.assetCanonical,
    assetCode: s.assetCode,
    assetIssuer: s.assetIssuer,
    network: s.network,
    ledger: s.ledger,
    capturedAt: s.capturedAt,
    captureMode: s.captureMode,
    reconciled: s.reconciled,
    discrepancyStroops: s.discrepancyStroops,
    totalSupplyFormatted: s.totalSupplyFormatted,
    attributedTotalFormatted: s.attributedTotalFormatted,
    attributedPercent: s.attributedPercent,
    unresolvedTotalFormatted: s.unresolvedTotalFormatted,
    unresolvedPercent: s.unresolvedPercent,
    holderCount: s.holderCount,
    unresolvedCount: s.unresolvedCount,
    sacContractId: s.sacContractId,
    hasTransactionEvidence: Boolean(s.transactionEvidence),
  };
}

export function isValidStoredSnapshot(val: unknown): val is StoredSnapshot {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.assetCanonical === 'string' &&
    typeof obj.ledger === 'number' &&
    typeof obj.reconciled === 'boolean' &&
    typeof obj.capturedAt === 'string' &&
    Boolean(obj.report) &&
    typeof obj.report === 'object'
  );
}

/**
 * Atomic JSON file-based snapshot store.
 * Writes via temp file + rename so crashes never leave half-written JSON.
 * Suitable for single-node hackathon MVP with zero native database dependencies.
 */
export class JsonFileSnapshotStore implements SnapshotStore {
  private readonly snapshotsDir: string;

  constructor(baseDir: string) {
    this.snapshotsDir = join(baseDir, 'snapshots');
  }

  private async ensureDir(): Promise<void> {
    await mkdir(this.snapshotsDir, { recursive: true });
  }

  private snapshotPath(id: string): string {
    assertSafeId(id);
    return join(this.snapshotsDir, `${id}.json`);
  }

  async save(snapshot: StoredSnapshot): Promise<void> {
    await this.ensureDir();
    const target = this.snapshotPath(snapshot.id);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    const payload = JSON.stringify(snapshot, null, 2);

    try {
      await writeFile(tmp, payload, 'utf8');
      await rename(tmp, target);
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  async getById(id: string): Promise<StoredSnapshot | null> {
    assertSafeId(id);
    const target = this.snapshotPath(id);
    let raw: string;
    try {
      raw = await readFile(target, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new StoreCorruptionError(`Snapshot file "${id}.json" contains invalid JSON.`);
    }

    if (!isValidStoredSnapshot(parsed)) {
      throw new StoreCorruptionError(`Snapshot file "${id}.json" failed schema validation.`);
    }
    return parsed;
  }

  async listAll(): Promise<SnapshotSummary[]> {
    await this.ensureDir();
    const files = (await readdir(this.snapshotsDir)).filter((f) => f.endsWith('.json'));
    const summaries: SnapshotSummary[] = [];

    for (const file of files) {
      const id = file.slice(0, -'.json'.length);
      if (!SAFE_ID_RE.test(id)) continue;
      const snap = await this.getById(id);
      if (snap) {
        summaries.push(toSnapshotSummary(snap));
      }
    }

    summaries.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt) || b.ledger - a.ledger);
    return summaries;
  }

  async listByAsset(assetCanonical: string): Promise<SnapshotSummary[]> {
    const all = await this.listAll();
    return all.filter((s) => s.assetCanonical === assetCanonical);
  }

  async listRecentAssets(limit = 10): Promise<SnapshotSummary[]> {
    const all = await this.listAll();
    const seen = new Set<string>();
    const recent: SnapshotSummary[] = [];
    for (const s of all) {
      if (seen.has(s.assetCanonical)) continue;
      seen.add(s.assetCanonical);
      recent.push(s);
      if (recent.length >= limit) break;
    }
    return recent;
  }

  async getLatestByAsset(assetCanonical: string): Promise<StoredSnapshot | null> {
    const list = await this.listByAsset(assetCanonical);
    if (list.length === 0) return null;
    return this.getById(list[0].id);
  }
}
