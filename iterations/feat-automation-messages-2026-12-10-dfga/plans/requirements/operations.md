# Operations — feat-automation-messages-2026-12-10-dfga

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `operations.message-versions` | NEW | A user gives any message of an automation up to 3 versions (A/B/C), each a full message of that kind; one version goes per run (M-D6, M-D7, M-D18). |
| `operations.broadcast-versions` | NEW | A user gives a broadcast message up to 3 versions; each recipient gets one version for the whole broadcast (M-D21). |
| `operations.no-reply-condition` | NEW | A user marks a message (not the first) "only if they didn't reply" (M-D9). |
| `operations.hello-wait` | NEW | A user picks when the hello goes: now, after a human-like pause (30–90 s) or slowly (5 min) (M-D10). |
| `operations.live-scopes` | NEW | A user points a Live automation at every Live or only the next Live (M-D13). |
| `operations.go-live-checks` | CHANGED | Going live (and saving a live automation, and saving a broadcast) checks each version as its kind (1–3, not both versions and a body), refuses "no reply" on the first message, refuses a wait before a Live automation's first DM, and refuses card pictures until the owner's Meta test (M-D11, M-D12). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.go-live-checks` | checks each message once | checks each version; adds `versions_and_body`, `no_reply_first`, `live_wait_not_allowed`, `card_images` untested | M-D7, M-D9, M-D11, M-D12 |
