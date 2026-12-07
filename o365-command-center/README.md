# Office 365 Command Center

A local-only Office 365 mailbox command center. Milestone 1 includes Entra sign-in, Microsoft Graph mailbox access, local message caching, and a loopback-only frontend and backend.

## Requirements

- Node.js 22 LTS or newer
- Windows 10 or 11 (the app applies Windows ACLs to its data directory)

## Setup and commands

From the repository root, install dependencies and create `backend/.env` from `backend/.env.example`. Set `SESSION_SECRET` to a random value of at least 32 characters, and configure `TENANT_ID` and `CLIENT_ID` for the Entra app registration before signing in.

```sh
npm install
npm run dev
npm test
npm run lint
npm run build
npm start
```

During development, open Vite at <http://localhost:5173> (the default `FRONTEND_URL`), and use <http://localhost:5000/api/health> for the backend health check. Both servers bind to loopback only. Vite proxies `/api` and `/auth` requests to the backend. For a production-style local run, `npm run build` followed by `npm start` serves the built frontend at <http://localhost:5000>; set `FRONTEND_URL=http://localhost:5000` in `backend/.env` and restart the backend for redirects and mutating requests to work.

## Local data and privacy

Persistent application data defaults to `%LOCALAPPDATA%\o365-command-center`. Set `DATA_DIR` in `backend/.env` to move the database, token cache, and logs together. On startup, the application creates this directory and restricts it to the current Windows user and SYSTEM. Message metadata in the SQLite database is stored in plain text; enable **BitLocker** on the drive containing this directory.

Never commit `.env` files or the contents of the data directory.

### Export, import, purge and backup

Settings → Data exports a versioned JSON allowlist of VIPs, rules, scoring and sync settings, timezone, business hours, and local waiting dismissals. It excludes the mailbox cache and all authentication state. Dismissal conversation IDs belong to the mailbox they were synced from. Keep exports private because they contain sensitive configuration.

Import validates the full file before changes. VIPs merge by pattern, rules replace the local rule set (the seed rules remain), settings merge only supplied keys, and dismissals merge by conversation ID. Import is refused while synchronization is running. Purge stops local background work and deletes local database/session/token-cache/log/AI-cache data; Outlook mailbox contents are untouched. Sign in again afterward to rebuild the local mailbox cache.

Run `npm run backup --workspace backend` for a timestamped file-level SQLite backup under `DATA_DIR/backups`. It uses SQLite's online backup API, so it is safe with WAL mode; it is not a substitute for JSON export/import. Backups contain sensitive VIP and settings data and should remain on the original machine. The mailbox cache is rebuildable from Graph; BitLocker is recommended for the drive containing local data and backups.

## Manual live-tenant checklist

For an owner-run check against a development tenant (not part of automated tests):

- [ ] Sign in and confirm the app shows the authenticated account without exposing tokens.
- [ ] Complete the initial Inbox, Sent Items and Archive sync; confirm progress and cached rows.
- [ ] Make a harmless message edit in Outlook and confirm it appears in the local cache within 2 minutes.
- [ ] Run an incremental sync and confirm it uses the saved delta state.
- [ ] Verify token expiry recovers through silent authentication, or pauses sync with a sign-in warning when interaction is required.
- [ ] Verify a Conditional Access/MFA requirement displays the prompt and sync resumes after the owner completes it.

Automated tests use MSW Graph mocks only; they never call live Graph or write to a live mailbox. The checklist is documentation for the owner and was not run by this ticket.

## 50k read-cache performance

`npm run perf` seeds a deterministic 50,000-message SQLite cache (60% Inbox, 30% Sent Items, 10% other; 255-character previews; 5,000 distinct senders), warms each query, then reports p95 for the real message-list controller's received-date page and FTS search queries. The Phase 3 acceptance suite additionally measures score-filtered, score-sorted grid queries. Both fixtures use an in-memory database, so they leave no benchmark database files behind.

Latest full-suite verification on this Windows development host: Phase 3 acceptance p95 was **54.81 ms received-date, 111.60 ms score-filtered, and 50.91 ms FTS** (50,000 synthetic rows; 5 warm-ups and 40 samples per query). The separate `npm run perf` run measured **33.06 ms received-date and 30.56 ms FTS p95**. All are below 200 ms. Results vary by run; the machine has not been verified against the reference Windows 11 / 4-core / 16 GB / SSD specification, so these are informative local measurements, not proof of the reference-hardware target. The score query populates a synthetic score distribution before measuring and does not touch a live database.

## Phase 3 acceptance and local VIP verification

Run `npx vitest run backend/test/phase3-acceptance.test.ts frontend/test/phase3-acceptance.test.ts` for the focused Phase 3 checks. The backend acceptance suite exercises scoring/rules, all message views and combined filters, waiting/dismissal, dashboard counts against direct SQL and fixed expected values, read-only/frozen-file guards, and received-date/score/FTS p95 queries over the 50k synthetic fixture. The frontend suite verifies the eight dashboard card links, matching waiting view, and freshness/stale-data states. Existing sanitizer, API, waiting, sync and Appendix A regression suites remain part of `npm test`.

For live VIP verification, the owner must perform the following local-only step before accepting P8. Do not send the real address or database contents to an agent, issue tracker, terminal transcript, or source control.

1. Close the app, make a private backup of the local database using SQLite's online backup facility, and open the configured local `DATA_DIR` database in a trusted SQLite tool.
2. Insert one owner-chosen test entry using the schema below. Replace every placeholder only on the owner's machine; the placeholder values are examples and must not be treated as actual VIPs.

   ```sql
   INSERT INTO vip (pattern, kind, label, group_name)
   VALUES ('<owner-entered-address>', 'address', 'Local verification', 'Manager');
   ```

3. Restart the local app and run a local rescore (or wait for the next scheduled recomputation). Confirm locally that a synthetic/test message from the entered address is matched in the Manager/VIP view and receives the expected VIP score/category. Do not copy the address or result rows into logs or evidence.
4. Remove only the test row by its private local value, rescore again, and confirm the local test match is gone. Keep the entered address and any real VIP list private and uncommitted.

This procedure is owner-performed and local-only; automated acceptance uses only `*.synthetic.invalid` fixtures. It does not authorize live Graph/Entra access or mailbox writes. Record only a redacted pass/fail and date in private owner evidence.
