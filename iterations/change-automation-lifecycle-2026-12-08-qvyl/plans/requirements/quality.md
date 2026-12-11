# Quality requirements

| Id | Requirement | Kind | Source |
| --- | --- | --- | --- |
| `quality.restore-audit` | Every restore writes an audit entry | NEW | L-D15 |
| `quality.restore-idempotent` | A retried restore with the same idempotency key answers the first result, never a 404 | NEW | L-D15 |
| `quality.lock-database-clock` | The 10-second lock uses the database clock under the row lock, so it holds under any number of app servers and load | NEW | L-D10 |
| `quality.scale-no-extra-reads` | Newest-wins and the lock add no query per event: the matcher's one candidate read changes only its order | NEW | AL5 |
| `quality.reply-like-person-docs` | The route text says reply-like-a-person skips 20 % of public replies at random; the ≥ 3 lines rule stays | CHANGED (text) | BRIEF.md:20 |
| `quality.docs-and-locales` | Tests, `docs/routes.txt`, OpenAPI copy and locale keys (`en` + `es`) move with the change | NEW | BRIEF.md:79 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.reply-like-person-docs` | the 20 % skip is undocumented | documented | L-D14 |
