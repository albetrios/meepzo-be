# Route changes — fix-instagram-pipeline-tuning-2026-12-01-gdjo

Lite · Intake mode `brief` · 2026-12-01. No new route; one behaviour change.

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED — a second reply to the same comment while the first is still with Meta answers `409 instagram_comment_reply_in_progress` | POST | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies` | instagram-comment reply | reply publicly (route 176) | BRIEF.md |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | route 176 | two replies at the same moment, different keys | both reach Meta (double post possible) | one reaches Meta; the other answers 409 `instagram_comment_reply_in_progress`; the same key's replay unchanged | T4, P-D8 |
