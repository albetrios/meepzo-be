# Route changes — feat-instagram-collabs-and-media-2026-12-11-cvzp

MODE initial · Intake mode brief · Intake hash `85babc2ed67d` · 2026-12-11

Proposals: kickoff confirms each route when it builds it; the built truth is `docs/routes.txt`.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Post and story pickers | 1 | 2 | 0 |
| Connections and ads | 0 | 3 | 0 |
| Health | 0 | 3 | 0 |
| Uploads | 0 | 1 | 0 |
| **Total** | **1** | **9** | **0** |

## Post and story pickers

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/media` | instagram-account · read | list posts — filters, `collaborators`, carousel picture, 60 s cache | `BRIEF.md:8`, `:23`, `:27`, `:29` | R3/R6, uncommitted (AS-BUILT) |
| RC-2 | CHANGED | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/stories` | instagram-account · read | list stories — 60 s cache | `BRIEF.md:29` | R6, uncommitted (AS-BUILT) |
| RC-3 | NEW | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/collaborative-media` | instagram-account · read | list other creators' collab posts, read-only, 60 s cache | `BRIEF.md:18` | R4/R6, uncommitted (AS-BUILT) |

## Connections and ads

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-4 | CHANGED | GET | `/api/v1/app/social/channel-connections/{channel_connection_id}/ads` | channel-account · read | list ads — 60 s cache | `BRIEF.md:29`, F1 | R5, uncommitted (AS-BUILT) |
| RC-9 | CHANGED | GET | `/api/v1/app/social/channel-connections` | channel-account · read | list connections — `has_collaborators_access` | `BRIEF.md:16`, CC2 | R5, uncommitted (AS-BUILT) |
| RC-10 | CHANGED | GET | `/api/v1/app/social/channel-connections/{channel_connection_id}` | channel-account · read | get a connection — `has_collaborators_access` | `BRIEF.md:16`, CC2 | R5, uncommitted (AS-BUILT) |

## Health

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-5 | CHANGED | GET | `/api/v1/app/health/problems` | automation · read | list problems — new kind `post_unavailable` | `BRIEF.md:34` | R8, uncommitted (AS-BUILT) |
| RC-6 | CHANGED | GET | `/api/v1/app/automations/{automation_id}/health` | automation · read | an automation's health — `post_unavailable` degrades | `BRIEF.md:34` | R8, uncommitted (AS-BUILT) |
| RC-7 | CHANGED | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/health` | instagram-account · read | an account's health — lists the new kind where it lists automation problems | `BRIEF.md:34` | R8, uncommitted (AS-BUILT) |

## Uploads

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-8 | CHANGED | POST | `/api/v1/uploads` | signed in | upload — `message_media` takes `video/mp4` | `BRIEF.md:38` | R9, uncommitted (AS-BUILT) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET …/accounts/{channel_account_id}/media` | input | `limit`, `after` | also `kind` (`post` · `reel` · `ad_post`) and `media_type` (`image` · `video` · `carousel_album`) | C-D10 | R3/R6, uncommitted (AS-BUILT) |
| RC-1 | same | output | no partners; a carousel with no top picture falls back to `permalink` | each post has `collaborators[]` (`[]` when none or refused); a carousel shows its first child's picture | C-D8, C-D14 | R3/R6, uncommitted (AS-BUILT) |
| RC-1 | same | behaviour | one live Meta call per request | up to 3 Meta calls when filtered; answers cached 60 s | C-D10, C-D11 | R3/R6, uncommitted (AS-BUILT) |
| RC-2 | `GET …/stories` | behaviour | live Meta call every time | cached 60 s | C-D11 | R6, uncommitted (AS-BUILT) |
| RC-4 | `GET …/channel-connections/{channel_connection_id}/ads` | behaviour | live Meta call every time | cached 60 s | C-D11 | R5, uncommitted (AS-BUILT) |
| RC-9, RC-10 | the connection list and read | output | `has_ads_access` only | also `has_collaborators_access` | CC2 |
| RC-5–7 | the three health reads | output | 9 kinds | adds `post_unavailable` (subject automation, degrading) | C-D12 |
| RC-8 | `POST /uploads` | input | `message_media` refuses `video/mp4` | takes `video/mp4` (voice note, 25 MB); MP3 still refused | C-D13 | R9, uncommitted (AS-BUILT) |
