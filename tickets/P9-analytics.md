# P9: Analytics service, endpoints and charts

**Status:** owner **accepted 30 Nov 2026**. Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Add the six §14 chart families, computed locally in SQL and rendered with recharts behind the Analytics page.

**Depends on / prior gate:** P8 accepted by the owner.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/services/analyticsService.ts`, `backend/src/controllers/analyticsController.ts`, `backend/src/routes/analyticsRoutes.ts`
- `backend/test/analytics.test.ts`
- `frontend/src/pages/Analytics.tsx`, `frontend/src/components/charts/*.tsx` (new), `frontend/src/services/ApiService.ts`, `frontend/src/index.css`
- `frontend/test/analytics-ui.test.ts`
- `docs/DECISIONS.md` for the convention decisions below
- `backend/src/app.ts` — **integration lane only**, if route mounting requires it; verify authorization, log use, rerun gates
- `frontend/src/App.tsx` — **integration-lane-only** for wiring `/analytics` to the Analytics screen; verify the standing authorization before use; no edit to `App.tsx` is authorized by this documentation

**Non-goals:**
- No AI, mailbox writes or new Graph calls: analytics is local SQL only. No schema, migration, frozen type or contract edits. No real VIP addresses in fixtures or logs.
- Do not introduce directory permissions; use the non-secret single-domain proxy from P4. If authoritative multi-domain classification is needed, that is a separate owner decision before the groups chart (see the revised plan).

**Deliverables / acceptance criteria:**
- All six endpoints: `GET /api/analytics/{volume,senders,response-time,categories,priority-trend,groups}` with a date range (default 30 days) and `Africa/Cairo` day boundaries converted to UTC. Add the date-range picker to the Analytics page.
- Volume: emails received by day. Top senders: top 15 by count with unread count. Categories: manual (`categories_json`) and auto (`auto_categories_json`) distributions.
- Response time: first later qualifying message sent by me in the conversation, measured received → sent with `effective_at`; exclude automatic replies and messages sent only to myself; weekly median and p90 plus bucket counts `<1 h`, `1–4 h`, `4–24 h`, `>24 h`; calendar hours by default. Document percentile and week-boundary conventions in `DECISIONS.md`, and show a coverage note when the sync window is short.
- Priority trend: daily counts by tier grouped by received date from **current** scores; UI copy MUST say it is based on current scores and MUST NOT imply historical scoring.
- Groups: traffic by sender group from `vip.group_name` (only `Manager` is supplied) or sender domain, with internal vs external split using P4's mailbox-bound single-domain proxy from local settings — not a verified list of tenant domains and never logged or exported. Precedence is group name before domain; record it in `DECISIONS.md`. If neither `mail` nor `userPrincipalName` produced a usable domain in P4, treat domain grouping as unclassified rather than guessing from sender addresses. If authoritative multi-domain classification is required, record an owner decision before implementing this chart; add no directory permissions.
- Route wiring sequence: verify the standing integration-lane authorization first; run standalone P9 checks (backend endpoints plus Analytics component tests) **before** wiring `/analytics` in `App.tsx`; rerun the relevant checks **after** wiring and before owner acceptance. This documentation does not authorize editing `App.tsx` now.
- Validate inputs with zod and use parameterized SQL; invalid ranges get 400 `validation_error`.
- Tests assert aggregate values, not only rendering, and every chart renders on the 50,000-message synthetic dataset without client-side aggregation.

**Verification gates and evidence:** standalone focused `npm test -- backend/test/analytics.test.ts frontend/test/analytics-ui.test.ts` before wiring; then full `npm test`, `npm run lint`, `npm run build`, and the relevant checks again after integration-lane wiring. Record conventions, commands/results (marking pre- and post-wiring runs separately) and changed paths. Dispatch P10 only after owner acceptance.
