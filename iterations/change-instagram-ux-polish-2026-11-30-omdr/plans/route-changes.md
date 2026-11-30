# Route changes — change-instagram-ux-polish-2026-11-30-omdr

Mode initial · Intake mode `brief` · Intake hash `eb8578b8e9f9` · 2026-11-30 · Step 5 — matched to the route review
([`routes-final.md`](routes-final.md), rev 1).

No new route. Every change is additive on the same major version (`/api/v1`).

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Billing limit (U1) | 0 | 2 | 0 |
| Capabilities and insights (U2) | 0 | 1 | 0 |
| Comments (U6) | 0 | 2 | 0 |
| Live Meta reads (U9) | 0 | 3 | 0 |
| **Total** | **0** | **8** | **0** |

Route 180 (the mention list) keeps its contract: a blank mention fills in later (U5), no field changes.

## Billing limit (U1)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED — the month-limit refusal's message names its `resets_on` date ("for this period") | POST | `/api/v1/app/broadcasts/{broadcast_id}/send` | `automation:update` | send a broadcast (route 75) | BRIEF.md:5 | POST `/api/v1/app/broadcasts/{broadcast_id}/send` · R1 `3a3e0dde` ([AS-BUILT R1](../AS-BUILT.md#rows)) |
| RC-2 | CHANGED — the `month_limit_reached` go-live problem's message carries the date; the `automation_not_ready` refusal gains a top-level `resets_on` | POST | `/api/v1/app/automations/{automation_id}/go-live` | `automation:update` | go live (route 32) | BRIEF.md:5 | POST `/api/v1/app/automations/{automation_id}/go-live` · R1 `3a3e0dde` ([AS-BUILT R1](../AS-BUILT.md#rows)) |

## Capabilities and insights (U2)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED (behaviour only) — after Meta refused the permission, `insights` answers `permission_not_granted` with `fix: reconnect`; the answer's shape is unchanged | GET | `/api/v1/app/social/channel-accounts/{channel_account_id}/capabilities` | `channel-account:read` | capabilities (route 153) | BRIEF.md:8 | GET `/api/v1/app/social/channel-accounts/{channel_account_id}/capabilities` · R2 `feat(app): ux-polish R2` ([AS-BUILT R2](../AS-BUILT.md#rows)) |

## Comments (U6)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-4 | CHANGED — `reply_state` may be `unconfirmed`; a new field `unconfirmed_reply` (`{ text, at }` or null); the `answered` filter accepts `unconfirmed` | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments` | instagram-comment read | the comment inbox (route 175) | BRIEF.md:21 | GET `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments` · R4 `feat(app): ux-polish R4` ([AS-BUILT R4](../AS-BUILT.md#rows)) |
| RC-5 | CHANGED — no answer from Meta → 200 with the comment `unconfirmed`; a second reply meanwhile → `409 instagram_comment_reply_unconfirmed`; the same key's replay still returns the first 200 | POST | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies` | instagram-comment reply | reply publicly (route 176) | BRIEF.md:21 | POST `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies` · R4 `feat(app): ux-polish R4` ([AS-BUILT R4](../AS-BUILT.md#rows)) |

## Live Meta reads (U9)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-6 | CHANGED — records Meta usage; a pace wait → 503 `instagram_unavailable` + Retry-After | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/media` | instagram-account read | the post picker (route 13) | BRIEF.md:24 | GET `/api/v1/app/social/instagram/accounts/{channel_account_id}/media` · R5 `feat(app): ux-polish R5` ([AS-BUILT R5](../AS-BUILT.md#rows)) |
| RC-7 | CHANGED — same | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/stories` | instagram-account read | the story picker (route 14) | BRIEF.md:24 | GET `/api/v1/app/social/instagram/accounts/{channel_account_id}/stories` · R5 `feat(app): ux-polish R5` ([AS-BUILT R5](../AS-BUILT.md#rows)) |
| RC-8 | CHANGED — same | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/tagged-media` | instagram-account read | tagged media (route 181) | BRIEF.md:24 | GET `/api/v1/app/social/instagram/accounts/{channel_account_id}/tagged-media` · R5 `feat(app): ux-polish R5` ([AS-BUILT R5](../AS-BUILT.md#rows)) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | route 75 | the refusal's message | "wait until the 1st" | "sending resumes on <resets_on>" | U1, [U-D11](decisions.md) |
| RC-2 | route 32 | the go-live refusal | no date | the date in the problem's message and a top-level `resets_on` | U1, [U-D11](decisions.md) |
| RC-3 | route 153 | `insights` after a refusal | allowed (the stored list still names the permission) | `permission_not_granted`, `fix: reconnect` | U2, [U-D7](decisions.md) |
| RC-4 | route 175 | output and filter | `reply_state` `none` / `team` / `automation` | adds `unconfirmed`, `unconfirmed_reply`, filter `answered=unconfirmed` | U6, [U-D10](decisions.md) |
| RC-5 | route 176 | no answer from Meta; a second reply | 200 unchanged (`none`); a second reply sent | 200 `unconfirmed`; a second reply 409 until it settles | U6, [U-D10](decisions.md) |
| RC-6–8 | routes 13, 14, 181 | Meta usage and pace | none recorded, no pace | usage recorded; a pace wait answers 503 + Retry-After | U9, [U-D13](decisions.md) |
