`src/domains/app/sub-domains/channel-connection/`

# Channel connection

Parent: [App](../../app.overview.md)

## Purpose

One provider login of an organization for one business — for Meta, Unified Login: one connection per business
portfolio for Instagram, Facebook and ads (routes-final § 1 of `iterations/feat-instagram-dm-sending-2026-11-23-oxak/`,
MC1–MC19). It lands in rows: ROUTE row R2 built the Meta adapter, the one-use login state and Meta's usage kept per
connection; ROUTE row R3 added the tables `app.channel_connections`, `app.channel_connection_tokens` and
`app.channel_connection_usages`, routes 1–5, 40 and 42 (start, callback, reconnect, pick, list, one, disconnect
business) and the token path; ROUTE row R4 the ad picker (routes 41 and 15) and the connection's break on Meta's 190
(MC11); ROUTE row R9 moved Meta's two callbacks here (routes 16–17, P46) with the account-then-business match (P56).
ROUTE row R51 added the connection's daily token check (MC10, WC-34): `queues/channel-connection-token-check.*`
and `workers/channel-connection-token-check.*` — an hourly sweep hands one check per connection due 24 hours after its
last check to the `channel-connection-token-check` queue; the check reads `/me/assigned_instagram_accounts` (every
page, at most 10 — P353), breaks the connection on Meta's code 190 only (MC11), breaks an account missing from a list
read in full alone (`account_not_shared`), breaks an account whose profile Meta refuses with a permission code alone
(`wrong_permission` — code 10: not Business or Creator any more, P354), re-reads the granted permissions into `scopes`
when the list itself is refused for a permission (the feature check then answers `permission_not_granted`) and, in the
same unit, narrows every account's own non-null list of the connection to them (change-instagram-ux-polish U-D27),
refreshes
each connected account's profile and `display_name` (P17), re-encrypts a token still on an old key (S26) and stamps
`last_checked_at` — `last_check_error` `token_expires_soon (expires_at …)` for a dated token within 7 days of its end
(P355); Meta down defers the check to a later sweep (never a paused queue, F3); our own failure — a token that does not
decrypt, a missing Meta app setting — fails the job instead: the queue's attempts, then its dead-letter queue and one
Sentry issue (fix-token-check-own-failure).

## Routes (under `/api/v1/app`)

