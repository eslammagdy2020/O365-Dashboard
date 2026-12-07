# Phase 3 & Phase 5 — implementation plan

**Status:** revised and preflighted 25 Nov 2026; not dispatched. The owner supplied all 14 VIP addresses, confirmed all are in the `Manager` group with no other groups, confirmed `Africa/Cairo` as the timezone, and confirmed `Mail.ReadWrite` was removed in Entra. Code writing and all Git writes remain on hold. This revision does not authorize implementation, commits, pushes, or any other Git write.

**Authority:** this is the authoritative dispatch plan. `tickets/PHASE-3-5-PLAN.md` is the earlier draft and is superseded; do not dispatch from it without reconciling here.

**Review basis:** the frozen specification v1.3, the M1 frozen contract, actual schema and code, project records, and the owner's confirmations. The 25 Nov 2026 read-only preflight below verified repository state, scripts, fixtures, schema and test results. Live tenant state, persisted runtime settings and reference-hardware performance remain **not verified**.

## Preflight result (25 Nov 2026 — read-only)

**Git baseline (before and after edits):**
- `git --no-optional-locks status --short --untracked-files=all` and `git log -n 3 --oneline` were run. HEAD is `a050f374e2eb38129a96421b22a6df8d806f5d04` (`a050f37`, "Adopt read-only v1.3 spec and enforce Graph GET-only access"); preceding commits `b9f065d`, `e8fc4b0`. Branch is `main`; locally recorded `refs/remotes/origin/main` is the same commit, `git rev-list --left-right --count HEAD...refs/remotes/origin/main` → `0 0`. No fetch was performed.
- Staged: none (`git --no-optional-locks diff --cached --name-only` empty). Unstaged: 13 pre-existing `tickets/QUESTIONS.md`, `tickets/STATUS.md` and `tickets/T0`–`T10` status-line edits. Untracked: 13 planning files (`tickets/P1`–`P11`, the earlier plan, and this revised plan). `o365-command-center/` had no staged or unstaged changes before or after the checks. The same path set was observed after tests and after these documentation edits.

**Frozen artifacts and schema (verified):**
- `M1-frozen.md` confirms the canonical `MessageRow`, `{ data }` / `{ items, total, offset, limit }` / `{ error: { code, message, requestId? } }` shapes and A1/A2 invariants. Its error-code union still contains legacy `confirmation_required` and `draft_not_supported`, and it reserves `ActionResult`/`ActionResponse`; §7 still acknowledges deferred write contracts. v1.3 supersedes the write behaviour, but the text is frozen and must not be edited.
- `001_init.sql` contains every score/rule/VIP/dismissal table needed by Phase 3/5. It also contains the unused `action_log` table, and `scheduler.runRetention()` still nulls `undo_json` and deletes old `action_log` rows. **Finding:** legacy action-log retention statements remain in code and frozen schema; record them, do not remove them and do not change the schema.
- `backend/test/contracts.test.ts`, `graph/types.ts`, `M1-frozen.md`, `001_init.sql` and the spec were not modified.

**Auth, settings and mailbox identity (verified in code; live values not verified):**
- The session stores only `homeAccountId`; `mailboxObjectId` is persisted as a local `settings` row. Tokens remain in the DPAPI-protected MSAL cache; no token value is returned by an endpoint.
- `syncService.run()` already calls `getMe()` each sync and derives `userAddresses` from `mail` then `userPrincipalName`, lowercased. `GraphUser` declares both fields. This is the source for the mailbox-bound domain proxy defined in P4/P9.
- Scheduler defaults are `syncWindowDays: 90`, `syncIntervalSeconds: 60`, folders `inbox`, `sentitems`, `archive`; Deleted Items is off. The nightly job is currently `cron.schedule('5 0 * * *', ...)` with **no** timezone option, and `settingsController` has no timezone field yet. Persisted runtime values in a live database were not inspected; they are **not verified**. The intended timezone remains `Africa/Cairo` per owner confirmation and spec §20 Q4.

**Integration lane (verified):** the standing owner authorization exists in `QUESTIONS.md` ("Integration lane — owner-approved standing authorisation", 22 Nov 2026): one worker at a time, fixed composition-root file list, minimal wiring only, each use logged in `STATUS.md`. It is available to later tickets only after the owner's explicit dispatch authorization; no lane worker was used here.

