# P11: Export, import, purge and backup

**Status:** owner **accepted 7 Dec 2026** (import rules-replacement approved). Plan complete. Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Protect the non-rebuildable local state with a validated JSON export/import, and provide the exact purge and online backup contracts.

**Depends on / prior gate:** P10 accepted by the owner.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/controllers/dataController.ts`, `backend/src/routes/dataRoutes.ts`
- `backend/src/db/backup.ts` (new), `backend/package.json` (backup script only)
- `backend/test/data.test.ts`
- `frontend/src/pages/Settings.tsx`, `frontend/src/services/ApiService.ts`, `frontend/src/index.css`
- `docs/DECISIONS.md` for the format/semantics decisions below
- `backend/src/app.ts` — **integration lane only**, if route mounting requires it; verify authorization, log use, rerun gates
- `README.md` (backup and purge documentation)

**Non-goals:**
- No mailbox writes: purge is local only and never deletes mailbox messages.
- No schema, migration, frozen type or contract edits. No AI handling beyond the §8 90-day retention; Phase 6 is declined. No real VIP addresses in fixtures or logs.

**Deliverables / acceptance criteria:**
- Export an explicit allowlist of portable data: VIPs, rules, applicable configuration/scoring settings and dismissals. Document the mailbox binding of dismissals. NEVER export credentials, token contents, sessions, opaque sync links, or the mailbox-domain proxy that P4 records in local settings (it is a runtime identity hint, not portable configuration). Mailbox-cache equality is not the JSON round-trip target.
- Import validates fully **before** any mutation, with documented format compatibility, replace-vs-merge semantics and failure atomicity. Obtain owner resolution for any behaviour affecting existing data.
- Full workflow test: export → confirmed purge → sign in again (mocked auth) → import → semantically compare the exported portable data. Coordinate with resync so restoration cannot race active work; no automatic replay of destructive operations.
- `POST /api/data/purge` requires `confirmed: true`, returns 409 if a purge is already running, and follows §16 exactly: stop scheduler and abort in-flight sync/Graph requests; remove MSAL account and delete token cache; destroy sessions; close SQLite; delete database, `-wal`, `-shm`, logs and cached AI results; create an empty database; return unauthenticated. Verify each file is actually removed.
- All mutating endpoints require loopback Host validation, `X-Requested-With: occ` and matching `Origin`; test rejection of a missing header. No endpoint ever returns token or token-cache contents.
- `npm run backup` uses the SQLite online backup API (`db.backup()`), never a plain copy of a WAL-mode database; document that the mailbox cache is rebuildable and BitLocker is recommended.
- Tests: invalid imports, interrupted operations, protection checks, duplicate purge 409, missing `confirmed` rejected.

**Verification gates and evidence:** focused `npm test -- backend/test/data.test.ts`; then full `npm test`, `npm run lint`, `npm run build`. Record format/semantics decisions, commands/results and changed paths. Phase 5 acceptance follows these gates and owner approval of the manual workflow.
