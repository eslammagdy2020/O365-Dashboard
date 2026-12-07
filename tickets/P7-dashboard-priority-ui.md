# P7: Home, PriorityInbox and secure detail UI

**Status:** implemented 26 Nov 2026 (resumed after provider quota interruption); pending owner acceptance — first UI-visible ticket. Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Build the §13 dashboard and Priority Inbox UI on top of P5/P6, preserving the secured detail drawer and stale-data behaviour from M1.

**Depends on / prior gate:** P6 accepted by the owner.

**Allowed files** (paths relative to `o365-command-center/`):
- `frontend/src/App.tsx`, `frontend/src/main.tsx` — **integration lane only** for router changes; verify authorization, log use, rerun gates
- `frontend/src/components/Navbar.tsx`, `EmailGrid.tsx`, `MessageDetailDrawer.tsx`, `CachedDataBanner.tsx`, `PriorityCard.tsx`, `ActionQueue.tsx`, `DailyVolumeChart.tsx`
- `frontend/src/pages/Home.tsx`, `PriorityInbox.tsx`, `Mail.tsx`
- `frontend/src/services/ApiService.ts`, `frontend/src/index.css`
- `frontend/test/dashboard-ui.test.ts`, `frontend/test/priority-ui.test.ts`

**Non-goals:**
- No mailbox actions: no action menu, categorise, flag, read/unread, move, archive, delete or bulk buttons, and no `e`/`u` shortcuts. Every message action is Open in Outlook via `webLink`.
- No AI UI, analytics (P9) or settings editors (P10). No real VIP addresses in fixtures or logs — use synthetic values.
- Do not weaken the sandboxed body drawer, remote-image blocking, or stale-data banner from T8.

**Deliverables / acceptance criteria:**
- Navbar: Home, Priority Inbox, Analytics, Settings, sync status chip, Sign out. Home: eight linked metric cards (Unread, Priority, Flagged, Waiting For Reply, Manager/VIP unread, Unread over 48h, With attachments, Today's emails), ActionQueue (top 10), PriorityCard list (top 5), small daily-volume chart.
- Each card links to the matching `view` param and opens a grid with the same total as the card count (including waiting verification behaviour from P3/P5/P6).
- PriorityInbox: AG Grid Infinite Row Model, page size 100, server-side sort/filter; columns Priority (colored score badge with breakdown tooltip resolved in P6), Sender, Subject, Received, Importance, Category, Attachment icon, Flag, Open in Outlook link. Toolbar: view chips, category filter, min score, search. Keep the M1 `.email-grid` definite height and redraw after rows arrive.
- The score breakdown tooltip uses local data only and MUST NOT fetch a live Graph body on hover; a separate authenticated local-only breakdown endpoint is a candidate, not an approved contract change. P7 owns only the UI indicator: render it from state produced by P3 and exposed (if approved) by P5/P6, without adding fields to frozen `MessageRow` or wrapper shapes.
- Include the local dismissal control, unverified waiting indicators, and the required help text about incomplete local history / unsynced folders. Maintain last-synced time on every page and the "Cached data, not current" banner on failed/offline/login-required sync.
- Detail drawer: DOMPurify first, `srcDoc` iframe with `sandbox` lacking `allow-scripts`, iframe CSP `default-src 'none'; style-src 'unsafe-inline'; img-src data:`, remote `img src` and CSS `url()` rewritten to `data-blocked-src`, "Load images" opt-in with original URLs and `img-src data: https:`, links open with `noopener`, Open in Outlook from `webLink`. Test hostile HTML and remote-resource cases.
- Loading skeletons, error snackbars and login-required state remain; `j`/`k` row navigation SHOULD work.

**Verification gates and evidence:** focused `npm test -- frontend/test/dashboard-ui.test.ts frontend/test/priority-ui.test.ts`; then full `npm test`, `npm run lint`, `npm run build` and frontend `tsc --noEmit`. Record commands/results and changed paths. Dispatch P8 only after owner acceptance.
