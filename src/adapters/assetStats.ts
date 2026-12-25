import { fetchJsonWithRetry, type FetchRetryOptions } from '../core/http.js';
import { parseCanonicalAsset, validateAssetRef } from '../core/validation.js';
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

export { parseCanonicalAsset, validateAssetRef };

export async function fetchHorizonLatestLedger(
  horizonUrl: string,
  httpOptions: FetchRetryOptions = {}
): Promise<{
  historyLatestLedger: number;
  coreLatestLedger: number;
  closedAt?: string;
  networkPassphrase: string;
}> {
  const { data } = await fetchJsonWithRetry<{
    history_latest_ledger: number;
    core_latest_ledger: number;
    history_latest_ledger_closed_at?: string;
    network_passphrase: string;
  }>(`${horizonUrl.replace(/\/$/, '')}/`, httpOptions);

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
  asset: AssetRef,
  httpOptions: FetchRetryOptions = {}
): Promise<AssetSupplySnapshot> {
  validateAssetRef(asset);
  const [root, assetResp] = await Promise.all([
    fetchHorizonLatestLedger(horizonUrl, httpOptions),
    fetchJsonWithRetry<{ _embedded: { records: HorizonAssetRecord[] } }>(
      `${horizonUrl.replace(/\/$/, '')}/assets?asset_code=${encodeURIComponent(asset.code)}&asset_issuer=${encodeURIComponent(asset.issuer)}&limit=1`,
      httpOptions
    ),
  ]);

  const record = assetResp.data._embedded?.records?.[0];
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
