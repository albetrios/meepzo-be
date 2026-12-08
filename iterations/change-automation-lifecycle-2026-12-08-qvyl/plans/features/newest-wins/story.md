Status: ready
Kind: screen
Depends on: none

## Stories
- As an automation builder I want the automation I published last to win a keyword clash so that a new campaign takes over without pausing the old one.
- As an automation builder I want a warning only when another live automation of the same trigger type really competes so that the warning is worth reading.

## Rules
- Every go-live, resume included, records when it went live (`data.automation-published-at`).
- The matcher and the keyword test order by newest published, then newest id (`operations.newest-wins`).
- The warning compares only the same trigger type; "any keyword" clashes with every one of that type, never for a DM keyword (`operations.keyword-shared-warning`).
- No extra read per event (`quality.scale-no-extra-reads`).

## Acceptance criteria
- AC-6: two live automations with the same keyword and trigger type — the one published last wins — intake-files/BRIEF.md:72
- AC-7: the warning ignores another trigger type and flags a no-keyword one — intake-files/BRIEF.md:73

## Work items
- `data.automation-published-at`, `operations.newest-wins`, `operations.keyword-shared-warning`, `quality.scale-no-extra-reads`
