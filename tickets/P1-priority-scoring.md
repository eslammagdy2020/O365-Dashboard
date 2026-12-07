# P1: Priority scoring and keyword engine

**Status:** implemented 25 Nov 2026; owner **accepted** 25 Nov 2026 on verification evidence (no screen yet — P4/P6/P7 wire and display the scores). Authoritative plan: `tickets/Revised PHASE-3-5-PLAN.md`. Evidence in `STATUS.md`. No Git writes performed.

**Goal:** Add a pure, null-safe, explainable scoring function that turns cached Inbox rows into `base_score`, `score` and `score_breakdown_json`, with configurable integer weights and Unicode-aware keyword matching. No database or mailbox writes in this ticket.

**Depends on / prior gate:** M1 complete; read-only preflight in the revised plan passed; explicit P1 implementation authorization from the owner. Nothing else is authorized by that approval (in particular commits and pushes).

**Allowed files** (paths relative to `o365-command-center/`):
- `backend/src/services/priorityService.ts`, `backend/src/services/keywordMatcher.ts`
- `backend/test/scoring.test.ts`, `backend/test/keywords.test.ts`
- `docs/DECISIONS.md` — only to record decisions where the spec is silent

**Non-goals:**
- No rules, seed rules, categories, waiting logic, dashboard or scheduling (P2–P7).
- No SQLite writes, no Graph calls, no mailbox writes of any kind. Do not use the score columns yet — wiring is P4.
- No schema, migration, frozen type or contract edits; never edit `001_init.sql`, `graph/types.ts`, `contracts.test.ts`, `M1-frozen.md` or the spec.
- Do not copy the owner's real VIP addresses into fixtures, logs or review notes. Use synthetic addresses; reference `QUESTIONS.md` Q8/A8 by pointer.
- `score` in this ticket is the raw §10.2 base score; rule adjustment is P2 and combination is P4.

**Deliverables / acceptance criteria:**
- Normalization: lowercase `from_address` (empty string when missing), subject and preview default to empty string, plus `toMe`, `ccMe`, `flagStatus`, `inferenceClass`. Missing fields MUST NOT throw.
- Keyword matching: NFKC + lowercase on both sides; Arabic strips tatweel U+0640 and diacritics U+064B–U+065F, folds أ إ آ → ا and ى → ي, uses `\p{L}`/`\p{N}` lookaround with `u` (not ASCII `\b`), treats `، ؛ ؟` as separators, and matches optional attached prefixes و ف ب ل and article ال; mixed Arabic/English works; include a case where an ASCII word boundary would fail.
- A keyword family counts once: subject weight if the subject matches, otherwise the preview weight, never both.
- VIP matching: case-insensitive; `address` exact; `domain` exact only, subdomains only when written `*.example.com` (`example.com` must not match `mail.example.com`). The 14 real addresses are all `address` kind with group `Manager` (`QUESTIONS.md` Q8/A8) but no real values in tests.
- Weights exactly per §10.2: importance high +30 / low −10; unread +10; attachments +10; VIP +50; urgency subject +20 / preview-only +10; approval subject +25 / preview-only +12; flagged +15; unread > 48 h +15; directly to me with ≤ 5 recipients +10; only in Cc −5; `inferenceClassification = other` −15.
- `baseScore = clamp(sum, 0, 100)`, integer weights, no rounding; breakdown is an ordered `{ factor, points }[]`; recompute from inputs only, never increment a stored value.
- Tiers from effective score: critical ≥ 80, high 60–79, medium 30–59, low < 30. Test both boundaries of every tier and the exact 48-hour boundary.
- Score only non-draft Inbox messages (caller enforces scope; scorer is safe for any row). Weights/keywords come from an overridable `settings.scoring` with defaults recorded in `DECISIONS.md`.
- Use an injectable clock in tests so all time-based cases are deterministic.

**Verification gates and evidence:** focused `npm test -- backend/test/scoring.test.ts backend/test/keywords.test.ts`; then full `npm test`, `npm run lint`, `npx tsc -p backend/tsconfig.json --noEmit`. Record commands, results, changed-path checks (staged, unstaged and untracked) and any deviations in `STATUS.md`. The 25 Nov 2026 read-only preflight confirmed this allowlist, the synthetic-fixture rule and these exact commands; it wrote no implementation code. Do not dispatch P2 until the owner accepts P1.
