# Pending and deferred — feat-instagram-insights-2026-11-26-cwae

Started at the pre-merge review's round one (2026-11-29, IST); completed at Close. The rows and their decisions are in
[`../AS-BUILT.md`](../AS-BUILT.md) and [`decisions.md`](decisions.md).

## 2. Review findings reported, not fixed (minor — no stop for done)

| Finding | Where | Why left |
| --- | --- | --- |
| Route 186 ranks at most 1,000 posts with a snapshot in the range; posts past it are left out of the ranking (logged `app.instagram_insight.media_ranking_capped`) | `instagram-insight.repository.ts` `listLatestMediaSnapshots` | ranking in SQL with a keyset is a new read shape; about 3 posts a day for 13 months reaches it |
| The hourly snapshot sweep still lists accounts without `instagram_manage_insights` (their task skips with no Meta call) | `instagram-account.repository.ts` `listConnectedForInsightSnapshotSweep` | the permission lives in the granted scopes (account, then connection) — a JSON read the sweep's join does not carry; the skip is two short reads |
| The day-count add is proven counted-once for the contact create, her inbound message and the team reply; the result save's DM (through the conversation row) and the run engine's taps, emails and phones have no run-twice test | `instagram-conversation-message.service.ts` `recordSentMessage`, `automation-run.service.ts` `countRunDay` | both sit behind the same once-gates the reviews confirmed (the message's Meta id and insert-once; the locked run's state) — a real-engine run-twice test is follow-up work |
| The rate-limit coverage regex blind spot (a generic `zodApplication.get<…>(` is not scanned) is carried from feat-instagram-engage | `src/tests/global/route-rate-limit-coverage.global.test.ts` | the insights routes use the plain form, so the gate scans them |
