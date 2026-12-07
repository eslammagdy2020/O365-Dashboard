# P8: Phase 3 verification and acceptance

**Status:** owner **accepted 29 Nov 2026** after the owner-performed local VIP step and live check (Phase 3 closed). Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Verify Phase 3 against its acceptance criteria before Phase 5 starts. No new behaviour.

**Depends on / prior gate:** P7 accepted by the owner.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/test/phase3-acceptance.test.ts`, `frontend/test/phase3-acceptance.test.ts` (new tests only)
- `README.md`, `tickets/STATUS.md`, `docs/DECISIONS.md` (results and decisions only)

**Non-goals:**
- No production code changes, no schema/migration/contract changes, no dependencies, no git writes without explicit owner authorization.
- Never suppress a failing test to get green. Never report an unperformed test as passed. No automated test may call live Graph or Entra. No real VIP addresses in fixtures or logs.

**Deliverables / acceptance criteria:**
- Full scoring, rules, waiting/dismissal, API, UI, read-only and Appendix A regression checks pass. Code search finds no Graph PATCH, PUT, DELETE or POST other than GET-only `/$batch`, and no `Mail.ReadWrite` in app code or tests.
- Frozen paths unchanged from baseline: spec, `M1-frozen.md`, `001_init.sql`, `contracts.test.ts`, `graph/types.ts`.
- All eight cards match §12.2 against direct SQL **and independent expected fixtures**; card links and grids agree; waiting counts conversations, not messages.
- Benchmark §18 grid queries on the prescribed synthetic dataset: 50,000 messages (60% Inbox / 30% Sent / 10% other), 255-character previews, 5,000 senders. p95 below 200 ms for received-date, score and FTS queries. Record measurement method and results; results on other hardware are informative, not proof of the reference target, and an unavailable reference machine is an unresolved evidence item, not an automatic waiver.
- Full `npm test`, `npm run lint`, type checks and both builds green.
- Owner manually verifies the dashboard, matching grid views, waiting/dismissal behaviour, secure detail display and freshness indicators. Record any unmet gate rather than declaring completion.
- **Live VIP verification timing:** P8 precedes the P10 Settings editor. Before P8 acceptance the owner must choose either (a) a separate local-only VIP-loading step, keeping this acceptance gate intact, or (b) explicitly defer live VIP verification to P10 and amend this gate. A zero-state check does not verify live VIP matching. No VIPs are loaded by this preflight/plan task, and the choice does not block P1.

**Verification gates and evidence:** focused acceptance files plus full `npm test`, `npm run lint`, `npm run build`, `npm run perf` (if available). Retain per-command results, baseline/changed-path checks, benchmark measurements, manual-check outcomes and owner acceptance in `STATUS.md`. Dispatch P9 only after owner acceptance.
