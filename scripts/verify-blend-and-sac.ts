/**
 * Live Blend TestnetV2 & Soroban SAC Verification Script
 *
 * Proves:
 *  1. Live Blend v2 pool (`TestnetV2`: CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF)
 *     state loading via @blend-capital/blend-sdk@4.0.0.
 *  2. Event-based recent supplier discovery within Soroban RPC retention window.
 *  3. Live single-supplier position lookup (bTokens -> underlying asset via bRate).
 *  4. Quantitative gap between RPC-discoverable suppliers and pool totalSupply.
 *  5. Live Soroban SAC ContractData balance lookup for a known C-address (Blend pool itself!)
 *     holding USDC vs Horizon's unenumerated `contracts_amount` for Circle testnet USDC.
 *
 * Run with: npm run spike:blend
 */
import { Networks } from '@stellar/stellar-sdk';
import { fetchAssetSupplySnapshot, makeAssetRef } from '../src/adapters/assetStats.js';
import { inspectBlendPoolReserve } from '../src/adapters/blend.js';
import {
  deriveSacContractId,
  lookupKnownContractSacBalance,
} from '../src/adapters/sorobanSac.js';
import { formatAssetAmount } from '../src/precision.js';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const RPC_URL = 'https://soroban-testnet.stellar.org';

// Official addresses from blend-capital/blend-utils/main/testnet.contracts.json
const BLEND_TESTNET_V2_POOL = 'CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF';
const BLEND_TESTNET_USDC = 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU';
const BLEND_TESTNET_XLM_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

// Circle testnet USDC (classic asset with real contracts_amount > 0 on Horizon)
const CIRCLE_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

