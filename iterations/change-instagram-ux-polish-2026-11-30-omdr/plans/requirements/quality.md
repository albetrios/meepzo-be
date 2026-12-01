# Requirements — quality

Limits, privacy, idempotency and the ground rules of the change. `B:<line>` = `intake-files/BRIEF.md`.

| Identifier | Change | Requirement | Source | Route review |
| --- | --- | --- | --- | --- |
| `quality.additive-api` | NEW | No new route. Changed answers only add — new values and new fields on the same major API version; nothing is renamed or removed; the route catalog is unchanged and the API descriptions of the eight changed routes are updated | B:46 | K1 |
| `quality.i18n-messages` | NEW | Every new or reworded user-facing message is a translation key — English first, then Spanish; no raw string | B:48 | K2, ML2, ML3, CM4 |
| `quality.bounded-repairs` | NEW | The insights catch-up, the mention text re-read and the reply settle run in the existing pull-based workers, below every message send, each bounded (7 days back once a day · 3 re-reads · 3 settle reads within an hour), each recording its Meta usage and stopping at 80 %, so they never block DMs | B:51 | K4, K5, IS5, MN4, CM3 |
| `quality.one-contact-per-mention` | NEW | A mention from a new person creates exactly one contact, also when Meta delivers the same person's events at the same time | B:53 | MN2 |
| `quality.reply-never-resent` | NEW | Meepzo never re-sends an unconfirmed reply — the settle only reads; the reply route's idempotency stays as built (the same key replays the first answer) | B:55 | CM3, CM4 |
| `quality.pace-fails-soft` | NEW | A paced live read answers what it has or a time to retry, never a server error; a failed usage reading never blocks the read | B:56 | MD3 |
| `quality.forward-migrations` | NEW | The changes to the month-split tables are forward migrations; a new check on a split table goes in a migration of its own | B:58 | K3 |
| `quality.rls-unchanged` | NEW | Row-level security stays forced on every changed table with its organization policies as built; new fields ride them; another organization's rows are never read or written | B:58 | K3 |

A carried rule, not a new requirement: mention, comment and reply text and usernames never reach a log or error report
— ids, kinds and Meta codes only (route review K6, from engage).

## Before → after

none — every requirement here is NEW.