| # | Method | Path | Gate | Idem |
| --- | --- | --- | --- | --- |
| 1 | POST | `/social/channel-connections/{provider}/start` | `channel-account:manage` | — |
| 2 | POST | `/social/channel-connections/{provider}/callback` | `channel-account:manage` | req |
| 40 | POST | `/social/channel-connections/{channel_connection_id}/reconnect` | `channel-account:manage` | — |
| 3 | POST | `/social/channel-connections/{channel_connection_id}/accounts` | `channel-account:manage` | req |
| 4 | GET | `/social/channel-connections` | `channel-account:read` | — |
| 42 | GET | `/social/channel-connections/{channel_connection_id}` | `channel-account:read` | — |
| 5 | DELETE | `/social/channel-connections/{channel_connection_id}` | `channel-account:manage` | — |
| 41 | GET | `/social/channel-connections/{channel_connection_id}/ad-accounts` | `channel-account:read` | — |
| 15 | GET | `/social/channel-connections/{channel_connection_id}/ads?ad_account_id=…` | `channel-account:read` | — |
| 151 | GET | `/social/channel-connections/{channel_connection_id}/shared-assets` | `channel-account:read` | — |
| 152 | GET | `/social/channel-connections/{provider}/connect-options` | `channel-account:read` | — |
| 16 | POST | `/social/channel-connections/{provider}/deauthorize` | PUBLIC (Meta's `signed_request`) | — |
| 17 | POST | `/social/channel-connections/{provider}/data-deletion` | PUBLIC (Meta's `signed_request`) | — |

feat-instagram-collabs-and-media (routes-final § 2): routes 4 and 42 answer `has_collaborators_access` (the stored
`scopes` hold the optional `pages_read_engagement`, `META_PAGES_ENGAGEMENT_PERMISSION` — never required, never
reported missing); route 15 caches its whole answer for 60 s after `readAdAccess` (`channel-connection-ads.cache.ts`);
`channel-connection-list-cache-generation.cache.ts` holds one generation per connection, bumped after commit in
`finishLogin`, `pickAccounts`, `markConnectionBroken` and `disconnectConnection`, and baked into every cached
picker and ad page of the connection.

`{provider}` and `{channel_connection_id}` share the segment after `channel-connections/`; the next segment tells them
apart (MCC10). Team organizations only: a write on a personal one is `422`, a read `404 team_organization_required`.

## Layout

- `channel-connection.schema.ts`, `channel-connection-token.schema.ts`, `channel-connection-usage.schema.ts` — the
  three tables (public id prefix `chc`, P22): one connection per organization, provider and business (a revoked one
  reused), with the token's Meta system user (`provider_user_id`, internal, fix-meta-unified-login F3); its token, ciphertext only (`system_user` for Meta, never ending; `oauth_user` with an encrypted refresh
  token for a later provider, MC18); Meta's usage per connection, asset and type (S13, P107). FORCE RLS; the
  connection has the retention sweep arm in `USING`, the token and the usage the organization arm only (MC9).
- `channel-connection.repository.ts` / `channel-connection-token.repository.ts` /
  `channel-connection-usage.repository.ts` — the SQL; only the token repository reads the token table, and only the
  token service and the worker paths use it (`channel-connection-token-isolation.policy.unit.test.ts`).
- `channel-connection-token.service.ts` — store, read and, with the connection, revoke the token (CA8: the account
  service revokes a connection with its last account).
- `channel-connection.service.ts` — the routes' service. The accounts are reached through
  `ChannelConnectionAccountPort` (`channel-connection.types.ts`) — implemented by the channel account service over
  `app.channel_accounts` and its Instagram extension since ROUTE row R5 (P111, P116); the lane steps through
  `ChannelConnectionLanePort` (sub-domain 6's lane service, wired at R18) and a trial pick through
  `ChannelConnectionTrialPort` (R24, not wired yet).
- `channel-connection.{controller,routes,dto,validator,serializer,constants,types}.ts`,
  `channel-connection-error.util.ts` — the route layer and its reasons (`provider_code_invalid`,
  `provider_permissions_missing`, `channel_connection_business_mismatch`,
  `channel_connection_not_connected`, `channel_connection_not_found`, `ad_account_not_found`).
- `channel-connection-meta-callback.{routes,controller,service,dto,serializer,constants,types}.ts`,
  `channel-connection-meta-callback-ingress.plugin.ts`, `channel-connection-meta-callback-confirmation-code.util.ts` —
  Meta's deauthorize (16) and data deletion (17), PUBLIC (MC14–MC16; moved from the launch's
  `instagram-account-meta-callback/`): their own encapsulated plugin with the only body parser
  (`application/x-www-form-urlencoded`, 16 KB, one `signed_request` field) and a `preValidation` hook verifying it with
  `META_APP_SECRET` (`400 instagram_signed_request_invalid`, `503 instagram_not_configured`). The service tries the id
  as an account id — `app.resolve_organization_public_ids_for_provider_account` — then, when none, as a business id —
  `app.resolve_organization_public_ids_for_provider_business` (P56); per organization, in its `VERIFIED` scope (ledgered
  in `verified-scope-usage.policy.unit.test.ts`), `InstagramAccountErasureService.eraseForMeta` disconnects every
  account reached as route 8 does (CA8: the connection's token goes with its last account), and on 17 erases the
  profiles and stored posts; a business connection left with no account is revoked with its token. An account or
  connection connected after Meta's `issued_at` is left alone (D53). Always `200` once verified; route 17 answers Meta's
  `{ url, confirmation_code }` outside the envelope (the code an HMAC of the signed request — the same request, the same
  code). An unmatched id is logged at error level (`app.channel_connection.meta_callback.unmatched`) and goes to
  `ChannelConnectionMetaCallbackTeamAlertPort` — the team email to `GLOBAL_ADMIN_EMAILS`
  (`channelConnectionMetaCallbackTeamAlert`, notify's `sendTeamAlertEmail`, once per id — R53). Audit
  `app.channel_connection.deauthorize` / `.data_deletion` (WARNING, anonymous, `source = 'meta'`, `match`).
  **Verify before revoke** (fix-dm-engine-hardening R20, CC1–CC4, behind `META_CALLBACK_VERIFY_ENABLED`): the callbacks
  revoke nothing. The id is matched as the person who made a connection first (`provider_user_id`, the `/me` `id` the
  connect flow stores — `app.resolve_organization_public_ids_for_provider_user`), then as above; each matched
  connection gets one `pending` row in `app.channel_connection_checks` (`channel-connection-check.{schema,repository,
  constants}.ts`, FORCE RLS, one pending check per connection); an unmatched id alerts the team and queues a
  `scheduled` check of every connected Meta connection (`…_with_live_provider_connections`). Route 17 also erases that
  person's id (`provider_user_id`) everywhere — contacts are never touched. The audit gains `queued_check_count` and
  `erased_person_connection_count`. The paced duty `work-channel-connection-checks` (every minute on the token-check
  queue, `runChannelConnectionCallbackChecks`, at most 60 a minute — 10 from 80 % of Meta's app-wide usage, none from
  95 %) asks Meta's `debug_token` (`debugMetaToken`): valid → `token_verified_at`, and for a callback's own check the
  owner's "connection still active" notice; invalid → `revokeConfirmedInvalidConnection` (accounts, lanes, token — and
  for `data_deletion` the profiles and posts), the owner's "removed" notice — only while the connection still holds
  the token Meta judged, else (a reconnect meanwhile) nothing is revoked and the check stays due for the next minute,
  not counted as a try (fix-check-reconnect-race). It reads only due checks, earliest
  `next_attempt_at` first; Meta busy or down (`classifyChannelConnectionCallbackCheckFailure`: throttled, a 5xx, a
  timeout, an open circuit) → one more try (`attempt_count`), the next one 1, 2, 4 … 60 min later
  (`channelConnectionCallbackCheckRetryDelayMs`), `failed` at `CHANNEL_CONNECTION_CALLBACK_CHECK_MAX_ATTEMPTS` (8);
  any other failure (a token that cannot be decrypted, a malformed answer, a refusal) → `failed` at once; a failed
  database step counts as a try; a throttled answer or an open circuit ends the minute's round, leaving the rest due
  (fix-callback-check-head-of-line B-02). A decided
  check is deleted 90 days after it was asked for by the hourly app clean-up (`deleteDecidedRequestedBefore`,
  `CHANNEL_CONNECTION_CHECK_KEEP_DAYS`, whatever the flags — WC-23, R16); a `pending` one stays.
- `queues/channel-connection-token-check.{queue,job.schema}.ts`, `workers/channel-connection-token-check.{worker,processor,constants}.ts`
  — the daily token check (MC10): the hourly sweep (`sweep-due-channel-connections`, `runGlobalRetentionWorkerJob`
  over `idx_channel_connections_check_due`) and one job per due connection (job id connection + UTC hour), payload
  `organizationPublicId`, `channelConnectionPublicId`; a plain retention-family worker gated on the Meta settings.
  Every write on Meta's answer — a connection or account break, the check's stamp, the callback duty's revoke — runs
  in one unit that locks the connection row (`ChannelConnectionRepository.lockById`, the row a login's upsert locks
  first) and re-reads the token: a reconnect since the check read it → nothing written, outcome `superseded`
  (fix-check-reconnect-race).
- `seed/` — one Meta connection with a fake encrypted token per demo team organization.
- `channel-connection-meta/` — the Meta provider adapter (no table, no route): the one Meta client, the login address
  and code exchange, the usage headers, the error map and the two signature checks
  ([channel-connection-meta.overview.md](channel-connection-meta/channel-connection-meta.overview.md)).
- `channel-connection-state.ts` — the one-use login state of routes 1 and 40 (minted) and route 2 (read and deleted):
  32 random bytes, base64url, 10 minutes in Redis (`app:channel-connect-state:<state>`, MC4, P26), through the
  one-use helper the OAuth sign-in shares (`src/infrastructure/cache/redis-one-use-value.util.ts`, MCC3). A missing,
  used, expired, another user's, organization's or provider's state → `400 channel_connect_state_invalid`.
- `channel-connection-usage.types.ts` — the usage ports: `ChannelConnectionUsageStore` (Postgres —
  `createChannelConnectionUsagePostgresStore` over `app.channel_connection_usages`, per connection, asset and type,
  S13) and `MetaAppUsageStore` (the app-level usage once, on `app.sending_states` — sub-domain 6's
  `SendingStateService`, wired at R18).
- `channel-connection-usage.service.ts` — `readConnectionUsage` (the pace before a Meta call: the strictest matching
  entry — slow at 80 %, wait at 95 % until Meta's time or 15 minutes) and `buildUsageRecorder` (what the Meta client
  calls with each answer's usage: the store write in its own unit, then the cache tombstone). With `BILLING_PERIOD_COUNTERS_ENABLED`
  (fix-dm-engine-hardening R6) the process's `ChannelConnectionUsageMeter` (`channel-connection-usage-meter.ts`)
  writes only on a crossed 80 / 95 % line or every 10 s, writes the cache through versioned by the reading's time
  (no tombstone), keeps the newest local reading for reads, and slows the top callers from 80 % app usage; the
  Meta client no longer awaits the usage write. Every answer's business figures also feed `meta_usage_percent_max` and
  `meta_usage_connections{band}` (`recordMetaUsageReading`, this process's memory only, no per-connection label —
  fix-instagram-pipeline-tuning T1, P-D5).
- `channel-connection-usage.cache.ts` — the Redis copy `app:meta_usage:<organization public id>:<connection public
  id>` (≤ 60 s, tombstoned after each write, fail open to Postgres — be-read-cache-guard, P5, P32).

## Rules

- **Postgres holds the usage, Redis copies it** (P32): the cache key is built from the verified organization scope
  and a connection read inside it, never from a request parameter.
- **Nothing calls Meta inside a database context** — read, close the unit of work, call Meta, write in a new one.
- **The pick passes the connection's usage recorder** to its Meta calls (MC19); the callback's reads run before the
  connection exists and keep none. Sub-domain 6 reads `readConnectionUsage` through `InstagramSendAccessService` (R20; the lanes from R42) — the account's and the business's entries (`assetIds`).
- **The pick connects any number of accounts under the organization lock** (MC7; change-flowdm-no-limits CC1): the
  pick takes `pg_advisory_xact_lock` on the organization (`RESOURCE_QUOTA_LOCK_NAMESPACE.CHANNEL_ACCOUNT_LIMIT` — the
  name stays in release 1), re-checks the connection and connects the picks in one commit; no count, no
  `409 plan_account_limit`, and no `plan_room` in any answer (CC2). The lock keeps a pick and the token check's
  unpicked clean-up (CN9) apart, so a connection the clean-up revoked is refused, never given an account.
- **The ad picker reads live, one ad account at a time** (MC13, P57): route 41 lists the ad accounts the login
  reaches (Meta's first 100), route 15 one ad account's ads (`ad_account_id` required, checked against route 41's list
  → `404 ad_account_not_found`; Meta's `limit` / `after` passed through) with the channel account each ad runs as;
  nothing is stored. Without `ads_read` both answer `data: []` and `meta.ad_access = 'missing'` — never an error.
- **Meta's 190 breaks the connection** (MC11): `ChannelConnectionService.markConnectionBroken` — one guarded
  `connected → error` on the connection (`last_check_error`, Meta's codes only) and, in the same commit, every
  `connected` account of it → `error` through the account port, one reconnect notice each. Routes 15 and 41 call it
  today; the daily token check (R51) and the senders (R20) call the same. Only code 190 breaks: a permission code on
  an ad read means the ad access is missing, and on the token check it touches only what that call read (P354).
- **The login keeps its configuration and its token's end** (P355, P356): routes 1 and 40 put `META_CONFIG_ID` into
  the one-use state and the callback stores that `config_id`, never a setting changed meanwhile; the exchange's
  `expires_in` becomes `channel_connection_tokens.expires_at` (empty when Meta names none — whether the token ends
  depends on the login configuration).
- **The Page login configuration** (P358): routes 1 and 40 take an optional `{ "with_page": true }` body — the login
  then carries `META_PAGE_CONFIG_ID` (a second configuration that also asks for the linked Facebook Page and
  `pages_show_list`, Meta's workaround for an account shared without its Page, which may get no `messages`
  webhooks), kept in the state and stored by the callback like any `config_id`. Unset →
  `400 instagram_page_login_not_configured` (`errors[].field` `with_page`). The token's expiry is the
  configuration's: choose "never expires" in the Meta dashboard (P359).
- **A reconnect moves accounts** (MC6): every not-revoked account of the organization the business still assigns is
  attached to the connection and goes `connected`; a connection a move left without accounts is revoked with its token.
