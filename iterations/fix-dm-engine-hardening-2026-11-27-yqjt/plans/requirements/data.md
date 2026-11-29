# Data requirements — fix-dm-engine-hardening-2026-11-27-yqjt

Diagrams and per-table detail: [db-changes.md](../db-changes.md).

| Requirement | Kind | Rule |
| --- | --- | --- |
| `data.quota-period` | CHANGED | DM counts are kept per billing period (Free: monthly from creation day), keyed by period start and slot (BP1, SN1, D24) |
| `data.quota-cutover` | NEW | at release the current calendar-month count carries into the current period, once (SN2, D8) |
| `data.count-deltas` | NEW | tag and automation counts change through appended deltas folded every minute; folded rows are deleted (CT3, AU5, D17) |
| `data.attempt-facts` | CHANGED | each send attempt keeps when its call started, Meta's id, a payload fingerprint and the period and slot it counted in (SNM1–SNM3) |
| `data.held-echoes` | NEW | echoes that match nothing yet are kept 15 min (SNM4, D23) |
| `data.bulk-action-row` | NEW | every bulk contact action is a row with a resume cursor, kept 90 days after it finishes (CT1, D16) |
| `data.broadcast-cursor` | CHANGED | a broadcast keeps where its audience build reached (BC1) |
| `data.connection-checks` | NEW | Meta-callback token checks are rows, kept 90 days (CC4, D23) |
| `data.connection-meta-id` | CHANGED | a connection keeps Meta's `/me` id and when its token was last verified (CC3) |
| `data.comment-check-due` | CHANGED | each Instagram account has its next missed-comment check time (IA1) |
| `data.payload-retention` | CHANGED | a processed webhook payload is masked and kept 72 h, then removed (WH4, D7) |
| `data.app-limit-organization` | CHANGED | the sending state names the organization whose app limit was last seen (SN9) |
| `data.partitions-ahead` | CHANGED | split tables have parts 60 days ahead; broadcast recipients become split (AW1, AW4, BC3) |
| `data.tenant-isolation` | NEW | every new tenant table has FORCE RLS with an organization policy (USING + WITH CHECK) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.quota-period` | calendar month from the editable time zone | billing period, rolled forward | F10, F19, D2 |
| `data.attempt-facts` | Meta's id only in the final save | facts on the attempt, written first | F1, F3 |
| `data.broadcast-cursor` | progress only in the Redis job | a cursor on the row | F5 |
| `data.connection-meta-id` | business id only | + the `/me` id, verified-at | F7 |
| `data.comment-check-due` | first 5,000 accounts by id | a due time per account | F13 |
| `data.payload-retention` | nulled when processed | masked, 72 h | F37, D7 |
| `data.app-limit-organization` | only the channel account | the organization too | F6 |
| `data.partitions-ahead` | 14 days ahead; recipients unsplit | 60 days; recipients split | F26, F36 |
