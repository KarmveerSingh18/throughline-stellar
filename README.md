# Throughline — Technical Feasibility Spike

Branch: `spike/feasibility`

## Purpose
Determine whether a look-through ownership register for Stellar assets (`Total supply = Attributed ownership + Unresolved ownership`) is technically feasible with currently available Stellar infrastructure before building the full application.

## Structure
- `src/types.ts` — Normalized ownership & unresolved types (`bigint` base units, no floats)
- `src/precision.ts` — Exact decimal string ↔ `bigint` conversion & pro-rata integer math
- `src/reconcile.ts` — Reconciliation engine with duplicate/negative detection & supply-gap capture
- `src/adapters/assetStats.ts` — Horizon `/assets` supply bucket snapshot & root ledger metadata
- `src/adapters/directHolders.ts` — Horizon `/accounts?asset=...` enumerator with pagination/truncation tracking
- `src/adapters/claimableBalances.ts` — Horizon `/claimable_balances?asset=...` enumerator with multi-claimant & conditional predicate handling
- `src/adapters/liquidityPools.ts` — Horizon `/liquidity_pools?reserves=...` + `/accounts?liquidity_pool=...` pro-rata attribution with explicit rounding-dust bucket
- `src/adapters/blend.ts` — Blend v2 (`@blend-capital/blend-sdk@4.0.0`) pool/user loader + Soroban RPC `getEvents` recent-supplier scanner
- `src/adapters/sorobanSac.ts` — SAC contract ID derivation, `getLedgerEntries` balance lookup for known `C...` addresses, and unenumerated contract accounting
- `scripts/verify-testnet.ts` — Live testnet reconciliation spike (ephemeral Friendbot accounts, never persisted)
- `scripts/verify-blend-and-sac.ts` — Live Blend `TestnetV2` + Soroban SAC + Circle testnet USDC check
- `tests/throughline.test.ts` — 12 deterministic unit tests covering all 9 required scenarios (labeled fixtures)

## Verified Packages
- `@stellar/stellar-sdk@17.4.0` (matches `@blend-capital/blend-sdk@4.0.0` exact dependency; latest npm was `17.5.0`)
- `@blend-capital/blend-sdk@4.0.0`

## Run
```bash
npm install
npm run typecheck
npm test
npm run spike:testnet
npm run spike:blend
```
