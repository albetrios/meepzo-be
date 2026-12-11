Status: ready
Kind: screen
Depends on: none

## Stories

- As a team member I want to see how many messages a contact was sent, how many times she commented and how many automations she triggered so that I know how engaged she is.

## Rules

- Read from the stored rows when the contact is opened, never kept as running counters; nothing changes in the other developer's areas (`operations.contact-engagement-counts`; AU-D13).
- Messages sent = automation, broadcast and team replies actually sent, the Instagram app's team echoes included; comments = the existing lifetime count; automations triggered = every stored run of any status (`operations.contact-engagement-counts`; AU-A13, AU-A23).
- The numbers shrink as old messages (12 months) and old runs (about three to six months) age out — accepted (AU-D13).
- The counts stay open for the other developer's `link_clicks`; both stay (`operations.contact-engagement-counts`; BRIEF.md:40).

## Acceptance criteria

- AC-13 — the contact detail returns `counts` with `messages_sent`, `comments` and `automations_triggered` — intake-files/BRIEF.md:48
- AC-24 — `counts.link_clicks` fits beside them without a breaking change — intake-files/BRIEF.md:14

## Work items

- `operations.contact-engagement-counts`
