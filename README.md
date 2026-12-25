# Throughline

**Economic ownership intelligence for Stellar assets.**

[**Live Demo**](https://throughline-stellar.vercel.app) · [GitHub Repository](https://github.com/KarmveerSingh18/throughline-stellar) · [Production API](https://throughline-api-mv3w.onrender.com) · [API Health](https://throughline-api-mv3w.onrender.com/api/health)

---

> **Who economically owns an asset's supply when it is held across wallets, claimable balances, liquidity pools, and protocol positions?**

A conventional holder list only shows part of the picture. Stellar assets can be held indirectly through claimable balances, built-in AMM liquidity pools, and smart contracts. Looking only at direct wallet balances can miss economic exposure, while counting pool reserves and LP shares independently can double-count supply.

**Throughline looks beyond direct wallet balances.** It captures Stellar classic asset state, attributes ownership through supported holding mechanisms, and reconciles the result against reported total supply.

When ownership cannot be reliably determined, Throughline preserves it as an explicit **unresolved balance** rather than inventing an owner.

Its central accounting invariant:

```text
totalSupply = attributedOwnership + unresolvedBalance
```

Throughline uses exact integer arithmetic in Stellar's base units and provides inspectable ownership records, snapshot comparisons, and reconciliation receipts.

**It measures economic ownership under an explicit attribution policy—not legal ownership.**

## A verified production result

A production THRL snapshot demonstrates the reconciliation model:

| Measure | Amount |
|---|---:|
| Total supply | 1,000 THRL |
| Attributed ownership | 900 THRL |
| Unresolved balance | 100 THRL |
| Reconciliation discrepancy | 0 THRL |

```text
1,000 THRL = 900 THRL attributed + 100 THRL unresolved
```

A zero discrepancy means the reported supply is fully accounted for across attributed and unresolved categories. It does not mean every unit has been assigned to an identifiable wallet.

This distinction is central to Throughline: **complete accounting reconciliation does not require pretending that every economic owner is known.**

---

## 1. The Problem

Stellar asset supply can exist in several forms:

- **Direct trustlines:** Assets held directly by Stellar accounts.
- **Claimable balances:** Assets awaiting claims, potentially with multiple claimants or conditional predicates.
- **Built-in AMM liquidity pools:** Assets held in pool reserves, with economic exposure represented by liquidity provider shares.
- **Smart contracts and protocol positions:** Assets held by contracts or represented through lending and other protocol-specific mechanisms.

These create three important challenges:

1. **Incomplete visibility:** Direct holder lists do not explain supply held through other mechanisms.
2. **Double counting:** Pool reserves and LP shares represent related exposure and must not be counted as independent ownership.
3. **Ambiguous attribution:** Conditional balances, unsupported contract positions, and incomplete protocol data cannot always be assigned to a definitive owner.

Throughline addresses these challenges by combining supported attribution mechanisms with an explicit supply-reconciliation model.

## 2. What Throughline Does

| Capability | Description |
|---|---|
| Classic asset inspection | Captures ownership state for a `CODE:ISSUER` Stellar classic asset. |
| Direct wallet attribution | Attributes classic trustline balances to their holding accounts. |
| Claimable balance attribution | Attributes eligible single-claimant unconditional balances; preserves ambiguous balances as unresolved. |
| Liquidity pool attribution | Calculates pro-rata economic exposure using pool reserves and LP shares. |
| Blend V2 coverage | Provides experimental, bounded coverage for a tracked Blend V2 Testnet pool. |
| Unresolved records | Preserves ambiguous, unsupported, truncated, and unenumerated balances with typed reasons. |
| Holder Explorer | Searches, filters, paginates, and inspects attributed and unresolved records. |
| Snapshot comparison | Calculates exact changes across holders, categories, LP exposure, and unresolved balances. |
| Reconciliation receipt | Displays accounting results, capture metadata, adapter coverage, and warnings. |
| JSON export | Exports the stored snapshot report. |
| Persistent storage | Stores production snapshots in PostgreSQL using Neon. |

### Explore the application

| Application area | What it provides |
|---|---|
| **Overview** | Asset identity, total supply, ownership distribution, unresolved balances, ownership flow graph, and recent activity. |
| **Explorer** | Search and filter ownership records, inspect evidence, and examine candidate addresses. |
| **Compare** | Compare two snapshots and inspect exact changes in holders and ownership categories. |
| **Receipt** | Inspect reconciliation values, capture metadata, adapter coverage, warnings, and export JSON. |
| **Blend** | Inspect partial coverage for the tracked Blend V2 Testnet pool. |

### Who could use it?

Potential use cases include:

- **Asset issuers and administrators:** Understand distribution beyond direct wallet balances and identify supply that remains unexplained by supported attribution.
- **Protocol teams:** Inspect how supported protocol positions contribute to an asset's economic ownership distribution.
- **Researchers and analysts:** Investigate indirect exposure, examine concentration, and compare ownership snapshots.

These are intended use cases, not claims of existing customer adoption or validated market demand.

### Product focus

Throughline focuses specifically on **asset-level economic ownership reconciliation**.

| Existing category | Primary focus | Throughline's focus |
|---|---|---|
| Asset explorers | Asset information and holder visibility | Look-through attribution across supported holding mechanisms |
| Blockchain analytics | Historical data exploration and network analytics | Supply reconciliation into attributed and unresolved ownership |
| DeFi portfolio aggregators | Positions and exposure associated with individual users | Economic ownership distribution for a selected asset |
| Protocol indexers | Events, transactions, and protocol data | Applying attribution rules to supported positions and reconciling against supply |

These are distinctions in product focus, not claims that other platforms lack overlapping capabilities.

---

## 3. How Ownership Reconciliation Works

### Capture-to-reconciliation workflow

1. **Select an asset:** Provide a classic Stellar asset identifier in `CODE:ISSUER` format.
2. **Capture state:** Retrieve supply and ownership-related data through Stellar Horizon and supported integrations.
3. **Run attribution adapters:** Collect direct trustlines, eligible claimable balances, liquidity pool exposure, and supported protocol positions.
4. **Preserve uncertainty:** Record ambiguous, unsupported, truncated, or untraceable balances as unresolved.
5. **Reconcile supply:** Verify the accounting invariant using exact integer arithmetic.
6. **Inspect results:** Explore holders, examine evidence, compare snapshots, and export a reconciliation receipt.

### Attribution policy: `throughline-policy-v1`

All calculations use `bigint` base units (stroops for seven-decimal classic Stellar assets). Floating-point arithmetic is not used for balances, percentages, or snapshot differences. Percentages use integer basis-point scaling and are serialized as decimal strings.

The reconciliation equation is:

```text
discrepancy = totalSupply - (attributedTotal + unresolvedTotal)
```

A snapshot is marked `reconciled: true` only when:

- `totalSupply >= 0n`
- `discrepancy === 0n`
- `duplicateIds.length === 0`
- `negativeEntries.length === 0`
- `malformedEntries.length === 0`

### Attribution rules

**1. Direct trustlines — `direct_wallet`**

Classic trustline balances are attributed directly to their holding `G...` accounts.

**2. Claimable balances — `claimable_balance`**

A claimable balance is attributed only when it has a single claimant and an unconditional predicate. It is flagged as unclaimed.

Multi-claimant and conditional balances remain unresolved, with candidate addresses attached where available. They are never arbitrarily split or assigned.

**3. Built-in AMM liquidity pools — `liquidity_pool_share`**

Pool reserves are not counted independently alongside LP share entries.

For each holder, exposure is calculated using integer floor arithmetic:

```text
holderExposure = floor(reserve × holderShares / totalShares)
```

Integer remainders remain unresolved under `liquidity_pool_rounding_dust`. Unenumerated share gaps are also preserved as unresolved balances.

**4. Soroban SAC contracts — `contract_balance` / `unresolved`**

Aggregate `contracts_amount` from Horizon's `/assets` endpoint is accounted for as unresolved under `contract_balance_unenumerated` unless traced by a protocol-specific adapter.

Direct `getLedgerEntries` lookup is available for known contract addresses, but does not provide general enumeration of arbitrary contract storage.

**5. Blend V2 — `lending_protocol_supply`**

The Blend V2 integration uses `PoolV2.load` and `loadUser` to convert supported `bTokens` positions into underlying exposure using `bRate`.

Supplier discovery relies on a bounded Soroban RPC event scan. Positions outside the discovery window remain unresolved under `lending_protocol_unindexed_suppliers`.

Blend coverage is experimental and partial; it is not a complete protocol-wide ownership index.

### Preventing duplicate attribution

Every ownership entry has a stable unique `id`. During reconciliation, `reconcileOwnership()` tracks IDs across adapter outputs.

- Duplicate IDs are excluded from totals and recorded in `duplicateIds` and `rejectedEntries`.
- Negative amounts and malformed entries are recorded as rejected entries.
- Invalid entries cause reconciliation to fail rather than silently contaminating the result.

### Why unresolved balances are important

Unresolved is a first-class accounting category, not a discarded remainder.

Balances can remain unresolved because of ambiguous ownership conditions, unsupported protocols, pagination limits, unavailable contract data, or integer rounding.

Preserving these balances prevents false precision and makes the ownership report more transparent.

> **Methodology disclaimer:** Throughline estimates economic ownership under `throughline-policy-v1`. It does not determine legal ownership, beneficial ownership under a legal framework, or compliance status.

---

## 4. Snapshot Capture and Consistency

Every snapshot records:

- `startLedger`: Ledger fetched before scanning.
- `endLedger`: Ledger fetched after scanning.
- `ledgerDrifted`: Whether the two ledger values differ.
- `captureMode`: Consistency classification assigned by `classifyCaptureMode()` in `src/services/snapshotService.ts`.

| Capture mode | Conditions | Meaning |
|---|---|---|
| `best_effort_current` | No adapter is truncated or unavailable, but either ledger drift occurs or no event-indexed extra adapter is attached. | Best-effort capture of mutable Horizon state, not a cryptographically pinned historical snapshot. |
| `event_indexed` | No adapter is truncated or unavailable, start and end ledgers match, and an event-indexed extra adapter is attached. | Combines Horizon scanning with bounded event-indexed protocol data. |
| `incomplete` | An adapter is unavailable or reports `metadata.truncated` or `metadata.poolsTruncated`. | Source data could not be completely enumerated; missing balances remain unresolved. |
| `exact_ledger_snapshot` | Reserved in the `CaptureMode` type union. | Not emitted by the current Horizon REST capture pipeline. |

### Consistency limitations

Horizon REST endpoints serve mutable current state. Paginated calls do not cryptographically pin every read to one historical ledger.

Therefore:

- Matching start and end ledger values do not prove all paginated responses came from an identical historical state.
- A zero-stroop discrepancy does not prove historical single-ledger consistency.
- `best_effort_current` is an honest classification, not a guarantee of exact historical state.
- `event_indexed` remains limited by its protocol event window.

When adapters reach configured pagination limits, the difference against reported bucket totals is preserved as unresolved and the snapshot is classified as `incomplete`.

---

## 5. Architecture

```mermaid
flowchart LR
  User["Browser"] --> Web["React 19 + Vite Frontend<br/>Vercel"]
  Web -->|"HTTPS JSON /api/*"| API["Hono Node.js API<br/>Render"]

  API --> Capture["snapshotService.ts<br/>reconcile.ts"]
  API --> Diff["diffService.ts<br/>Exact BigInt Diffs"]
  API --> BlendSvc["blendCoverageService.ts"]
  API --> DemoSvc["demoTransferService.ts"]

  API --> Store["SnapshotStore Interface"]
  Store -->|"DATABASE_URL configured"| PG["PostgreSQL / Neon<br/>JSONB"]
  Store -->|"Local development"| JSON["JsonFileSnapshotStore"]

  Capture --> Horizon["Stellar Horizon REST"]
  Capture --> SAC["Soroban SAC Helper"]
  BlendSvc --> RPC["Stellar Soroban RPC"]
  BlendSvc --> SDK["Blend V2 SDK"]
  DemoSvc -.->|"Opt-in only"| Horizon
```

### Request and data flow

1. The user selects an asset in the React frontend (`web/src/App.tsx`).
2. `web/src/lib/api.ts` sends requests to the configured API origin or local `/api` development proxy.
3. `src/server/app.ts` validates inputs using Zod and `src/core/validation.ts`, applying the configured CORS origin allowlist.
4. For `POST /api/snapshots/capture`, `captureAssetSnapshot()`:
   - Reads Horizon's latest ledger as `startLedger`.
   - Reads asset supply buckets from `/assets`.
   - Runs direct-holder, claimable-balance, and liquidity-pool adapters.
   - Uses timeouts and retries from `src/core/http.ts`.
   - Accounts for aggregate `contracts_amount` using `accountForUnenumeratedContracts()`.
   - Reads the latest ledger again as `endLedger`.
   - Reconciles exact integer entries through `reconcileOwnership()`.
   - Classifies the capture mode.
   - Serializes integer values as decimal strings through `src/core/serialization.ts`.
   - Persists the complete snapshot through `SnapshotStore.save()`.
5. The frontend renders serialized values without converting balance totals into floating-point numbers.

### Main backend modules

| Module | Responsibility |
|---|---|
| `src/precision.ts` | Exact base-unit and integer arithmetic |
| `src/reconcile.ts` | Ownership reconciliation and invariant enforcement |
| `src/services/snapshotService.ts` | Snapshot capture and capture-mode classification |
| `src/services/diffService.ts` | Exact snapshot comparison |
| `src/services/snapshotStore.ts` | Snapshot persistence interface |
| `src/services/snapshotStoreFactory.ts` | Storage implementation selection |
| `src/services/blendCoverageService.ts` | Bounded Blend V2 coverage |
| `src/server/app.ts` | API routes, validation, and middleware |
| `src/server/index.ts` | Server startup, configuration, and shutdown |

### Technology stack

| Layer | Technologies |
|---|---|
| Frontend | React 19.1.0, React DOM 19.1.0, Vite 6.3.0, TypeScript 5.8.0 |
| UI | lucide-react 0.511.0, CSS custom properties, Instrument Serif, Inter, IBM Plex Mono |
| Backend | Node.js, Hono ^5.0.5, @hono/node-server ^2.1.13, Zod ^4.6.7, TypeScript ^5.8.0 |
| Blockchain | @stellar/stellar-sdk 17.4.0, @blend-capital/blend-sdk 4.0.0, Horizon REST, Soroban RPC |
| Database | PostgreSQL, `pg`, Neon, JSONB |
| Local storage | `node:fs/promises`, JSON snapshot files |
| Testing | Vitest 5.1.2, TypeScript checks |
| Hosting | Vercel, Render, Neon |

---

## 6. Local Setup

### Prerequisites

- Node.js with native ESM, `fetch`, and `bigint` support.
- npm.
- Git.

The repository does not declare a specific Node.js `engines` field. Use the committed dependency manifests and lockfiles.

### 1. Clone and install

**Windows PowerShell**

```powershell
git clone https://github.com/KarmveerSingh18/throughline-stellar.git
cd throughline-stellar

npm install
npm --prefix web install
```

**macOS / Linux**

```bash
git clone https://github.com/KarmveerSingh18/throughline-stellar.git
cd throughline-stellar

npm install
npm --prefix web install
```

### 2. Optional environment configuration

Backend configuration is read directly from `process.env` in `src/server/index.ts`. A general `.env` file is not automatically loaded.

Local defaults use Stellar Testnet and JSON file storage.

**PowerShell**

```powershell
$env:STELLAR_NETWORK = "testnet"
$env:THROUGHLINE_DATA_DIR = "./data"
```

**macOS / Linux**

```bash
export STELLAR_NETWORK="testnet"
export THROUGHLINE_DATA_DIR="./data"
```

Use `.env.example` as a reference for available settings.

### 3. Start the backend

From the repository root:

```bash
npm run api:dev
```

API address: `http://localhost:3001`

Health check: `http://localhost:3001/api/health`

### 4. Start the frontend

In another terminal:

```bash
npm run web:dev
```

Frontend address: `http://localhost:5173`

The Vite development proxy forwards `/api` requests to `http://localhost:3001`.

### 5. Available commands

```bash
npm run typecheck
npm test
npm run build
npm run web:build
npm run api:start
```

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type-check backend, scripts, and tests |
| `npm test` | Run the Vitest suite |
| `npm run build` | Type-check and build the frontend |
| `npm run web:build` | Frontend-only TypeScript check and production build |
| `npm run api:start` | Start the backend using the production server command |

---

## 7. Environment Variables

### Backend

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | Unset | PostgreSQL connection string. Required in production; optional locally. |
| `PORT` | `3001` | Server port; supplied automatically by Render. |
| `HOST` | `0.0.0.0` | Network interface to bind. |
| `NODE_ENV` | Unset | Production mode requires database configuration. |
| `RENDER` | Unset | Render sets this automatically; also triggers the production database requirement. |
| `STELLAR_NETWORK` | `testnet` | `mainnet` or `testnet`. |
| `HORIZON_URL` | `https://horizon-testnet.stellar.org` | Horizon REST API endpoint. |
| `SOROBAN_RPC_URL` | `https://soroban-testnet.stellar.org` | Soroban RPC endpoint. |
| `THROUGHLINE_DATA_DIR` | `./data` | Local JSON snapshot and demo metadata directory. |
| `FRONTEND_ORIGIN` | Unset | Comma-separated CORS origin allowlist. |
| `ENABLE_DEMO_TRANSFERS` | `false` | Enables controlled Testnet transfers only when exact value is `true` and demo credentials exist. |
| `DEMO_ENV_PATH` | `./.env.demo` | Local gitignored demo credentials path. |
| `BLEND_POOL_ID` | Configured Testnet pool ID | Tracked Blend V2 pool contract. |
| `BLEND_RESERVE_ASSET_ID` | Configured Testnet reserve asset ID | Tracked Blend reserve asset contract. |

Default development CORS origins include:

- `http://localhost:5173`
- `http://127.0.0.1:5173`
- `http://localhost:4173`

Wildcard origins are not accepted.

### Frontend

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | Empty locally | Backend API origin, without a trailing slash. An empty value uses relative `/api` requests. |

Production example:

```text
https://throughline-api-mv3w.onrender.com
```

Vite embeds `VITE_*` variables at build time. Redeploy the frontend after changing this setting.

### Demo credentials

`npm run demo:seed` writes local demo credentials to gitignored `.env.demo`, including public account identifiers and secret keys.

**Never commit or deploy `.env.demo`, private keys, or database credentials.**

---

## 8. API Reference

Production API base URL:

```text
https://throughline-api-mv3w.onrender.com
```

All routes are defined in `src/server/app.ts`.

### System and demo

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service health and public configuration summary |
| `GET` | `/api/demo/info` | Public demo asset metadata and transfer flag |
| `POST` | `/api/demo/transfer` | Controlled Testnet payment followed by a fresh snapshot capture |

`POST /api/demo/transfer` accepts:

```json
{
  "direction": "charlie_to_alice",
  "amount": "10"
}
```

Supported directions:

- `charlie_to_alice`
- `alice_to_charlie`
- `alice_to_bob`
- `bob_to_alice`

Amounts support one to seven decimal places and have a maximum of `50`.

Successful transfers return HTTP `201`. When transfers are disabled, the endpoint returns `403` with `DEMO_TRANSFERS_DISABLED`.

### Assets and snapshots

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/assets/recent` | Latest snapshot summary per inspected asset |
| `GET` | `/api/assets/:code/:issuer/snapshot` | Latest stored snapshot; optional `live=true` |
| `POST` | `/api/snapshots/capture` | Capture, reconcile, and persist a snapshot |
| `GET` | `/api/snapshots` | List stored snapshot summaries |
| `GET` | `/api/snapshots/compare` | Compare two snapshots using exact integer differences |
| `GET` | `/api/snapshots/:id` | Retrieve a complete stored snapshot |
| `GET` | `/api/snapshots/:id/holders` | Search and paginate attributed and unresolved records |

Capture request:

```json
{
  "asset": "THRL:G_ISSUER_PUBLIC_KEY",
  "network": "testnet"
}
```

Replace the issuer placeholder with a valid classic Stellar `G...` public key.

Holder endpoint query parameters:

| Parameter | Purpose |
|---|---|
| `search` | Search ownership records and evidence fields |
| `category` | Filter by ownership category |
| `status` | `attributed` or `unresolved` |
| `page` | Page number |
| `pageSize` | Records per page; maximum 100 |

### Blend coverage

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/blend/tracked` | Bounded live coverage report for the tracked Blend V2 Testnet pool |

The report is cached for 60 seconds and includes status, positions, retention window, events scanned, truncation information, and warnings. It can return `503` when the provider is unavailable.

### Example: capture a snapshot

Replace the placeholders with a valid asset code and issuer:

```bash
curl -X POST https://throughline-api-mv3w.onrender.com/api/snapshots/capture \
  -H "Content-Type: application/json" \
  -d '{"asset":"CODE:ISSUER_PUBLIC_KEY","network":"testnet"}'
```

For complete request and response shapes, inspect the route handlers and corresponding service types in `src/server/` and `src/`.

---

## 9. Database and Persistence

Snapshot persistence is abstracted behind the `SnapshotStore` interface in `src/services/snapshotStore.ts`.

`createSnapshotStore()` in `src/services/snapshotStoreFactory.ts` selects the implementation.

| Environment | Implementation | Storage |
|---|---|---|
| `DATABASE_URL` configured | `PostgresSnapshotStore` | Neon / PostgreSQL `snapshots` table using JSONB |
| Local development without `DATABASE_URL` | `JsonFileSnapshotStore` | JSON files under `<THROUGHLINE_DATA_DIR>/snapshots/` |
| Production without `DATABASE_URL` | Startup fails | Prevents fallback to ephemeral filesystem storage |

### PostgreSQL schema

`PostgresSnapshotStore.init()` automatically initializes the table and indexes using idempotent SQL statements.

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

Indexes are created on:

- `(asset_canonical, captured_at DESC, ledger DESC)`
- `(captured_at DESC, ledger DESC)`
- `(network)`

### Persistence details

- The complete `StoredSnapshot` is stored in `payload JSONB`.
- Integer base-unit values remain serialized as exact decimal strings.
- `save()` uses parameterized `INSERT ... ON CONFLICT (id) DO UPDATE`.
- Concurrent schema initialization is deduplicated through an in-flight promise.
- Remote PostgreSQL connections enforce TLS certificate verification.
- The connection pool uses configured connection, idle, and maximum-connection limits.
- On `SIGTERM` or `SIGINT`, the backend closes the HTTP server and drains the storage pool.

Database errors propagate through the Hono error handler as HTTP `500` responses.

Backup, point-in-time recovery, and replication guarantees depend on the configured Neon plan; they are not implemented by the application itself.

---

## 10. Testnet Demo

> **Warning:** The demo seed and transfer workflows submit real transactions on Stellar Testnet. They modify on-chain testnet state. Never run them against mainnet or enable public transfer functionality on a production deployment.

### Seed a local demo asset

```bash
npm run demo:seed
```

The script:

- Creates ephemeral Testnet accounts using Friendbot funding.
- Writes secret credentials to gitignored `.env.demo`.
- Writes public metadata to `data/demo-asset.json`.
- Creates initial and post-transfer snapshots using local JSON storage.
- Demonstrates a real Charlie-to-Alice 25 THRL Testnet transfer.

### Local JSON versus production Neon

Snapshots generated by `npm run demo:seed` are stored locally under:

```text
<THROUGHLINE_DATA_DIR>/snapshots/*.json
```

They are not automatically synced to production Neon.

Production snapshots are created through the deployed API and persisted in PostgreSQL.

### Suggested exploration workflow

1. Inspect the asset Overview and supply reconciliation.
2. Open Explorer and filter unresolved records.
3. Search ownership records and inspect supporting evidence.
4. Compare snapshots and examine holder and unresolved-balance changes.
5. Open Receipt and inspect exact values, adapter coverage, and warnings.
6. Export the reconciliation report as JSON.
7. Open Blend to inspect partial Testnet coverage.

---

## 11. Production Deployment

The deployed application uses three services:

- **Frontend:** Vercel
- **Backend:** Render
- **Persistent database:** Neon PostgreSQL

There is currently no committed CI/CD deployment pipeline. Services are configured through their respective hosting dashboards.

### Neon PostgreSQL

1. Create a Neon PostgreSQL project.
2. Copy the pooled connection string.
3. Configure it privately as `DATABASE_URL` in Render.
4. The backend automatically initializes the required table and indexes.

Idle Neon compute may suspend, so the first query after inactivity can incur a cold-start delay.

### Render backend

Production URL:

`https://throughline-api-mv3w.onrender.com`

| Setting | Value |
|---|---|
| Runtime | Node |
| Root directory | Repository root |
| Build command | `npm install` |
| Start command | `npm run api:start` |
| Health check path | `/api/health` |

Configure:

```text
NODE_ENV=production
HOST=0.0.0.0
DATABASE_URL=<YOUR_NEON_DATABASE_URL>
STELLAR_NETWORK=testnet
HORIZON_URL=https://horizon-testnet.stellar.org
SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
FRONTEND_ORIGIN=https://throughline-stellar.vercel.app
ENABLE_DEMO_TRANSFERS=false
```

Render supplies `PORT` automatically.

Keep demo transfers disabled on the public deployment. The production database requirement prevents fallback to ephemeral filesystem storage.

Render's free tier may spin down after inactivity, so the first request can experience a cold start.

### Vercel frontend

Production URL:

`https://throughline-stellar.vercel.app`

| Setting | Value |
|---|---|
| Root directory | `web` |
| Framework preset | Vite |
| Build command | `npm run build` |
| Output directory | `dist` |

Configure the Production environment variable:

```text
VITE_API_BASE_URL=https://throughline-api-mv3w.onrender.com
```

Redeploy the frontend whenever this variable changes because Vite embeds it into the bundle at build time.

### Deployment verification

1. Confirm `GET /api/health` returns a healthy service response.
2. Confirm public demo transfers remain disabled.
3. Open the frontend and verify its connection to the production API.

---

## 12. Testing and Quality Checks

The automated suite uses Vitest and does not require a live Stellar or Neon connection.

| Test file | Coverage |
|---|---|
| `tests/throughline.test.ts` | Ownership reconciliation, exact `bigint` precision, claimable balances, LP floor attribution, rounding dust, and duplicate detection |
| `tests/engine-hardening.test.ts` | Input validation, HTTP timeouts and retries, capture-mode classification, and integer-safe serialization |
| `tests/services.test.ts` | JSON snapshot storage, atomic writes, exact snapshot differences, and capture orchestration |
| `tests/api.test.ts` | Hono routes, holder filtering and pagination, capture errors, CORS, preflight requests, and disabled demo transfers |
| `tests/postgresSnapshotStore.test.ts` | Mocked PostgreSQL pool behavior, concurrent schema initialization, JSONB round-tripping, upserts, listing, filtering, and error propagation |

Run the quality checks:

```bash
npm run typecheck
npm test
npm run build
```

### What automated tests do not establish

The automated suite does not independently verify:

- Live Neon PostgreSQL queries.
- Live Horizon and Soroban RPC behavior.
- Browser end-to-end UI workflows.
- Live Stellar Testnet transaction submission.

Standalone live-network verification scripts are available:

```bash
npm run spike:testnet
npm run spike:blend
```

These are separate network checks, not automated unit-test coverage.

---

## 13. Limitations and Future Work

Throughline deliberately exposes its current coverage boundaries.

| Limitation | Current behavior |
|---|---|
| Historical snapshot consistency | Horizon REST pagination does not cryptographically pin every read to one historical ledger. |
| Pagination limits | Default limits are 20 direct-holder pages, 10 claimable-balance pages, 5 pool pages, and 10 holder pages per pool. Reaching limits produces incomplete coverage and unresolved balances. |
| Soroban contract storage | Public Soroban RPC does not provide general enumeration of arbitrary SAC `Balance` keys or Blend `Positions(user)` entries. |
| Blend event retention | The current Soroban RPC event scan is bounded by approximately 120,960 ledgers, or around seven days. |
| Nested smart-contract ownership | Blend suppliers represented by nested `C...` contracts are flagged rather than recursively traced through other protocols. |
| Demo persistence | `npm run demo:seed` writes local JSON snapshots and does not populate production Neon. |
| External availability | Render, Neon, Horizon, and Soroban RPC can introduce latency, cold starts, or transient failures. |
| Legal ownership | Economic attribution is not a legal ownership determination. |

### Future technical directions

These are planned directions, not currently implemented guarantees:

- Persistent external Soroban event indexing for broader Blend supplier discovery.
- Additional protocol-specific attribution adapters.
- Single-ledger-pinned historical capture infrastructure.
- Expanded coverage and verification of contract-held positions.

Throughline does not claim complete attribution across every Stellar protocol or smart contract.

---

## 14. Contributing

Contributions are welcome.

1. Fork the repository and create a branch from `develop` or `main`, as directed.
2. Install root and frontend dependencies:

   ```bash
   npm install
   npm --prefix web install
   ```

3. Preserve exact integer (`bigint`) accounting.
4. Preserve the explicit unresolved-balance model. Never assign ambiguous balances to arbitrary owners.
5. Add or update tests for changes to attribution, reconciliation, capture, or persistence.
6. Run:

   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

7. Never commit `.env`, `.env.demo`, private keys, database URLs, or generated `dist/` and `data/` artifacts.

## License

No `LICENSE` file is currently provided in this repository. Unless and until a license is added, the repository should not be assumed to grant general permission to reuse, distribute, or modify its contents.