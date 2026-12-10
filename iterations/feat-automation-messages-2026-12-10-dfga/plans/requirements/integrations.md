# Integrations — feat-automation-messages-2026-12-10-dfga

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `integrations.card-picture-link` | NEW | A card's picture is sent to Instagram as a short-lived signed link to the stored upload (Meta's generic template takes a URL only) (M-D22). |
| `integrations.live-private-reply-rule` | NEW | Meta allows a private reply to a Live comment only while the Live is on; only the first DM of a Live run is bound by it (M-D12). |
| `integrations.untested-lists` | CHANGED | Live comments leave the untested list; card pictures join it until the owner's real send (M-D11). |
| `integrations.no-follow-event` | REMOVED | The "they follow you" trigger is not built: Instagram sends no follow event (M-D5). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.untested-lists` | `live_comment`, `mention` untested; no feature untested | `mention` untested; `card_images` untested | M-D11, BRIEF 5 |
| `integrations.no-follow-event` | planned (v18 #3) | out of scope | M-D5 |
