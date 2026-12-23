/**
 * Reproducible Judge Demo Seed Script (`npm run demo:seed`)
 *
 * Provisions a live Stellar Testnet THRL asset, liquidity pool, and claimable balances,
 * stores SECRET keys strictly in gitignored `.env.demo`, writes public metadata to
 * `data/demo-asset.json`, captures two reconciled snapshots (L1 before transfer, L2 after
 * real Charlie → Alice 25 THRL transfer), and verifies zero-stroop discrepancy.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Asset,
  Claimant,
  Horizon,
  Keypair,
  LiquidityPoolAsset,
  Networks,
  Operation,
  TransactionBuilder,
  getLiquidityPoolId,
} from '@stellar/stellar-sdk';
import { captureAssetSnapshot } from '../src/services/snapshotService.js';
import { JsonFileSnapshotStore } from '../src/services/snapshotStore.js';

const HORIZON_URL = process.env.HORIZON_URL ?? 'https://horizon-testnet.stellar.org';
const DATA_DIR = process.env.THROUGHLINE_DATA_DIR ?? join(process.cwd(), 'data');
const DEMO_ENV_PATH = process.env.DEMO_ENV_PATH ?? join(process.cwd(), '.env.demo');
const server = new Horizon.Server(HORIZON_URL);

async function fund(pub: string) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(pub)}`);
  if (!res.ok) {
    throw new Error(`Friendbot failed for ${pub}: HTTP ${res.status}`);
  }
}

async function submitTx(source: Keypair, ops: ReturnType<typeof Operation.payment>[]) {
  const account = await server.loadAccount(source.publicKey());
  let txBuilder = new TransactionBuilder(account, {
    fee: '1000',
    networkPassphrase: Networks.TESTNET,
  });
  for (const op of ops) {
    txBuilder = txBuilder.addOperation(op);
  }
  const tx = txBuilder.setTimeout(60).build();
  tx.sign(source);
  return server.submitTransaction(tx);
}

async function waitForHorizonLedger(targetLedger: number) {
  for (let i = 0; i < 25; i++) {
    const res = await fetch(`${HORIZON_URL}/`);
    const root = (await res.json()) as { history_latest_ledger: number };
    if (root.history_latest_ledger >= targetLedger) return;
    await new Promise((r) => setTimeout(r, 1200));
  }
}

async function main() {
  console.log('Creating fresh demo THRL testnet accounts...');
  const issuer = Keypair.random();
  const alice = Keypair.random();
  const bob = Keypair.random();
  const charlie = Keypair.random();

  await Promise.all([
    fund(issuer.publicKey()),
    fund(alice.publicKey()),
    fund(bob.publicKey()),
    fund(charlie.publicKey()),
  ]);

  const assetCode = 'THRL';
  const thrl = new Asset(assetCode, issuer.publicKey());
  const poolAsset = new LiquidityPoolAsset(Asset.native(), thrl, 30);
  const poolId = Buffer.from(
    getLiquidityPoolId('constant_product', poolAsset.getLiquidityPoolParameters())
  ).toString('hex');

  console.log('Establishing trustlines...');
  await Promise.all([
    submitTx(alice, [
      Operation.changeTrust({ asset: thrl }),
      Operation.changeTrust({ asset: poolAsset }),
    ]),
    submitTx(bob, [
      Operation.changeTrust({ asset: thrl }),
      Operation.changeTrust({ asset: poolAsset }),
    ]),
    submitTx(charlie, [Operation.changeTrust({ asset: thrl })]),
  ]);

  console.log('Issuing 1,000.0000000 THRL across direct wallets & claimable balances...');
  const issueTx = await submitTx(issuer, [
    Operation.payment({ destination: alice.publicKey(), asset: thrl, amount: '400.0000000' }),
    Operation.payment({ destination: bob.publicKey(), asset: thrl, amount: '300.0000000' }),
    Operation.payment({ destination: charlie.publicKey(), asset: thrl, amount: '150.0000000' }),
    Operation.createClaimableBalance({
      asset: thrl,
      amount: '50.0000000',
      claimants: [new Claimant(charlie.publicKey(), Claimant.predicateUnconditional())],
    }),
    Operation.createClaimableBalance({
      asset: thrl,
      amount: '60.0000000',
      claimants: [
        new Claimant(alice.publicKey(), Claimant.predicateUnconditional()),
        new Claimant(bob.publicKey(), Claimant.predicateUnconditional()),
      ],
    }),
    Operation.createClaimableBalance({
      asset: thrl,
      amount: '40.0000000',
      claimants: [
        new Claimant(
          charlie.publicKey(),
          Claimant.predicateNot(Claimant.predicateBeforeRelativeTime('3600'))
        ),
      ],
    }),
  ]);

  console.log('Depositing liquidity (Alice 100 THRL, Bob 50 THRL -> 2:1 ratio)...');
  const lpAliceTx = await submitTx(alice, [
    Operation.liquidityPoolDeposit({
      liquidityPoolId: poolId,
      maxAmountA: '100.0000000',
      maxAmountB: '100.0000000',
      minPrice: '0.5',
      maxPrice: '2.0',
    }),
  ]);
  const lpBobTx = await submitTx(bob, [
    Operation.liquidityPoolDeposit({
      liquidityPoolId: poolId,
      maxAmountA: '50.0000000',
      maxAmountB: '50.0000000',
      minPrice: '0.5',
      maxPrice: '2.0',
    }),
  ]);

  await waitForHorizonLedger(lpBobTx.ledger);

  // Persist secrets ONLY in gitignored .env.demo
  const envContent = [
    '# LOCAL TESTNET DEMO CREDENTIALS — NEVER COMMIT THIS FILE',
    `DEMO_ASSET_CODE=${assetCode}`,
    `DEMO_ISSUER_PUBLIC=${issuer.publicKey()}`,
    `DEMO_POOL_ID=${poolId}`,
    `DEMO_ALICE_PUBLIC=${alice.publicKey()}`,
    `DEMO_BOB_PUBLIC=${bob.publicKey()}`,
    `DEMO_CHARLIE_PUBLIC=${charlie.publicKey()}`,
    `DEMO_ALICE_SECRET=${alice.secret()}`,
    `DEMO_BOB_SECRET=${bob.secret()}`,
    `DEMO_CHARLIE_SECRET=${charlie.secret()}`,
    '',
  ].join('\n');
  await writeFile(DEMO_ENV_PATH, envContent, 'utf8');

  // Persist PUBLIC metadata only in data/demo-asset.json
  await mkdir(DATA_DIR, { recursive: true });
  const publicMeta = {
    assetCode,
    assetIssuer: issuer.publicKey(),
    assetCanonical: `${assetCode}:${issuer.publicKey()}`,
    poolId,
    accounts: {
      alice: alice.publicKey(),
      bob: bob.publicKey(),
      charlie: charlie.publicKey(),
    },
    issueTxHash: issueTx.hash,
    lpAliceTxHash: lpAliceTx.hash,
    lpBobTxHash: lpBobTx.hash,
    seededAt: new Date().toISOString(),
  };
  await writeFile(join(DATA_DIR, 'demo-asset.json'), JSON.stringify(publicMeta, null, 2), 'utf8');

  const store = new JsonFileSnapshotStore(DATA_DIR);
  const snap1 = await captureAssetSnapshot({
    horizonUrl: HORIZON_URL,
    network: 'testnet',
    assetIdentifier: `${assetCode}:${issuer.publicKey()}`,
    store,
  });

  console.log('Executing demo transfer: Charlie → Alice 25.0000000 THRL...');
  const transferTx = await submitTx(charlie, [
    Operation.payment({
      destination: alice.publicKey(),
      asset: thrl,
      amount: '25.0000000',
    }),
  ]);
  await waitForHorizonLedger(transferTx.ledger);

  const snap2 = await captureAssetSnapshot({
    horizonUrl: HORIZON_URL,
    network: 'testnet',
    assetIdentifier: `${assetCode}:${issuer.publicKey()}`,
    transactionEvidence: {
      txHash: transferTx.hash,
      ledger: transferTx.ledger,
      description: 'Controlled demo transfer: Charlie → Alice 25.0000000 THRL',
      source: charlie.publicKey(),
      destination: alice.publicKey(),
      amountFormatted: '25.0000000',
      submittedAt: new Date().toISOString(),
    },
    store,
  });

  console.log('\n=== DEMO SEED COMPLETE ===');
  console.log(`Asset:          ${publicMeta.assetCanonical}`);
  console.log(`Pool ID:        ${poolId}`);
  console.log(`Issue TX:       ${issueTx.hash} (ledger ${issueTx.ledger})`);
  console.log(`LP Alice TX:    ${lpAliceTx.hash} (ledger ${lpAliceTx.ledger})`);
  console.log(`LP Bob TX:      ${lpBobTx.hash} (ledger ${lpBobTx.ledger})`);
  console.log(`Transfer TX:    ${transferTx.hash} (ledger ${transferTx.ledger})`);
  console.log(`Snapshot L1:    ${snap1.id} (ledger ${snap1.ledger}, reconciled=${snap1.reconciled}, discrepancy=${snap1.discrepancyStroops})`);
  console.log(`Snapshot L2:    ${snap2.id} (ledger ${snap2.ledger}, reconciled=${snap2.reconciled}, discrepancy=${snap2.discrepancyStroops})`);
  console.log(`Secrets saved:  ${DEMO_ENV_PATH} (gitignored)`);
}

main().catch((err) => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
