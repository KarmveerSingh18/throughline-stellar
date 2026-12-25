/**
 * Live Stellar Testnet Feasibility Verification Script
 *
 * Creates ephemeral testnet accounts (in memory only — never written to source control),
 * issues a fresh test asset (THRL), exercises:
 *   1. Direct wallet holders (issuer -> alice, bob, charlie)
 *   2. Single-claimant unconditional claimable balance
 *   3. Multi-claimant claimable balance (first-come, first-served -> unresolved)
 *   4. Conditional claimable balance (not before_relative_time -> unresolved)
 *   5. Built-in Stellar liquidity pool (THRL / XLM) with TWO liquidity providers (alice, bob)
 *   6. Full reconciliation at Ledger L1
 *   7. Live transaction (charlie transfers THRL to alice)
 *   8. Full reconciliation at Ledger L2 verifying exact delta
 *
 * Run with: npm run spike:testnet
 */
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
import { fetchAssetSupplySnapshot, makeAssetRef } from '../src/adapters/assetStats.js';
import { fetchClaimableBalances } from '../src/adapters/claimableBalances.js';
import { fetchDirectHolders } from '../src/adapters/directHolders.js';
import { fetchLiquidityPools } from '../src/adapters/liquidityPools.js';
import { accountForUnenumeratedContracts, deriveSacContractId } from '../src/adapters/sorobanSac.js';
import { formatAssetAmount } from '../src/precision.js';
import { reconcileOwnership } from '../src/reconcile.js';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const NETWORK_PASSPHRASE = Networks.TESTNET;
const server = new Horizon.Server(HORIZON_URL);

