# Acceptance — fix-tag-intake-ageing-2026-12-04-kcan

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — a bulk tag-intake job (priority 10) older than 10 min raised to priority 1 behind the waiting DM job; 9 min not; red today, green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | "raises a bulk tag-intake job (priority 10) waiting over 10 minutes …": red on the old code (`raisedCount` 0), green with the fix — at +9 min 0 raised, at +11 min the job at 1, take order DM, tag job, a later DM ([AS-BUILT](../AS-BUILT.md) › Verification 1–2) |
| AC-2 — a one-contact tag-intake job (priority 5) older than 2 min raised to the tail of priority 1 | `intake-files/BRIEF.md` (item 2) | pass | "raises a one-contact tag-intake job (priority 5) waiting over 2 minutes to the tail …": red on the old code (only the comment raised), green — take order comment (head), DM, tag job (tail) (Verification 1–2) |
| AC-3 — under a priority-1 stream a priority-10 tag-intake job is taken only once the pick-up raised it, after the DMs already waiting; red today, green with the fix | `intake-files/BRIEF.md` (item 3) | pass | "takes an aged bulk tag-intake job once the pick-up has raised it …" (the real every-minute pick-up): red on the old code (`raisedCommentJobCount` 0), green — the waiting DMs, then the tag job at priority 1, then a later DM (Verification 1–2) |
| AC-4 — the comment raise tests, the instagram-webhook unit, unit-db and integration suites and the contact tag-event tests green | `intake-files/BRIEF.md` (item 4) | pass | the comment raise cases (one updated: its 30-minute tag job now raised); unit + unit-db 35 files 498 passed / 2 skipped (instagram-webhook, contact tag-event, bulk action); integration 4 files 152 / 152 (Verification 2–4) |
| AC-5 — lint, typecheck, the object-params global test | `intake-files/BRIEF.md` (item 5) | pass | lint, typecheck, tsdoc (0 / 0), the object-params global test, markdownlint clean (Verification 5) |
