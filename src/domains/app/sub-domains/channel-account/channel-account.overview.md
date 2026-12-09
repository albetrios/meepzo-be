`src/domains/app/sub-domains/channel-account/`

# Channel account

Parent: [App](../../app.overview.md)

## Purpose

The common part of every connected inbox, whatever its channel — an Instagram professional account now, a Facebook
Page later (routes-final § 1B of `iterations/feat-instagram-dm-sending-2026-11-23-oxak/`, CA1–CA11). ROUTE row R5 built
the table `app.channel_accounts` (public id prefix `cha`, P22), routes 6–10, the capability list and the one feature
check, and the channel connection's account port over it. Route 11 (`…/activate`) and `is_in_plan` are gone: no plan
caps the accounts (change-flowdm-no-limits CA4, CA5). The Instagram-only part (user id, profile, settings, posts)
is `app.instagram_accounts`, a 1:1 extension through its `channel_account_id` (sub-domain 2, reshaped at R6 — its `instagram` object, 2.A.6, is serialized there).

## Routes (under `/api/v1/app`)

| # | Method | Path | Gate | Idem |
| --- | --- | --- | --- | --- |
| 6 | GET | `/social/channel-accounts` | `channel-account:read` | — |
| 7 | GET | `/social/channel-accounts/{channel_account_id}` | `channel-account:read` | — |
| 153 | GET | `/social/channel-accounts/{channel_account_id}/capabilities` — every feature through the one check, and the stored blockers (feat-meta-connect-flow) | `channel-account:read` | — |
| 8 | DELETE | `/social/channel-accounts/{channel_account_id}` | `channel-account:manage` | — |
| 9 | POST | `/social/channel-accounts/{channel_account_id}/pause` | `channel-account:manage` | — |
| 10 | POST | `/social/channel-accounts/{channel_account_id}/resume` | `channel-account:manage` | — |

Team organizations only: a write on a personal one is `422`, a read `404 team_organization_required`. Another
organization's or a revoked account is `404 channel_account_not_found`. Routes 7 and 8 replace the launch's singular
`GET` / `DELETE /social/instagram/account` (CA2).

## Layout

- `channel-account.schema.ts` — `app.channel_accounts`: the connection it came through, `provider_account_id` (the
  Instagram user id, one not-revoked row per provider account across organizations — CAQ1), the status
  (`connected` · `error` · `revoked`), the owner's pause, the team's suspend, the plan stop (`plan_stop_reason` +
  `plan_stopped_at`, P99) and the automation switch. FORCE RLS, the retention sweep arm in `USING`.
- `channel-account.repository.ts` — the SQL: the pick's upsert (a revoked row comes back), the reads, the reconnect's
  move, pause / resume, the plan stop, the account-limit lock it shares with the pick (MC7).
- `channel-account.service.ts` — routes 6–10; `markAccountBroken` and `markAccountsOfConnectionBroken` (CA4, MC11);
  `canChannelAccountUseFeature` / `listChannelAccountFeatureProblems` (CA11); and `ChannelConnectionAccountPort`
  (the connection's pick, reconnect, revoke and webhook steps). The lane steps of routes 8–10, of the plan change and
  of the break go through `ChannelAccountLanePort` (sub-domain 6's `InstagramSendLaneService`, R18) and the
  organization's stop through `ChannelAccountPlanStopPort` (`plan_ended`, R24, else none — neither the month's DM
  count nor the account count stops an account, change-flowdm-no-limits CA1, CA3);
  `countActiveAccounts` and `findLiveInstagramAccount` serve sub-domain 6's routes 64 and 63.
  `applyOrganizationPlanStops` (R52, WC-37, WC-38) puts every account's plan stop in line with the plan under the
  account-limit lock (it keeps the pass and a pick apart): every live account takes the organization's own stop — no
  pick of who stays, so an account still held by `plan_downgrade` or `plan_limit` from before the deploy is released
  (change-flowdm-no-limits CA3, D14). The repository's `listOrganizationsHoldingPlanStop` (retention handle,
  `createRetentionChannelAccountRepository`) is the repair duties' cross-organization read.
- `channel-account-entitlement.util.ts` — the app's one plan dependency (`ChannelAccountEntitlementService`, the
  entitlement module's `resolve`) and `readEntitlementSnapshot` (change-plan-gates AP1).
- `channel-account-capabilities.constants.ts` — `CHANNEL_CAPABILITIES` (per channel: ways to start, steps, message
  kinds, features), `CHANNEL_FEATURES` (each feature's permission, plan switch and Meta test — the plan switches are
  exactly billing's `PLAN_FEATURE_KEYS`, a unit test pins it). `APP_UNTESTED_META_FEATURES` lives in sub-domain 6's
  sending settings file (`../instagram-sending/instagram-sending.constants.ts`, P4).
- `channel-account.{controller,routes,dto,validator,serializer,constants,types}.ts`, `channel-account-error.util.ts` —
  the route layer, the audit entries (`app.channel_account.disconnect` / `.pause` / `.resume`, with the old and new
  value) and the reasons (`channel_account_not_found`, the feature check's four with the statuses of P61).
- `seed/` — one connected Instagram channel account per demo team organization, before its Instagram extension.

## Rules

- **The status of record is here** (CA4): since ROUTE row R6 `app.instagram_accounts` holds no status, public id or
  connection column; the Instagram extension is written only through `InstagramAccountExtensionService` (2.A.10) — this
  service never writes its table, and the guarded break and the revokes move `app.channel_accounts` alone.
- **No Meta call inside a database context** (1B.10): route 8 reads, closes, unsubscribes (best effort), then writes;
  the connection's token goes only with its last not-revoked account (CA8).
- **No account cap** (change-flowdm-no-limits CA3–CA6): nothing writes `plan_downgrade` or `plan_limit` any more;
  both stay allowed stored values and route 153 blockers (fix `none` — a stop that ends by itself) until release 2.
- **The feature check reads Postgres and constants only** — the channel, the account's own `scopes` else the
  connection's, the plan's switch (`can()` over the entitlement module's snapshot — the caller's, else one resolve;
  change-plan-gates AP2) and the untested list, in that order of refusal. Its plan refusal is the module's
  `buildPlanRefusal`; the three channel reasons stay here.
- **A Meta permission refusal is recorded on the account** (change-instagram-ux-polish IS1):
  `recordFeaturePermissionRefused` removes the feature's permission from the account's own list (the connection's,
  while it has none) and stamps `scopes_read_at` — one guarded update, a repeat changes nothing; the insights snapshot
  calls it. Both reconnect writes (`upsertConnected`, `attachToConnection`) clear `scopes` and `scopes_read_at`, so
  the new login's permissions stand (IS3).
- **Every plan read goes through the entitlement module** (change-plan-gates AP1, K3):
  `readEntitlementSnapshot` takes the caller's snapshot, else resolves once — one plan read per request or job; the
  plan stops and the plan change read the same snapshot.