**MSW / startup scripts / checks:**
- `backend/test/sync-recovery.test.ts` uses `onUnhandledRequest: 'error'`; its `commonGraphHandlers()` mocks only `/me` and `/me/mailFolders/inbox`. The Archive and Sent folder checks added later produce intercepted-request errors in stderr on two tests. These errors are **not** pass-through requests; the code catches them into a persistent warning and the tests pass. `sync-resilience.test.ts` and `sync-folders.test.ts` also use `'error'`.
- `graph.test.ts` and `sync-inbox.test.ts` use `onUnhandledRequest: 'bypass'`, and `restart-resume.integration.test.ts` uses a callback that logs non-loopback requests without failing them. All Graph/Entra calls observed in those fixtures have matching handlers (or an injected `fetcher`), but these settings are a latent live-network pass-through risk if a future handler is missing. To guarantee no live access, the test command was run with `NODE_USE_ENV_PROXY=1`, `HTTP_PROXY`/`HTTPS_PROXY=http://127.0.0.1:9`, `NO_PROXY=localhost,127.0.0.1` as a fail-fast safety net.
- Root `package.json` scripts: `dev` uses `concurrently` to run both `npm:dev --workspace backend` (`tsx watch src/server.ts`) and `npm:dev --workspace frontend` (`vite --host 127.0.0.1`); `test` is `vitest run`, `lint` is `eslint .`, `build` builds backend then frontend, `perf` runs the single performance test. `vite.config.ts` binds to `127.0.0.1` and proxies `/api` and `/auth` to port 5000. **The dev server was not started.**
- `npm test` → **18 files / 68 tests passed**, including `performance.test.ts` reporting 50k p95 received-date page 22.19 ms and FTS search 22.58 ms (in-memory SQLite; not reference hardware). `npm run lint` → clean (no output). No app files or new paths appeared afterward. M1 and the read-only reconciliation evidence in `STATUS.md` (Approve verdict, `Mail.Read`, GET-only guard) is consistent with the code observed here.
- P1's allowlist, synthetic fixtures (no real VIP addresses), all §18 acceptance cases and exact verification commands are confirmed in `tickets/P1-priority-scoring.md`. No implementation code was written.

**Not verified / unavailable:** live Graph and Entra state, the real SQLite database contents, the Windows ACLs on `DATA_DIR`, the reference benchmark machine, Windows 10 ESU coverage, and npm audit disposition. These are recorded as findings, not assumed green.

## Decisions needed before later tickets (not blockers to P1)

- **P8 vs P10 live VIP verification timing:** the owner must choose either (a) a separate local-only VIP-loading step before P8, keeping the existing P8 acceptance gate intact, or (b) explicitly defer live VIP verification to P10 and amend the P8 gate. A zero-state check does not verify live VIP matching. No VIPs are loaded by this task, and the choice does not block P1.
- **P9 classification:** P4 supplies a single-domain proxy. If authoritative multi-domain tenant classification is required, the owner must decide before P9 implements the groups chart; no directory permissions are added.
- **P5/P6 waiting folder-filter semantics** and **P2's Manager-group representation** must be recorded in `DECISIONS.md` by the owning tickets before implementation, as detailed below.
- **Breakdown endpoint:** a separate authenticated local-only endpoint is a candidate only; it is not an approved change to frozen response shapes and needs owner approval if wanted.
- Windows 10 ESU coverage, reference-hardware benchmark evidence and npm audit triage remain open as noted in the out-of-scope section.

## Basis

- Frozen spec: `Office 365 Command Center Build Specification.md` v1.3 (24 Nov 2026).
- Reported baseline in the original plan (not independently verified here): `STATUS.md` records Milestone 1 as done, live-verified and pushed at `a050f37`, with Phase 4 read-only enforcement complete; it reports `main` tracking `origin/main` and a clean working tree. Recheck before dispatch.
- Remaining work in the spec: **Phase 3** (scoring, rules, waiting logic, read API, dashboard and grid) and **Phase 5** (analytics and settings). **Phase 6 (AI) is declined** and stays out of scope.

## Ground rules for every ticket

