# Data requirements — fix-instagram-automation-test-run-2026-11-29-diec

The diagrams and the per-table sections are [db-changes.md](../db-changes.md); nothing is repeated here.

| Requirement | Kind | Rule | Route review |
| --- | --- | --- | --- |
| `data.ignored-reason` | CHANGED | a handled event that started no run keeps why, named by start type; the intake reason stays separate | § 3 WH1 · [db-changes › instagram_webhook_event](../db-changes.md#instagram_webhook_event--t7) |
| `data.comment-log-reply` | CHANGED | the comment log keeps the reply exactly as sent, its time, and every skip reason of the reply and the hide | § 2 AR2, AR3 · [db-changes › automation_comment_log](../db-changes.md#automation_comment_log--t6-n4) |
| `data.comment-hidden` | CHANGED | a comment the automation hid is hidden in the inbox | § 4 IA1 |
| `data.contact-follow` | CHANGED | the contact keeps Meta's last follow answer and its time; "not said" never blanks it | § 5 CT1, § 2 AR5 |
| `data.mention-text-read` | CHANGED | a mention is "text read" only when Meta gave the text | § 3 WH4, § 4 IA5 |
| `data.tag-counts-current` | CHANGED | a tag's count includes the changes not yet folded | § 5 CT3 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.ignored-reason` | processed, no reason | processed + `ignored_reason` | D4 |
| `data.comment-log-reply` | no reply text; most skips `failed`; no hide reason | the sent text; `skipped` + reason; `hide_skip_reason` | T6, N4 |
| `data.comment-hidden` | visible after an automation hide | hidden | N2 |
| `data.contact-follow` | always null | Meta's last answer | D5 |
| `data.mention-text-read` | true even without Meta's text | false without it | N5 |
| `data.tag-counts-current` | folded counts only | folded + pending | D7 |
