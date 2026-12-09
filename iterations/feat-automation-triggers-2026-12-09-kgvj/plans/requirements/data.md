# Data — feat-automation-triggers-2026-12-09-kgvj

The diagrams and per-table detail are in [`../db-changes.md`](../db-changes.md).

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `data.keyword-match` | NEW | Each automation stores how its keywords match (`contains`, `exact`, `similar`, `any`), always set; existing automations keep today's behaviour through the backfill (T-D7). |
| `data.active-window` | NEW | Each automation may store a start and an end for when it starts runs; the end is after the start when both are set. |
| `data.from-post-target` | CHANGED | A post target may be "this post and newer"; the picked post's publish time is kept with it (T-D18). |
| `data.any-ad` | CHANGED | An ad automation with no ad stored means "any ad". |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.from-post-target` | targets: any, specific, next, between | + this post and newer | BRIEF 4 |
| `data.any-ad` | an ad is required to go live | no ad = any ad | BRIEF 5 |
