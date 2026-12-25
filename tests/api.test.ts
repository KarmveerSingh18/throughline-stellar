/**
 * Integration tests for the Throughline HTTP API (`src/server/app.ts`).
 * Uses a temporary snapshot store and clearly labeled fixture snapshots.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serializeReconciliationReport } from '../src/core/serialization.js';
import { parseCanonicalAsset } from '../src/core/validation.js';
import { parseAssetAmount } from '../src/precision.js';
import { reconcileOwnership } from '../src/reconcile.js';
import { createApp, parseAllowedOrigins } from '../src/server/app.js';
import { DemoTransferService } from '../src/services/demoTransferService.js';
import {
  JsonFileSnapshotStore,
  type StoredSnapshot,
} from '../src/services/snapshotStore.js';
import { ATTRIBUTION_POLICY_SUMMARY, ATTRIBUTION_POLICY_VERSION } from '../src/types.js';

const ISSUER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const ASSET = parseCanonicalAsset(`THRL:${ISSUER}`);

function makeSnap(id: string, ledger: number, alice: string, charlie: string): StoredSnapshot {
  const report = reconcileOwnership({
    asset: ASSET,
    ledger,
    totalSupply: parseAssetAmount('1000.0000000'),
    captureMetadata: {
      captureMode: 'best_effort_current',
      captureModeReason: 'Fixture',
      network: 'fixture',
      startLedger: ledger,
      endLedger: ledger,
      ledgerDrifted: false,
      capturedAt: `2026-12-23T06:0${ledger % 10}:00.000Z`,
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
            id: `direct:${ASSET.canonical}:GALICE`,
            owner: 'GALICE',
            amount: parseAssetAmount(alice),
            category: 'direct_wallet',
            sourceId: 'trustline',
            attributed: true,
          },
          {
            id: `direct:${ASSET.canonical}:GCHARLIE`,
            owner: 'GCHARLIE',
            amount: parseAssetAmount(charlie),
            category: 'direct_wallet',
            sourceId: 'trustline',
            attributed: true,
          },
        ],
        unresolved: [
          {
            id: `cb_multi:${ASSET.canonical}:cb1`,
            amount: parseAssetAmount('100.0000000'),
            reason: 'claimable_balance_multiple_claimants',
            sourceId: 'cb1',
            candidates: ['GALICE', 'GCHARLIE'],
            detail: '2 claimants',
          },
        ],
        warnings: [],
      },
    ],
  });

  const serialized = serializeReconciliationReport(report);
  return {
    id,
    assetCanonical: ASSET.canonical,
    assetCode: ASSET.code,
    assetIssuer: ASSET.issuer,
    network: 'fixture',
    ledger,
    capturedAt: `2026-12-23T06:0${ledger % 10}:00.000Z`,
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

describe('M3 Throughline HTTP API', () => {
  let dir = '';
  let store: JsonFileSnapshotStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'throughline-api-'));
    store = new JsonFileSnapshotStore(dir);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('serves health, recent assets, snapshots, holders pagination/filtering, and diff', async () => {
    const s1 = makeSnap('snap_api_1', 100, '600.0000000', '300.0000000');
    const s2 = makeSnap('snap_api_2', 102, '625.0000000', '275.0000000');
    await store.save(s1);
    await store.save(s2);

    const app = createApp({
      store,
      horizonUrl: 'https://horizon-testnet.stellar.org',
      sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
      network: 'testnet',
    });

    const health = await app.request('/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok', network: 'testnet' });

    const recent = await (await app.request('/api/assets/recent')).json();
    expect(recent.assets).toHaveLength(1);
    expect(recent.assets[0].id).toBe('snap_api_2');

    // Filter holders to unresolved only
    const holdersRes = await app.request(
      '/api/snapshots/snap_api_2/holders?status=unresolved&page=1&pageSize=1'
    );
    expect(holdersRes.status).toBe(200);
    const holders = await holdersRes.json();
    expect(holders.total).toBe(1);
    expect(holders.items[0].ownerOrReason).toBe('claimable_balance_multiple_claimants');

    // Compare two snapshots
    const diffRes = await app.request('/api/snapshots/compare?from=snap_api_1&to=snap_api_2');
    expect(diffRes.status).toBe(200);
    const diff = await diffRes.json();
    expect(diff.totalSupply.deltaStroops).toBe('0');
    expect(diff.holderDeltas.find((h: { owner: string }) => h.owner === 'GALICE').deltaFormatted).toBe(
      '+25.0000000'
    );
  });

  it('returns 400 on invalid asset identifier and 404 on missing snapshot', async () => {
    const app = createApp({
      store,
      horizonUrl: 'https://horizon-testnet.stellar.org',
      sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
      network: 'testnet',
    });

    const bad = await app.request('/api/snapshots/capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ asset: 'NOT_A_VALID_ASSET' }),
    });
    expect(bad.status).toBe(400);

    const missing = await app.request('/api/snapshots/does_not_exist');
    expect(missing.status).toBe(404);
  });

  it('returns 403 for demo transfers when credentials are not configured', async () => {
    const app = createApp({
      store,
      horizonUrl: 'https://horizon-testnet.stellar.org',
      sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
      network: 'testnet',
    });

    const res = await app.request('/api/demo/transfer', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ direction: 'charlie_to_alice', amount: '5.0000000' }),
    });
    expect(res.status).toBe(403);
  });

  it('captures live snapshots via injected captureFn on POST /api/snapshots/capture', async () => {
    const app = createApp({
      store,
      horizonUrl: 'https://horizon-testnet.stellar.org',
      sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
      network: 'testnet',
      captureFn: async (opts) => {
        const snap = makeSnap('snap_captured', 200, '700.0000000', '200.0000000');
        await opts.store?.save(snap);
        return snap;
      },
    });

    const res = await app.request('/api/snapshots/capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ asset: ASSET.canonical }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toBe('snap_captured');
    expect(body.reconciled).toBe(true);
  });

  it('allows explicitly configured CORS origins, handles OPTIONS preflight, and rejects unconfigured origins', async () => {
    const origins = parseAllowedOrigins('https://throughline.example.com/, *,  https://alt.example.com ');
    expect(origins).toEqual(['https://throughline.example.com', 'https://alt.example.com']);

    const app = createApp({
      store,
      horizonUrl: 'https://horizon-testnet.stellar.org',
      sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
      network: 'testnet',
      allowedOrigins: origins,
    });

    // Configured production origin
    const allowedRes = await app.request('/api/health', {
      headers: { Origin: 'https://throughline.example.com' },
    });
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe(
      'https://throughline.example.com'
    );

    // Preflight OPTIONS for allowed origin
    const preflightRes = await app.request('/api/snapshots/capture', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://throughline.example.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('access-control-allow-origin')).toBe(
      'https://throughline.example.com'
    );

    // Localhost dev origin still works
    const localRes = await app.request('/api/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(localRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');

    // Unconfigured origin is not echoed
    const rejectedRes = await app.request('/api/health', {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(rejectedRes.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('keeps DemoTransferService disabled by default when allowTransfers is false', async () => {
    const svc = await DemoTransferService.create({
      horizonUrl: 'https://horizon-testnet.stellar.org',
      demoEnvPath: join(dir, 'nonexistent.env'),
      demoMetaPath: join(dir, 'nonexistent.json'),
    });
    expect(svc.isTransferEnabled()).toBe(false);
    expect(svc.getPublicInfo()).toEqual({ enabled: false, transfersEnabled: false });

    const app = createApp({
      store,
      horizonUrl: 'https://horizon-testnet.stellar.org',
      sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
      network: 'testnet',
      demoService: svc,
    });
    const res = await app.request('/api/demo/transfer', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ direction: 'charlie_to_alice', amount: '1.0000000' }),
    });
    expect(res.status).toBe(403);
  });
});
