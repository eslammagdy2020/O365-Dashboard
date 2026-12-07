# P3: Waiting For Response and Awaiting my reply

**Status:** implemented 25 Nov 2026; owner **accepted** 25 Nov 2026 and approved adding the small read-only `MailApi.getConversationMessages` GET method in **P6** (recorded in `STATUS.md`). Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Compute conversation-level Waiting For Reply and Awaiting-my-reply locally from synced folders, with local dismissals that clear when a new message arrives.

**Depends on / prior gate:** P1 and P2 accepted by the owner.

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/services/waitingService.ts`
- `backend/src/db/repositories/conversationStateRepository.ts` (new)
- `backend/test/waiting.test.ts`
- `docs/DECISIONS.md` for the new contracts and representation decisions below

**Non-goals:**
- No mailbox writes; dismissal is local in `conversation_state` only and never reaches Outlook.
- No scoring changes, rescore scheduling (P4), dashboard (P5) or UI controls (P7). The route is completed in P6; the control is P7.
- No schema, migration, frozen type or contract edits. No real VIP addresses in fixtures or logs.
- No bypass of the read-only Graph layer for verification.

**Deliverables / acceptance criteria:**
- Waiting per §10.4: latest non-draft message across Inbox, Sent Items and Archive is from me (`is_from_me`), has at least one recipient other than me, older than `waitingThresholdHours` (default 48) by `effective_at`, subject does not start with `Automatic reply`, and is not dismissed. Ordering uses `effective_at`, not `received_at`.
- Record in `DECISIONS.md` deterministic handling of equal timestamps and missing conversation IDs without merging unrelated messages; document the accepted alias/identity limitation from §8 and do not expand identity scope.
- Dismissal sets `dismissed_waiting`, `dismissed_at` and the latest message id in `last_message_id`; it applies only while that message remains latest, and any new message from me or a reply clears it. Define the local dismissal request/response contract in `DECISIONS.md` (no route change to frozen contracts without owner approval).
- Awaiting my reply: latest message from someone else, I am in `to_json`, and I have sent nothing later in the conversation.
- Define how verified vs unverified candidates are represented **internally**. Keep `MessageRow` and every frozen enclosing response shape intact: the verification indicator must stay out of frozen row/wrapper shapes unless the owner explicitly approves an amendment. Ownership: P3 computes and documents the verification state, P6 owns any approved API addition, P7 owns the UI indicator. Verification MUST use the existing GET-only Graph `getConversationMessages` path with its limits and error handling; on `InefficientFilter` or unavailability, fall back to local data and mark `unverified`. Never label a failed verification as verified. Tests MUST distinguish verified from unverified results.
- Tests: auto-replies and self-only messages excluded, dismissal cleared by a new message, cross-folder ordering and Archive replies, incomplete local history, threshold boundary, equal timestamps, missing conversation IDs, awaiting-my-reply, and both folder-move orders (A1). **Preflight finding:** `sync-recovery.test.ts` uses `onUnhandledRequest: 'error'` and mocks only `/me` and Inbox; its missing Archive/Sent handlers therefore produce intercepted-request errors (not live pass-through) that the code converts into a warning while the tests still pass. Add those handlers before relying on these tests; do not dismiss unexpected requests as harmless noise.

**Verification gates and evidence:** focused `npm test -- backend/test/waiting.test.ts`; then full `npm test`, `npm run lint`, backend `tsc --noEmit`. Record decisions, commands/results, MSW handler findings and changed paths. Dispatch P4 only after owner acceptance.
