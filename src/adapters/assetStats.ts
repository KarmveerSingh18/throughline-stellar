import { Horizon } from '@stellar/stellar-sdk';
import { parseAssetAmount } from '../precision.js';
import type { AssetRef, AssetSupplySnapshot } from '../types.js';

export function makeAssetRef(code: string, issuer: string, decimals = 7): AssetRef {
  return {
    code,
    issuer,
    canonical: `${code}:${issuer}`,
    decimals,
  };
}

export async function fetchHorizonLatestLedger(horizonUrl: string): Promise<{
  historyLatestLedger: number;
  coreLatestLedger: number;
  closedAt?: string;
  networkPassphrase: string;
}> {
  const res = await fetch(`${horizonUrl.replace(/\/$/, '')}/`);
  if (!res.ok) {
    throw new Error(`Horizon root failed with HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    history_latest_ledger: number;
    core_latest_ledger: number;
    history_latest_ledger_closed_at?: string;
    network_passphrase: string;
  };
  return {
    historyLatestLedger: data.history_latest_ledger,
    coreLatestLedger: data.core_latest_ledger,
    closedAt: data.history_latest_ledger_closed_at,
    networkPassphrase: data.network_passphrase,
  };
}

interface HorizonAssetRecord {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  contract_id?: string;
  num_claimable_balances: number;
  num_liquidity_pools: number;
  num_contracts: number;
  accounts: {
    authorized: number;
    authorized_to_maintain_liabilities: number;
    unauthorized: number;
  };
  claimable_balances_amount: string;
  liquidity_pools_amount: string;
  contracts_amount: string;
  balances: {
    authorized: string;
    authorized_to_maintain_liabilities: string;
    unauthorized: string;
  };
}

export async function fetchAssetSupplySnapshot(
  horizonUrl: string,
  asset: AssetRef
): Promise<AssetSupplySnapshot> {
  const server = new Horizon.Server(horizonUrl);
  const [root, page] = await Promise.all([
    fetchHorizonLatestLedger(horizonUrl),
    server.assets().forCode(asset.code).forIssuer(asset.issuer).limit(1).call(),
  ]);

  const record = page.records[0] as unknown as HorizonAssetRecord | undefined;
  if (!record) {
    throw new Error(`Asset ${asset.canonical} not found on Horizon (${horizonUrl})`);
  }

  const authorizedBalances = parseAssetAmount(record.balances.authorized, asset.decimals);
  const authorizedToMaintainLiabilities = parseAssetAmount(
    record.balances.authorized_to_maintain_liabilities,
    asset.decimals
  );
  const unauthorizedBalances = parseAssetAmount(record.balances.unauthorized, asset.decimals);
  const claimableBalancesAmount = parseAssetAmount(
    record.claimable_balances_amount,
    asset.decimals
  );
  const liquidityPoolsAmount = parseAssetAmount(record.liquidity_pools_amount, asset.decimals);
  const contractsAmount = parseAssetAmount(record.contracts_amount, asset.decimals);

  const totalSupply =
    authorizedBalances +
    authorizedToMaintainLiabilities +
    unauthorizedBalances +
    claimableBalancesAmount +
    liquidityPoolsAmount +
    contractsAmount;

  return {
    asset,
    horizonLedger: root.historyLatestLedger,
    ledgerClosedAt: root.closedAt,
    contractId: record.contract_id,
    authorizedBalances,
    authorizedToMaintainLiabilities,
    unauthorizedBalances,
    claimableBalancesAmount,
    liquidityPoolsAmount,
    contractsAmount,
    totalSupply,
    numAuthorizedAccounts:
      record.accounts.authorized +
      record.accounts.authorized_to_maintain_liabilities +
      record.accounts.unauthorized,
    numClaimableBalances: record.num_claimable_balances,
    numLiquidityPools: record.num_liquidity_pools,
    numContracts: record.num_contracts,
  };
}
