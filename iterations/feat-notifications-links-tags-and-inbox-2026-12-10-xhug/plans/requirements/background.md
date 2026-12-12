# Background requirements — feat-notifications-links-tags-and-inbox

Iteration `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` · MODE initial · brief · 2026-12-10. Design: [`routes-final.md`](../routes-final.md).

| Id | Status | Requirement | Source | Design |
| --- | --- | --- | --- | --- |
| `background.tag-change-job` | NEW | Rename / merge / delete change contacts in 500-contact pieces, resumable, no 100k cap; rename / merge record no tag events (no `tag_added` starts); delete records `removed` | `BRIEF.md:87` | CG1, CG5, CG6 |
| `background.tag-backfill` | NEW | One-time backfill of tag rows from the count rows | `BRIEF.md:26` | CG2 |
| `background.click-retention` | CHANGED | Click partitions older than 13 months are dropped by the existing partition upkeep | `BRIEF.md:72` | TL9 |

The list of background work: [`worker-changes.md`](../worker-changes.md).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.click-retention` | partition upkeep for comments, mentions, … | + link clicks, 13 months | L-D29 |
