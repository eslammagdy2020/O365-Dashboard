# P4: Wire scoring into sync and scheduled recomputation

**Status:** implemented 25 Nov 2026 (worker interrupted by provider quota after coding; orchestrator completed verification); owner **accepted** 25 Nov 2026. Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Make local scores real: rescore changed messages after each sync cycle, rescore time-based factors hourly, and run a full local rescore nightly at 00:05 in `Africa/Cairo`. Nothing ever writes to Outlook.

**Depends on / prior gate:** P1, P2 and P3 accepted by the owner.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/sync/syncService.ts`, `backend/src/sync/scheduler.ts`
- `backend/src/db/repositories/` (new files only)
- `backend/test/scoring-wiring.test.ts`
- `docs/DECISIONS.md` for coordination decisions
- `backend/src/app.ts` — **integration lane only**, if scheduler wiring requires it; verify authorization, log use, rerun gates

**Non-goals:**
- No schema, migration, frozen type or contract edits. Use existing columns in `001_init.sql`: `base_score`, `score`, `score_breakdown_json`, `auto_categories_json`, `scored_at`.
- No mailbox writes; no Graph calls beyond the existing GET-only sync calls; no new endpoints (P5/P6) or UI (P7). Do not change scoring formulas or rules.
- No real VIP addresses in fixtures or logs.

**Deliverables / acceptance criteria:**
- Pipeline reads cached rows, computes `base_score` via P1, applies P2 rules for effective `score` and combined breakdown, and persists only local-only columns. Recompute from scratch; running twice yields identical rows.
- Preserve §9 triggers and coordination: changed messages at the end of each sync cycle, hourly time-based updates, and nightly full rescore at 00:05 in the **configured IANA timezone, currently `Africa/Cairo`, via the scheduler's timezone option**. Preflight verified the current job is `cron.schedule('5 0 * * *', ...)` with no timezone option; add the option rather than assuming it exists. Store dates in UTC and document skipped/repeated local-time behaviour so transitions cannot silently corrupt results.
- **Mailbox-domain handoff to P9:** a successful `getMe()` already yields `mail` / `userPrincipalName` for sync. P4 records the mailbox-bound, non-secret domain in local settings for P9's local SQL analytics: prefer `mail`, fall back to `userPrincipalName`; if neither yields a usable domain, leave the setting unset and let P9 treat domain grouping as unclassified rather than guessing from sender addresses. Exclude the value from logs and from portable JSON exports. Call it a single-domain proxy, not a verified list of tenant domains; add no directory permissions. If authoritative multi-domain classification is needed, record a decision for P9.
- **Finding, not a change:** the frozen schema contains an unused `action_log` table and `scheduler.runRetention()` still updates/deletes its rows. Record this legacy retention behaviour in `DECISIONS.md`; do not remove the statements or change the schema.
- Define and record transaction boundaries, interrupted-work recovery, coordination with the sync mutex, and what readers see during recomputation. No overlapping recomputes with an active sync run; scheduler stops before the database closes.
- Sync continues to write only Graph-owned columns and MUST NOT overwrite local-only columns (`base_score`, `score`, `score_breakdown_json`, `auto_categories_json`, `scored_at`, `ai_results`). Use `INSERT ... ON CONFLICT(id) DO UPDATE` only; never `INSERT OR REPLACE` or `VACUUM`.
- Preserve M1 delta behaviour: per-page transactional progress, A1 removal ordering/replay convergence, A2 batch slot accounting, 410 resync, and failure warnings.
- Tests: repeated runs, failures, overlapping triggers, settings/rule changes, and messages moving out of Inbox — stale Inbox scores must not be treated as applicable after a move.

**Verification gates and evidence:** focused `npm test -- backend/test/scoring-wiring.test.ts`; then full `npm test`, `npm run lint`, backend `tsc --noEmit`. Record coordination decisions, gates and changed paths. P5 is dispatched only after owner acceptance.
