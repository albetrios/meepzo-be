# Requirements — Quality — change-flowdm-no-limits-2026-12-08-rmdc

Mode **initial** (Baseline none) · Intake `brief` (hash `2b4577f1a75b`) · 2026-12-08 · **release 1 of 2**
(D12). Decisions: [`../decisions.md`](../decisions.md). Agreed design: [`../routes-final.md`](../routes-final.md).

Kind is against what the platform does today: `NEW`, `CHANGED`, `REMOVED`, or `KEPT`. "Source" is a line of
`intake-files/BRIEF.md` (`BRIEF:<line>`).

| Id | Kind | What must be true | Rests on | ROUTE |
| --- | --- | --- | --- | --- |
| `quality.two-release-deploy` | NEW | The change ships in two releases. Production applies the data changes before the new code rolls out, so for a while the old and the new code both run against the changed data. Release 1 therefore removes no stored key, column, table or allowed value that the old code still reads strictly, and every read in the new code accepts the data both before and after the release-1 data changes. Every reader of the DM limit is gone before `message_month_limit` is removed from stored plans. Release 2 (a separate, later iteration, opened at least 7 days after release 1 is live) strips the stored keys, columns, allowed values and the leftover trial code, stops accepting the ignored request fields, and turns on the audit-log gate. | D12, D17, D26; BRIEF:56 | R1–R7 |
| `quality.developer-a-minimal-edits` | NEW (supersedes BRIEF.md Rules) | In Developer A's folders (the list in `intake-files/BRIEF.md` › Rules) only the minimal edits release 1 needs are made: mostly deletions, plus the small edits a deletion forces. Each one is listed as a code change in the route review and recorded in `AS-BUILT.md`. Nothing is sent to Developer A. The automation validator and the "at least 3 reply lines" rule are not changed. | D10; BRIEF:57-62, BRIEF:87, BRIEF:94 | R2, R3, R5, R7 |
| `quality.removed-request-fields-ignored` | CHANGED | For one release, a request that still sends `is_trial` (starting a subscription) or `keep_channel_account_ids` (changing plan) is accepted exactly as if the field were absent, whatever its value; every other unknown field is still refused as today. Release 2 stops accepting them. | D13; BRIEF:20, BRIEF:27 | R3, R6 |
| `quality.override-check-before-deploy` | NEW | Before the release-1 deploy, operations lists every live per-organization override on `multiple_public_reply_lines`, `message_versions`, `past_comments` and `extra_delay` (one set to off keeps that feature off after Free gains it; one set to on for a Free organization becomes redundant), decides for each whether it stays, and records the list and the outcome in `AS-BUILT.md`. | D23; BRIEF:21-23 | R1 (before the deploy) |
| `quality.copy-and-docs-in-step` | CHANGED | Each change carries with it its tests, its English and Spanish messages, its API documentation, the route catalog (`docs/routes.txt`) and the reference docs and agent guidance that describe it. No backend copy (messages, route descriptions, API docs, plan seed comments) speaks of a DM, account or seat limit, a trial on starting a subscription, or the "keep these accounts" picker, except as history. | D8; BRIEF:32, BRIEF:86, BRIEF:88 | every row; R8 (the sweep) |
| `quality.acceptance-searches` | NEW | **Release 1:** a search of the code and docs (history excluded: migrations and frozen iterations) finds no reader of `message_month_limit` or `channel_accounts_max`, and `seat_limit` nowhere. The two keys may still be named only where release 1 must keep stored data valid while the old code runs: the plan catalog seed and test plan fixtures, which still write them as long as the stored-plan rule requires them, and the release-1 data change that soft-deletes the override rows. **Release 2:** the same search finds only history. | D12; BRIEF:56, BRIEF:72-73 | R8 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.removed-request-fields-ignored` | both request bodies refuse any field they do not know; `is_trial` starts a trial and `keep_channel_account_ids` picks the accounts to keep | both fields accepted and ignored for one release; any other unknown field still refused | D13 |
| `quality.copy-and-docs-in-step` | messages, route descriptions, API docs and reference docs describe the DM, account and seat limits, the trial and the picker | none of these describes a limit, a new trial or the picker | D8; BRIEF:88 |
