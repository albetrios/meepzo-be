# Operations — feat-automation-triggers-2026-12-09-kgvj

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `operations.keyword-match-modes` | CHANGED | A user picks how keywords match: contains, exact, similar or any; any needs no keywords and works for DM keywords too (T-D7, T-D12 … T-D15, T-D22). |
| `operations.clash-ranking` | CHANGED | When several live automations match one event, a keyword match beats "any" on the same target, then the newest go-live wins (T-D9). |
| `operations.clash-warning-by-mode` | CHANGED | Going live warns about other live automations of the same type that share a keyword, and "any" clashes with all of them. |
| `operations.active-window` | NEW | A user sets an optional start and end on any automation; outside it the automation starts nothing but stays live; the read shows upcoming, active or ended (T-D8, T-D16). |
| `operations.window-checks` | NEW | Going live (and saving a live automation) refuses an end before the start, a window under 1 hour, and an end already past — for post dates and the active window (T-D17). |
| `operations.from-post` | NEW | A comment automation can target "this post and every newer one" (T-D18, T-D19). |
| `operations.story-reply-between` | NEW | A story-reply automation can target stories published between two dates. |
| `operations.any-ad` | CHANGED | An ad-comment or ad-message automation may answer any ad; a specific ad wins over any ad. |
| `operations.draft-keyword-test` | NEW | A user tests keywords against a sample text before saving (T-D23). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.keyword-match-modes` | one fixed rule; "any" only by leaving keywords empty on some triggers | four modes, stored | BRIEF 1 |
| `operations.clash-ranking` | newest go-live wins, keywords or not | keyword match before any, then newest | T-D9 |
| `operations.clash-warning-by-mode` | shared keywords, empty list clashes with all | the same, reading the mode | BRIEF 7 |
| `operations.any-ad` | the ad is required | optional; none = any ad | BRIEF 5 |
