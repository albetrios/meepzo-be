# Route changes — change-instagram-ux-polish-2026-11-30-omdr

Mode initial · Intake mode `brief` · Intake hash `eb8578b8e9f9` · 2026-11-30 · Step 4 — every RED answered (proposals until the route review).

No new route. Every change is additive on the same major version (`/api/v1`).

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Billing limit (U1) | 0 | 2 | 0 |
| Capabilities and insights (U2) | 0 | 1 | 0 |
| Comments (U6) | 0 | 2 | 0 |
| Live Meta reads (U9) | 0 | 3 | 0 |
| **Total** | **0** | **8** | **0** |

## Billing limit (U1)

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED — the month-limit refusal's message names its `resets_on` date | POST | `/api/v1/app/broadcasts/{broadcast_id}/send` | broadcast · send | send a broadcast (route 75) | BRIEF.md:5 |
| RC-2 | CHANGED — the `month_limit_reached` go-live problem carries the reset date | POST | `/api/v1/app/automations/{automation_id}/go-live` | automation · update | go live | BRIEF.md:5 |

## Capabilities and insights (U2)

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED — `insights` says reconnect after Meta refused the permission | GET | `/api/v1/app/social/channel-accounts/{channel_account_id}/capabilities` | channel-account · read | capabilities (route 153) | BRIEF.md:8 |

## Comments (U6)

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-4 | CHANGED — `reply_state` may be `unconfirmed` | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments` | instagram-comment · read | the comment inbox (route 175) | BRIEF.md:21 |
| RC-5 | CHANGED — a reply with no answer from Meta answers the comment `unconfirmed`; a second reply is refused while it is | POST | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies` | instagram-comment · reply | reply publicly (route 176) | BRIEF.md:21 |

## Live Meta reads (U9)

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-6 | CHANGED — records Meta usage; waits on the pace | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/media` | instagram-account · read | the post picker (route 13) | BRIEF.md:24 |
| RC-7 | CHANGED — same | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/stories` | instagram-account · read | the story picker (route 14) | BRIEF.md:24 |
| RC-8 | CHANGED — same | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/tagged-media` | instagram-account · read | tagged media (route 181) | BRIEF.md:24 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | route 75 | the refusal's message | "wait until the 1st" | "sending resumes on <resets_on>" | U1 |
| RC-2 | go-live | the `month_limit_reached` problem | no date | the reset date | U1 |
| RC-3 | route 153 | `insights` after a refusal | allowed (the scopes still list it) | reconnect, naming the permission | U2 |
| RC-4 | route 175 | `reply_state` values | `none`, `team`, `automation` | adds `unconfirmed` | U6 |
| RC-5 | route 176 | no answer from Meta | 200, the comment unchanged (`none`) | 200, the comment `unconfirmed`; a new reply refused until it settles | U6 |
| RC-6–8 | routes 13, 14, 181 | Meta usage and pace | none recorded, no pace | usage recorded; a pace wait answers 503 + Retry-After | U9 |
