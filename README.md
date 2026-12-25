# Throughline

Verifiable look-through economic ownership intelligence for Stellar assets.

Throughline answers a focused question for classic Stellar assets:

> **At a given capture point, who economically owns each unit of an asset — including balances held inside claimable balances, built-in AMM liquidity pools, and supported lending venues?**

Every unit is tracked with exact `bigint` integer arithmetic (stroops for 7-decimal Stellar assets) under the explicit reconciliation invariant:

```text
totalSupply = attributedOwnership + unresolvedBalance
```

Anything that cannot be reliably attributed under the active policy (`throughline-policy-v1`) stays explicitly **unresolved** with a typed reason and, when available, candidate addresses. Throughline computes **economic ownership attribution**, not legal ownership.

---

## Table of Contents

- [Live Application & Links](#live-application--links)
- [Why Throughline](#why-throughline)
- [Core Capabilities](#core-capabilities)
- [How Ownership Reconciliation Works](#how-ownership-reconciliation-works)
- [Snapshot Capture Methodology & Limitations](#snapshot-capture-methodology--limitations)
- [Architecture](#architecture)
- [Technology Stack](#technology-stack)
- [Local Setup & Installation](#local-setup--installation)
- [Environment Variables & Configuration](#environment-variables--configuration)
- [API Reference](#api-reference)
- [Database & Persistence](#database--persistence)
- [Demo & Testnet Workflow](#demo--testnet-workflow)
- [Deployment Guide (Vercel + Render + Neon)](#deployment-guide-vercel--render--neon)
- [Testing & Quality Checks](#testing--quality-checks)
- [Known Limitations & Planned Work](#known-limitations--planned-work)
- [Contributing](#contributing)
- [License](#license)

---

## Live Application & Links

| Resource | URL |
| :--- | :--- |
| Live frontend (Vercel) | https://throughline-stellar.vercel.app |
| Production API base URL (Render) | https://throughline-api-mv3w.onrender.com |
| GitHub repository | https://github.com/KarmveerSingh18/throughline-stellar |

The frontend and backend are deployed as separate services. The frontend communicates with the backend over HTTPS using `VITE_API_BASE_URL` in production and the Vite dev proxy (`/api` → `http://localhost:3001`) locally.

There is no hosted interactive API documentation page (such as Swagger/OpenAPI); see the [API Reference](#api-reference) section below for all implemented routes.

---

## Why Throughline

Looking only at an asset's total supply or sorting wallet trustlines misses where economic exposure actually sits on Stellar:

- Assets locked in **claimable balances** do not appear as direct wallet trustlines, and multi-claimant or conditional balances have no single guaranteed owner.
- Assets deposited into **built-in AMM liquidity pools** sit in pool reserves rather than user wallets; counting both reserves and LP shares would double-count supply.
- Assets held by **Soroban contracts** (including lending protocols such as Blend V2) are aggregated under `contracts_amount` in Horizon `/assets`, and arbitrary contract storage keys cannot be enumerated via public Soroban RPC.

Throughline is built for developers, auditors, analysts, and protocol teams who need a transparent, reproducible breakdown of economic ownership that surfaces uncertainty openly instead of hiding it or forcing false precision.

---

## Core Capabilities

| Capability | What it does | How to access | Key limitations |
| :--- | :--- | :--- | :--- |
| **Stellar asset inspection** | Captures live ownership state for any classic asset in `CODE:ISSUER` format via Horizon REST APIs. | **Assets** tab (`Capture asset`) or `POST /api/snapshots/capture` | Classic assets only; paginated Horizon scans are bounded by default page caps. |
| **Snapshot capture & history** | Stores immutable snapshots with ledger bounds, capture mode, and full report JSON; lets users switch between stored captures. | Asset Overview snapshot selector, Recent Activity timeline, or `GET /api/snapshots` | Current REST captures are best-effort, not cryptographically pinned historical snapshots. |
| **Direct wallet attribution** | Attributes classic trustline balances (`direct_wallet`) directly to `G...` accounts. | Overview, Holder Explorer (`Direct wallet` filter) | Truncated at `maxDirectPages = 20` per capture by default; large assets leave unenumerated remainder unresolved. |
| **Claimable balance attribution** | Attributes single-claimant, unconditional balances (`claimable_balance`, flagged unclaimed). Keeps multi-claimant and conditional balances unresolved with candidate addresses. | Overview, Holder Explorer (`Claimable balance` / `Unresolved`) | Multi-claimant and conditional predicates are never split or assigned; capped at `maxClaimablePages = 10`. |
| **Liquidity pool share attribution** | Computes pro-rata AMM exposure using exact integer floor math (`floor(reserve × shares / totalShares)`). | Overview, Holder Explorer (`Liquidity pool`), Flow graph | Rounding dust (`liquidity_pool_rounding_dust`) and unenumerated share gaps remain unresolved; capped at `maxPoolPages = 5`, `maxHolderPagesPerPool = 10`. |
| **Blend V2 coverage (experimental)** | Loads live Blend `TestnetV2` pool state and runs a bounded Soroban RPC event scan (cached 60 s) to discover recent suppliers and check pool SAC cash balance. | **Blend** tab or `GET /api/blend/tracked` | Partial coverage only: Soroban RPC retains `120,960` ledgers (~7 days); nested `C...` contract suppliers are flagged rather than unwound. |
| **Explicit unresolved records** | Quarantines ambiguous, conditional, truncated, unenumerated contract, or rounding balances with typed `UnresolvedReason` codes. | Overview Section 4, Holder Explorer (`unresolved`), Receipt | Never silently assigns or discards balances. |
| **Holder Explorer & evidence panel** | Server-paginated search/filter workspace across attributed and unresolved records with expandable evidence detail, copy controls, candidate chips, and Stellar Expert links. | **Explorer** tab or `GET /api/snapshots/:id/holders` | Searches `ownerOrReason`, `sourceId`, `detail`, and candidate addresses for the active snapshot. |
| **Snapshot comparison** | Computes exact `bigint` deltas across total supply, categories, individual holders, LP exposure, and unresolved buckets. | **Compare** tab or `GET /api/snapshots/compare` | Warns when comparing snapshots with different `captureMode` values; causal transaction link appears only when attached to the target snapshot. |
| **Reconciliation receipt & JSON export** | Displays the conservation equation in exact stroops, ledger metadata, drift status, rejected records, adapter coverage, data sources, and policy summary; exports full snapshot JSON. | **Receipt** tab (`Export JSON`) | Reflects the stored snapshot as captured. |
| **Controlled Testnet demo transfer** | Opt-in workflow submitting a real Stellar Testnet payment (`0.0000001`–`50.0000000`) between demo accounts (`alice`, `bob`, `charlie`), attaching the tx hash, and capturing a fresh snapshot. | **Compare** tab (hidden unless enabled) or `POST /api/demo/transfer` | **Disabled by default** (`ENABLE_DEMO_TRANSFERS=false`). Intended for local testnet demos only; never enable on public deployments. |
| **PostgreSQL / Neon persistence** | Stores full snapshot payloads in PostgreSQL `JSONB` when `DATABASE_URL` is configured, with automatic idempotent schema initialization. | Automatic backend selection via `DATABASE_URL` | Required in production (`NODE_ENV=production` or `RENDER` set). Local dev falls back to JSON files under `THROUGHLINE_DATA_DIR`. |

---

## How Ownership Reconciliation Works

All arithmetic uses `bigint` base units (stroops for 7-decimal classic Stellar assets) in `src/precision.ts` and `src/reconcile.ts`. Floating-point math is never used for balances, percentages, or diffs; percentages are computed with exact basis-point integer scaling and serialized as decimal strings.

### Core invariant

```text
discrepancy = totalSupply - (attributedTotal + unresolvedTotal)
```

A snapshot is marked `reconciled: true` only when all of the following hold:

- `totalSupply >= 0n`
- `discrepancy === 0n`
- `duplicateIds.length === 0`
- `negativeEntries.length === 0`
- `malformedEntries.length === 0`

### Attribution policy (`throughline-policy-v1`)

1. **Direct trustlines (`direct_wallet`):** Attributed to the `G...` account holding the classic trustline.
2. **Claimable balances (`claimable_balance`):** Attributed only when there is a single claimant with an `unconditional` predicate (flagged unclaimed). Multi-claimant and conditional claimable balances stay `unresolved` with candidate addresses attached — never split or double-counted.
3. **Built-in AMM liquidity pools (`liquidity_pool_share`):** Pool reserves are never counted alongside LP share entries. Each share holder receives `floor(reserve × lpShares / totalShares)`. Integer floor remainder stays explicitly `unresolved` (`liquidity_pool_rounding_dust`).
4. **Soroban SAC contracts (`contract_balance` / `unresolved`):** Aggregate `contracts_amount` from Horizon `/assets` remains `unresolved` (`contract_balance_unenumerated`) unless traced by a protocol-specific adapter. Direct `getLedgerEntries` lookup is available only for known `C...` addresses (used by the Blend coverage report for the pool's SAC balance).
5. **Blend V2 (`lending_protocol_supply`):** `PoolV2.load` and `loadUser` convert `bTokens` to underlying using `bRate`. Supply outside the bounded RPC event scan remains `unresolved` (`lending_protocol_unindexed_suppliers`).

### Preventing duplicate attribution

Every entry carries a stable unique `id`. During reconciliation, `reconcileOwnership()` tracks `seenIds` across all adapters:

- Duplicate IDs are excluded from totals, recorded in `duplicateIds` and `rejectedEntries`, and cause `reconciled` to become `false`.
- Negative amounts and malformed entries (missing `id`, `owner`/`reason`, `sourceId`, or invalid category) are similarly recorded in `rejectedEntries` and fail reconciliation.

> **Disclaimer:** Attribution reflects `throughline-policy-v1`, an economic ownership attribution policy. It is **not** a legal ownership determination.

---

## Snapshot Capture Methodology & Limitations

Every snapshot records `startLedger` (fetched before scanning), `endLedger` (fetched after scanning), `ledgerDrifted` (`startLedger !== endLedger`), and an explicit `captureMode` assigned by `classifyCaptureMode()` in `src/services/snapshotService.ts`:

| Capture mode | When assigned | Meaning |
| :--- | :--- | :--- |
| `best_effort_current` | No adapter is truncated/unavailable, and either `startLedger !== endLedger` (ledger drifted mid-scan) **or** `startLedger === endLedger` with no event-indexed adapter. | Horizon REST endpoints serve mutable current state and do not provide cryptographic single-ledger snapshot pinning. Even with matching start/end ledgers, a snapshot is honestly classified as `best_effort_current`. |
| `event_indexed` | No adapter is truncated/unavailable, `startLedger === endLedger`, **and** an event-indexed extra adapter is attached (currently detected when an extra adapter name includes `blend`). | Combines Horizon live scan with bounded event-indexed protocol data; coverage is limited by the indexer window. |
| `incomplete` | Any adapter has `status: 'unavailable'`, `metadata.truncated`, or `metadata.poolsTruncated` (checked first, taking precedence over other modes). | Unenumerated balances could not be completely scanned and remain explicitly `unresolved`. |
| `exact_ledger_snapshot` | Defined in `CaptureMode` union type; not emitted by the current Horizon REST capture pipeline. | Reserved for future single-ledger pinned backends. |

A `0 stroops` discrepancy does **not** prove historical single-ledger consistency across paginated Horizon calls.

When an asset cannot be fully scanned (for example, hitting `maxDirectPages`, `maxClaimablePages`, `maxPoolPages`, or `maxHolderPagesPerPool`), adapters mark `truncated: true`, record the difference against Horizon's reported bucket totals as an `unresolved` entry, and the snapshot is classified as `incomplete`.

---

## Architecture

```mermaid
flowchart LR
  User["Browser (User)"] --> Web["React 19 + Vite Frontend<br/>(web/ — Vercel)"]
  Web -->|HTTPS JSON /api/*| API["Hono Node.js API<br/>(src/server/ — Render)"]

  API --> Capture["snapshotService.ts<br/>+ reconcile.ts (bigint)"]
  API --> Diff["diffService.ts<br/>(exact bigint deltas)"]
  API --> BlendSvc["blendCoverageService.ts<br/>(60s TTL cache)"]
  API --> DemoSvc["demoTransferService.ts<br/>(opt-in; disabled by default)"]
  API --> Store["SnapshotStore Interface"]

  Store -->|DATABASE_URL set| PG["PostgresSnapshotStore<br/>(pg.Pool — Neon JSONB)"]
  Store -->|local dev, no DATABASE_URL| JSON["JsonFileSnapshotStore<br/>(data/snapshots/*.json)"]

  Capture --> Horizon["Stellar Horizon REST API"]
  Capture --> SAC["Soroban SAC helper"]
  BlendSvc --> RPC["Stellar Soroban RPC"]
  BlendSvc --> BlendSDK["Blend V2 SDK"]
  DemoSvc -.->|only if ENABLE_DEMO_TRANSFERS=true| Horizon
```

### Request and data flow

1. User triggers inspection (`CODE:ISSUER`) or selects a snapshot in the React frontend (`web/src/App.tsx`).
2. `web/src/lib/api.ts` sends requests to `${VITE_API_BASE_URL}/api/...` (or relative `/api/...` via the Vite dev proxy locally).
3. `src/server/app.ts` validates inputs with `zod` and `src/core/validation.ts`, enforcing strict origin-allowlist CORS.
4. On `POST /api/snapshots/capture`, `captureAssetSnapshot()`:
   - Reads Horizon's latest ledger (`startLedger`) and disjoint supply buckets (`/assets`).
   - Runs `directHolders`, `claimableBalances`, and `liquidityPools` adapters in parallel with timeouts and retries (`src/core/http.ts`).
   - Accounts for aggregate `contracts_amount` via `accountForUnenumeratedContracts()`.
   - Reads Horizon's latest ledger again (`endLedger`) to detect mid-capture drift.
   - Reconciles all `bigint` entries in `reconcileOwnership()`, classifies `captureMode`, serializes to decimal strings (`src/core/serialization.ts`), and persists via `SnapshotStore.save()`.
5. Frontend views render the exact decimal strings returned by the API without converting them to floating-point totals.

---

## Technology Stack

| Layer | Technologies / Packages (verified from manifests) |
| :--- | :--- |
| **Frontend (`web/`)** | React `19.1.0`, React DOM `19.1.0`, Vite `6.3.0`, TypeScript `5.8.0`, `lucide-react` `0.511.0`, CSS custom properties (`Instrument Serif`, `Inter`, `IBM Plex Mono` via Google Fonts) |
| **Backend (`src/`)** | Node.js, Hono `^5.0.5`, `@hono/node-server` `^2.1.13`, `zod` `^4.6.7`, `tsx` `4.23.16`, TypeScript `^5.8.0` |
| **Blockchain integration** | `@stellar/stellar-sdk` `17.4.0` (pinned to match Blend SDK), `@blend-capital/blend-sdk` `4.0.0`, Stellar Horizon REST API, Stellar Soroban RPC |
| **Database / storage** | `pg` (with `@types/pg`) for Neon PostgreSQL (`JSONB`); built-in `node:fs/promises` for local `JsonFileSnapshotStore` |
| **Testing & tooling** | Vitest `5.1.2`, `tsc --noEmit` |
| **Hosting / deployment** | Vercel (frontend), Render (backend Node service), Neon (PostgreSQL database) |

---

## Local Setup & Installation

### Prerequisites

- **Node.js** with native ESM/fetch/bigint support (no `engines` field is declared in `package.json`; the repository uses `@types/node` `^22.0.0`).
- **npm** (uses committed `package-lock.json` and `web/package-lock.json`).
- **Git**.

### 1. Clone and install dependencies

Run from the repository root:

```powershell
# Windows PowerShell
git clone https://github.com/KarmveerSingh18/throughline-stellar.git
cd throughline-stellar
npm install
npm --prefix web install
```

```bash
# macOS / Linux
git clone https://github.com/KarmveerSingh18/throughline-stellar.git
cd throughline-stellar
npm install
npm --prefix web install
```

### 2. Optional environment configuration

All backend variables have safe local defaults for Stellar Testnet and local JSON storage. `src/server/index.ts` reads directly from `process.env` — it does **not** automatically load a `.env` file. If you want to customize settings, export them in your shell or pass them via your process manager (you can use `.env.example` as a reference template):

```powershell
# Windows PowerShell (example: set variables in the current shell session)
$env:STELLAR_NETWORK = "testnet"
$env:THROUGHLINE_DATA_DIR = "./data"
```

```bash
# macOS / Linux (example: export variables in the current shell session)
export STELLAR_NETWORK="testnet"
export THROUGHLINE_DATA_DIR="./data"
```

The optional local demo script writes `.env.demo`, which `DemoTransferService` reads only when `ENABLE_DEMO_TRANSFERS=true`.

### 3. Start backend and frontend (two separate terminals)

Terminal 1 (repository root):

```bash
npm run api:dev
```

Starts the Hono API at `http://0.0.0.0:3001` (health check: `http://localhost:3001/api/health`).

Terminal 2 (repository root):

```bash
npm run web:dev
```

*(Equivalent to running `npm run dev` inside `web/`.)* Opens the Vite dev server at `http://localhost:5173`, proxying `/api` requests to `http://localhost:3001`.

### 4. Verification and build commands (repository root)

```bash
npm run typecheck   # tsc --noEmit (backend, scripts, tests)
npm test            # vitest run (all unit & integration tests)
npm run build       # tsc --noEmit && npm --prefix web run build
npm run web:build   # frontend-only TypeScript check + Vite production build
npm run api:start   # production server command (tsx src/server/index.ts)
```

---

## Environment Variables & Configuration

Every variable below is verified directly against `process.env.*` / `import.meta.env.*` references in the repository.

### Backend (Render / local shell)

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | **Required in production** (`NODE_ENV=production` or `RENDER` set); optional locally | *(unset)* | PostgreSQL connection string (Neon pooled URL). Configure privately in Render; **never** expose via `VITE_`. When unset locally, uses `JsonFileSnapshotStore`. |
| `PORT` | Optional | `3001` | TCP port (`1`–`65535`). Provided automatically by Render. |
| `HOST` | Optional | `0.0.0.0` | Interface to bind the HTTP server. |
| `NODE_ENV` | Optional (set `production` on Render) | *(unset)* | Controls production enforcement for `DATABASE_URL`. |
| `RENDER` | Set automatically by Render | *(unset)* | Also triggers strict `DATABASE_URL` requirement when truthy. |
| `STELLAR_NETWORK` | Optional | `testnet` | `'mainnet'` or `'testnet'`. |
| `HORIZON_URL` | Optional | `https://horizon-testnet.stellar.org` | Horizon REST API base URL. |
| `SOROBAN_RPC_URL` | Optional | `https://soroban-testnet.stellar.org` | Soroban RPC endpoint (used by Blend coverage and SAC lookup). |
| `THROUGHLINE_DATA_DIR` | Optional | `./data` | Base directory for local `JsonFileSnapshotStore` (`<dir>/snapshots`) and optional `demo-asset.json`. |
| `FRONTEND_ORIGIN` | Required for cross-origin production requests | *(unset; localhost dev origins only)* | Comma-separated CORS allowlist (trailing slashes trimmed; `*` is explicitly stripped). Default dev origins (`http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173`) remain allowed. |
| `ENABLE_DEMO_TRANSFERS` | Optional | `false` | Must be exact string `'true'` **and** demo credentials must exist to enable `POST /api/demo/transfer`. Keep `false` on public deployments. |
| `DEMO_ENV_PATH` | Optional | `./.env.demo` | Path to local gitignored demo credentials file (read only when `ENABLE_DEMO_TRANSFERS=true`). |
| `BLEND_POOL_ID` | Optional | `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` | Tracked Blend V2 Testnet pool contract ID. |
| `BLEND_RESERVE_ASSET_ID` | Optional | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` | Tracked Blend V2 reserve USDC contract ID. |

### Demo secret keys (local `.env.demo` only — never deploy)

When running `npm run demo:seed`, the script writes `DEMO_ASSET_CODE`, `DEMO_ISSUER_PUBLIC`, `DEMO_POOL_ID`, `DEMO_ALICE_PUBLIC`, `DEMO_BOB_PUBLIC`, `DEMO_CHARLIE_PUBLIC`, `DEMO_ALICE_SECRET`, `DEMO_BOB_SECRET`, and `DEMO_CHARLIE_SECRET` strictly to gitignored `.env.demo`. Do **not** commit or upload `.env.demo` to Vercel or Render.

### Frontend (Vercel / `web/.env`)

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | **Required in production** (Vercel); unset locally | *(empty → relative `/api`)* | Backend API origin without trailing slash (e.g. `https://throughline-api-mv3w.onrender.com`). Trailing slashes are stripped automatically. |

---

## API Reference

All routes are defined in `src/server/app.ts`.

### System & Demo

| Method | Path | Purpose | Request / Params | Key Response Fields & Errors |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Service health check and public configuration summary | None | `200`: `{ status, service, network, horizonUrl, sorobanRpcUrl, policyVersion, demo, timestamp }` |
| `GET` | `/api/demo/info` | Public demo asset metadata and transfer flag | None | `200`: `{ enabled, transfersEnabled, assetCode?, assetIssuer?, assetCanonical?, poolId?, accounts?, issueTxHash?, lpAliceTxHash?, lpBobTxHash? }` |
| `POST` | `/api/demo/transfer` | Execute controlled Testnet payment and recapture snapshot | JSON: `{ direction: 'charlie_to_alice' \| 'alice_to_charlie' \| 'alice_to_bob' \| 'bob_to_alice', amount: string }` (`1–7` decimals, `<= 50`) | `201`: `{ transaction, snapshot }`; `403` (`DEMO_TRANSFERS_DISABLED`) when disabled; `400` on invalid input |

### Assets & Snapshots

| Method | Path | Purpose | Request / Params | Key Response Fields & Errors |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/assets/recent` | Latest snapshot summary per inspected asset | Query: `limit` (optional, `1–50`, default `10`) | `200`: `{ assets: SnapshotSummary[], demoAsset: string \| null }` |
| `GET` | `/api/assets/:code/:issuer/snapshot` | Return latest stored snapshot (or live capture if `?live=true`) | Params: `code`, `issuer`; Query: `live=true` (optional) | `200`: `StoredSnapshot`; `400` on invalid asset identifier |
| `POST` | `/api/snapshots/capture` | Run a live capture, reconcile, and persist a new snapshot | JSON: `{ asset: "CODE:ISSUER", network?: "testnet" \| "mainnet" }` | `201`: `StoredSnapshot`; `400` on invalid body/asset; `429`/`502`/`504` on upstream errors |
| `GET` | `/api/snapshots` | List stored snapshot summaries | Query: `asset` (optional `CODE:ISSUER`) | `200`: `{ snapshots: SnapshotSummary[] }` |
| `GET` | `/api/snapshots/compare` | Compute exact `bigint` diff between two snapshots | Query: `from`, `to` (both required snapshot IDs) | `200`: `SnapshotDiff`; `400` on missing params/compare error; `404` if either ID not found |
| `GET` | `/api/snapshots/:id` | Retrieve a full stored snapshot with reconciliation report | Param: `id` | `200`: `StoredSnapshot`; `404` if not found; `500` on corrupt JSON / invalid ID |
| `GET` | `/api/snapshots/:id/holders` | Server-paginated holder and unresolved record explorer | Param: `id`; Query: `search`, `category`, `status` (`attributed` \| `unresolved`), `page`, `pageSize` (max `100`) | `200`: `{ snapshotId, assetCanonical, ledger, page, pageSize, total, totalPages, items: HolderRow[] }` |

### Blend Coverage

| Method | Path | Purpose | Request / Params | Key Response Fields & Errors |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/blend/tracked` | Live bounded Blend V2 Testnet coverage report (cached 60 s) | None | `200`: `BlendTrackedReport` (`status: 'ok' \| 'partial'`, `positions`, `retentionWindow`, `eventsScanned`, `truncated`, `warnings`, etc.); `503` if provider not enabled |

### Example: Capture a snapshot

Replace `CODE` and `<ISSUER_PUBLIC_KEY>` with a valid classic Stellar asset code and `G...` issuer public key (these are placeholders, not a live asset):

```bash
curl -X POST https://throughline-api-mv3w.onrender.com/api/snapshots/capture \
  -H "Content-Type: application/json" \
  -d '{"asset":"CODE:<ISSUER_PUBLIC_KEY>","network":"testnet"}'
```

---

## Database & Persistence

Snapshot persistence sits behind the `SnapshotStore` interface (`src/services/snapshotStore.ts`) with two implementations selected by `createSnapshotStore()` (`src/services/snapshotStoreFactory.ts`):

| Environment | Selected Implementation | Storage Location |
| :--- | :--- | :--- |
| `DATABASE_URL` configured | `PostgresSnapshotStore` (`pg.Pool`) | Neon / PostgreSQL `snapshots` table (`JSONB`) |
| `DATABASE_URL` unset in local dev/test | `JsonFileSnapshotStore` | Local JSON files under `<THROUGHLINE_DATA_DIR>/snapshots/*.json` (atomic temp-file + `rename`) |
| `DATABASE_URL` unset in production (`NODE_ENV=production` or `RENDER` set) | **Startup fails loudly** | Refuses to fall back to ephemeral filesystem |

### PostgreSQL schema & automatic initialization

`PostgresSnapshotStore.init()` executes idempotent `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` statements automatically on startup (deduplicated via a single in-flight promise so concurrent callers do not race). No manual SQL migration step is required:

```sql
CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  asset_canonical TEXT NOT NULL,
  asset_code TEXT NOT NULL,
  asset_issuer TEXT NOT NULL,
  network TEXT NOT NULL,
  ledger BIGINT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  capture_mode TEXT NOT NULL,
  reconciled BOOLEAN NOT NULL,
  discrepancy_stroops TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

Indexes are created on `(asset_canonical, captured_at DESC, ledger DESC)`, `(captured_at DESC, ledger DESC)`, and `(network)`.

- The complete original `StoredSnapshot` object is stored verbatim in `payload JSONB` so no fields are dropped and exact stringified integer base units are preserved.
- `save()` uses parameterized `INSERT ... ON CONFLICT (id) DO UPDATE`.
- Remote connections (including Neon pooled URLs) enforce TLS certificate verification (`ssl: { rejectUnauthorized: true }`) with `max: 10`, `idleTimeoutMillis: 30_000`, and `connectionTimeoutMillis: 15_000`.
- On `SIGTERM` / `SIGINT`, `src/server/index.ts` closes the HTTP server and calls `storage.close()` to drain the pool.
- Database errors propagate through Hono's error handler as HTTP `500` (`INTERNAL_ERROR` or `STORE_CORRUPTION_ERROR`). Backup, point-in-time recovery, and replication guarantees depend on your Neon plan and are not implemented inside this application.

---

## Demo & Testnet Workflow

> **Warning:** Running `npm run demo:seed` or enabling controlled demo transfers submits **real transactions on Stellar Testnet** using Friendbot-funded accounts and modifies on-chain demo state. Do not run these against mainnet or enable transfers on a public deployment.

1. **Seed a fresh local Testnet demo asset (`THRL`):**
   ```bash
   npm run demo:seed
   ```
   Creates ephemeral testnet accounts, writes secrets exclusively to gitignored `.env.demo`, writes public metadata to `data/demo-asset.json`, and saves two reconciled snapshots (`L1` before and `L2` after a real `Charlie → Alice 25 THRL` transfer) using `JsonFileSnapshotStore`.

   > **Local JSON vs. Production Neon:** Locally seeded snapshots written by `npm run demo:seed` are stored on disk under `<THROUGHLINE_DATA_DIR>/snapshots/*.json` and are **not** written to or synced with the production Neon PostgreSQL database. Production snapshots are created via the deployed API (`POST /api/snapshots/capture`) and stored in Neon's `snapshots` table.
2. **Start backend & frontend locally:**
   Run `npm run api:dev` (set `ENABLE_DEMO_TRANSFERS=true` only if you want to submit transfers from the UI) and `npm run web:dev`.
3. **Walk through the Live Ownership Observatory (`http://localhost:5173`):**
   - **Overview:** Inspect total supply, capture-mode caveats, sticky distribution bar, interactive ownership flow graph, unresolved breakdown, and activity timeline.
   - **Explorer:** Filter by `unresolved`, search addresses/reasons, and click rows to inspect evidence, candidate claimants, and Stellar Expert links.
   - **Compare:** Diff two snapshots to verify exact holder/LP/unresolved deltas and attached tx evidence.
   - **Receipt:** Audit exact stroop values, adapter coverage, rejected entries, warnings, and click **Export JSON**.
   - **Blend:** View live partial RPC coverage on Blend `TestnetV2`.

---

## Deployment Guide (Vercel + Render + Neon)

No CI/CD deployment pipeline is committed in this repository; services are configured directly in Vercel, Render, and Neon.

### 1. Database (Neon PostgreSQL)
- Create a Neon project and copy the **pooled** PostgreSQL connection string (`<YOUR_NEON_DATABASE_URL>`).
- The `snapshots` table and indexes are created automatically when the backend starts.
- Idle Neon compute may suspend; the first query after inactivity can incur a cold-start delay.

### 2. Backend (Render Web Service: `throughline-api`)
- **Production URL:** https://throughline-api-mv3w.onrender.com
- **Runtime:** Node
- **Root directory:** *(repository root)*
- **Build command:** `npm install` *(do not omit `devDependencies`, because `api:start` runs `tsx`)*
- **Start command:** `npm run api:start`
- **Health check path:** `/api/health`
- **Environment variables:**
  - `NODE_ENV=production`
  - `HOST=0.0.0.0`
  - `DATABASE_URL=<YOUR_NEON_DATABASE_URL>`
  - `STELLAR_NETWORK=testnet`
  - `HORIZON_URL=https://horizon-testnet.stellar.org`
  - `SOROBAN_RPC_URL=https://soroban-testnet.stellar.org`
  - `FRONTEND_ORIGIN=https://throughline-stellar.vercel.app`
  - `ENABLE_DEMO_TRANSFERS=false`
  - `PORT` *(supplied automatically by Render)*

Render's free tier spins down after inactivity, so the first request after idle periods may experience a cold-start delay. No persistent Render disk is needed when `DATABASE_URL` is configured.

### 3. Frontend (Vercel)
- **Production URL:** https://throughline-stellar.vercel.app
- **Root directory:** `web`
- **Framework preset:** Vite
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Environment variable:**
  - `VITE_API_BASE_URL=https://throughline-api-mv3w.onrender.com` (configure under **Production** environment variables in Vercel; because Vite bakes `VITE_*` variables into the static bundle at build time, you must **redeploy** the frontend whenever `VITE_API_BASE_URL` changes).

### 4. Verify communication
1. Confirm `GET https://throughline-api-mv3w.onrender.com/api/health` returns `{"status":"ok",...,"demo":{"transfersEnabled":false,...}}`.
2. Open https://throughline-stellar.vercel.app and confirm the live indicator connects with no CORS errors in browser DevTools.

---

## Testing & Quality Checks

The automated suite runs with Vitest (`npm test`) and requires no live Stellar or Neon connection:

| Test file | Coverage |
| :--- | :--- |
| `tests/throughline.test.ts` | Core ownership reconciliation, exact `bigint` precision, claimable balances, LP floor attribution, rounding dust, duplicate detection |
| `tests/engine-hardening.test.ts` | Input validation, HTTP timeout/retry handling, capture mode classification, `bigint`-safe JSON serialization |
| `tests/services.test.ts` | `JsonFileSnapshotStore`, atomic writes, `diffService` exact deltas, snapshot capture orchestration |
| `tests/api.test.ts` | Hono routes, holder filtering/pagination, capture errors, CORS allowlist & `OPTIONS` preflight, disabled-by-default demo transfers |
| `tests/postgresSnapshotStore.test.ts` | Mocked `PgPoolLike` tests for idempotent concurrent schema init, JSONB round-trip, duplicate-ID upsert, listing/filtering/recent/latest, corruption & DB error propagation, `createSnapshotStore` selection & production `DATABASE_URL` guard |

Areas **not** covered by automated unit tests: live Neon PostgreSQL queries, live Horizon/Soroban RPC network calls, browser E2E UI tests, and live Stellar Testnet transaction submission. Standalone manual spike scripts (`npm run spike:testnet`, `npm run spike:blend`) exist for live network verification.

---

## Known Limitations & Planned Work

- **Best-effort snapshot consistency:** Horizon REST endpoints cannot cryptographically pin multi-page reads to a single historical ledger.
- **Pagination caps:** Default caps (`maxDirectPages = 20`, `maxClaimablePages = 10`, `maxPoolPages = 5`, `maxHolderPagesPerPool = 10`) leave very large assets partially scanned and classified as `incomplete`.
- **Unenumerable Soroban contract storage:** Public Soroban RPC cannot enumerate all SAC `Balance` keys or Blend `Positions(user)` entries.
- **7-day Soroban RPC event retention:** `getEvents` retains `120,960` ledgers (~7 days), so Blend `TestnetV2` discovery is partial.
- **Nested smart contract ownership:** Contract (`C...`) suppliers in Blend are labeled as nested rather than traced into sub-protocols.
- **Local demo seed script:** `npm run demo:seed` writes snapshots to local JSON files rather than PostgreSQL.
- **Cold starts & external availability:** Render free tier instances, Neon idle compute, Horizon, and Soroban RPC can introduce latency or transient failures.
- **Planned (not yet implemented):** Persistent external Soroban event indexing for complete Blend supplier coverage and single-ledger pinned historical snapshots.

---

## Contributing

1. Fork the repository and create a branch from `develop` (or `main` as directed).
2. Install root and frontend dependencies (`npm install && npm --prefix web install`).
3. Keep exact integer (`bigint`) arithmetic and honest `unresolved` attribution rules intact.
4. Run `npm run typecheck`, `npm test`, and `npm run build` before opening a pull request.
5. Never commit `.env`, `.env.demo`, private keys, database URLs, or generated `dist/`/`data/` artifacts.

---

## License

No `LICENSE` file is currently provided in this repository.