async function fundAccount(publicKey: string): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Friendbot failed for ${publicKey}: HTTP ${res.status} ${await res.text()}`);
  }
}

async function submitTx(sourceKp: Keypair, ops: ReturnType<typeof Operation.payment>[]) {
  const account = await server.loadAccount(sourceKp.publicKey());
  let builder = new TransactionBuilder(account, {
    fee: '1000',
    networkPassphrase: NETWORK_PASSPHRASE,
  });
  for (const op of ops) {
    builder = builder.addOperation(op);
  }
  const tx = builder.setTimeout(60).build();
  tx.sign(sourceKp);
  return server.submitTransaction(tx);
}

async function waitForHorizonLedger(targetLedger: number): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(`${HORIZON_URL}/`);
    const root = (await res.json()) as { history_latest_ledger: number };
    if (root.history_latest_ledger >= targetLedger) return;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

async function runReconciliation(label: string, assetCode: string, issuerPub: string) {
  const asset = makeAssetRef(assetCode, issuerPub, 7);
  const snapshot = await fetchAssetSupplySnapshot(HORIZON_URL, asset);
  const sacId = deriveSacContractId(asset, NETWORK_PASSPHRASE);

  const [direct, cb, lp] = await Promise.all([
    fetchDirectHolders({
      horizonUrl: HORIZON_URL,
      asset,
      expectedTrustlineTotal:
        snapshot.authorizedBalances +
        snapshot.authorizedToMaintainLiabilities +
        snapshot.unauthorizedBalances,
    }),
    fetchClaimableBalances({
      horizonUrl: HORIZON_URL,
      asset,
      expectedClaimableTotal: snapshot.claimableBalancesAmount,
    }),
    fetchLiquidityPools({
      horizonUrl: HORIZON_URL,
      asset,
      expectedPoolsTotal: snapshot.liquidityPoolsAmount,
    }),
  ]);

  const contracts = accountForUnenumeratedContracts(
    asset,
    snapshot.contractsAmount,
    snapshot.numContracts,
    0n,
    sacId
  );

  const report = reconcileOwnership({
    asset,
    ledger: snapshot.horizonLedger,
    totalSupply: snapshot.totalSupply,
    adapters: [direct, cb, lp, contracts],
  });

  console.log(`\n=== ${label} (Ledger ${snapshot.horizonLedger}) ===`);
  console.log(`Asset:                 ${asset.canonical}`);
  console.log(`Derived SAC ID:        ${sacId}`);
  console.log(`Horizon SAC ID:        ${snapshot.contractId ?? '(not deployed yet)'}`);
  console.log(`Total supply (sum):    ${formatAssetAmount(report.totalSupply)} (${report.totalSupply} stroops)`);
  console.log(`  - authorized trust:  ${formatAssetAmount(snapshot.authorizedBalances)}`);
  console.log(`  - claimable bal:     ${formatAssetAmount(snapshot.claimableBalancesAmount)} (${snapshot.numClaimableBalances} entries)`);
  console.log(`  - liquidity pools:   ${formatAssetAmount(snapshot.liquidityPoolsAmount)} (${snapshot.numLiquidityPools} pools)`);
  console.log(`  - contracts_amount:  ${formatAssetAmount(snapshot.contractsAmount)} (${snapshot.numContracts} contracts)`);
  console.log(`Attributed total:      ${formatAssetAmount(report.attributedTotal)} (${report.attributedTotal} stroops)`);
  console.log(`  - direct_wallet:     ${formatAssetAmount(report.byCategory.direct_wallet)}`);
  console.log(`  - claimable_balance: ${formatAssetAmount(report.byCategory.claimable_balance)}`);
  console.log(`  - lp_share:          ${formatAssetAmount(report.byCategory.liquidity_pool_share)}`);
  console.log(`Unresolved total:      ${formatAssetAmount(report.unresolvedTotal)} (${report.unresolvedTotal} stroops)`);
  console.log(`Discrepancy:           ${report.discrepancy} stroops`);
  console.log(`RECONCILED:            ${report.reconciled}`);
  console.log(`Duplicate IDs:         ${report.duplicateIds.length}`);
  console.log(`Negative entries:      ${report.negativeEntries.length}`);
  console.log('Attributed entries:');
  for (const e of report.attributedEntries) {
    console.log(`  [${e.category}] ${e.owner.slice(0, 8)}...${e.owner.slice(-4)}: ${formatAssetAmount(e.amount)} (src=${e.sourceId.slice(0, 10)})`);
  }
  console.log('Unresolved entries:');
  for (const u of report.unresolvedEntries) {
    console.log(`  [${u.reason}] ${formatAssetAmount(u.amount)} (${u.amount} stroops) — ${u.detail}`);
  }
  console.log('Rate limit headers (Horizon /accounts):', direct.metadata?.rateLimitHeaders);
  return { report, snapshot };
}

async function main() {
  console.log('Generating ephemeral testnet keypairs (NOT persisted to disk)...');
  const issuer = Keypair.random();
  const alice = Keypair.random();
  const bob = Keypair.random();
  const charlie = Keypair.random();

  console.log('Funding accounts via Friendbot...');
  await Promise.all([
    fundAccount(issuer.publicKey()),
    fundAccount(alice.publicKey()),
    fundAccount(bob.publicKey()),
    fundAccount(charlie.publicKey()),
  ]);

  const assetCode = 'THRL';
  const thrl = new Asset(assetCode, issuer.publicKey());
  const poolAsset = new LiquidityPoolAsset(Asset.native(), thrl, 30);
  const poolId = Buffer.from(
    getLiquidityPoolId('constant_product', poolAsset.getLiquidityPoolParameters())
  ).toString('hex');

  console.log(`Issuer:  ${issuer.publicKey()}`);
  console.log(`Alice:   ${alice.publicKey()}`);
  console.log(`Bob:     ${bob.publicKey()}`);
  console.log(`Charlie: ${charlie.publicKey()}`);
  console.log(`Pool ID: ${poolId}`);

  // Step 1: Establish trustlines & distribute 1,000 THRL total supply
  // Distribution:
  //   Alice direct wallet:   400 -> then deposits 100 into LP -> 300 direct
  //   Bob direct wallet:     300 -> then deposits 100 into LP -> 200 direct
  //   Charlie direct wallet: 150
  //   Single-claimant unconditional CB (for charlie): 50
  //   Multi-claimant CB (alice OR bob): 60
  //   Conditional CB (charlie, not before relative 3600s): 40
  //   Total issued = 400 + 300 + 150 + 50 + 60 + 40 = 1,000 THRL!
  console.log('\nEstablishing trustlines (asset + liquidity pool)...');
  await submitTx(alice, [
    Operation.changeTrust({ asset: thrl }),
    Operation.changeTrust({ asset: poolAsset }),
  ]);
  await submitTx(bob, [
    Operation.changeTrust({ asset: thrl }),
    Operation.changeTrust({ asset: poolAsset }),
  ]);
  await submitTx(charlie, [Operation.changeTrust({ asset: thrl })]);

  console.log('Issuing 1,000 THRL across direct wallets + 3 claimable balances...');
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
  console.log(`Issue TX: ${issueTx.hash} (ledger ${issueTx.ledger})`);

  console.log('Alice deposits 100 THRL + 100 XLM into liquidity pool...');
  const lpAliceTx = await submitTx(alice, [
    Operation.liquidityPoolDeposit({
      liquidityPoolId: poolId,
      maxAmountA: '100.0000000',
      maxAmountB: '100.0000000',
      minPrice: '0.5',
      maxPrice: '2.0',
    }),
  ]);
  console.log(`Alice LP deposit TX: ${lpAliceTx.hash} (ledger ${lpAliceTx.ledger})`);

  console.log('Bob deposits 50 THRL + 50 XLM into liquidity pool (2:1 LP ratio: Alice 2/3, Bob 1/3 -> tests rounding dust!)...');
  const lpBobTx = await submitTx(bob, [
    Operation.liquidityPoolDeposit({
      liquidityPoolId: poolId,
      maxAmountA: '50.0000000',
      maxAmountB: '50.0000000',
      minPrice: '0.5',
      maxPrice: '2.0',
    }),
  ]);
  console.log(`Bob LP deposit TX: ${lpBobTx.hash} (ledger ${lpBobTx.ledger})`);

  await waitForHorizonLedger(lpBobTx.ledger);

  const l1 = await runReconciliation('SNAPSHOT L1 (before transfer)', assetCode, issuer.publicKey());

  // Step 2: Execute a live transfer from Charlie -> Alice (25 THRL)
  console.log('\nExecuting live transfer: Charlie -> Alice 25.0000000 THRL...');
  const transferTx = await submitTx(charlie, [
    Operation.payment({
      destination: alice.publicKey(),
      asset: thrl,
      amount: '25.0000000',
    }),
  ]);
  console.log(`Transfer TX: ${transferTx.hash} (ledger ${transferTx.ledger})`);

  await waitForHorizonLedger(transferTx.ledger);

  const l2 = await runReconciliation('SNAPSHOT L2 (after transfer)', assetCode, issuer.publicKey());

  const aliceBefore = l1.report.attributedEntries.find(
    (e) => e.category === 'direct_wallet' && e.owner === alice.publicKey()
  )?.amount ?? 0n;
  const aliceAfter = l2.report.attributedEntries.find(
    (e) => e.category === 'direct_wallet' && e.owner === alice.publicKey()
  )?.amount ?? 0n;
  const charlieBefore = l1.report.attributedEntries.find(
    (e) => e.category === 'direct_wallet' && e.owner === charlie.publicKey()
  )?.amount ?? 0n;
  const charlieAfter = l2.report.attributedEntries.find(
    (e) => e.category === 'direct_wallet' && e.owner === charlie.publicKey()
  )?.amount ?? 0n;

  console.log('\n=== DELTA CHECK (L1 -> L2) ===');
  console.log(`Alice direct delta:   ${formatAssetAmount(aliceAfter - aliceBefore)} THRL (expected +25.0000000)`);
  console.log(`Charlie direct delta: ${formatAssetAmount(charlieAfter - charlieBefore)} THRL (expected -25.0000000)`);
  console.log(`Total supply unchanged: ${l1.report.totalSupply === l2.report.totalSupply}`);
  console.log(`Both ledgers reconciled: ${l1.report.reconciled && l2.report.reconciled}`);

  if (!l1.report.reconciled || !l2.report.reconciled) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Testnet verification failed:', err);
  process.exit(1);
});
