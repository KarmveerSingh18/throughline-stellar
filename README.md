# Throughline — Verifiable Look-Through Ownership Intelligence for Stellar

Throughline answers a single question for Stellar assets:

> **At a particular ledger or capture point, who economically owns each unit of an asset — including units held inside claimable balances, built-in liquidity pools, and supported lending venues?**

Its core accounting invariant is enforced with exact integer (`bigint`) arithmetic — never floating-point math:

```text
totalSupply = attributed + unresolved   (discrepancy === 0 stroops)
```

Anything that cannot be reliably attributed stays explicitly `unresolved` with a typed reason and optional candidate addresses. Throughline describes **economic ownership attribution** under documented policy (`throughline-policy-v1`), **not** legal ownership.

---

## Features

- **Exact Integer Accounting:** All amounts use `bigint` stroops internally and decimal strings over JSON (`src/precision.ts`, `src/core/serialization.ts`).
- **Modular Stellar Adapters (`src/adapters/`):**
  - Classic trustline holders (`GET /accounts?asset=...`) with timeouts, retries, and truncation detection.
  - Claimable balances (`GET /claimable_balances?asset=...`): attributes only single unconditional claimants (flagged unclaimed); keeps multi-claimant and conditional balances explicitly `unresolved` with candidate lists.
  - Built-in AMM liquidity pools (`GET /liquidity_pools` + `GET /accounts?liquidity_pool=...`): pro-rata integer floor attribution (`floor(reserve × shares / totalShares)`) with zero double-counting and explicit rounding-dust bucket.
  - Soroban SAC contracts (`src/adapters/sorobanSac.ts`): deterministic contract ID derivation and direct `getLedgerEntries` lookup for known `C...` addresses; keeps unenumerable `contracts_amount` explicitly `unresolved`.
  - Tracked Blend V2 coverage (`src/adapters/blend.ts`, `src/services/blendCoverageService.ts`): live `TestnetV2` pool loader + bounded Soroban RPC event scan clearly reporting partial coverage and nested `C...` contract suppliers.
- **Snapshot Consistency & Auditability:** Records `startLedger` / `endLedger`, detects mid-scan ledger drift, records rejected duplicate/negative/malformed entries, and classifies every capture honestly (`best_effort_current`, `event_indexed`, or `incomplete`). A zero discrepancy alone is never presented as proof of a consistent historical ledger snapshot.
- **Live Ownership Observatory UI (`web/`):**
  - Top observatory rail with live network/ledger indicator (`Instrument Serif` + `Inter` + `IBM Plex Mono`).
  - Editorial scroll-driven Asset Overview with total supply figure, capture-mode caveats, sticky animated distribution bar, interactive ownership flow graph, first-class unresolved breakdown, and recent activity timeline.
  - Assets index with live `CODE:ISSUER` capture & recently inspected assets.
  - Server-paginated Holder Explorer with expandable Source Evidence panel, candidate chips, and Stellar Expert links.
  - Snapshot Comparison timeline with capture-mode drift warnings, exact holder/LP/unresolved deltas, attached tx evidence, and opt-in controlled testnet demo transfer.
  - Verifiable Reconciliation Receipt with exact base-unit accounting, rejected-record audit, and JSON export.
  - Experimental Blend `TestnetV2` Coverage view with partial-RPC discovery bar and nested contract warnings.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system layers, attribution policy, and storage trade-offs.

---

## Verified Live Testnet Demo (`THRL`)

Provisioned fresh via `npm run demo:seed` (secrets stored exclusively in gitignored `.env.demo`):

- **Asset:** `THRL:GB3P5VDQ3OKKAN7RKMT2OX4TXNV2ZUQQTFGOYMSQU35ZUMTRMAXEIEB3`
- **Liquidity Pool (`XLM/THRL`, 30 bps):** `2d1e17ae1791cbb4b4437f0cc53014034b029de7a7e448af3094beee27daea13`
- **Issue TX (1,000 THRL + 3 CBs):** `859bd9deafbe9536f6fad3106236dd82e8e8ceadd5b770f6c948e16d0690ddbc` (ledger `6437373`)
- **Alice LP Deposit TX (100 THRL):** `b1130989159bad7ddd1f7b4cbdfdfac1084695ddd27cd717ec9ea8a1c563d9af` (ledger `6437374`)
- **Bob LP Deposit TX (50 THRL):** `9512ab7a42e1d5c862192889bbf0ba5ada1f107e57927e631dcca5b630fc2b4f` (ledger `6437375`)
- **Demo Transfer TX (Charlie → Alice 25 THRL):** `72dbd59ecbdf62c06add9957cf6cf8c08cf40fe1b16b9710e282d5c927f20cef` (ledger `6437377`)
- **Snapshot L1:** `snap_thrl_6437375_1f2fff80` (`1,000.0000000 = 900.0000000 + 100.0000000`, discrepancy `0` stroops)
- **Snapshot L2:** `snap_thrl_6437377_20392a4f` (`1,000.0000000 = 900.0000000 + 100.0000000`, discrepancy `0` stroops; Charlie `-25`, Alice `+25`)

Tracked Blend pool investigated:
- **Blend `TestnetV2` Pool:** `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`
- **Reserve USDC Contract:** `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`

---

## Quick Start (Fresh Clone)

### Prerequisites
- Node.js `>= 20` (developed on `v26.7.0`)
- npm

### 1. Install dependencies
```bash
npm install
npm --prefix web install
```

