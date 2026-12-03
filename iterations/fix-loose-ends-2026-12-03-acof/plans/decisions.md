# Decisions — fix-loose-ends-2026-12-03-acof

Add-only. Kind: `RED` (answered by the user), `AMBER` (safe default, still open), `SCOPE`.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| L-D1 | What this iteration covers | the 4 confirmed bugs (P414, D-1, D-2, P120) · P264 early tap · small debt (5 Biome warnings, N1, P202) · the AC-4 k6 seed | **the 4 bugs + P264 + small debt**; the AC-4 seed and every other backlog item go to `plans/pending-and-deferred.md` | 2026-12-03 | user | RED |
| L-D2 | Type, process and repositories | fix, lite, backend only · fix, full · fix, lite, both | **fix, lite, backend only** | 2026-12-03 | user | RED |
| L-D3 | Branch, push and tests | stay on `feat/instagram-automation`, commit after each green row, one push after the freeze, affected tests only · push after each row | **same as last time** — one push after the freeze, only the tests each change reaches | 2026-12-03 | user | RED |
| L-D4 | How long to keep `app.instagram_send_day_counts` | 7 days · 35 days (like a month) · 13 months (like the month counts) | **7 days** — only `readToday` reads the table, and an organization's day trails UTC by at most a day; a week is room for a late clean-up | 2026-12-03 | Claude | AMBER |
| L-D5 | Where a refused optional webhook field is remembered, and for how long | a Redis key per account and field · a column on `app.instagram_accounts` (migration) · none | **a Redis key, 24 hours** (144 calls a day → 1); no migration; the marker is a retry hint, not a fact — Postgres stays the source of truth; without Redis the check asks as today | 2026-12-03 | Claude | AMBER |
| L-D6 | `account_type` and `is_private` (P120) | read them from Meta · remove them from the answer (breaking) · keep and document | **read from Meta where the IG User node serves them for our login; else keep the shape and document "not served"** — no breaking change for meepzo-fe | 2026-12-03 | Claude | AMBER |
| L-D7 | How an early follow or "any" tap is kept | the hello's pattern (a run event applied once by the send result) · a new run column (migration) · park the webhook event | **the hello's pattern** — no new table; if a new run-event type needs the run-event CHECK widened, that is one migration in R5 | 2026-12-03 | Claude | AMBER |
| L-D8 | When to drop the `lav` → `lavender` triggers (P202, the contract step) | now · after the first production release | **now** — this branch has never been released, so no previous release writes `lav`; the code writes `lavender` only | 2026-12-03 | Claude | AMBER |
| L-D9 | How the 5 Biome warnings are fixed | extract helpers / template literals, no behaviour change · suppress with a comment | **fix, no suppression, no behaviour change**; the tests the touched files reach must stay green | 2026-12-03 | Claude | AMBER |