1. One worker at a time on `coarena/gpt-6-luna`. Dispatch in P1–P11 order, only after the previous ticket is verified green and accepted by the owner.
2. Mocked tests only (`msw`, in-memory/temp SQLite). No automated test may call live Graph or Entra. Fail unexpected external requests rather than allowing network passthrough. Use synthetic addresses in fixtures.
3. Read-only means **mailbox read-only**. No sending, moving, deleting, flagging, read-state changes, category writes to Outlook, or mailbox action menus. Local VIPs, rules, settings, dismissals, categories, export/import, and purge remain permitted within the specification. Preserve `Mail.Read` and the Graph GET-only guard, including the exception for POST to `/$batch` containing only GET sub-requests (§7, §11).
4. Frozen paths must not be edited: the spec, `o365-command-center/docs/contracts/M1-frozen.md`, `backend/src/graph/types.ts`, `backend/src/db/migrations/001_init.sql`, `backend/test/contracts.test.ts`. No schema or migration change, even to remove the unused `action_log` table. If implementation reveals a contract conflict, stop the affected work and obtain explicit owner approval for its resolution; this plan grants no exception.
5. Never log `nextLink`, `deltaLink`, tokens, subjects, bodies or addresses. Log only request ids and error codes. Do not copy real VIP addresses into test fixtures or review notes.
6. Implementation authorization, commit authorization, and push authorization are separate. No Git writes (including staging, commit, push, branch, reset) without explicit owner authorization. Record the baseline commit and existing changes; inspect staged, unstaged, and untracked files before and after each ticket. `git diff --name-only` alone is not sufficient. Preserve unrelated owner changes.
7. Composition-root seams (`frontend/src/App.tsx`, `frontend/src/main.tsx`, `backend/src/app.ts`, `backend/src/server.ts`, manifests/lockfile) use only the owner-approved standing integration lane recorded in `QUESTIONS.md`. Verify that authorization before use; invoke it only when a verified-green ticket is otherwise unwired, log each use in `STATUS.md`, and rerun relevant gates after wiring.
8. Each ticket declares allowed paths, deliverables, acceptance cases, and exact verification commands before dispatch. Gate: focused tests, full `npm test`, `npm run lint`, relevant `tsc --noEmit` and build, then owner acceptance. Record command results and distinguish mocked, manual, and unperformed checks.
9. Follow specified behavior rather than redesigning it. Where the specification is silent, choose the simplest compatible implementation and record it in `DECISIONS.md` (§0). Product ambiguities or frozen-contract conflicts require owner resolution before the affected ticket proceeds. Later-ticket decisions do not block P1 unless they affect P1 itself.

## Confirmed inputs and remaining prerequisites

### Confirmed by the owner

- **VIP addresses: complete.** All 14 individual addresses are recorded verbatim in `QUESTIONS.md` Q8/A8. The owner confirmed **all 14 belong to the `Manager` group and no other groups are wanted**; none was supplied as a `domain`/`*.domain` pattern. This is planning data only: nothing has been written to code, settings or the database, and the owner asked to hold code writing. Do not copy the real addresses into test fixtures or logs — use synthetic values and reference Q8/A8 by pointer. Preflight confirms the recorded source and that no writes occurred.
- **Timezone: `Africa/Cairo`.** Use the IANA timezone for dashboard day boundaries, analytics date ranges, and local-time schedules. Do not substitute a fixed GMT+2 offset. Store dates in UTC and test offset transitions using timezone-aware conversion. Business hours remain 09:00–17:00; response-time analytics remain calendar-hour calculations by default (§8, §14). This is consistent with the Cairo answer in spec §20 Q4.
- **Entra permission:** the owner confirmed on 24 Nov 2026 that `Mail.ReadWrite` was removed from the app registration. A fresh sign-in is still needed before live validation; mocked development does not wait for it.
- Retain the original plan's recorded configuration: a 90-day sync window, Archive included, Deleted Items off, and no Phase 6 AI. Verify persisted configuration during preflight rather than claiming the original terse §20 answers independently establish every value.

### Still required, at the relevant gate

- **Before P1 implementation:** explicit authorization to write P1 code after preflight. This does not authorize committing or pushing.
- **Before live validation:** a fresh sign-in after the confirmed Entra change. Removal of `Mail.ReadWrite` is already confirmed; mocked development need not wait for the sign-in.
- **Before claiming Windows 10 support:** confirmation of ESU coverage as required by §3. Windows 11 remains the reference benchmark target; the answer “Windows 10 and 11” alone does not establish ESU coverage.

## Read-only preflight before P1

