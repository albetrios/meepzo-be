# Data requirements

The diagrams and per-table sections are in [`../db-changes.md`](../db-changes.md) (Stage 1 — `app.automations`).

| Id | Requirement | Kind | Source |
| --- | --- | --- | --- |
| `data.automation-restore` | A deleted automation keeps every field until the 180-day purge, so it can be restored as it was; restore clears the delete time, reason and note | CHANGED | BRIEF.md:8, :48 |
| `data.automation-published-at` | Each automation records when it last went live; never-live ones have none | NEW | BRIEF.md:14, :56 |
| `data.automation-state-changed-at` | Each automation records when its status last changed through go-live or pause | NEW | BRIEF.md:12, :53 |
| `data.public-reply-hour-limit-no-cap` | The public-reply hour limit also allows "no per-automation cap" | CHANGED | BRIEF.md:18, :58 |
| `data.automation-tags-clean` | Tags are stored trimmed, single-spaced and without case-only duplicates (first spelling kept) | CHANGED | BRIEF.md:22, :60 |
| `data.automation-tags-when` | The tag step says when tags are added; the only value is "when sent", the default | NEW | BRIEF.md:24 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.automation-restore` | a deleted automation can never come back | restorable until the purge | L-D6, L-D7 |
| `data.public-reply-hour-limit-no-cap` | 10, 20, 30, 60, 100 or empty (= 60) | also "no cap" | L-D12 |
| `data.automation-tags-clean` | stored as sent; checked only at go-live | cleaned on every save | L-D13 |
