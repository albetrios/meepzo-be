# Acceptance — fix-webhook-deadlock-answer-2026-12-04-ybdr

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — a store failing once with `40P01` / `40001` is retried once; `200`, the event stored once; red today, green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | unit "the store meeting a deadlock / a serialization failure once is tried once more …" and integration "once: tried again in the request — 200 and the event stored once": red on the old code (`expected 409 to be 200`), green with the fix ([AS-BUILT](../AS-BUILT.md) › Verification 1–2) |
| AC-2 — a store failing with `40P01` twice answers `503` + `Retry-After: 1`, never `409`, nothing stored; the next delivery stores once; red today, green with the fix | `intake-files/BRIEF.md` (item 2) | pass | unit "a deadlock again on the retry answers 503 with Retry-After 1 — never 409" (`instagram_webhook_store_lock_conflict`); integration "twice: 503 with Retry-After …" — `503`, `retry-after: 1`, 0 events, the repeat `200` with 1 event; red on the old code (`expected 409 to be 503`) (Verification 1–2) |
| AC-3 — a deadlock in the organization lookup retried the same way | `intake-files/BRIEF.md` (item 3) | pass | unit "a deadlock in the organization lookup is retried the same way" — lookup called twice, stored once; red on the old code (Verification 1–2) |
| AC-4 — timeouts still `503` without a retry; a data error still retried entry by entry; the instagram-webhook unit, unit-db and integration suites green | `intake-files/BRIEF.md` (item 4) | pass | unit "a timeout is not retried in the request — one try, then 503"; "a batch deadlocked twice is a 503 …, not retried entry by entry" (calls `[2, 2]`); the existing per-entry and timeout cases green; 34 files, 585 passed / 2 skipped (Verification 2) |
| AC-5 — lint, typecheck, the object-params global test | `intake-files/BRIEF.md` (item 5) | pass | lint (no warnings), typecheck, tsdoc 0 / 0, object-params 2 / 2, markdownlint (Verification 3) |
