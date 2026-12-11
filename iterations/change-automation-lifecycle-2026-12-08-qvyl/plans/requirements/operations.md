# Operation requirements

| Id | Requirement | Kind | Source |
| --- | --- | --- | --- |
| `operations.restore-automation` | A user can undo a delete: a draft comes back a draft, a live or paused one comes back paused; never live; a taken ref code is replaced by a free one with a warning | NEW | BRIEF.md:8, :48 |
| `operations.state-change-lock` | A second go-live or pause within 10 seconds of a status change is refused with how long to wait; repeats that change nothing succeed | NEW | BRIEF.md:12, :53 |
| `operations.newest-wins` | When several live automations match one event, the one that went live last wins; the keyword test shows the same order | CHANGED | BRIEF.md:14, :56 |
| `operations.keyword-shared-warning` | The shared-keyword warning names only live automations of the same trigger type, and an "any keyword" automation counts as a clash | CHANGED | BRIEF.md:14 |
| `operations.duplicate-fresh-lines` | Duplicating can take new public reply lines that replace the copied ones | CHANGED | BRIEF.md:25 |
| `operations.delete-reason-optional` | Delete keeps its optional reason and note | CHANGED (text only) | BRIEF.md:27 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.newest-wins` | the oldest created automation wins | the newest published wins | L-D11 |
| `operations.keyword-shared-warning` | any trigger type; an empty keyword list never warns | same trigger type; "any" clashes | BRIEF.md:14 |
| `operations.duplicate-fresh-lines` | reply lines always copied word for word | optional new lines replace them | L-D9 |
| `operations.delete-reason-optional` | "cannot be restored" | restorable for 180 days | L-D7 |
