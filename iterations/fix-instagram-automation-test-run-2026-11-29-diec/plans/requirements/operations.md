# Operations requirements — fix-instagram-automation-test-run-2026-11-29-diec

What the owner does, and what now happens. No route is added or removed ([route-changes.md](../route-changes.md)).

| Requirement | Kind | Rule | Route review |
| --- | --- | --- | --- |
| `operations.retry-at-once` | CHANGED | a retry of failed messages sends them at once on every lane | § 1 SN3 · RC-9, RC-10 |
| `operations.unhide-automation-hidden` | CHANGED | unhide works on a comment the automation hid | § 4 IA1 · RC-3 |
| `operations.release-wakes` | CHANGED | releasing, unassigning or closing a conversation sends the held DMs | § 4 IA2 · RC-4, RC-5 |
| `operations.message-access-wakes` | CHANGED | a message-access check answering on starts sending at once | § 4 IA3 · RC-6 |
| `operations.contact-follow-filter` | CHANGED | the contact list's follow column and filter work | § 5 CT2 · RC-8 |
| `operations.webhook-event-reason` | CHANGED | the webhook-events list shows why an event started no run | § 3 WH2 · RC-1 |
| `operations.tag-list-current` | CHANGED | the tag list is current at once | § 5 CT3 · RC-7 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.retry-at-once` | waits 60–120 s for the repair | at once | N10 |
| `operations.unhide-automation-hidden` | `changed: false`, Meta not called | unhidden on Meta | N2 |
| `operations.release-wakes` | held up to 5 min / the repair | at the lane's time | N7 |
| `operations.message-access-wakes` | 60–120 s | at once | N8 |
| `operations.contact-follow-filter` | matches nobody | Meta's last answer | T5 |
| `operations.webhook-event-reason` | no reason | the reason | T7 |
| `operations.tag-list-current` | lags up to a minute; a new tag missing | current | N9 |
