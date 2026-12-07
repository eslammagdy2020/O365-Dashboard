# P10: VIP, rules, scoring and settings editors

**Status:** owner **accepted 30 Nov 2026**. Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Let the owner manage VIPs, groups, rules, scoring weights/keywords and sync settings in the UI, with a non-persisting rule preview.

**Depends on / prior gate:** P9 accepted by the owner. Uses P2's preview and P4's recompute pipeline.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/controllers/vipController.ts`, `backend/src/routes/vipRoutes.ts`
- `backend/src/controllers/rulesController.ts`, `backend/src/routes/rulesRoutes.ts` (extend P2)
- `backend/src/controllers/settingsController.ts`, `backend/src/routes/settingsRoutes.ts` (extend existing zod schema)
- `backend/src/services/settingsService.ts` (optional)
- `backend/test/settings.test.ts`, `backend/test/vip.test.ts`
- `frontend/src/pages/Settings.tsx`, `frontend/src/components/VipEditor.tsx`, `RulesEditor.tsx`, `ScoringEditor.tsx`, `SyncSettingsEditor.tsx`
- `frontend/src/services/ApiService.ts`, `frontend/src/App.tsx` (route via integration lane), `frontend/src/components/Navbar.tsx`, `frontend/src/index.css`
- `frontend/test/settings-ui.test.ts`
- `docs/DECISIONS.md` for any new decisions

**Non-goals:**
- No mailbox writes: VIP/rule changes are local settings only and never become Outlook categories or mailbox changes. No `writeAutoCategoriesToOutlook` toggle, no AI settings (Phase 6 declined).
- No schema, migration, frozen type or contract edits. Use the `vip`, `rules` and `settings` tables already in `001_init.sql`.
- No purge or export/import UI (P11); do not expose an incomplete destructive action.
- Preserve owner-added VIP data. Do not copy the real addresses into fixtures, code or logs — reference `QUESTIONS.md` Q8/A8.

**Deliverables / acceptance criteria:**
- VIP editor: add/edit/delete `address` and `domain` patterns with optional `label` and `group_name`; exact-address, exact-domain and `*.domain` semantics preserved; unique patterns. Recorded data to support when implemented: 14 `address` VIPs, all `group_name = Manager`, no other groups (`QUESTIONS.md` Q8/A8). Values are entered through the editor, not hard-coded in application code.
- **P8/P10 timing decision:** if the owner defers live VIP verification past P8, P10 is where the recorded VIP set is entered and verified through the Settings editor, and the P8 gate is amended accordingly. If the owner instead approved a separate local-only VIP-loading step before P8, P10 still provides the editor. No VIPs are loaded by this preflight/plan task; the decision does not block earlier tickets.
- Rules editor: reorder by `position`, enable/disable, edit P2 conditions/actions, and preview match counts with a bounded sample without persisting drafts.
- Scoring editor: integer weights and keyword lists in `settings.scoring` with a default-restore action; saved values feed P1 on the next recompute. A meaningful settings change MUST change scores after recomputation and MUST NOT change `base_score` through rule actions.
- Settings: sync window, interval, folders, timezone `Africa/Cairo` and business hours 09:00–17:00, all zod-validated. Increasing the window keeps the existing full-resync behaviour; decreasing it runs retention cleanup. Reuse existing sync controls, report failures, and never present stale data as current.
- Tests: zod rejection of invalid payloads, local-only writes, preview does not persist, GET round-trip of settings, recompute effect, and UI editors bound to those endpoints.

**Verification gates and evidence:** focused `npm test -- backend/test/settings.test.ts backend/test/vip.test.ts frontend/test/settings-ui.test.ts`; then full `npm test`, `npm run lint`, `npm run build`. Record commands/results and changed paths. Dispatch P11 only after owner acceptance.
