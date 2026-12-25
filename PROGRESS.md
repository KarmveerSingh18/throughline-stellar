# Throughline — Development Progress Log

Repository: https://github.com/KarmveerSingh18/throughline-stellar

## Production

- Frontend: https://throughline-stellar.vercel.app
- API: https://throughline-api-mv3w.onrender.com

## Branch status

- `spike/feasibility` — frozen at `b167006`.
- `main` — production release branch; current documentation commit: `efda48d`.
- `deploy/production-readiness` and `deploy/neon-snapshot-storage` — deployment preparation branches.
- `develop` — retained development branch; not the current production release branch.

---

- [x] **Phase A — Repository setup**: Configured `origin`, created `develop` from `spike/feasibility` (`b167006`), pushed `main`, `spike/feasibility`, and `develop`. Verified remote SHAs.

- [x] **M1 — Harden ownership engine**: Asset validation, fetch timeouts/retries, capture consistency and drift metadata, BigInt-safe serialization, enhanced reconciliation audit records, unit tests (20/20 passing).

- [x] **M2 — Snapshot & diff services**: Snapshot orchestration service, atomic JSON store (`data/`), exact bigint snapshot diff engine, storage/corruption tests (26/26 passing).

- [x] **M3 — API & reproducible THRL demo**: Hono HTTP API, Zod validation, persistent testnet THRL seed script (`THRL:GARWCI6C...`), opt-in demo transfer service, API tests (30/30 passing).

- [x] **M4 — Frontend foundation**: React + Vite + TypeScript institutional dark UI (Dashboard, Asset Overview, Distribution, Reconciliation Banner, Capture Metadata, fixed fonts/mobile nav/asset capture bar). `web` production build passes cleanly.

- [x] **M5 — Holder explorer & comparison**: Paginated holder explorer with clickable evidence drawer and candidate pills, `UnresolvedPanel` breakdown, enhanced `ReceiptView` with JSON export and rejected-record audit, full `SnapshotCompareView` with holder/LP/unresolved deltas, capture-mode drift warning, transaction evidence link, and opt-in controlled demo transfer box. Web build passing.

- [x] **M6 — Tracked Blend TestnetV2 coverage (optional)**: Added `src/services/blendCoverageService.ts` (60s cache), wired `GET /api/blend/tracked` in `src/server/index.ts`, and added `web/src/components/BlendCoverageView.tsx` highlighting 7-day RPC retention, partial coverage, pool SAC cash check, and nested `C...` contract suppliers. Backend tests (30/30) and web build passing. Blend attribution remains partial/experimental.

- [x] **M7 — Final verification & release**: Regenerated fresh `THRL` testnet demo (`THRL:GB3P5VDQ...`, ledgers `6437373`–`6437377`, `discrepancy=0`), verified live API endpoints including `GET /api/blend/tracked` (ledger `6437381`, `reconciledToPoolSupply=true`, 5 nested `C...` suppliers), updated `README.md` and `ARCHITECTURE.md`, ran secret scan, full test suite, typecheck, and production build, and promoted the release to `main`.

- [x] **M8 — Production deployment & persistent storage**: Deployed the frontend to Vercel and the Hono API to Render. Integrated Neon PostgreSQL through the `SnapshotStore` abstraction using `PostgresSnapshotStore`, retaining the local JSON snapshot store as a development fallback. Added production database configuration requirements, CORS origin configuration, health-check support, graceful server and database-pool shutdown, and disabled demo transfers in production by default. Verified production API health, successful snapshot capture and retrieval, and the deployed Explorer, snapshot comparison, receipt, and Blend coverage views.

- [x] **M9 — Documentation & release publication**: Updated `README.md` with project overview, ownership methodology, capture modes, architecture, setup, environment variables, API reference, persistence, deployment, testing, and limitations. Updated `ARCHITECTURE.md` to document the actual production architecture, storage abstraction, Neon PostgreSQL persistence, and capture workflow. Validated documentation changes with `git diff --check` and secret scanning. Committed and pushed the documentation update to `main` (`efda48d`, `docs: update deployment and architecture documentation`).

---

## Production verification

- Frontend: https://throughline-stellar.vercel.app
- Backend health endpoint: https://throughline-api-mv3w.onrender.com/api/health
- Production snapshot capture and retrieval verified against Neon-backed storage.
- Production demo transfers disabled.

## Verification results

- TypeScript typecheck: passing.
- Test suite: 39/39 tests passing after PostgreSQL snapshot storage implementation.
- Production frontend build: passing.
- Documentation whitespace validation: passing.
- Secret scan on updated documentation: passing.

## Known limitations

- Blend TestnetV2 attribution is partial/experimental, not complete economic ownership coverage.
- Blend event scanning is bounded by RPC retention and nested contract supplier limitations.
- Horizon REST capture is not a cryptographically pinned historical ledger snapshot; capture modes communicate the available consistency guarantees.
- `best_effort_current`, `event_indexed`, and `incomplete` represent different capture completeness conditions.
- Live Neon backup/PITR retention and hosting-provider dashboard settings have not been independently verified through repository checks.