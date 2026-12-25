# Throughline Architecture

## Design Goals
1. **Exact integer accounting:** Every token quantity is stored and reconciled as `bigint` base units (stroops for 7-decimal Stellar classic assets) internally and serialized as exact decimal strings over JSON. Floating-point arithmetic is never used for financial calculations.
2. **Honest attribution & uncertainty:** Every balance that cannot be reliably attributed stays explicitly `unresolved` with a typed reason and optional candidate addresses. Nothing is discarded or double-counted to force a clean report.
3. **Capture consistency transparency:** Zero discrepancy (`totalSupply - attributed - unresolved = 0`) does **not** prove historical ledger consistency across paginated Horizon calls. Every snapshot tracks `startLedger`, `endLedger`, `ledgerDrifted`, `truncated`, and an honest `captureMode` (`exact_ledger_snapshot`, `best_effort_current`, `event_indexed`, or `incomplete`).
4. **Swappable persistence:** Local development uses zero-dependency atomic JSON files (`JsonFileSnapshotStore`). Production deployments require Neon/PostgreSQL (`PostgresSnapshotStore`) via `DATABASE_URL` and fail startup loudly if `DATABASE_URL` is missing.

## System Layers

```text
Stellar (Horizon REST + Soroban RPC)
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
┌──────────────────────────────────────────────────────────┐
│ src/services/                                            │
│  • snapshotService.ts       (drift + captureMode)        │
│  • snapshotStore.ts         (SnapshotStore + JSON files) │
│  • postgresSnapshotStore.ts (pg.Pool + JSONB schema)     │
│  • snapshotStoreFactory.ts  (PG vs JSON selection)       │
│  • diffService.ts           (exact bigint diff)          │
│  • blendCoverageService.ts  (60s RPC cache)              │
│  • demoTransferService.ts   (opt-in; disabled default)   │
└──────────────────────────────────────────────────────────┘
        │  REST JSON (decimal strings)
        ▼
┌──────────────────────────────────────────────────────────┐
│ src/server/  (Hono Node.js API on HOST:PORT, def :3001)  │
│  • CORS allowlist (localhost defaults + FRONTEND_ORIGIN) │
│  • GET  /api/health                                      │
│  • GET  /api/assets/recent                               │
│  • GET  /api/assets/:code/:issuer/snapshot               │
│  • POST /api/snapshots/capture                           │
│  • GET  /api/snapshots                                   │
│  • GET  /api/snapshots/:id                               │
│  • GET  /api/snapshots/:id/holders                       │
│  • GET  /api/snapshots/compare                           │
│  • GET  /api/blend/tracked                               │
│  • GET  /api/demo/info                                   │
│  • POST /api/demo/transfer (403 unless explicitly on)    │
└──────────────────────────────────────────────────────────┘
        │  HTTPS JSON (VITE_API_BASE_URL in prod; /api proxy in dev)
        ▼
┌──────────────────────────────────────────────────────────┐
│ web/  (React 19 + Vite + TypeScript — Observatory UI)    │
│  • Editorial scroll-driven Asset Overview & Flow graph   │
│  • Assets index & live CODE:ISSUER capture               │
│  • Server-paginated Holder Explorer + Evidence panel     │
│  • Snapshot Comparison timeline + opt-in demo transfer   │
│  • Reconciliation Receipt + JSON export                  │
│  • Blend TestnetV2 Coverage (experimental, partial)      │
└──────────────────────────────────────────────────────────┘
```

## Snapshot Persistence & Retrieval Flow

`createSnapshotStore()` in `src/services/snapshotStoreFactory.ts` selects the storage backend at startup:

