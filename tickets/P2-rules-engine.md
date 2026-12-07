# P2: Rules engine and local categories

**Status:** implemented 25 Nov 2026; owner **accepted** 25 Nov 2026 on verification evidence. Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Evaluate configurable rules against cached messages, adjust only the effective score (never `base_score`), assign local categories, and expose a read-only rule preview.

**Depends on / prior gate:** P1 accepted by the owner.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/services/rulesEngine.ts`, `backend/src/services/categoryService.ts`
- `backend/src/controllers/rulesController.ts`, `backend/src/routes/rulesRoutes.ts`
- `backend/test/rules.test.ts`
- `docs/DECISIONS.md` for the representation decision below
- `backend/src/app.ts` — **integration lane only**, if route mounting requires it; verify the standing authorization in `QUESTIONS.md`, log each use in `STATUS.md`, and rerun gates after wiring

**Non-goals:**
- No mailbox writes. Categories stay local in `auto_categories_json`; Graph `categories` are displayed as-is and never modified. No `writeAutoCategoriesToOutlook` setting.
- No waiting logic (P3), rescore scheduling (P4), dashboard (P5) or rule editor UI (P10).
- No schema, migration, frozen type or contract edits. No real VIP addresses in fixtures or logs — use synthetic values and reference `QUESTIONS.md` Q8/A8.
- Preview MUST NOT persist proposed rules or categories.

**Deliverables / acceptance criteria:**
- Conditions (all must match): `senderIsVip`, `senderMatches`, `textContains[]`, `unreadOlderThanHours`, `hasAttachments`, `importance`, `folder`, `toMeDirectly`. Actions (local only): `addCategory`, `setMinScore`, `addScoreBonus`. Validate payloads with zod; validate bonus inputs so a rule can never lower a score.
- Combination: sum all matching bonuses, apply the highest `setMinScore` as a floor, `score = clamp(max(base_score + bonuses, highestMinScore), 0, 100)`. `base_score` is never changed. Breakdown records each contributing rule. Test two `setMinScore` rules, overlapping matches, and removal of a rule leaving no stale contribution.
- Repeated recomputation is idempotent; category lists are de-duplicated and drawn from the managed set: Action Required, Waiting For Response, Urgent, Finance, HR, IT, Management, Customer, Vendor, Personal, Archive.
- **Decide and document before implementing seed rule 1** how `senderIsVip` expresses the Manager-group restriction. All 14 supplied VIPs are in group `Manager` and no other groups are wanted (`QUESTIONS.md` Q8/A8), but the representation (condition shape vs VIP group lookup) must be an explicit recorded decision. Test Manager and non-Manager VIPs with synthetic addresses.
- Seed rules stored as data, repeat-safe and never overwriting owner edits: (1) VIP sender in group Manager → category Management, min score 60; (2) urgency keywords → Urgent; (3) unread > 48 h → Action Required; (4) approval keywords → Action Required.
- `POST /api/rules/preview` returns match counts and a bounded sample and writes nothing. Assign route wiring explicitly between this ticket and the standing integration lane; the editor itself is P10.

**Verification gates and evidence:** focused `npm test -- backend/test/rules.test.ts`; then full `npm test`, `npm run lint`, backend `tsc --noEmit`. Record commands/results, changed paths (including untracked), decisions and deviations. P3 is dispatched only after owner acceptance.
