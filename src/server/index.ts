import { serve } from '@hono/node-server';
import { join } from 'node:path';
import { createTrackedBlendProvider } from '../services/blendCoverageService.js';
import { DemoTransferService } from '../services/demoTransferService.js';
import { createSnapshotStore } from '../services/snapshotStoreFactory.js';
import { createApp, parseAllowedOrigins } from './app.js';

function resolvePort(raw?: string): number {
  if (!raw) return 3001;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT value: "${raw}". Expected an integer between 1 and 65535.`);
  }
  return parsed;
}

const PORT = resolvePort(process.env.PORT);
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const HORIZON_URL = process.env.HORIZON_URL ?? 'https://horizon-testnet.stellar.org';
const SOROBAN_RPC_URL = process.env.SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org';
const NETWORK = (process.env.STELLAR_NETWORK === 'mainnet' ? 'mainnet' : 'testnet') as
  | 'testnet'
  | 'mainnet';
const DATA_DIR = process.env.THROUGHLINE_DATA_DIR ?? join(process.cwd(), 'data');
const DATABASE_URL = process.env.DATABASE_URL;
const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.FRONTEND_ORIGIN);
const ENABLE_DEMO_TRANSFERS = process.env.ENABLE_DEMO_TRANSFERS === 'true';
const DEMO_ENV_PATH = process.env.DEMO_ENV_PATH ?? join(process.cwd(), '.env.demo');
const DEMO_META_PATH = join(DATA_DIR, 'demo-asset.json');

async function main() {
  const storage = await createSnapshotStore({
    databaseUrl: DATABASE_URL,
    dataDir: DATA_DIR,
    nodeEnv: process.env.NODE_ENV,
    isRender: Boolean(process.env.RENDER),
  });

  const demoService = await DemoTransferService.create({
    horizonUrl: HORIZON_URL,
    demoEnvPath: ENABLE_DEMO_TRANSFERS ? DEMO_ENV_PATH : undefined,
    demoMetaPath: DEMO_META_PATH,
    allowTransfers: ENABLE_DEMO_TRANSFERS,
  });

  const app = createApp({
    store: storage.store,
    horizonUrl: HORIZON_URL,
    sorobanRpcUrl: SOROBAN_RPC_URL,
    network: NETWORK,
    allowedOrigins: ALLOWED_ORIGINS,
    demoService,
    getTrackedBlend: createTrackedBlendProvider(SOROBAN_RPC_URL),
  });

  const demoInfo = demoService.getPublicInfo();
  console.log(`Throughline API listening on http://${HOST}:${PORT}`);
  console.log(`  Network:         ${NETWORK} (${HORIZON_URL})`);
  console.log(
    `  Snapshot store:  ${storage.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : `JSON file (${DATA_DIR})`}`
  );
  console.log(
    `  CORS origins:    ${ALLOWED_ORIGINS.length > 0 ? ALLOWED_ORIGINS.join(', ') : '(localhost dev defaults only)'}`
  );
  console.log(
    `  Demo THRL asset: ${demoInfo.assetCanonical ?? '(not seeded yet — run npm run demo:seed)'}`
  );
  console.log(`  Demo transfers:  ${demoInfo.transfersEnabled ? 'enabled' : 'disabled'}`);

  const server = serve({
    fetch: app.fetch,
    hostname: HOST,
    port: PORT,
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down Throughline API...`);
    try {
      server.close();
      await storage.close();
    } catch (err) {
      console.error('Error during shutdown:', err);
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Failed to start Throughline API:', err);
  process.exit(1);
});
