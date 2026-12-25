# Throughline Architecture

## Design Goals
1. **Exact integer accounting:** Every token quantity is stored and reconciled as `bigint` base units (stroops for 7-decimal Stellar classic assets) internally and serialized as exact decimal strings over JSON. Floating-point arithmetic is never used for financial calculations.
2. **Honest attribution & uncertainty:** Every balance that cannot be reliably attributed stays explicitly `unresolved` with a typed reason and optional candidate addresses. Nothing is discarded or double-counted to force a clean report.
3. **Capture consistency transparency:** Zero discrepancy (`totalSupply - attributed - unresolved = 0`) does **not** prove historical ledger consistency across paginated Horizon calls. Every snapshot tracks `startLedger`, `endLedger`, `ledgerDrifted`, `truncated`, and an honest `captureMode` (`exact_ledger_snapshot`, `best_effort_current`, `event_indexed`, or `incomplete`).
4. **Minimal operational footprint:** Runs cleanly from a fresh clone with Node.js and npm — no Docker, PostgreSQL, or native C++ addons required.

## System Layers

```text
Stellar Testnet (Horizon REST + Soroban RPC)
        │
        ▼
┌─────────────────────────────────────────────┐
│ src/adapters/  (modular, timeout + retry)   │
│  • assetStats.ts        (Horizon /assets)   │
│  • directHolders.ts     (/accounts?asset=)  │
│  • claimableBalances.ts (/claimable_bal.)   │
│  • liquidityPools.ts    (/liquidity_pools)  │
│  • sorobanSac.ts        (SAC ContractData)  │
│  • blend.ts             (Blend V2 SDK+RPC)  │
└─────────────────────────────────────────────┘
        │  AdapterResult (bigint)
        ▼
┌─────────────────────────────────────────────┐
│ src/core/ + src/reconcile.ts + precision.ts │
│  • Validation (StrKey, asset CODE:ISSUER)   │
│  • Exact bigint math & bps percent          │
│  • Duplicate / negative / malformed audit   │
│  • BigInt-safe JSON serialization           │
└─────────────────────────────────────────────┘
        │  ReconciliationReport
        ▼
┌─────────────────────────────────────────────┐
│ src/services/                               │
│  • snapshotService.ts   (drift + capture)   │
│  • snapshotStore.ts     (atomic JSON data/) │
│  • diffService.ts       (exact bigint diff) │
│  • blendCoverageService.ts (60s RPC cache)  │
│  • demoTransferService.ts  (opt-in .env)    │
└─────────────────────────────────────────────┘
        │  REST JSON (decimal strings)
        ▼
┌─────────────────────────────────────────────┐
│ src/server/  (Hono HTTP API on :3001)       │
│  • GET  /api/health                         │
│  • GET  /api/assets/recent                  │
│  • GET  /api/assets/:code/:issuer/snapshot  │
│  • POST /api/snapshots/capture              │
│  • GET  /api/snapshots                      │
│  • GET  /api/snapshots/:id                  │
│  • GET  /api/snapshots/:id/holders          │
│  • GET  /api/snapshots/compare              │
│  • GET  /api/blend/tracked                  │
│  • GET  /api/demo/info                      │
│  • POST /api/demo/transfer (opt-in demo)    │
└─────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────┐
│ web/  (React 19 + Vite + TypeScript UI)     │
│  • Dashboard & asset capture                │
│  • Asset ownership overview & breakdown     │
│  • Server-paginated Holder Explorer         │
│    + Source Evidence Drawer                 │
│  • Snapshot Comparison + live demo tx       │
│  • Reconciliation Receipt + JSON export     │
│  • Blend TestnetV2 Coverage (experimental)  │
└─────────────────────────────────────────────┘
```

## Attribution Policy (`throughline-policy-v1`)
Throughline computes **economic ownership attribution**, not legal ownership:

- **Direct trustlines (`direct_wallet`):** Attributed directly to the classic `G...` account holding the trustline.
- **Claimable balances (`claimable_balance`):** Attributed to the claimant **only** when there is a single claimant with an `unconditional` predicate (flagged `unclaimed`). Multi-claimant (first-come, first-served) and conditional predicates remain `unresolved` with candidate addresses attached — never split or double-counted.
- **Built-in liquidity pools (`liquidity_pool_share`):** Pool reserves are **never** double-counted alongside LP entries. Each share holder receives `floor(reserve × lpShares / totalShares)`. Remainder dust is recorded explicitly as `liquidity_pool_rounding_dust` (`unresolved`). Any unenumerated share gap is recorded as `liquidity_pool_truncated` / `liquidity_pool_share_gap`.
- **Soroban SAC contracts (`contract_balance` / `unresolved`):** Classic `G...` balances live in `LedgerKey::Trustline`, not `ContractData`. Contract (`C...`) balances are queried directly via `getLedgerEntries` **only** when the contract ID is known. Horizon's aggregate `contracts_amount` stays explicitly `unresolved` (`contract_balance_unenumerated`) unless traced by a protocol-specific adapter.
- **Blend V2 (`lending_protocol_supply` / experimental):** `PoolV2.load` and `loadUser` convert `bTokens` → underlying using exact `bRate`. Because Soroban RPC `getEvents` retains only `120,960` ledgers (~7 days) and `Positions(user)` is non-enumerable, only recent suppliers can be discovered without a persistent external indexer. Unindexed pool supply remains `unresolved` (`lending_protocol_unindexed_suppliers`), and nested `C...` contract suppliers are explicitly labeled.

## Storage Trade-Off
`JsonFileSnapshotStore` persists immutable captures atomically (temp file + `rename`) under gitignored `data/snapshots/`. It satisfies hackathon-scale snapshot history with zero external database setup. The `SnapshotStore` interface allows swapping to PostgreSQL or SQLite without changing domain, service, or API code.

## Key External Dependencies
- `@stellar/stellar-sdk@17.4.0` — Horizon queries, XDR decoding, StrKey validation, SAC ID derivation, transaction signing/submission (pinned to `17.4.0` to match Blend SDK and prevent duplicate XDR classes).
- `@blend-capital/blend-sdk@4.0.0` — Blend V2 pool/reserve/user state loading and `bToken` → underlying conversion.
- `hono` & `@hono/node-server` — Lightweight TypeScript-native HTTP API server.
- `zod` — Request payload validation.
- `react`, `react-dom`, `vite`, `lucide-react` (`web/`) — Institutional dark-mode frontend.
