# Pending and deferred — change-flowdm-no-limits-2026-12-08-rmdc

Written at Close, 2026-12-09. This is release 1 of 2 (D12). It lists everything the iteration leaves open:

- the release-2 follow-up;
- the deploy steps, before and after the release-1 rollout;
- the owner's steps;
- review and build findings reported but not fixed;
- sibling work in meepzo-fe.

The rows and their decisions are in [`../AS-BUILT.md`](../AS-BUILT.md) and [`decisions.md`](decisions.md). What each acceptance item rests on is in [`acceptance.md`](acceptance.md).

Gates on the closing tree's code: `pnpm ci:local --selected` (everything selected), `pnpm test:rls-role` and `pnpm sonar:scan`.

## 1. Release 2 — a small follow-up iteration, opened at least 7 days after release 1 is live (D12)

| # | Remove or change | Where today | Decision |
| --- | --- | --- | --- |
| RL2-1 | Strip `message_month_limit` and `channel_accounts_max` from stored plan rows, narrow `chk_plans_features`, drop the keys from the plan write schema and the seed | `plan.schema.ts`, `plan.types.ts`, `plan.reference.seed.ts`, `plan.constants.ts` (`PLAN_CHANNEL_ACCOUNTS_MAX_LIMIT`) | D12 |
| RL2-2 | Drop the two retired keys from the stored override keys (`ENTITLEMENT_OVERRIDE_STORED_KEYS`, `ENTITLEMENT_OVERRIDE_RETIRED_KEYS`) and narrow the override check | `entitlement.constants.ts`, the override check in migration `20261208175603` | D12, D31 |
| RL2-3 | Drop the seats columns (`billing.plans.included_seats`, `billing.subscriptions.seats`) | `plan.schema.ts`, `subscription.schema.ts` | D12, D15 |
| RL2-4 | Drop `billing.trial_accounts`, its function and the two trial indexes (incl. `idx_subscriptions_org_trialled`, no reader today); remove the trial port and `trial-account.*`, `TRIAL_NOTICE_DAYS`, the trial end handling, `trial_ends_at` and `is_trial` in answers | billing subscription, the app's trial port | D17 |
| RL2-5 | The `TRIALING` default and the wider override values | subscription schema, override check | D31 |
| RL2-6 | The month wake (`repair-month-wake`) and the `plan_downgrade` reason in `repair-plan-stops`, once AC-37's counts are 0 | `instagram-sending-repair.processor.ts` | D27, D34 |
| RL2-7 | The month-notice check job kept as a no-op | `instagram-webhook.worker.ts` (Developer A folder, D10) | D34 |
| RL2-8 | The ignored request fields: `is_trial` (create) and `keep_channel_account_ids` (change-plan); the accepted `direct_message_limit` in a notification-preference update | `subscription.dto.ts`, `user-notification-preferences` | D13, D32 |
| RL2-9 | Turn `audit_log` on for Studio and enforce the audit-log gate (AC-9) | plan catalog migration, audit-log list route | D16, D26 |
| RL2-10 | Re-run the AC-43 search: only history may name the two keys or `seat_limit` | — | AC-43 |
| RL2-11 | Before RL2-6 drops the release sweeps, clear `plan_downgrade` and `plan_limit` on revoked accounts too. Both sweeps skip a revoked account, and a reconnect keeps its plan stop (`upsertConnected`), so it comes back held; today the next sweep lifts it within 15 minutes, without the sweep it would stay held (Close verifier) | `channel-account.repository.ts` (`upsertConnected`, the sweeps' `connection_status <> 'revoked'`) — Developer A folder | D10, D27 |
| RL2-12 | Remove `listActiveChannelAccounts`: no caller is left (Close verifier, nit) | `channel-account.service.ts` — Developer A folder | D10 |

## 2. Deploy steps (release 1)

Before the rollout:

1. **Override check (AC-6, owner).** In production, list every live per-organization override on `multiple_public_reply_lines`, `message_versions`, `past_comments` and `extra_delay`. Decide keep or remove for each, and record the list and the outcome in `AS-BUILT.md`:

   ```sql
   SELECT o.public_id AS organization, e.key, e.value, e.expires_at, e.reason
   FROM billing.organization_entitlement_overrides e
   JOIN tenancy.organizations o ON o.id = e.organization_id
   WHERE e.deleted_at IS NULL
     AND (e.expires_at IS NULL OR e.expires_at > now())
     AND e.key IN ('multiple_public_reply_lines', 'message_versions', 'past_comments', 'extra_delay');
   ```

   (Run it as the operator role: the table is under FORCE RLS.)
2. **No `audit_log` override during the rollout or before a rollback** (pre-merge review, SQL design, minor). The previous release reads overrides strictly and throws on the unknown key `audit_log`, which fails every plan read of that organization. So:
   - set no `audit_log` override until no instance of the previous release serves;
   - before any rollback to the previous release, soft-delete every live `audit_log` override.

   Release 1 accepts the key on purpose: AC-7 and routes-final § 2 make the switch overridable.
3. **Migrations**, run by the deploy's one `prepareDatabase` before the rollout (data only, forward):
   - `20261208175602_billing_free_plan_reply_lines_versions_comments_delay.sql` — the four switches on for Free and the retired plans.
   - `20261208175603_billing_entitlement_overrides_audit_log_retired_limits.sql` — the override check widened to the 14 stored keys, and overrides on the two limit keys soft-deleted.

After the rollout:

4. **Held accounts (AC-35 – AC-37).** The 15-minute `repair-plan-stops` run lifts `plan_downgrade` holds and the month wake lifts `plan_limit` stops. Once a run has passed, both counts must be `0`:

   ```sql
   SELECT count(*) FROM app.channel_accounts
   WHERE plan_stop_reason IN ('plan_limit','plan_downgrade') AND connection_status <> 'revoked';
   SELECT count(*) FROM app.instagram_send_stops
   WHERE ended_at IS NULL AND reason IN ('plan_limit','plan_downgrade');
   ```

   If either stays above 0, scope it the way the sweep does (AC-37). The second count can also stay above 0 for an account that a read-only organization moved from `plan_downgrade` or `plan_limit` to `plan_ended`: its old stop row stays open (§ 4). Count those apart:

   ```sql
   SELECT count(*) FROM app.instagram_send_stops s
   JOIN app.channel_accounts a ON a.id = s.channel_account_id
   WHERE s.ended_at IS NULL AND s.reason IN ('plan_limit','plan_downgrade')
     AND a.plan_stop_reason = 'plan_ended';
   ```
5. **Stripe quantity reset (AC-38, AC-39, owner's word only — WC-13, SB11).** Run it straight after the deploy (D39): until it runs, a subscription created before release 1 that moves up is prorated at its old quantity × the new price. Run the one-off per its runbook:
   - test mode first, then production;
   - a dry run first;
   - `--apply` only on the owner's word.

   A subscription still `incomplete` may be refused by Stripe (unverified): rerun once it is active or has expired (runbook step 4).

   Give Finance the report (old and new quantity per line). Credit for customers billed for extra seats is Finance's decision (D15). Record the dry run and the run in `AS-BUILT.md`.
6. **Trials (AC-34).** No new trial starts. Up to 7 days after the deploy, confirm that the last running trial ended as before, and that no trial record or notice appears after it.

## 3. Owner items

| Item | Why open |
| --- | --- |
| Reviewed cells of `AS-BUILT.md` R1–R8, Status `done`, the freeze and the one push | rows ran without a stop (D36); they wait for the user's approval (D41) |
| AMBER decisions made during the build and Close (D37, D42) | D37 is the user's go on parallel rows; D42 fixed the SonarQube gate's three issues, one a refactor in a Developer A folder; D38 is confirmed (D40) |
| `stripe.live.contract.test.ts` | needs a Stripe sandbox key; not run in this session |

## 4. Review and build findings reported, not fixed

| Finding | Where | Why left |
| --- | --- | --- |
| Stale "limit" comments in Developer A's folders: `entitlement.factory.ts:62` ("Free's limits"), `channel-account.service.ts:1264` (the trial's and kept accounts), `instagram-broadcast-lane.service.db.unit.test.ts:51`, `message-month-count.month-edge.db.unit.test.ts:18` ("Free's month limit"), `automation-run.constants.ts:248,277` and `automation-run.overview.md:73` (history wording) | `src/domains/app/…` | D10 allows only the route-review edits there; Developer A works independently, nothing is sent |
| The OpenAPI subscription `status` enum lacks `INCOMPLETE`, `UNPAID` and `INCOMPLETE_EXPIRED`, though `route-examples.json` shows `INCOMPLETE` | `tooling/openapi/response-map/schemas/billing.ts:78` | there before this change; outside its scope |
| The full-tree dependency audit lists dev-only `tar`, `ws` and `glob` advisories | `pnpm deps:audit` (report-only by policy) | there before this change; the production audit is clean (D38) |
| Pre-merge review, minor (RLS reviewer): the reset also sets a Stripe subscription with no local `billing.subscriptions` row (`organization=unknown`) — in a test-mode account other machines share, or a production subscription the app lost track of | `src/scripts/ops/stripe-subscription-quantity-reset.ts:172` | the runbook's dry-run step now says to identify every `organization=unknown` line before `--apply`. Skipping them in code would leave a real customer the app lost track of billed for seats |
| Pre-merge review, nit (SQL design): `plans.features` is typed with the read schema's input, so a Drizzle insert could omit the two limit keys that `chk_plans_features` still requires | `src/domains/billing/sub-domains/plan/plan.schema.ts:37` | no writer does today (the seed and the test factory parse with the write schema first); a new plan writer takes `PlanFeaturesWrite` |
| Pre-existing (production-hardening reviewer): both schedule rewrites drop phase-level discounts and metadata | `src/infrastructure/payment/stripe.client.ts` | the app has no coupon flow |
| Close verifier, minor: an immediate move up keeps Stripe's billed quantity, so a subscription created before release 1 that moves up before the reset is prorated at its old quantity × the new price | `stripe-payment-provider.ts` (`updateSubscriptionPrice`) → `stripe.client.ts` (`updateStripeSubscription`) | D39: the reset runs straight after the deploy; Finance decides any credit (D15) |
| Close verifier, minor: an account that a read-only organization moves from `plan_downgrade` or `plan_limit` to `plan_ended` keeps its old stop row open, so AC-37's second count may stay above 0 | `channel-account.service.ts` (`applyOrganizationPlanStops`) — Developer A folder | D10; the count is scoped in § 2 step 4 |
| Close verifier, minor: the reset also takes an `incomplete` subscription, which Stripe may refuse to update (unverified) | `src/scripts/ops/stripe-subscription-quantity-reset.ts` | runbook step 4: a failure is rerun once the subscription is active or has expired |
| Close verifier, nit: a new account picked in a read-only organization gets no `plan_ended` stop and can send until the next 15-minute run. It existed before; it is wider now the count is gone, and matters only with `LAPSED_PLAN_READ_ONLY_ENABLED` on | `channel-connection.service.ts` (`commitPick`) — Developer A folder | D10; set the organization's stop at the pick in a later change, or accept it |
| Close verifier, nits: the TSDoc of `PRO_PLAN_FEATURE_KEYS` still says the PRO switches are off on Free (four are now on for every plan); two open-reason texts say "no new plan room"; the first reset contract fixture has no `current_phase` (the two new tests carry it) | `plan.constants.ts:2`, `entitlement.constants.ts:190,215`, `stripe.contract.test.ts` | wording only; reported, not fixed at Close |
| Close, test tooling: on a full selection, one lane whose green stamp no longer holds reruns every lane — the records-only commit `5bafc70` reran about 94 minutes of database tests whose stamp still held | `tooling/vitest/select-tests.ts:120` (`LANES.every(...)` then `pnpm test`) | gate tooling outside this change; recorded in `plans/test-report.md` § 7 and the test-selection log row |
| Pre-existing: the be-dependency-security skill says CI fails on any audit severity, but PR CI runs the full-tree audit as advisory (`continue-on-error`) | `agent-os/skills/be-dependency-security/SKILL.md:15`, `.github/workflows/pr-ci.yml:680` | a skill-vs-CI wording drift outside this change |

## 5. Sibling work (meepzo-fe)

- The frontend drops its limit UI: month usage limit and state, the account picker and the "activate" action (route 11 is gone), seat counters, trial offers, `plan_room` / `is_in_plan`. It builds the plan feature text from `features` (D8). The field and route changes are in [`frontend-route-map.md`](frontend-route-map.md).
- meepzo-fe may carry the same `dompurify` advisory as D38. Check its production audit.
