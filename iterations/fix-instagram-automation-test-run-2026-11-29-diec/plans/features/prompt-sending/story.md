# Every message leaves the moment it is due

Status: ready
Kind: flow
Depends on: none

## Stories
- As a person who commented I want the first DM within seconds, not at the next minute.
- As a person who answered a question wrong I want the re-ask at once, not after 1–2 minutes.
- As the owner I want a retry, a released conversation or a restored access to send at once.

## Rules
- `background.wake-on-save`
- `background.reopen-job-id`
- `background.held-wake`
- `operations.retry-at-once`
- `operations.release-wakes`
- `operations.message-access-wakes`

## Acceptance criteria
- AC-1 T1: the first DM and the public reply leave at their planned time, never clustered at `:00` — intake-files/BRIEF.md:93
- AC-2 T2: each re-ask ≤ 3 s after it is ready, flag off and on; a new job id at reopen — intake-files/BRIEF.md:94
- AC-13 N7: after a release the held DM leaves within its lane's time — intake-files/BRIEF.md:105
- AC-14 N8: after route 154 answers on, the lanes take their turn at once — intake-files/BRIEF.md:106
- AC-16 N10: an owner's retry leaves at once on every lane, with a new fast id — intake-files/BRIEF.md:108

## Work items
- `background.wake-on-save`
- `background.reopen-job-id`
- `background.held-wake`
- `operations.retry-at-once`
- `operations.release-wakes`
- `operations.message-access-wakes`
