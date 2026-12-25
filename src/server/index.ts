import { serve } from '@hono/node-server';
import { join } from 'node:path';
import { createTrackedBlendProvider } from '../services/blendCoverageService.js';
import { DemoTransferService } from '../services/demoTransferService.js';
import { JsonFileSnapshotStore } from '../services/snapshotStore.js';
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
const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.FRONTEND_ORIGIN);
const ENABLE_DEMO_TRANSFERS = process.env.ENABLE_DEMO_TRANSFERS === 'true';
const DEMO_ENV_PATH = process.env.DEMO_ENV_PATH ?? join(process.cwd(), '.env.demo');
const DEMO_META_PATH = join(DATA_DIR, 'demo-asset.json');

async function main() {
  const store = new JsonFileSnapshotStore(DATA_DIR);
  const demoService = await DemoTransferService.create({
    horizonUrl: HORIZON_URL,
    demoEnvPath: ENABLE_DEMO_TRANSFERS ? DEMO_ENV_PATH : undefined,
    demoMetaPath: DEMO_META_PATH,
    allowTransfers: ENABLE_DEMO_TRANSFERS,
  });

  const app = createApp({
    store,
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
  console.log(`  Data dir:        ${DATA_DIR}`);
  console.log(
    `  CORS origins:    ${ALLOWED_ORIGINS.length > 0 ? ALLOWED_ORIGINS.join(', ') : '(localhost dev defaults only)'}`
  );
  console.log(
    `  Demo THRL asset: ${demoInfo.assetCanonical ?? '(not seeded yet — run npm run demo:seed)'}`
  );
  console.log(`  Demo transfers:  ${demoInfo.transfersEnabled ? 'enabled' : 'disabled'}`);

  serve({
    fetch: app.fetch,
    hostname: HOST,
    port: PORT,
  });
}

main().catch((err) => {
  console.error('Failed to start Throughline API:', err);
  process.exit(1);
});