- **Production (`DATABASE_URL` configured):** Instantiates `PostgresSnapshotStore` (`pg.Pool` with TLS certificate verification `ssl: { rejectUnauthorized: true }` for remote hosts, `max: 10`, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 15_000`). Calls `init()` idempotently before serving traffic to ensure the `snapshots` table (`payload JSONB` + indexed `asset_canonical`, `network`, `ledger`, `captured_at`) exists. Writes use parameterized `INSERT ... ON CONFLICT (id) DO UPDATE`.
- **Production guard:** When `NODE_ENV === 'production'` or `RENDER` is truthy and `DATABASE_URL` is missing, startup fails with an explicit error instead of silently falling back to ephemeral disk.
- **Local development (`DATABASE_URL` absent):** Instantiates `JsonFileSnapshotStore` under `<THROUGHLINE_DATA_DIR>/snapshots/*.json`, writing atomically via temp file + `rename`. `scripts/demo-seed.ts` also writes locally to `JsonFileSnapshotStore` and does not populate PostgreSQL.
- **Retrieval:** Both implementations return the full original `StoredSnapshot` payload validated by `isValidStoredSnapshot()` and map summaries via `toSnapshotSummary()`, preserving exact stringified integer base units.

On `SIGTERM` / `SIGINT`, `src/server/index.ts` closes the HTTP server and calls `storage.close()` to drain the database pool gracefully.

## Attribution Policy (`throughline-policy-v1`)
Throughline computes **economic ownership attribution**, not legal ownership:

- **Direct trustlines (`direct_wallet`):** Attributed directly to the classic `G...` account holding the trustline.
- **Claimable balances (`claimable_balance`):** Attributed to the claimant **only** when there is a single claimant with an `unconditional` predicate (flagged `unclaimed`). Multi-claimant (first-come, first-served) and conditional predicates remain `unresolved` with candidate addresses attached — never split or double-counted.
- **Built-in liquidity pools (`liquidity_pool_share`):** Pool reserves are **never** double-counted alongside LP entries. Each share holder receives `floor(reserve × lpShares / totalShares)`. Remainder dust is recorded explicitly as `liquidity_pool_rounding_dust` (`unresolved`). Any unenumerated share gap is recorded as `liquidity_pool_truncated` / `liquidity_pool_share_gap`.
- **Soroban SAC contracts (`contract_balance` / `unresolved`):** Classic `G...` balances live in `LedgerKey::Trustline`, not `ContractData`. Contract (`C...`) balances are queried directly via `getLedgerEntries` **only** when the contract ID is known. Horizon's aggregate `contracts_amount` stays explicitly `unresolved` (`contract_balance_unenumerated`) unless traced by a protocol-specific adapter.
- **Blend V2 (`lending_protocol_supply` / experimental):** `PoolV2.load` and `loadUser` convert `bTokens` → underlying using exact `bRate`. Because Soroban RPC `getEvents` retains only `120,960` ledgers (~7 days) and `Positions(user)` is non-enumerable, only recent suppliers can be discovered without a persistent external indexer. Unindexed pool supply remains `unresolved` (`lending_protocol_unindexed_suppliers`), and nested `C...` contract suppliers are explicitly labeled.

## Capture Mode Classification (`classifyCaptureMode`)
- **`incomplete`:** Checked first — assigned when any adapter reports `status: 'unavailable'`, `metadata.truncated`, or `metadata.poolsTruncated`.
- **`best_effort_current`:** Assigned when no truncation/unavailability occurred and either `startLedger !== endLedger` (drift detected) or `startLedger === endLedger` with no event-indexed adapter (because Horizon REST does not provide cryptographic single-ledger snapshot pinning).
- **`event_indexed`:** Assigned only when no truncation/unavailability occurred, `startLedger === endLedger`, and an extra adapter name includes `blend`.
- **`exact_ledger_snapshot`:** Reserved in the `CaptureMode` type; not emitted by the current Horizon REST capture pipeline.

## Key External Dependencies
- `@stellar/stellar-sdk@17.4.0` — Horizon queries, XDR decoding, StrKey validation, SAC ID derivation, transaction signing/submission (pinned to `17.4.0` to match Blend SDK and prevent duplicate XDR classes).
- `@blend-capital/blend-sdk@4.0.0` — Blend V2 pool/reserve/user state loading and `bToken` → underlying conversion.
- `hono` & `@hono/node-server` — Lightweight TypeScript-native HTTP API server.
- `pg` — PostgreSQL driver and connection pool for Neon/PostgreSQL snapshot storage.
- `zod` — Request payload validation.
- `react`, `react-dom`, `vite`, `lucide-react` (`web/`) — Live Ownership Observatory frontend.
