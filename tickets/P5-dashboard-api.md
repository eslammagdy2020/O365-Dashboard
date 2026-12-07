# P5: Dashboard summary API

**Status:** implemented 25 Nov 2026; pending owner acceptance. Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Expose `GET /api/dashboard/summary?tz=` with the eight §12.2 metric cards, action queue, top priority list and daily volume, using the exact specified definitions.

**Depends on / prior gate:** P4 accepted by the owner.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/controllers/dashboardController.ts`, `backend/src/routes/dashboardRoutes.ts`, `backend/src/services/dashboardService.ts` (optional), `backend/src/services/sharedFilters.ts` (new; P5-owned shared day-boundary/filter logic)
- `backend/test/dashboard.test.ts`
- `docs/DECISIONS.md` for the representation decisions below
- `backend/src/app.ts` — **integration lane only**, if route mounting requires it; verify authorization, log use, rerun gates

**Non-goals:**
- No UI (P7), analytics (P9), mailbox writes or new Graph calls. No schema, migration, frozen type or contract edits.
- Do not invent metric definitions; follow §12.2 literally. No real VIP addresses in fixtures or logs.

**Deliverables / acceptance criteria:**
- All metrics count Inbox messages that are not drafts unless stated: `unread` `is_read = 0`; `priority` `score >= 60 AND (is_read = 0 OR flag_status = 'flagged')`; `flagged` `flag_status = 'flagged'`; `waiting` counts **conversations** from P3, not messages; `vip` `is_read = 0` with §10.1 VIP matching; `unread48` `is_read = 0 AND received_at < now − 48 h`; `attachments` `has_attachments = 1 AND is_read = 0`; `today` `received_at` at or after the start of today in `Africa/Cairo`, converted to UTC.
- **P5 owns the shared dashboard/grid query logic** in `sharedFilters.ts`: configured local-day boundary converted to UTC, tier/filter predicates and waiting selection. P6 imports it and MUST NOT edit P5-owned files. Replace the currently verified UTC `start of day` predicate used for `view=today` with the same local-day boundary converted to UTC that this dashboard uses (`Africa/Cairo` by default), not a fixed +2 offset.
- For waiting, evaluate the latest non-draft message across **all synced folders** before applying any display-folder filter; never impose an Inbox-only predicate on `view=waiting`, including when the selected folder is Sent Items or Archive. Record in `DECISIONS.md` how a folder filter affects the representative row and `total` (proposed: filter by the representative message's folder and count conversations, not all messages). Equivalent dashboard and grid filters MUST agree.
- Decide and record in `DECISIONS.md`: which message represents a waiting conversation in `actionQueue`, how null scores sort, and how duplicate entries are prevented. Do not assign new scores to Sent Items to work around the ambiguity.
- Record `topPriority` selection (top 5 by score) and `dailyVolume` scope; day boundaries use IANA `Africa/Cairo`, not a fixed offset.
- Keep frozen `MessageRow` and enclosing response shapes intact. The score breakdown tooltip uses local data only and MUST NOT fetch a live Graph body on hover; a separate authenticated local-only breakdown endpoint is a candidate only, not an approved contract change. The waiting verification indicator stays out of frozen shapes unless the owner explicitly approves an amendment. Ownership: P3 produces the verification state, P5 owns any approved API addition and the shared logic, P6 imports it, P7 owns the UI indicator.
- Response shape `{ data: { counts, actionQueue, topPriority, dailyVolume } }` per §12.1; error shape with the allowed codes. Invalid `tz` falls back to the configured timezone rather than throwing.
- Tests assert every card against a direct SQL count **and** an independent expected fixture, including draft exclusion, timezone boundary cases, waiting-as-conversations, and null-score ordering.

**Verification gates and evidence:** focused `npm test -- backend/test/dashboard.test.ts`; then full `npm test`, `npm run lint`, backend `tsc --noEmit`. Record decisions, commands/results and changed paths. Dispatch P6 only after owner acceptance.