### 2. Provision the live Stellar Testnet `THRL` demo
```bash
npm run demo:seed
```
This creates fresh ephemeral testnet accounts funded by Friendbot, writes secrets strictly to gitignored `.env.demo`, writes public metadata to `data/demo-asset.json`, and captures two reconciled snapshots (`L1` before transfer, `L2` after a real `Charlie → Alice 25 THRL` testnet payment).

### 3. Start the API server (terminal 1)
```bash
npm run api:dev
```
Runs at `http://localhost:3001`. Copy `.env.example` to `.env` if you wish to customize ports, Horizon URL, Soroban RPC URL, or tracked Blend contract IDs.

### 4. Start the frontend (terminal 2)
```bash
npm run web:dev
```
Open `http://localhost:5173`.

### Judge Walkthrough (2 minutes)
1. **Asset overview:** Verify `1,000.0000000 = 900.0000000 + 100.0000000` (`0 stroops` discrepancy), inspect the disjoint distribution bar (`Direct Wallet`, `Claimable Balance`, `Liquidity Pool Share`, `Unresolved`), and note the honest `Best-Effort Current` capture warning.
2. **Holder explorer:** Filter by `unresolved` and click each row to inspect the Source Evidence Drawer — see the multi-claimant CB listing candidate addresses (not split/double-counted) and the conditional CB predicate.
3. **Reconciliation receipt:** Confirm ledger bounds, `0` rejected entries, adapter coverage, full attribution policy, and export the JSON receipt.
4. **Snapshot comparison:** Compare `L1` vs `L2` to see exact `Charlie -25.0000000` and `Alice +25.0000000` deltas with the real Stellar Expert transaction link — or submit a live controlled testnet transfer right from the UI (`Send & re-capture`).
5. **Blend coverage:** View live partial RPC coverage on Blend `TestnetV2`, showing the 7-day retention window, live SAC cash balance check, unindexed unresolved share, and nested `C...` contract suppliers.

---

## Scripts & Verification

```bash
npm run typecheck      # Strict TypeScript check (backend + scripts + tests)
npm test               # Vitest suite
npm run build          # Backend typecheck + frontend production build
npm run api:dev        # Local backend development server (port 3001)
npm run api:start      # Production backend server (binds 0.0.0.0:$PORT)
npm run spike:testnet  # Standalone live testnet feasibility verifier
npm run spike:blend    # Standalone live Blend TestnetV2 & SAC verifier
```

---

## Production Deployment (Render + Vercel)

Domains are supplied after creating the Render and Vercel services — no hosting domains are hardcoded.

### Render Backend (Free tier + Neon PostgreSQL)
- **Runtime:** Node
- **Root directory:** repository root
- **Build command:** `npm install` (keep devDependencies available because `api:start` runs `tsx`)
- **Start command:** `npm run api:start`
- **Health check path:** `/api/health`
- **Persistent disk:** Not required when `DATABASE_URL` is configured (snapshots persist in Neon PostgreSQL; schema initializes automatically and idempotently on startup).
- **Environment variables:**
  - `PORT` (supplied by Render)
  - `HOST=0.0.0.0` (default)
  - `NODE_ENV=production`
  - `DATABASE_URL` (private Neon pooled PostgreSQL connection string — **required in production**; startup fails loudly if missing instead of silently falling back to ephemeral disk)
  - `STELLAR_NETWORK=testnet`
  - `HORIZON_URL=https://horizon-testnet.stellar.org`
  - `SOROBAN_RPC_URL=https://soroban-testnet.stellar.org`
  - `FRONTEND_ORIGIN=https://<your-vercel-domain>` (comma-separated origins supported; no wildcard `*`)
  - `ENABLE_DEMO_TRANSFERS=false` (default; never upload `.env.demo` or demo wallet secrets to public hosting)

> **Cold starts:** Neon may suspend idle compute, so the first request after inactivity can experience a brief cold-start delay.
>
> **Local development:** Without `DATABASE_URL`, the backend continues to use `JsonFileSnapshotStore` under `THROUGHLINE_DATA_DIR` (`./data`).

### Vercel Frontend
- **Root directory:** `web`
- **Framework preset:** Vite
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Environment variable:**
  - `VITE_API_BASE_URL=https://<your-render-service-domain>` (no trailing slash required; leave unset locally to use the Vite dev proxy to `http://localhost:3001`)

> **Local demo transfers:** After running `npm run demo:seed`, set `ENABLE_DEMO_TRANSFERS=true` locally when starting `npm run api:dev` if you want to submit controlled testnet transfers from the Compare page.

---

## Known Limitations

- **No historical single-ledger pinning on Horizon:** Multi-page REST queries serve mutable current state. Throughline records before/after ledgers and reports drift honestly rather than claiming `exact_ledger_snapshot`.
- **Large classic assets:** Assets with hundreds of thousands of holders (e.g., Circle testnet USDC with `205k+` accounts) exceed practical per-request Horizon pagination without a persistent indexer.
- **Unenumerable Soroban `ContractData`:** Public Soroban RPC cannot enumerate all `Balance` keys under a SAC contract or all `Positions(user)` entries in Blend pools.
- **7-day Soroban RPC event retention:** `getEvents` only covers `120,960` ledgers (~7 days). Full Blend supplier discovery requires a persistent external event indexer (e.g., Galexie/Hubble pipeline).
- **Nested smart contract ownership:** Top Blend `TestnetV2` suppliers are themselves `C...` contracts; tracing through arbitrary DeFi vaults requires per-protocol adapters.

---

## Git Branch Strategy

- `spike/feasibility` (`b167006`) — Frozen validated feasibility spike baseline.
- `develop` — Active milestone development history (`M1`–`M7`).
- `main` — Stable, tested submission-ready release.
