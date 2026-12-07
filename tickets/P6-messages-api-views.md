# P6: Message views, filters and supporting contracts

**Status:** implemented 26 Nov 2026; pending owner acceptance. Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Complete the read API so the Priority Inbox toolbar can drive every specified view, filter and sort, and finish the local dismissal route contract.

**Depends on / prior gate:** P5 accepted by the owner; technical inputs from P1–P4.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/controllers/messageController.ts`, `backend/src/routes/messageRoutes.ts`
- `backend/src/graph/mailApi.ts` — **owner-approved addition (25 Nov 2026):** implement the small read-only `getConversationMessages(conversationId)` GET method (GET-only guard applies) so P3's injected verifier seam can use the real Graph path. Keep it within the existing read-only Graph layer, limits and error handling; no other graph/ changes.
- Import `backend/src/services/sharedFilters.ts` (P5-owned) — reference only; do not edit or duplicate P5-owned files
- `backend/test/messages-views.test.ts`
- `docs/DECISIONS.md` for the breakdown-tooltip contract
- `backend/src/app.ts` — **integration lane only**, if route mounting requires it; verify authorization, log use, rerun gates

**Non-goals:**
- No UI (P7), analytics, mailbox writes or new Graph calls beyond GET. No schema, migration, frozen type or contract edits without owner approval.
- Do not weaken T8's FTS escaping, pagination or detail behaviour. No real VIP addresses in fixtures or logs.
- Do not silently add body fetches on hover or change frozen response types without approval.

**Deliverables / acceptance criteria:**
- Views: `inbox`, `priority`, `unread`, `flagged`, `vip`, `waiting`, `awaiting-me`, `unread48`, `attachments`, `today`. The M1 folder restriction is relaxed to Inbox, Sent Items and Archive (well-known name or id); anything else gets 400 `validation_error`. Import P5's shared filter logic instead of duplicating it.
- Replace the currently verified UTC `start of day` predicate for `view=today` with the configured local-day boundary converted to UTC, using P5's shared helper (`Africa/Cairo` by default).
- For `view=waiting`, select candidates from the latest non-draft message across **all synced folders before any display-folder filter**; do not impose an Inbox-only predicate even when the selected folder is Sent Items or Archive. Apply P5's recorded folder-filter semantics to the representative row and `total`, and verify agreement with the dashboard for equivalent filters.
- Filters: `category` and `minScore` (0–100), validated with zod; params combine with FTS and view using AND. Sort whitelist adds `score`; `limit` max 200; `total` is the full count for current filters; deterministic tie-break on id.
- Complete the local dismissal route defined in P3 with session and request protection checks. Keep `MessageRow` and frozen wrappers intact: P3 produces the verification state, P5 owns any approved API addition, P6 imports it, P7 owns the UI indicator. Tests MUST distinguish verified from unverified waiting results.
- **Resolve and record the breakdown-tooltip contract**: list rows omit breakdowns and the detail route fetches the live body (§12.1, §13). Prefer a compatible local-data solution; do not fetch bodies on hover or alter frozen response types without approval.
- Frozen `MessageRow`: `tier` from effective score (critical/high/medium/low or null when unscored); detail returns `breakdown` from `score_breakdown_json` plus the live `bodyHtml`.
- Tests: every view against seeded rows, count/list agreement, empty results, null scores, hostile search and sort input, FTS escaping/phrase regression, pagination ties, folder validation, category/minScore filters, score sort with full `total`, and detail breakdown. Do not claim a cross-request snapshot unless implemented.

**Verification gates and evidence:** focused `npm test -- backend/test/messages-views.test.ts`; then full `npm test`, `npm run lint`, backend `tsc --noEmit`. Record decisions, commands/results and changed paths. Dispatch P7 only after owner acceptance.
