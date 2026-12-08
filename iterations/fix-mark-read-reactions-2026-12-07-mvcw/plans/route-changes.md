# Route changes — fix-mark-read-reactions-2026-12-07-mvcw

Mode initial (lite fix) · Intake hash `221ed6c20120` · 2026-12-07

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 (behaviour only) | 0 |

## Instagram inbox

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED (behaviour; path, body, answer shape and statuses unchanged) | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/read` | team · `contact:read` | route 162 — mark read | `intake-files/BRIEF.md` › What changes |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `POST …/conversations/{instagram_conversation_id}/read` with `up_to_message_id` | behaviour — the recounted `unread_count` | every contact message after the cut counts, reactions included (1 text + 2 reactions → 3) | a reaction never counts, as at the intake (1 text + 2 reactions → 1) | [M-D1](decisions.md), [M-D2](decisions.md) |
