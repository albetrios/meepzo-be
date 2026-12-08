# change-flowdm-no-limits-2026-12-08-rmdc — as built

Baseline: none · KICKOFF.md approved 2026-12-08 (D35) · release 1 of 2 (D12)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Plan and entitlement data — routes-final § 1 PLC1, PLC2 and § 2 ENC1, ENC2: plans read without the two limit keys; Free + Starter, Growth, Pro get `multiple_public_reply_lines`, `message_versions`, `past_comments`, `extra_delay` on; `audit_log` a core switch, off, overridable; the override key check a fixed stored list; retired-key override rows soft-deleted and skipped on read | As planned. **Plan:** `PLAN_CORE_FEATURE_KEYS` (`audit_log`) and `PLAN_SWITCH_KEYS` (`plan.constants.ts`); read schema `planFeaturesSchema` with both limits optional, write schema `planFeaturesWriteSchema` / `PlanFeaturesWrite` with both required (`plan.types.ts`); `parsePlanFeaturesWithDefaults` fills every `PLAN_SWITCH_KEYS` key (`audit_log` after `mark_seen`); `FREE_PLAN_FEATURES` four switches on, seed parses with the write schema; migration `20261208175602_billing_free_plan_reply_lines_versions_comments_delay.sql` (`NO FORCE` bracket, idempotent `NOT … @>` guard, Free / Starter / Growth / Pro). **Entitlement:** registry entry `audit_log` (`switch`, `core`, default `false`, overridable) after the 11 channel switches; `EntitlementSwitchKey = PlanSwitchKey`; `ENTITLEMENT_OVERRIDE_KEYS` 14; new `ENTITLEMENT_OVERRIDE_STORED_KEYS` (fixed 14) drives `chk_organization_entitlement_overrides_key`; new `ENTITLEMENT_OVERRIDE_RETIRED_KEYS` (stored − settable, empty in R1); `parseEntitlementOverrides` skips and warns on a retired key, throws on any other unknown key; `entitlementOverridePlanChange` compares every switch, a missing limit = unlimited; migration `20261208175603_billing_entitlement_overrides_audit_log_retired_limits.sql` (drop + add the key check `NOT VALID`, then `VALIDATE`; `NO FORCE` bracket; soft-delete every live `message_month_limit` / `channel_accounts_max` row). **Moved with it:** OpenAPI plan `features` description and example (`audit_log: false`), override `key` description, entitlements `sources` description and example (`audit_log: 'default'`); `plan.overview.md`, `entitlement.overview.md`, `parsePlanRow` remarks; test plan factory fills the two limits with Free's numbers | (1) `audit_log` is **optional in the read type** too (`PlanFeatures['feature_switches']['audit_log']?`); the read still always fills it. (2) The key check is replaced `NOT VALID` + `VALIDATE`. (3) The override limit bounds come from the write schema. (4) The snapshot reads a missing switch as its registry default and a missing limit as `null`. (5) `assertKeptChannelAccounts` (`subscription-plan-change.util.ts`) reads a missing `channel_accounts_max` as unlimited — not in R1's checklist, forced by the optional limit; the function goes in R3. (6) `billing.plans.features` keeps `$type<PlanFeatures>` (the read shape) | (1) No release-1 seed, stored row or test plan carries `audit_log` (PL4), yet ~90 places use the seed constants as read features; every reader treats a missing switch as off, the default. (2) The migration lint (`add_check_without_not_valid`) asks for it on a deployed table; the new list is a superset, so validation passes. (3) Release 2 drops the limits from the read; the write shape keeps today's bounds. (4)–(5) The read type allows a row without them (PL3). (6) A stored row may lack the limits in release 2; the write shape is enforced by the seed's parse and `chk_plans_features` | D12, D18, D19, D26, D35; routes-final PL1–PL4, EN2–EN4 | (filled after the commit) | — |

### Verification

| Row | Commands | Result |
| --- | --- | --- |
| R1 | `pnpm typecheck`; `pnpm db:migrate:lint`; `pnpm tsdoc:check`; `pnpm validate`; `pnpm test:select --run` (selection: **all** — `src/tests/factories/plan.factory.ts` is on the escalation list, T-2) | all green except one e2e on the first run: fast lane 961 / 961 files (8,743 tests, 3 skipped), db-bound 215 / 216 files — `src/tests/e2e/plan-move-down.e2e.test.ts` expected Free to end a past-comments read (Free has `past_comments` since PL1); its catalog Free re-aimed with the switch off (PLC2 names the file) and rerun green (3 / 3, T-6). Acceptance traced: AC-1, AC-3 (migration + seed + `plan-catalog-migration.unit.test.ts`), AC-2 (refusals unchanged for the three Creator-only switches — `channel-account-feature-check.service.unit.test.ts`), AC-4 (the migration emits nothing), AC-7 (`entitlement-override.integration.test.ts` › audit_log override; `entitlement.serializer.unit.test.ts` › `audit_log` off, source `default`), AC-8 (the read tolerates both shapes — `plan-features.unit.test.ts`, `entitlement-override.util.unit.test.ts` › retired key skipped) |

## Edits in Developer A's folders (D10)

| Row | File | Edit | Why |
| --- | --- | --- | --- |
| R1 | `src/domains/app/sub-domains/channel-account/__tests__/unit/channel-account-feature-check.service.unit.test.ts` | the Free list became `offForFree` (`email_ask`, `phone_ask`, `reply_like_person`), its title renamed | Free gained four switches (PL1, K2) |
| R1 | `src/domains/app/sub-domains/automation/automation-backfill/__tests__/integration/automation-backfill.integration.test.ts` | the `plan_lacks_feature` case uses a test plan with `past_comments` off instead of Free | Free has past comments now (PL1) |
| R1 | `src/domains/app/sub-domains/instagram-account/instagram-account-settings/__tests__/integration/instagram-account-settings.integration.test.ts` | the extra-delay refusal uses a test plan with `extra_delay` off instead of Free; title renamed | Free has the extra delay now (PL1) |

## Revisions to upcoming rows

None yet.

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
