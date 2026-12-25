import { serve } from '@hono/node-server';
import { join } from 'node:path';
import { createTrackedBlendProvider } from '../services/blendCoverageService.js';
import { DemoTransferService } from '../services/demoTransferService.js';
import { JsonFileSnapshotStore } from '../services/snapshotStore.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT ?? 3001);
const HORIZON_URL = process.env.HORIZON_URL ?? 'https://horizon-testnet.stellar.org';
const SOROBAN_RPC_URL = process.env.SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org';
const NETWORK = (process.env.STELLAR_NETWORK === 'mainnet' ? 'mainnet' : 'testnet') as
  | 'testnet'
  | 'mainnet';
const DATA_DIR = process.env.THROUGHLINE_DATA_DIR ?? join(process.cwd(), 'data');
const DEMO_ENV_PATH = process.env.DEMO_ENV_PATH ?? join(process.cwd(), '.env.demo');
const DEMO_META_PATH = join(DATA_DIR, 'demo-asset.json');

async function main() {
  const store = new JsonFileSnapshotStore(DATA_DIR);
  const demoService = await DemoTransferService.create({
    horizonUrl: HORIZON_URL,
    demoEnvPath: DEMO_ENV_PATH,
    demoMetaPath: DEMO_META_PATH,
  });

  const app = createApp({
    store,
    horizonUrl: HORIZON_URL,
    sorobanRpcUrl: SOROBAN_RPC_URL,
    network: NETWORK,
    demoService,
    getTrackedBlend: createTrackedBlendProvider(SOROBAN_RPC_URL),
  });

  const demoInfo = demoService.getPublicInfo();
  console.log(`Throughline API listening on http://localhost:${PORT}`);
  console.log(`  Network:         ${NETWORK} (${HORIZON_URL})`);
  console.log(`  Data dir:        ${DATA_DIR}`);
  console.log(
    `  Demo THRL asset: ${demoInfo.assetCanonical ?? '(not seeded yet — run npm run demo:seed)'}`
  );
  console.log(`  Demo transfers:  ${demoInfo.transfersEnabled ? 'enabled' : 'disabled'}`);

  serve({
    fetch: app.fetch,
    port: PORT,
  });
}

main().catch((err) => {
  console.error('Failed to start Throughline API:', err);
  process.exit(1);
});
