# Route changes — fix-instagram-pipeline-tuning-2026-12-01-gdjo

Lite · Intake mode `brief` · 2026-12-01. No new route; one behaviour change.

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED — a second reply to the same comment while the first is still with Meta answers `409 instagram_comment_reply_in_progress` | POST | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies` | instagram-comment reply | reply publicly (route 176) | BRIEF.md | `POST /api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies` — the reply lock `app:instagram_comment_reply_lock:<org>:<igco>` (60 s, fail open) from before the comment read until the row is saved (P-D13), `409 instagram_comment_reply_in_progress` — [AS-BUILT R5](../AS-BUILT.md) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | route 176 | two replies at the same moment, different keys | both reach Meta (double post possible) | one reaches Meta; the other answers 409 `instagram_comment_reply_in_progress`; the same key's replay unchanged | T4, P-D8 |
