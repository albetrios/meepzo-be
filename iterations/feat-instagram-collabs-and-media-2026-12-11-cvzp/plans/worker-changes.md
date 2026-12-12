# Worker changes — feat-instagram-collabs-and-media-2026-12-11-cvzp

MODE initial · Intake mode brief · Intake hash `85babc2ed67d` · 2026-12-11

No new background work (C-D12). Three existing pieces change.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 3 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the missed-comment check of watched posts | every 30 minutes per account (as today); a gone post every 6 hours | a watched post's "no longer exists" time and its next check | as today: a Meta failure is logged; a gone post backs off to 6 hours; marking is idempotent | nobody directly (WC-3 tells) | `background.post-unavailable-fact` | F3 | R7 — `INSTAGRAM_GONE_POST_RECHECK_HOURS`, uncommitted (AS-BUILT) |
| WC-2 | CHANGED | the comment intake's read of an unstored post, and storing it | when a comment arrives on an unstored post (as today) | the stored post's partners | fail-open as today: the comment is still matched | nobody | `data.media-collaborators` | `BRIEF.md:8`, F11 | R7, uncommitted (AS-BUILT) |
| WC-3 | CHANGED | the health evaluation | as today (per organization) | opens `post_unavailable` for each live automation targeting a post that no longer exists; resolves it when the post reads again; marks the automation degraded | as today: a failed run rolls back and the next starts afresh; one open episode per automation | the organization, by the existing automation-problem notice, once per episode | `background.post-unavailable-fact`, `notifications.post-unavailable` | `BRIEF.md:34` | R8, uncommitted (AS-BUILT) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | missed-comment check | a "not found" read | logged, post skipped, its next check unchanged (first in line every round) | records that the post no longer exists and re-reads it every 6 hours; a later good read clears it | C-D12, F3, WK2 | R7 — `INSTAGRAM_GONE_POST_RECHECK_HOURS`, uncommitted (AS-BUILT) |
| WC-2 | comment intake post read | the read post | stored without partners | stored with `collaborators` (never marks "gone": it reads only unstored posts) | C-D8, F11 | R7, uncommitted (AS-BUILT) |
| WC-3 | health evaluation | the facts it reads | connections, accounts, delivery | also live automations whose targeted post no longer exists → `post_unavailable` (degrading) | C-D12, F2 | R8, uncommitted (AS-BUILT) |