1. Inspect the frozen spec, M1 contract, `STATUS.md`, `QUESTIONS.md`, existing decisions, and actual repository baseline. Treat the reported `a050f37` state as historical until checked; do not reset or discard changes to reproduce it.
2. Compare the actual schema with §8. Confirm support for scores, breakdowns, local categories, settings, VIPs, rules, and dismissals. The specified schema appears sufficient; do not add migrations speculatively.
3. Read the recorded VIP list and Manager assignment in `QUESTIONS.md` Q8/A8; verify no VIP data has been written to code, settings or the database yet. Confirm `Africa/Cairo` is the intended setting; persist it only within authorized implementation work.
4. Verify evidence for M1 and Phase 4 acceptance, the standing integration lane, available scripts, and test isolation. Investigate the Archive/Sent mock-handler gaps before P3/P4 relies on those tests.
5. Prepare P1's path allowlist, fixtures, and exact commands. Report any blocker and obtain P1 implementation authorization. Do not dispatch P2 until P1 is accepted.

## Dependencies and dispatch order

Technical dependencies do not grant permission to start a ticket early. Mandatory dispatch order is **P1 → P2 → P3 → P4 → P5 → P6 → P7 → P8 → P9 → P10 → P11**, with owner acceptance between tickets. No concurrent workers.

| ID | Title | Technical dependencies | Prior acceptance gate | Spec sections |
|----|-------|------------------------|-----------------------|---------------|
| P1 | Priority scoring and keyword engine | M1 | Preflight and P1 code authorization | §10.1, §10.2, §18 |
| P2 | Rules engine and local categories | P1 | P1 | §10.3, §10.5, §12 |
| P3 | Waiting logic and local dismissals | P1 | P2 | §10.4, §18 |
| P4 | Sync scoring and scheduled recomputation | P1, P2, P3 | P3 | §9, §10.2 |
| P5 | Dashboard summary API | P4 | P4 | §12.1, §12.2, §13 |
| P6 | Message views, filters and supporting contracts | P1, P2, P3, P4 | P5 | §12, §12.1 |
| P7 | Home, PriorityInbox and secure detail UI | P5, P6 | P6 | §13 |
| P8 | Phase 3 verification and acceptance | P7 | P7 | §18, §19, Appendix A |
| P9 | Analytics service, endpoints and charts | P8 | P8 | §14, §19 |
| P10 | VIP, rules, scoring and settings editors | P8 | P9 | §10, §12, §13, §17 |
| P11 | Export, import, purge and backup | P10 | P10 | §8, §16, §19 |

**Cross-ticket data flows (they do not change dispatch order):** P4 records a non-secret mailbox-domain proxy in local settings for P9's local SQL group classification; P3 owns waiting verification state, P5 owns shared dashboard/grid query logic and any approved API additions, P6 imports that logic, and P7 owns the UI indicator. None of these flows may add fields to frozen `MessageRow` or frozen response wrappers without explicit owner approval.

## Ticket scope and acceptance additions

### P1 — Priority scoring and keyword engine

- Implement §10.1–10.2 exactly: null-safe normalization, NFKC, Arabic normalization and attached prefixes, VIP address/domain matching, keyword-family subject precedence, integer weights, clamping, and score tiers.
- Score only non-draft Inbox messages. Recompute from inputs, never increment stored scores. Use an injectable clock in tests.
- Test all §18 scoring/keyword cases, exact tier and 48-hour boundaries, subject-versus-preview counting, and idempotence. Use synthetic VIPs; real-address verification is separate.

### P2 — Rules engine and local categories

- Preserve `base_score`; combine matching bonuses, apply the highest minimum-score floor, and clamp the effective score. Validate bonus inputs so rules cannot lower scores. Verify repeated recomputation and rule removal do not retain stale contributions.
- Resolve and document how `senderIsVip` expresses the Manager-group restriction before implementing seed rule 1. All 14 supplied VIPs are in `Manager` and no other groups are wanted (`QUESTIONS.md` Q8/A8); the representation still needs a documented decision. Test Manager and non-Manager VIPs and overlapping matches with synthetic fixtures.
- Define compatible rule payloads, category deduplication, and breakdown contributions. Seeding must be repeat-safe and must not overwrite owner-edited rules.
- Implement the read-only rule-preview calculation with counts and a bounded sample; assign route wiring explicitly between this ticket and the approved integration lane. The editor remains P10. Preview must not persist proposed rules or categories.

### P3 — Waiting logic and local dismissals

