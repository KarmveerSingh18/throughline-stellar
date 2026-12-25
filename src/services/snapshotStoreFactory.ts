import {
  createPgPool,
  PostgresSnapshotStore,
  type PgPoolLike,
} from './postgresSnapshotStore.js';
import { JsonFileSnapshotStore, type SnapshotStore } from './snapshotStore.js';

export interface SnapshotStoreSelection {
  store: SnapshotStore;
  kind: 'postgres' | 'json';
  close: () => Promise<void>;
}

export interface CreateSnapshotStoreOptions {
  databaseUrl?: string;
  dataDir: string;
  nodeEnv?: string;
  isRender?: boolean;
  poolFactory?: (databaseUrl: string) => PgPoolLike;
}

/**
 * Explicitly selects snapshot persistence:
 * - DATABASE_URL set -> PostgreSQL (initialized idempotently before serving traffic)
 * - DATABASE_URL missing in production -> fail startup loudly (never silently use ephemeral FS)
 * - DATABASE_URL missing in local dev/test -> JsonFileSnapshotStore under dataDir
 */
export async function createSnapshotStore(
  options: CreateSnapshotStoreOptions
): Promise<SnapshotStoreSelection> {
  const databaseUrl = options.databaseUrl?.trim();
  const isProduction = options.nodeEnv === 'production' || options.isRender === true;

  if (databaseUrl) {
    const pool = (options.poolFactory ?? createPgPool)(databaseUrl);
    const store = new PostgresSnapshotStore(pool);
    await store.init();
    return {
      store,
      kind: 'postgres',
      close: () => store.close(),
    };
  }

  if (isProduction) {
    throw new Error(
      'DATABASE_URL is required in production. Refusing to fall back to ephemeral local JSON storage.'
    );
  }

  return {
    store: new JsonFileSnapshotStore(options.dataDir),
    kind: 'json',
    close: async () => undefined,
  };
}
