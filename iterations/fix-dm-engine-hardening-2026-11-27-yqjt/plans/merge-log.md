# fix-dm-engine-hardening-2026-11-27-yqjt — merge log

The frozen iteration (`af8a3636`, backed up on `fix/dm-engine-hardening`) merged with
`origin/feat/instagram-automation` on 2026-11-29 (Asia/Calcutta): 139 commits from the inbox, engage, insights,
meta-connect-flow, meta-unified-login and change-plan-gates iterations. The dry-run merge showed 50 conflicted files
([D77](decisions.md)).

## Method

1. **The rename first.** Their side renamed the `instagram-message` sub-domain to `instagram-outgoing-message` and
   `app.instagram_messages` to `app.instagram_outgoing_messages` (feat-instagram-inbox R1, I-D21). The 37 names they
   removed were mapped whole-word (`InstagramMessageRow` → `InstagramOutgoingMessageRow`, `instagram-message/` →
   `instagram-outgoing-message/`, …), never by a blanket replace, because about 30 old-style names stay on their side
   (`instagramMessageId`, `sendInstagramMessage`, `InstagramMessageAccess*`, the column `instagram_message_id`).
2. **Re-merge.** Each conflicted file was merged again (`git merge-file --diff3`), with the base and our side renamed
   first: 16 of the 47 hand-merged files then merged cleanly, leaving 42 real hunks in 31 files. The three generated files
   (`agent-os/skills-lock.json`, `docs/database/meepzo-be.dbml`, `docs/reference/architecture/src-structure-tree.txt`)
   were regenerated, not merged.
3. **Our side's other files** got the same name map (17 files: 5 migrations, 12 code, test and runbook files). The
   frozen iteration records were left as written.

## Conflicts that were real overlaps

| File / area | Ours | Theirs | Resolution | Risk |
| --- | --- | --- | --- | --- |
| Partition upkeep (`app.fn_manage_time_partitions`, constants, processor, docs) | `app.broadcast_recipients` as the 8th table; 60 days ahead, one part per commit (R16) | `app.instagram_conversation_messages` as the 8th table, 365 days (inbox R3) | **nine tables**: their table added to our function's CASE in `20261127180100` and `20261128115200` (the last definition — theirs would otherwise be dropped); upkeep test 9 rows; "eight" → "nine" in 14 places | medium — a missing table makes its rows land in the DEFAULT part; checked on a fresh database |
| Our migrations naming `app.instagram_messages` | 5 of our 12 (`120000`, `160000`, `180000`, `180100`, `115200`) | the table renamed first (`20261127010000`) | our unshipped migrations edited to the new names ([D77](decisions.md)) | low — never deployed; a fresh `db:migrate --reset` applies all 184 |
| Meta message-id width | new `provider_message_id` columns `VARCHAR(128)` (send attempts, unmatched echoes) | real `mid`s reach 167 characters; 128 failed every result save → `INSTAGRAM_OPAQUE_ID_MAX_LENGTH` 1024 | ours widened to 1024 (both migrations and schemas, and the echoes' CHECK) | high if missed — every echo or attempt with a long `mid` would fail |
| `channel_connections.provider_user_id` | CC3, read behind `META_CALLBACK_VERIFY_ENABLED` (`readMetaLoginIdentity`) | meta-unified-login F3, always read (`readMetaBusinessIdentity`, migration `20261126130100`) | theirs kept; our reader, interface, field and second column definition removed; our lookup index and callback matching kept ([D77](decisions.md)) | low — the flag still gates the callback verification; the id is now read on every connect |
| Meta permission read | `callClass: 'token'` on `/me/permissions` | `/me/permissions` then `/debug_token` fallback | theirs, with `callClass: 'token'` on both reads | low |
| Month count's plan read (`message-month-count.service.ts`, `app.container.ts`) | `planAccessService` + `quotaPeriodReader` | `entitlementService` (change-plan-gates) | `entitlementService` + our `quotaPeriodReader`; our 5 tests' stubs moved to `entitlementService.resolve` | low |
| `instagram-send-core.service.ts` result save | the lost-database ladder rethrows; the log lives at its caller | `error_code` added to the old log | ours, with `error_code` added to the moved log | low |
| `subscription.repository.ts` | our `findQuotaPeriodSubject` and its doc above the plan-access doc | their P19 sentence on the plan-access doc | ours, plus their sentence on the moved doc | none |
| `instagram.constants.ts` | the webhook-store constants | `INSTAGRAM_OPAQUE_ID_MAX_LENGTH`, `INSTAGRAM_ID_*`, message-access states replacing `INSTAGRAM_MESSAGE_ID_MAX_LENGTH` | both; the old constant dropped | none |
| `instagram-send-core.service.db.unit.test.ts` | the fair-sending helper and the reworked too-fast test | their access-off test | ours plus their new test (their copy of the old too-fast test dropped) | none |

## Unions and wording

Unions (both kept): the RLS table list, `contact.service.ts` imports, `channel-connection.repository.ts` imports and
fields, `meta-graph.contract.test.ts` imports, `src/domains/CLAUDE.md` (their inbox sub-domains + our
`contact-bulk-action`), `app.overview.md` (our upkeep paragraph + their read-only plan paragraph), `iterations/CLAUDE.md`
(their steps 6–7 + our push-after-freeze step 8), `be-kickoff-iteration` (their stop rule + our push policy).
Formatting-only hunks took our content; Biome formatted the result. `broadcast.integration.test.ts` took theirs (the
same flake, fixed their way).

## Found by the tests after the merge

| Test | Cause | Fix |
| --- | --- | --- |
| `plan-gate-coverage.global.test.ts` (theirs, change-plan-gates) | seven of our new jobs predate the rule that every job declares its plan gate | declared: `work-channel-connection-checks` ACCOUNT_UPKEEP; `repair-tag-count-fold` "keeps the tag counts true — no paid work"; `repair-bulk-action-resume`, `repair-broadcast-audience-resume` RECOVERY; `repair-run-wait-expiry` REMOVING; `repair-missed-comment-sweep` FAN_OUT; `canary-pass` OBSERVABILITY |
| `app-partition-upkeep.processor.unit.test.ts` | three counts still 8 | 9 |
| `app-partition-upkeep.db.unit.test.ts`, e2e retention / outage | the local test template had our pre-merge migrations applied; their older-timestamped ones then ran on top | the stale template renamed to `meepzo_be_test_pre_merge` (kept, not dropped); the harness rebuilt it from all 184 migrations in order |
| `app-query-plans.db.unit.test.ts` D60 | our R21 test counted every part holding a row — an earlier test's few rows from `now()` sit in today's part, where a sequential scan is right (time-of-day dependent) | the check reads only the parts its own rows fill; its seed anchored to the UTC day's start |
| `broadcast.integration.test.ts` (theirs, AP4) | expected `resets_on` on the 1st; with `BILLING_PERIOD_COUNTERS_ENABLED` on (the harness) it is the billing period's end (BP4, D45) | the expectation follows the flag |

## Verification

See [AS-BUILT › Verification — merge](../AS-BUILT.md#verification--merge).