- Implement latest non-draft conversation ordering using `effective_at`, threshold/exclusion rules, Awaiting my reply, and dismissal invalidation from §10.4. Keep accepted alias limitations from §8; do not expand identity scope.
- Resolve deterministic handling of equal timestamps and missing conversation IDs without merging unrelated messages.
- The spec requires dismissal but does not list its route. Define the local dismissal request/response contract and obtain approval if it changes frozen contracts. P3 owns persistence and tests; P6 owns remaining route wiring; P7 owns the control.
- Keep `MessageRow` and every frozen enclosing response shape intact. The waiting verification indicator must stay out of the frozen row and wrapper shapes unless the owner explicitly approves an amendment. Ownership: P3 computes and documents the internal verification state, P6 owns any approved API addition, P7 owns the UI indicator. Tests must distinguish verified from unverified results, including the failed-verification fallback. Verification must use the existing read-only Graph layer, limits and error handling, not a bypass; never label a failed verification as verified.
- Verify new-message dismissal invalidation, self-only messages, automatic replies, Archive replies, incomplete local history, and both folder-move orders. Resolve missing Archive/Sent handlers before relying on these tests.

### P4 — Sync scoring and scheduled recomputation

- Preserve §9 triggers: changed messages after each cycle, hourly time-based updates, and nightly full rescore at 00:05 in the configured IANA timezone (currently `Africa/Cairo`) via the scheduler's timezone option. Preflight found the current nightly job is `cron.schedule('5 0 * * *', ...)` with no timezone option; that is for P4 to add, not to assume exists.
- **Mailbox-domain handoff to P9:** a successful `getMe()` already supplies `mail` / `userPrincipalName` to sync. P4 records the mailbox-bound, non-secret domain in local settings for P9's local SQL classification: prefer `mail`, fall back to `userPrincipalName`; if neither yields a usable domain, leave the setting unset and let P9 treat domain grouping as unclassified rather than guessing from sender addresses. Exclude it from logs and from portable JSON exports. Call it a single-domain proxy, not a verified list of tenant domains; add no directory permissions. If authoritative multi-domain classification is needed, record a decision for P9.
- **Finding, not a change:** the frozen schema contains an unused `action_log` table and `scheduler.runRetention()` still updates/deletes its rows. Record the legacy statements; do not remove them or change the schema in this ticket.
- Define coordination between sync and recomputation, transaction boundaries, interrupted-work recovery, and what readers see during recomputation. Use existing storage and scheduling mechanisms; do not introduce a schema change or new infrastructure.
- Test repeated runs, failures, overlapping triggers, rule/settings changes, and messages moving out of Inbox. Prevent stale Inbox scores being treated as applicable after a move.
- Preserve transactional delta progress and Appendix A removal/partial-update behavior. Record timezone-transition scheduling behavior so skipped or repeated local times cannot silently corrupt results.

### P5 — Dashboard summary API

