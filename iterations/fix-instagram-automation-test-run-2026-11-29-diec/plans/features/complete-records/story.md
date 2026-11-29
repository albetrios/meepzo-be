# The logs, inbox and contacts keep what really happened

Status: ready
Kind: flow
Depends on: prompt-sending

## Stories
- As the owner I want the comment log and the inbox to show the reply that was sent, the hide and why a step was skipped.
- As the owner I want to see why someone's DM or story reply started nothing.
- As the owner I want to filter contacts by whether they follow us.

## Rules
- `data.ignored-reason`
- `data.comment-log-reply`
- `data.comment-hidden`
- `data.contact-follow`
- `data.mention-text-read`
- `background.late-result`
- `background.held-reason`
- `background.follow-live-check`
- `operations.unhide-automation-hidden`
- `operations.contact-follow-filter`
- `operations.webhook-event-reason`
- `quality.copy-invalid-email`

## Acceptance criteria
- AC-3 T3: the wrong-email copy names no button (en, es) — intake-files/BRIEF.md:95
- AC-5 T5: the contact keeps Meta's last follow answer and its time — intake-files/BRIEF.md:97
- AC-6 T6: the comment log has the reply text and time though the run completed; the inbox shows the text — intake-files/BRIEF.md:98
- AC-7 T7: an ignored DM / story event keeps its reason by start type — intake-files/BRIEF.md:99
- AC-9 N2: an automation-hidden comment shows hidden and unhide works — intake-files/BRIEF.md:101
- AC-11 N4: every reply skip keeps `skipped` + reason; a hide skip keeps its reason — intake-files/BRIEF.md:103
- AC-12 N5: a mention without Meta's text is stored not read — intake-files/BRIEF.md:104

## Work items
- `data.ignored-reason`
- `data.comment-log-reply`
- `data.comment-hidden`
- `data.contact-follow`
- `data.mention-text-read`
- `background.late-result`
- `background.held-reason`
- `background.follow-live-check`
- `operations.unhide-automation-hidden`
- `operations.contact-follow-filter`
- `operations.webhook-event-reason`
- `quality.copy-invalid-email`