async function main() {
  console.log('=== 1. BLEND TESTNET V2 POOL INVESTIGATION ===');
  const usdcRef = makeAssetRef('USDC', 'BLEND_TESTNET_MOCK', 7);

  const blend = await inspectBlendPoolReserve({
    rpcUrl: RPC_URL,
    networkPassphrase: Networks.TESTNET,
    poolId: BLEND_TESTNET_V2_POOL,
    reserveAssetId: BLEND_TESTNET_USDC,
    asset: usdcRef,
    eventLookbackLedgers: 100_000,
    maxEventPages: 5,
  });

  console.log(`Pool ID:                 ${BLEND_TESTNET_V2_POOL}`);
  console.log(`Reserve Asset ID:        ${BLEND_TESTNET_USDC}`);
  console.log(`Pool Latest Ledger:      ${blend.poolLatestLedger}`);
  console.log(`Reserve Decimals:        ${blend.reserveDecimals} | Rate Decimals: ${blend.poolRateDecimals}`);
  console.log(`Pool bSupply:            ${blend.poolBSupply} (${formatAssetAmount(blend.poolBSupply, blend.reserveDecimals)})`);
  console.log(`Pool bRate:              ${blend.poolBRate}`);
  console.log(`Pool totalSupply:        ${blend.poolTotalSupply} (${formatAssetAmount(blend.poolTotalSupply, blend.reserveDecimals)})`);
  console.log(`Pool totalLiabilities:   ${blend.poolTotalLiabilities} (${formatAssetAmount(blend.poolTotalLiabilities, blend.reserveDecimals)})`);
  console.log(`Backstop Credit:         ${blend.backstopCredit}`);
  console.log('\nRPC Event Discovery:');
  console.log(`  Retention window:      ${blend.eventDiscovery.retentionWindow} ledgers (${blend.eventDiscovery.oldestLedger}..${blend.eventDiscovery.latestLedger})`);
  console.log(`  Scanned from ledger:   ${blend.eventDiscovery.scannedFromLedger}`);
  console.log(`  Events scanned:        ${blend.eventDiscovery.eventsScanned}`);
  console.log(`  Truncated:             ${blend.eventDiscovery.truncated}`);
  console.log(`  Suppliers discovered:  ${blend.eventDiscovery.discoveredSuppliers.length}`);

  console.log('\nSample live supplier positions (queried via PoolV2.loadUser):');
  for (const pos of blend.discoveredUserPositions.slice(0, 5)) {
    console.log(
      `  ${pos.userId}: supplyBTokens=${pos.supplyBTokens}, collateralBTokens=${pos.collateralBTokens}, ` +
        `supply=${formatAssetAmount(pos.supplyUnderlying, blend.reserveDecimals)}, ` +
        `collateral=${formatAssetAmount(pos.collateralUnderlying, blend.reserveDecimals)}, ` +
        `total=${formatAssetAmount(pos.totalUnderlying, blend.reserveDecimals)}`
    );
  }

  const attributedSum = blend.adapterResult.attributed.reduce((acc, e) => acc + e.amount, 0n);
  const unresolvedSum = blend.adapterResult.unresolved.reduce((acc, e) => acc + e.amount, 0n);
  const pct =
    blend.poolTotalSupply > 0n
      ? Number((attributedSum * 10_000n) / blend.poolTotalSupply) / 100
      : 0;

  console.log('\nBlend Reserve Attribution Summary:');
  console.log(`  Attributed (RPC window): ${formatAssetAmount(attributedSum, blend.reserveDecimals)} (${pct.toFixed(2)}% of pool)`);
  console.log(`  Unresolved (unindexed):  ${formatAssetAmount(unresolvedSum, blend.reserveDecimals)}`);
  console.log(`  Check sum == total:      ${attributedSum + unresolvedSum === blend.poolTotalSupply}`);

  console.log('\n=== 2. SOROBAN SAC CONTRACT DATA BALANCE LOOKUP ===');
  const poolXlmSacBal = await lookupKnownContractSacBalance(
    RPC_URL,
    BLEND_TESTNET_XLM_SAC,
    BLEND_TESTNET_V2_POOL
  );
  console.log(`SAC (Native XLM):        ${BLEND_TESTNET_XLM_SAC}`);
  console.log(`Holder (Blend Pool C..): ${BLEND_TESTNET_V2_POOL}`);
  console.log(`Exists:                  ${poolXlmSacBal.exists}`);
  console.log(`Balance (ledger ${poolXlmSacBal.ledger}): ${formatAssetAmount(poolXlmSacBal.balance)} XLM`);

  const poolUsdcSacBal = await lookupKnownContractSacBalance(
    RPC_URL,
    BLEND_TESTNET_USDC,
    BLEND_TESTNET_V2_POOL
  );
  console.log(`\nSAC (Blend Testnet USDC): ${BLEND_TESTNET_USDC}`);
  console.log(`Holder (Blend Pool C..):  ${BLEND_TESTNET_V2_POOL}`);
  console.log(`Exists:                   ${poolUsdcSacBal.exists}`);
  console.log(`Balance (ledger ${poolUsdcSacBal.ledger}): ${formatAssetAmount(poolUsdcSacBal.balance)} USDC`);

  console.log('\n=== 3. CIRCLE TESTNET USDC HORIZON AGGREGATE CHECK ===');
  const circleUsdc = makeAssetRef('USDC', CIRCLE_USDC_ISSUER, 7);
  const circleSnap = await fetchAssetSupplySnapshot(HORIZON_URL, circleUsdc);
  const derivedSac = deriveSacContractId(circleUsdc, Networks.TESTNET);
  console.log(`Derived SAC ID:          ${derivedSac}`);
  console.log(`Horizon SAC ID:          ${circleSnap.contractId}`);
  console.log(`Matches:                 ${derivedSac === circleSnap.contractId}`);
  console.log(`Horizon ledger:          ${circleSnap.horizonLedger}`);
  console.log(`Authorized accounts:     ${circleSnap.numAuthorizedAccounts} (~${Math.ceil(circleSnap.numAuthorizedAccounts / 200)} pages @ 200/page)`);
  console.log(`Authorized balances:     ${formatAssetAmount(circleSnap.authorizedBalances)}`);
  console.log(`Claimable balances:      ${formatAssetAmount(circleSnap.claimableBalancesAmount)} (${circleSnap.numClaimableBalances} entries)`);
  console.log(`Liquidity pools:         ${formatAssetAmount(circleSnap.liquidityPoolsAmount)} (${circleSnap.numLiquidityPools} pools)`);
  console.log(`Contracts amount:        ${formatAssetAmount(circleSnap.contractsAmount)} (${circleSnap.numContracts} contracts — UNENUMERABLE via Horizon/RPC)`);
  console.log(`Total supply (sum):      ${formatAssetAmount(circleSnap.totalSupply)}`);
}

main().catch((err) => {
  console.error('Blend/SAC verification failed:', err);
  process.exit(1);
});