- Implement all eight §12.2 metrics with independent expected fixtures and direct SQL checks. Waiting counts conversations, not messages. Use `Africa/Cairo` day boundaries converted to UTC.
- Resolve ActionQueue representation and ordering before implementation: which message represents a waiting conversation, how null scores sort, and how duplicate entries are prevented. Do not assign new scores to Sent Items to work around the ambiguity.
- Record top-priority selection and daily-volume scope where unspecified. **P5 owns the shared dashboard/grid query logic** (day-boundary conversion, tier/filter predicates, waiting selection); P6 imports it and must not edit P5-owned files. Replace the currently verified UTC `start of day` predicate for `view=today` with the same configured local-day boundary converted to UTC that the dashboard uses (`Africa/Cairo` by default).
- For waiting, evaluate the latest non-draft message across **all synced folders** before applying any display-folder filter; never impose an Inbox-only predicate on `view=waiting`, including when the selected folder is Sent Items or Archive. Record in `DECISIONS.md` how a folder filter affects the representative row and `total` (proposed: filter by the representative message's folder and count conversations, not all messages). Equivalent dashboard and grid filters must agree.
- Keep frozen `MessageRow` and response wrappers intact. The breakdown tooltip uses local data only and must not fetch a live Graph body on hover; a separate authenticated local-only breakdown endpoint is a candidate, not an approved contract change. The waiting verification indicator stays out of frozen shapes unless the owner approves an amendment; P5 owns the shared logic and any approved API additions, P6 imports them, P7 owns the UI indicator.

### P6 — Message views, filters and supporting contracts

- Implement all specified views, filter combinations, total counts, bounded pagination, whitelisted sorting, plain-text/phrase FTS handling, and deterministic tie-breaks. Import P5's shared query logic; do not edit P5-owned files. Replace the verified UTC `start of day` logic for `view=today` with the configured local-day boundary converted to UTC.
- For `view=waiting`, select candidates from the latest non-draft message across all synced folders before applying a display-folder filter; do not impose an Inbox-only predicate even when the selected folder is Sent Items or Archive. Apply the folder-filter semantics recorded by P5 to the representative row and to `total`, and verify agreement with the dashboard for equivalent filters.
- Complete the approved dismissal route and waiting-status representation. Validate session and request protection on local mutations. Keep frozen shapes intact; any approved API additions are P5-owned, and the UI indicator is P7-owned. Tests must distinguish verified from unverified waiting results.
- Resolve the breakdown-tooltip contract: list rows omit breakdowns, while the detail route fetches a live body (§12.1, §13). Prefer a compatible local-data solution; do not silently add body fetches on hover or change frozen response types without approval.
- Test count/list agreement, empty results, null scores, hostile search/sort input, and pagination ties. Do not claim a cross-request snapshot unless implemented.

### P7 — Home, PriorityInbox and secure detail UI

- Explicitly cover all §13 elements: eight linked cards, ActionQueue, top-priority list, daily volume, infinite grid, filters, score tooltips, and Open in Outlook links.
- Include local dismissal, unverified waiting indicators, and required incomplete-history help text. P7 owns the UI indicator only: it must render from state produced by P3 and exposed (if approved) by P5/P6, without adding fields to frozen `MessageRow` or wrappers. The score tooltip uses local data only; do not fetch a live Graph body on hover. Do not add mailbox actions.
- Implement or verify the secure detail drawer: DOMPurify, sandbox without scripts, iframe CSP, remote-resource blocking until Load images, and safe external links. Test hostile HTML and remote-resource cases.
- Preserve loading, error, login-required, and cached-data states, with last-sync information on every page. Verify each card opens a matching grid view and total.

### P8 — Phase 3 verification and acceptance

- Run the full scoring, rules, waiting, API, UI, read-only, and Appendix A regression checks. Tests must not call live Graph or Entra.
- Benchmark §18 grid queries on the prescribed synthetic dataset and reference hardware: 50,000 messages, specified folder mix, 255-character previews, 5,000 senders; p95 below 200 ms for received-date, score, and FTS queries. Record measurement method and results. Different hardware results are informative, not proof of the reference target.
- Owner manually verifies dashboard, matching grid views, waiting/dismissal behavior, secure detail display, and freshness indicators. Record any unmet gate rather than declaring completion.
- **Live VIP verification timing:** P8 comes before the P10 Settings editor, so live Manager/VIP matching cannot yet be exercised through the UI. Before P8 acceptance the owner must either approve a separate local-only VIP-loading step (keeping this acceptance gate intact) or explicitly defer live VIP verification to P10 and amend this gate. A zero-state check does not verify live VIP matching. No VIPs are loaded by this plan, and this decision does not block P1.

### P9 — Analytics

- Implement all six §14 chart families with local SQL and the default 30-day range. Test aggregate values, not only rendering, and render each chart on the 50,000-message fixture.
- **Route wiring:** list `frontend/src/App.tsx` as **integration-lane-only** for wiring `/analytics` to the Analytics screen. Verify the standing owner authorization before use; run standalone P9 checks (backend endpoints + Analytics component tests) before wiring, then rerun the relevant checks after wiring and before owner acceptance. This documentation does not authorize editing `App.tsx` now.
- Response time uses the first later qualifying sent message, `effective_at`, specified exclusions, weekly median/p90, and defined bucket boundaries. Document percentile and week-boundary conventions where unspecified.
- Include short-window coverage notes. Priority trend must explicitly describe current-score grouping, never historical scoring. Business-hour configuration does not introduce business-hour response calculations.
- Use P4's local, non-secret single-domain proxy for the internal/external split; do not add directory permissions and do not treat the proxy as a verified list of tenant domains. If authoritative multi-domain classification is required, record an owner decision before implementing the groups chart. Define deterministic sender-group precedence (group name before domain).

### P10 — VIP, rules, scoring and settings editors

- Preserve owner-added VIPs; expose valid address/domain entries and group assignments. Connect rule preview without persisting drafts. If the owner defers live VIP verification past P8, P10 is where the recorded VIP set is entered/verified through the Settings editor; if the owner approved an earlier local-only loading step, P10 still provides the editor. No loading happens in this plan.
- Validate settings and retain `Africa/Cairo`. Verify a meaningful test change alters the expected scores after the next recomputation and does not change `base_score` through rule actions.
- Respect sync-window semantics: increasing the window requires a full resync; decreasing it invokes retention cleanup. Reuse existing sync controls and report failures without presenting stale data as current.
- Do not introduce mailbox-write toggles or AI settings. Keep the purge interaction coordinated with P11 rather than exposing an incomplete destructive action.

### P11 — Export, import, purge and backup

- Export the non-rebuildable data required by §8/§21: VIPs, rules, applicable configuration/scoring settings, and dismissals. Explicitly allowlist portable settings; never export credentials, token contents, sessions, opaque sync links, or the mailbox-domain proxy recorded by P4. Mailbox-cache equality is not the JSON round-trip target.
- Validate import fully before mutation. Document format compatibility, duplicate/merge-or-replace semantics, mailbox binding of dismissals, and failure atomicity. Obtain owner resolution for behavior that affects existing data.
- Test the full user workflow: export → confirmed purge → sign in again → import → compare exported data semantically. Authentication in automated tests remains mocked. Define resync coordination so restoration cannot race active work.
- Implement the exact §16 purge order, concurrent-purge 409 behavior, unauthenticated outcome, and cleanup of database/WAL/SHM, sessions, token cache, and logs. A purge is local only and never deletes mailbox messages.
- Provide the specified online SQLite backup command if not already present; never copy an active WAL-mode database as a substitute. Keep file-level backup distinct from the JSON export/restore workflow.
- Test invalid imports, interrupted operations, and protection checks. No automatic replay of destructive operations.

## Phase-level acceptance criteria

The specification's acceptance criteria remain mandatory. The following plan-level checks make the evidence explicit; they do not amend frozen contracts.

- **Phase 3:** all eight cards satisfy §12.2 against direct SQL and independent expected fixtures; card links and grids agree; scoring, keywords, rules, waiting/dismissals, FTS, safety, and read-only tests pass; the full suite, lint, type checks, and builds are green; the §18 query benchmark passes on the reference hardware; and the owner accepts the live UI checks in P8.
- **Phase 5:** all §14 charts render on the 50,000-message fixture and aggregate assertions pass; settings and rule changes produce the expected result after recomputation; exact purge-contract tests pass; export → purge → mocked reauthentication → import preserves the defined portable configuration and dismissals; full gates pass and the owner accepts the corresponding manual workflow. Rebuilt mailbox rows and runtime/authentication state are not part of JSON-export equality.
- **Evidence:** retain per-ticket commands/results, baseline and changed-path checks, decisions, benchmark measurements, manual-check outcomes, and owner acceptance in the existing project records. No unperformed test is reported as passed.

## Out of scope and carried-forward items

- Phase 6 AI (`ai/`, `/api/ai/*`, digest) remains declined. Existing AI-related storage may remain untouched; do not activate or extend AI features.
- **Archive/Sent MSW handlers:** investigate and resolve relevant gaps before P3/P4 testing. Do not dismiss unexpected requests as harmless stderr noise without proving isolation and coverage.
- **Reference hardware:** an unresolved performance-evidence requirement, not an automatic waiver. Escalate if the prescribed benchmark cannot be performed.
- **npm audit findings:** record severity, affected usage, and disposition. Do not label all findings non-blocking without triage; dependency changes remain subject to the approved integration lane.
- **Vite chunk warning:** may be carried with documented impact if the required checks pass. Settings UI remains intentionally deferred to P10.
- **Dev-mode startup:** §17 specifies that root `npm run dev` starts both backend and Vite. Verify that contract. A Vite-only process with no backend listener on port 5000 is expected to fail proxy requests; if the root script leaves the backend absent, investigate rather than treating that as the intended workflow. Production-style `npm run build` then `npm start` uses `http://localhost:5000` with `FRONTEND_URL=http://localhost:5000`. Do not run competing dev and production servers on the same backend port.

## Next authorized step

This document is a planning revision only. The recommended next step is a read-only repository preflight, followed by explicit P1 implementation authorization. No worker has been dispatched by this revision, and no implementation, commit, or push is approved by it.
