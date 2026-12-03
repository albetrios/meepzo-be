# AS-BUILT — fix-loose-ends-2026-12-03-acof

What each ROUTE row of [KICKOFF.md](KICKOFF.md) actually built.

## Rows

| Row | Requirement | What was built | Deviation from the plan | Why | Decisions | Commits | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | P414: the send day counts cleaned up | `InstagramSendDayCountRepository.deleteDaysBefore` (batches by `ctid`, `idx_instagram_send_day_counts_day`) and `readDaysOverdueSeconds`; `createRetentionInstagramSendDayCountRepository` (asserts the global-retention context); `INSTAGRAM_SEND_DAY_COUNT_KEEP_DAYS = 7` beside the stop history's keep days; the hourly clean-up's new entry `app.instagram_send_day_counts` with the small-table cap; the repository TSDoc now says what is true. No migration — the RLS policy's retention arm and the day index already existed | — | — | L-D4 | (this row's commit) | — |
| R2 | D-1: the team reply's routing fact | `InstagramConversationMessageService` gains an optional `routingPort` (`recordRoutingOwnedElsewhere`, the same extension service the send core uses, wired in `createInboxServices`); `readFailure` records the fact on `conversation_owned_elsewhere`, best effort (a failure is a `…team_reply.routing_fact_failed` warning). Route 165's answer is unchanged — `200` with the reply saved `failed` | — | — | — | (this row's commit) | — |
| R3 | D-2: a refused best-effort field held back | The subscription check reads a per-account, per-field Redis marker (`app:instagram_account:optional_field_refused:<channel_account_public_id>:<field>`, one `MGET`) before asking Meta and sets it for 24 hours (`INSTAGRAM_OPTIONAL_FIELD_REFUSED_TTL_SECONDS`) on each field Meta did not take — 144 asks a day become 1. Fails open: a Redis read failure asks every field as before; a failed mark is a warning. The added-fields log line now carries `fieldsToAsk` | a field not taken because of an outage also waits 24 hours (the Meta client does not tell a refusal from an outage) | the fields are best effort; a day's delay costs nothing the core fields need | L-D5 | (this row's commit) | — |
| R4 | P120: `account_type` / `is_private` | Meta's IG User reference (Graph v27.0, read 2026-12-03) lists neither field for Facebook Login for Business — only Instagram Login's `/me` serves `account_type` — so the answer keeps its shape and says so: the OpenAPI response map (`tooling/openapi/response-map/schemas/app.ts`, both descriptions, regenerated in every locale), the output type's, the repository's, the extension service's and the channel-account type's TSDoc. **Found on the way:** the editor's `account_private` go-live warning (`automation.service.ts`) reads `is_private`, so it never fires under our login — kept, with a comment, for a login that serves the field | no profile-read change (Meta does not serve the fields) | L-D6's second branch | L-D6 | (this row's commit) | — |
| R6 | Debt: 5 Biome warnings, N1, P202 | **Biome (L-D9, no behaviour change):** `automation-outcome.repository.ts` two template literals; `automation.schema.ts` the every-save CHECK list split into `automationTargetChecks` + `automationHealthAndLifecycleChecks` (same CHECKs, same order); `instagram-webhook-intake.processor.ts` the ad-window start and the team-inbox message moved out of `runEventTransaction` into `recordAdConversationStart` / `recordConversationMessage` (same calls, same lock order); `rls-matrix.helper.ts` the run's comment / media ids from a per-side lookup, not two ternaries — `biome lint src tooling` 0 warnings. **N1:** `listWaitingFastMessages` orders `not_before NULLS FIRST, id` (as the reply-lane pick already does) + TSDoc; a db test with `limit` 2 proves a null row is not cut off. **P202 (L-D8):** `migrations/20261203031803_tenancy_chip_tone_lavender_contract.sql` drops `trg_roles_tone_lavender`, `trg_memberships_tone_lavender` and `tenancy.fn_chip_tone_lavender()` (`IF EXISTS`, no row change); the R27 expand test became the contract test (`lav` refused, no trigger or function left) | the old expand-phase test, which asserted the rewrite, is replaced, not kept | L-D8 drops the rewrite by design | L-D8, L-D9 | (this row's commit) | — |

## Verification

| Row | Ran | Result |
| --- | --- | --- |
| R1 | the clean-up database test (a day 8 days back deleted, one 6 days back kept, a second run deletes nothing), the partition upkeep worker test, the scheduler test, the retention erasure e2e (4 files, 55 tests); typecheck, Biome | all green |
| R2 | route 165 refused with 100 / 2534037 (the new case: `200` failed, `routing_owned_elsewhere_at` set); the message folder's unit and integration tests, the app domain wiring, the never-silent flow e2e (10 files, 68 tests); typecheck, Biome | all green |
| R3 | the processor unit tests with a Redis fake (refused → marked, the next check does not ask, an expired mark → asked again; a taken field marks nothing; Redis down → asked as before) and the messages-webhook watch e2e against real Redis (2 files, 46 tests); typecheck, Biome | all green |
| R4 | Meta's IG User and Instagram Login `/me` pages (one web read); `pnpm docs:all` + `pnpm docs:check` (in sync; the text in the generated spec 8×); the OpenAPI response-map tests, the account serializer unit test, the automation unit tests (11 files, 94 tests); typecheck, Biome | all green |
| R6 | `biome lint src tooling` (0 warnings), typecheck, `pnpm db:migrate:lint` (0 violations, 217 files); the outgoing-message repository db test + held-wake (2 files, 26); the tenancy colour/tone db test, automation and automation-outcome units (14 files, 118); the intake processor unit + db, comment raise, tag event, webhook and conversation integration, `src/tests/security/rls/` (44 files, 548 + 2 skipped); role taxonomy (5) | all green |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

(written at Close)
