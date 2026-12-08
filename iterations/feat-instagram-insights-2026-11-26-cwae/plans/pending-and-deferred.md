# Pending and deferred — feat-instagram-insights-2026-11-26-cwae

Written at Close, 2026-11-29 (IST). This lists everything the iteration leaves open: the owner test only the owner
can run (Meta), review findings reported but not fixed, trade-offs built on purpose, deploy steps, and the sibling
work in meepzo-fe. The rows and their decisions are in [`../AS-BUILT.md`](../AS-BUILT.md) and
[`decisions.md`](decisions.md).

Gates on the closing tree's code (see AS-BUILT › Close): `pnpm ci:local`, `pnpm test:rls-role` and `pnpm sonar:scan`.

## 1. Open owner test (Meta developer app)

| # | Test | Until it passes |
| --- | --- | --- |
| NO1 | Meta's insight metric names and periods for the account, posts, reels and stories; the demographics breakdowns; the `story_insights` webhook payload and whether Meta takes the field (and asks Advanced Access); the Meta login configuration asking the optional `instagram_manage_insights` (a dashboard step, not code) | the metric lists, the breakdowns and the story payload are built as Meta documents them, unverified; `story_insights` is subscribed best effort and never breaks a set-up (N-D13); a refused account read answers `refused`, logged |

## 2. Review findings reported, not fixed (minor — no stop for done)

| Finding | Where | Why left |
| --- | --- | --- |
| Route 186 ranks at most 1,000 posts with a snapshot in the range; posts past it are left out of the ranking (logged `app.instagram_insight.media_ranking_capped`) | `instagram-insight.repository.ts` `listLatestMediaSnapshots` | ranking in SQL with a keyset is a new read shape; about 3 posts a day for 13 months reaches it |
| The hourly snapshot sweep still lists accounts without `instagram_manage_insights` (their task skips with no Meta call) | `instagram-account.repository.ts` `listConnectedForInsightSnapshotSweep` | the permission lives in the granted scopes (account, then connection) — a JSON read the sweep's join does not carry; the skip is two short reads |
| The day-count add is proven counted-once for the contact create, her inbound message and the team reply; the result save's DM (through the conversation row) and the run engine's taps, emails and phones have no run-twice test | `instagram-conversation-message.service.ts` `recordSentMessage`, `automation-run.service.ts` `countRunDay` | both sit behind the same once-gates the reviews confirmed (the message's Meta id and insert-once; the locked run's state) — a real-engine run-twice test is follow-up work |
| The rate-limit coverage regex blind spot (a generic `zodApplication.get<…>(` is not scanned) is carried from feat-instagram-engage | `src/tests/global/route-rate-limit-coverage.global.test.ts` | the insights routes use the plain form, so the gate scans them |
| Meta refusing `instagram_manage_insights` (an `auth` refusal that is not 190) is not recorded on the account: route 153 still says `insights` is allowed and the sweep tasks the account each hour (two short reads, no Meta post read) | `instagram-insight-snapshot.processor.ts` | recording it needs a new account field or the capability read's own Meta check — next iteration |
| A day-count add that writes no row is logged at error (`app.instagram_analytics.day_count_not_written`), but no e2e drives a real source commit into route 182 as `meepzo_be_app` | `instagram-analytics.service.ts` `addAnalyticsDayCounts` | the db test proves the false answer; an end-to-end webhook → route 182 test is follow-up work |


## 3. Trade-offs to know (built on purpose)

- **Analytics are open on every plan, with no history limit** ([N-D1](decisions.md)) — the brief's Free 7 days is not built.
- **An account's revoke or Meta's data deletion keeps its numbers** until the organization purge or the 13-month parts
  ([N-D14](decisions.md)); they are numbers and Meta ids, no person.
- **The one-time fill rebuilds each month at read committed**: a source commit landing in the seconds right after an
  organization's midnight, between a month's delete and insert, is counted twice on that day — run the fill away from
  the organizations' midnights.
- **Route 186 ranks at most 1,000 snapshotted posts** in the range (logged when reached).
- **The daily snapshot is read once a day per account** at the lowest priority on `instagram-tasks`; a day Meta was down
  stays a gap (IN2).
- **Day counts are kept 396 days after their month** (the insights' 13 months), not 365.

## 4. Deploy steps

- Migrations `20261129100000` (the day counts, the date split key for monthly parts, `fillfactor = 80`),
  `20261129200000` (the snapshots, the story numbers, the upkeep entries) and `20261129200100` (the `story_insight`
  webhook kind) — run by the deploy's one `prepareDatabase`.
- Run `pnpm ops:instagram-analytics-fill` once after the deploy, away from the organizations' midnights; it prints the run
  log (tasks added, failures, a reached page cap) and can be run again (a new nonce each run).
- Any local database that applied `20261129100000` before the Close (edited in place, unreleased) needs
  `pnpm db:migrate --reset`.
- `story_insights` is added by each account's next subscription check, best effort, once it has granted
  `instagram_manage_insights`.

## 5. Sibling work (meepzo-fe)

The analytics and insights screens — the account, automation and broadcast analytics (routes 182–184), the account,
post and story insights (routes 185–188) and route 153's `insights` feature with its reconnect fix:
[`frontend-route-map.md`](frontend-route-map.md).
