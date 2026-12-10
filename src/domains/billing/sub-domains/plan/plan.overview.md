`src/domains/billing/sub-domains/plan/`

# Plan

Parent: [billing](../../billing.overview.md)

## Purpose

Plan catalog: the set of subscription plans offered to organizations, with price, typed features (one switch per feature), and the Stripe `price_id` each plan maps to. The catalog is read-mostly (cached at the edge) and rarely changes; writes are admin-only.

## Key invariants

- **The Flowdm plans** (migration `20261124060244_billing_flowdm_plans.sql`, the reference seed `DEFAULT_PLANS` in step): Free ($0), Creator and Studio (placeholder prices until go-live, P37) are active; Starter, Growth and Pro are switched off and carry **Free's** features, so an organization still on one is held to Free until it picks Creator or Studio (P80). Members are unlimited on every plan: nothing reads or writes `included_seats` (change-flowdm-no-limits PL5 — the column and its check go in release 2), and the reference seed no longer takes it.
- **Free's switches** (migrations `20261126150200_billing_free_plan_segments_broadcasts.sql`, change-plan-gates P13, P27, and `20261208175602_billing_free_plan_reply_lines_versions_comments_delay.sql`, change-flowdm-no-limits PL1): Free — and the three switched-off rows that carry its features — has `broadcasts`, `segments`, `multiple_public_reply_lines`, `message_versions`, `past_comments` and `extra_delay` on; only `email_ask`, `phone_ask` and `reply_like_person` stay behind Creator. The seed's `FREE_PLAN_FEATURES` says the same, and `plan-catalog-migration.unit.test.ts` pins the seed to what the migrations write.
- **Typed features — one switch per feature** (`planFeaturesSchema` in `plan.types.ts`, P83): `has_priority_support` and `feature_switches` — one boolean per key of `PLAN_SWITCH_KEYS` (`plan.constants.ts`: the channel features of `PLAN_FEATURE_KEYS`, the PRO ones in `PRO_PLAN_FEATURE_KEYS`, then the core switch `audit_log` of `PLAN_CORE_FEATURE_KEYS`, off on every plan in release 1 — change-flowdm-no-limits PL4) — no limit. The two old limits `message_month_limit` and `channel_accounts_max` are accepted in a stored row but no longer required (PL3: release 2 strips them from the stored rows), and dropped from the parsed features, so no answer or reader sees them (PLC3: sending has no month limit; PLC4: an organization connects any number of accounts). Strict at both levels: an unknown key is refused when a row is written (`chk_plans_features` in the database, the write shape `planFeaturesWriteSchema` in the seed, which still requires both limits) and when it is read (`parsePlanRow` on every repository read). A switch the row lacks is the one filled value: `parsePlanFeaturesWithDefaults` (`plan-features.util.ts`, change-plan-gates P19) fills it with `PLAN_FEATURE_SWITCH_DEFAULT` (off) first and names it in `defaultedKeys` — the plan read here and the plan-access read in `subscription.repository.ts` both use it, and the entitlement registry takes its switch default from the same constant. A new or changed plan is a new or changed row; a new feature key is a new billing migration writing its switch into every row.
- **The plan object** answers `price_yearly_per_month` (`price_yearly` ÷ 12, two decimals) and the typed `features`; there is no `limits` field (no plan has a limit). The list is cheapest first.
- **Dual Stripe price ids**: a plan carries `stripe_price_monthly_id` and `stripe_price_yearly_id` (varchar, nullable) — one plan maps to a monthly **and** a yearly Stripe price. A cycle with no price id is not Stripe-billable (e.g. a free plan, or a plan offered on only one cycle); changing a Stripe-backed subscription to such a plan is rejected (`422`, see `billing.overview.md`).
- **Public read endpoint cached by HTTP**: `Cache-Control: max-age=300, stale-while-revalidate=60` aligned with `CATALOG_CACHE_*` constants.
- **And memoized in process for 60 s** (`plan-catalog-memo.ts`), strictly fresher than the five minutes that header already permits a browser or CDN. A memo rather than a Redis cache because the catalog is global — `plans_rls_deny_all` gives it no tenant column and no per-caller filtering — and cannot change while the process runs: every writer is a migration or a CLI seed (`pnpm db:seed` for the catalog, `pnpm db:seed:stripe-catalog` for its Stripe sandbox prices). **Only `PlanService.list()` is memoized.** Every plan read that makes a decision — subscription create and change-plan, the Stripe price lookup — goes through a different repository method and still reads Postgres.
- **Hard delete forbidden**: plans soft-delete only (subscriptions reference them by FK).
- **Identified by `public_id`** (Paddle-style prefixed id), not a slug — the `plans` table has no slug column.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: admin creates plan
  draft --> published: admin publishes (visible to API)
  published --> deprecated: admin marks deprecated (no new subscriptions)
  deprecated --> tombstoned: soft delete
  tombstoned --> [*]: retention purges after window
```

## External integrations

- **Stripe** — every published plan must have a corresponding Stripe price. The admin write path validates the price exists.

## Failure modes

- **Stripe `price_id` doesn't exist** → 400 on plan create/update.
- **Plan referenced by an active subscription** → 409 on delete; admin must migrate subscribers first.

## Policy constants

- `CATALOG_CACHE_MAX_AGE_SECONDS = 300`
- `CATALOG_CACHE_STALE_WHILE_REVALIDATE_SECONDS = 60`
