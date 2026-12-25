import { Asset, rpc, scValToNative, xdr, Address } from '@stellar/stellar-sdk';
import type { AdapterResult, AssetRef, UnresolvedEntry } from '../types.js';

export interface SacBalanceLookup {
  contractId: string;
  holderAddress: string;
  balance: bigint;
  ledger: number;
  method: 'getLedgerEntries' | 'simulate_not_needed';
  exists: boolean;
}

/**
 * Derive the deterministic Stellar Asset Contract (SAC) contract ID for a classic asset.
 */
export function deriveSacContractId(asset: AssetRef, networkPassphrase: string): string {
  const sdkAsset =
    asset.canonical === 'native'
      ? Asset.native()
      : new Asset(asset.code, asset.issuer);
  return sdkAsset.contractId(networkPassphrase);
}

/**
 * Build the CAP-46-6 LedgerKey::ContractData for a C-address balance inside a SAC.
 *
 * IMPORTANT: Classic G-address balances live in classic `LedgerKey::Trustline` (or Account
 * for native XLM), NOT in ContractData. Only contract (C...) addresses store SAC balances
 * under `ContractData(contract=SAC, key=Vec([Symbol("Balance"), Address(holder)]))`.
 */
export function buildSacBalanceLedgerKey(sacContractId: string, holderAddress: string): xdr.LedgerKey {
  const keyVal = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('Balance'),
    new Address(holderAddress).toScVal(),
  ]);

  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(sacContractId).toScAddress(),
      key: keyVal,
      durability: xdr.ContractDataDurability.persistent,
    })
  );
}

/**
 * Query the SAC balance of a *known* contract address (C...) directly via Soroban RPC
 * `getLedgerEntries`. Returns `exists: false` if no balance entry exists (or archived).
 *
 * Note: Soroban RPC does NOT support enumerating all `Balance` keys under a SAC contract.
 */
export async function lookupKnownContractSacBalance(
  rpcUrl: string,
  sacContractId: string,
  holderContractAddress: string
): Promise<SacBalanceLookup> {
  if (!holderContractAddress.startsWith('C')) {
    throw new Error(
      `Expected a C-address contract holder for SAC ContractData balance lookup, got ${holderContractAddress}`
    );
  }

  const server = new rpc.Server(rpcUrl);
  const ledgerKey = buildSacBalanceLedgerKey(sacContractId, holderContractAddress);
  const response = await server.getLedgerEntries(ledgerKey);

  if (!response.entries || response.entries.length === 0) {
    return {
      contractId: sacContractId,
      holderAddress: holderContractAddress,
      balance: 0n,
      ledger: response.latestLedger,
      method: 'getLedgerEntries',
      exists: false,
    };
  }

  const entry = response.entries[0];
  if (entry.val.type !== 'contractData') {
    throw new Error(`Unexpected ledger entry type for SAC balance key: ${entry.val.type}`);
  }
  const val = entry.val.value.val;
  // SAC Balance entries are stored as a Map { amount: i128, authorized: bool, clawback: bool }
  const decoded = scValToNative(val) as bigint | { amount: bigint };
  const balance = typeof decoded === 'bigint' ? decoded : BigInt(decoded.amount);

  return {
    contractId: sacContractId,
    holderAddress: holderContractAddress,
    balance,
    ledger: response.latestLedger,
    method: 'getLedgerEntries',
    exists: true,
  };
}

/**
 * Adapter representing balances held inside Soroban contracts (Horizon `contracts_amount`).
 * Any contract balance NOT explicitly attributed by a protocol-specific adapter MUST stay
 * explicitly `unresolved` with reason `contract_balance_unenumerated`.
 */
export function accountForUnenumeratedContracts(
  asset: AssetRef,
  contractsAmount: bigint,
  numContracts: number,
  alreadyAttributedContractAmount = 0n,
  sacContractId?: string
): AdapterResult {
  const unresolved: UnresolvedEntry[] = [];
  const warnings: string[] = [];

  const remaining = contractsAmount - alreadyAttributedContractAmount;
  if (remaining > 0n) {
    unresolved.push({
      id: `contracts_unenumerated:${asset.canonical}`,
      amount: remaining,
      reason: 'contract_balance_unenumerated',
      sourceId: sacContractId ?? asset.canonical,
      detail:
        `Horizon reports ${numContracts} contract(s) holding ${contractsAmount} stroops total. ` +
        `Soroban RPC getLedgerEntries cannot enumerate ContractData keys without an external indexer ` +
        `(e.g. Hubble/BigQuery or Galexie stream).`,
    });
    warnings.push(
      `${remaining} stroops held across up to ${numContracts} Soroban contracts remain unenumerated/unresolved.`
    );
  } else if (remaining < 0n) {
    warnings.push(
      `Attributed contract balances (${alreadyAttributedContractAmount}) exceed Horizon contracts_amount (${contractsAmount}).`
    );
  }

  return {
    adapterName: 'soroban_sac_contracts',
    status: remaining > 0n ? 'partial' : 'ok',
    attributed: [],
    unresolved,
    warnings,
    metadata: {
      sacContractId,
      numContracts,
      contractsAmount: contractsAmount.toString(),
      alreadyAttributedContractAmount: alreadyAttributedContractAmount.toString(),
    },
  };
}
