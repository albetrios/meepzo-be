`src/`

# System policy constants

Every value here is a deliberate business, UX, or security trade-off. Each entry records what the value is, why it was picked, what changes if you move it, and when it was last reviewed. **Changing one requires updating this file in the same commit and re-running PR review.**

The canonical exports live under [src/shared/constants/](src/shared/constants/) (`ttl.constants.ts`, `limits.constants.ts`, `security.constants.ts`, `pagination.constants.ts`, `billing.constants.ts`, `instagram.constants.ts`, `roles.constants.ts`, `query-limits.constants.ts`, `notification.constants.ts`, `project-identity.constants.ts`). When a new policy constant is added there, the `be-tsdoc-export-guard` skill cross-pings `be-system-narrative-maintainer` to add a row here.

## VERIFICATION_CODE_TTL_MINUTES

- **Value**: 15 minutes
- **Source**: [src/domains/auth/sub-domains/auth-method/verification-code.ts](src/domains/auth/sub-domains/auth-method/verification-code.ts) (domain-local constant, not under `shared/constants/`)
- **Rationale**: Balances security (limited replay window) and UX (a user must have time to switch from the login form → email client → read and type the code).
- **Consequences of change**:
  - Decreasing → tighter replay window; users on slow devices or pulling email through corporate spam filtering may miss the window and have to retry.
  - Increasing → larger token replay window; review with security if pushing past 30 minutes.
- **Last reviewed**: 2026-05-28

## EMAIL_CONFIRM_LINK_HOURS

- **Value**: 24 hours
- **Source**: [src/domains/auth/sub-domains/auth-method/auth-method.constants.ts](src/domains/auth/sub-domains/auth-method/auth-method.constants.ts) (domain-local constant, not under `shared/constants/`)
- **Rationale**: The confirm-your-email link (`POST /users/me/email-confirmation`, feat-instagram-dm-sending UN6) is clicked from an inbox, often later than a sign-in code is typed; the token is 32 random bytes stored as its SHA-256, one live per person, one use. A new link may be asked 60 seconds after the last (`VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS`, reused).
- **Consequences of change**:
  - Decreasing → more "link no longer valid" answers (`400 email_confirm_token_invalid`) for people who open the email the next day.
  - Increasing → a longer window for a forwarded or leaked email to confirm an address it does not own.
- **Last reviewed**: 2026-11-24

## ACCESS_TOKEN_EXPIRY_SECONDS

- **Value**: 900 seconds (15 minutes)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Short JWT access-token lifetime is the primary mitigation for stolen tokens. Refresh happens via the session cookie (Origin-checked, see [`docs/reference/security/csrf-and-session-cookies.md`](docs/reference/security/csrf-and-session-cookies.md)). 15 minutes is the industry-standard balance of revocation latency vs network chatter.
- **Consequences of change**:
  - Decreasing → more refresh requests under load; each one hits Postgres + Redis.
  - Increasing → longer window where a leaked token remains usable; requires reviewing the session-revocation propagation strategy.
- **Last reviewed**: 2026-05-28

## SESSION_TOKEN_CACHE_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Positive cache for valid session-token lookups in Redis. 60 s is the upper bound on how long a revoked session may keep working — the auth middleware always re-validates against Postgres after the cache expires.
- **Consequences of change**:
  - Decreasing → higher Postgres load on every authenticated request.
  - Increasing → longer window where a revoked session keeps working; review with security.
- **Last reviewed**: 2026-05-28

## IDEMPOTENCY_RESPONSE_CACHE_TTL_SECONDS

- **Value**: 86 400 seconds (24 hours)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Stripe and most enterprise webhook senders allow up to 24 h replays of the same `Idempotency-Key`. We mirror that window so retries from any client get the original response back, not a new one.
- **Consequences of change**:
  - Decreasing → callers may get a fresh execution on long retries; review compatibility with Stripe.
  - Increasing → larger Redis footprint; bounded by `IDEMPOTENCY_CACHED_BODY_BYTES`.
- **Last reviewed**: 2026-05-28

## IDEMPOTENCY_PLACEHOLDER_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: TTL of the in-flight SETNX placeholder claimed by the first concurrent caller. 60 s is enough to cover the slowest legitimate request (Stripe API call + Postgres write) while bounding the wait for a second caller if the first crashes mid-flight.
- **Consequences of change**:
  - Decreasing → second concurrent caller may run a duplicate execution earlier on a crash.
  - Increasing → second caller waits longer on a crash.
- **Last reviewed**: 2026-05-28

## IDEMPOTENCY_CACHED_BODY_BYTES

- **Value**: 102 400 bytes (100 KiB)
- **Source**: [src/shared/constants/limits.constants.ts](src/shared/constants/limits.constants.ts)
- **Rationale**: Cap on the response body cached against an `X-Idempotency-Key`. Above this the response is not cached — the claim is released, so a retry with the same key runs the request again — and Redis never holds multi-MB payloads.
- **Consequences of change**:
  - Decreasing → more endpoints fall over the cap and lose idempotency replay.
  - Increasing → larger Redis footprint per stored entry.
- **Last reviewed**: 2026-05-28

## MFA_SESSION_TTL_SECONDS

- **Value**: 300 seconds (5 minutes)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: MFA challenge ticket lifetime in Redis between successful primary-credential verification and the second-factor submission. 5 minutes is enough to switch to an authenticator app or hardware key without forcing a fresh login.
- **Consequences of change**:
  - Decreasing → users with slow context-switching fail MFA more often.
  - Increasing → larger replay window for a half-completed login; review with security.
- **Last reviewed**: 2026-05-28

## TRUSTED_DEVICE_DAYS

- **Value**: 30 days
- **Source**: [src/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.constants.ts](src/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.constants.ts)
- **Rationale**: How long "trust this device" lets a browser skip the 2FA code at sign-in (feat-instagram-dm-sending AT17, D56). Counted from the tick; use never extends it. The `trusted_device` cookie lasts as long.
- **Consequences of change**:
  - Decreasing → people re-enter the 2FA code more often.
  - Increasing → a stolen browser profile skips the 2FA code longer; review with security.
- **Last reviewed**: 2026-11-24

## TRUSTED_DEVICES_MAX

- **Value**: 10 live trusted devices per person
- **Source**: [src/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.constants.ts](src/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.constants.ts)
- **Rationale**: Bounds the rows and the trusted surface per person (AT17); an 11th revokes the oldest under a per-user advisory lock. Also the `LIMIT` of `GET /auth/me/trusted-devices`, which is not paginated (change-sign-in TD2).
- **Consequences of change**:
  - Decreasing → people with many browsers lose trust on the oldest sooner.
  - Increasing → more live trusted cookies per account, and a longer unpaginated list.
- **Last reviewed**: 2026-12-09

## WEBAUTHN_CHALLENGE_TTL_SECONDS

- **Value**: 300 seconds (5 minutes; alias of `MFA_SESSION_TTL_SECONDS`)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: WebAuthn ceremony challenge lifetime in Redis. Same trade-offs as MFA challenges — kept identical so authenticator and platform flows feel uniform.
- **Consequences of change**: See `MFA_SESSION_TTL_SECONDS`.
- **Last reviewed**: 2026-05-28

## OAUTH_STATE_TTL_SECONDS

- **Value**: 600 seconds (10 minutes)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Lifetime of the OAuth `state` parameter in Redis between redirect to the provider and the callback. 10 minutes covers slow OAuth provider response while bounding the CSRF replay window.
- **Consequences of change**:
  - Decreasing → users may fail the callback if the provider stalls.
  - Increasing → wider CSRF replay window; review with security.
- **Last reviewed**: 2026-05-28

## PERMISSION_CACHE_DEFAULT_TTL_SECONDS

- **Value**: 300 seconds (5 minutes)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Authoritative TTL on the per-`(user, organization)` permission set in Redis. Permission writes invalidate the cache, but we keep a short TTL as a safety net for cross-process invalidation gaps.
- **Consequences of change**:
  - Decreasing → higher Postgres load on permission resolution.
  - Increasing → revoked permissions may keep working longer if invalidation is missed.
- **Last reviewed**: 2026-05-28

## PERMISSION_CACHE_RECOMPUTE_LOCK_TTL_SECONDS

- **Value**: 15 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: SETNX lock TTL while a single process recomputes the permission set, preventing thundering-herd recomputes on cache-miss across many processes.
- **Consequences of change**:
  - Decreasing → herd risk returns if recomputation outgrows the window.
  - Increasing → latency on legitimate retries when the leader process crashes mid-recompute.
- **Last reviewed**: 2026-05-28

## NOTIFICATION_UNREAD_COUNT_CACHE_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Backstop on the per-user unread-notification count in Redis — not the invalidation strategy. Every write that names a user (mark-read, mark-all-read, delete, the invitation accepted / declined fan-outs) invalidates immediately; the TTL exists for the two writers that cannot name one, the retention sweep (deletes by `created_at`) and the enqueue-rollback delete (holds only a row id). It is an independent literal, deliberately not an alias of `SESSION_TOKEN_CACHE_TTL_SECONDS`, so retuning one does not silently retune the other.
- **Consequences of change**:
  - Decreasing → more Postgres counts on a route every open tab polls, which is the pool cost this cache exists to remove.
  - Increasing → a badge stays wrong for longer after a sweep, always in the user's favor (it can show a notification that is gone; it cannot hide one that arrived).
- **Last reviewed**: 2026-09-21

## CHANNEL_CONNECTION_USAGE_CACHE_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Backstop on the Redis copy of a channel connection's Meta usage (`app:meta_usage:<organization>:<connection>`, routes-final § 1 MC19, P5). Every usage write tombstones the entry after it lands, so the TTL only bounds a write whose tombstone failed. Postgres holds the usage (P32); Redis is the copy gate 1 reads before every Meta call. Its own literal, not an alias of another cache's TTL.
- **Consequences of change**:
  - Decreasing → more Postgres reads on the hottest path of the send lanes.
  - Increasing → not allowed past 60 s (be-read-cache-guard); a missed tombstone would hold an old pace longer.
- **Last reviewed**: 2026-11-24

## INSTAGRAM_PICKER_CACHE_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: One page of an Instagram account's post, story or collab-post picker (`app:instagram_picker:<organization>:<channel account>:<connection>:<generation>:<list>:<query hash>`, feat-instagram-collabs-and-media IM7, C-D11 — supersedes IA16's "no read cache"). Each page is one to three live Meta calls and the builder reopens the picker on every step. Read only after the database access check (organization, account, connection connected, token present); invalidated by the connection's list-cache generation (CC4), bumped after commit when a login or reconnect finishes, accounts are picked, the connection breaks or is disconnected; errors and `503`s are never cached; Redis down → Meta (fail-open). Its own literal.
- **Consequences of change**:
  - Decreasing → more Meta calls and usage on every picker reopen.
  - Increasing → not allowed past 60 s (be-read-cache-guard); a deleted or new post would linger longer when a bump fails.
- **Last reviewed**: 2026-12-11

## CHANNEL_CONNECTION_ADS_CACHE_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: One page of a connection's ad picker, the whole answer (`app:connection_ads:<organization>:<connection>:<generation>:<query hash>`, feat-instagram-collabs-and-media CC3, C-D15), so a hit skips both Meta calls (the ad accounts and the ads page). Read only after `readAdAccess` (connection connected, `ads_read` held); the empty `missing` page, `404 ad_account_not_found` and `503`s are never cached; invalidated by the same list-cache generation as the pickers. The ad-account list (route 41) stays live. Its own literal, not an alias of `INSTAGRAM_PICKER_CACHE_TTL_SECONDS`.
- **Consequences of change**:
  - Decreasing → more Meta calls on the ad picker.
  - Increasing → not allowed past 60 s (be-read-cache-guard); an ad's channel account could be up to that old when a bump fails (or when one channel account is disconnected alone, which bumps nothing).
- **Last reviewed**: 2026-12-11

## CHANNEL_CONNECTION_LIST_CACHE_GENERATION_TTL_SECONDS

- **Value**: 1 day (`SECONDS_PER_DAY`)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Not a cache TTL — the life of a connection's list-cache generation (`app:list_cache_generation:<organization>:<connection>`, feat-instagram-collabs-and-media CC4), the version baked into every cached picker and ad page of the connection. It only has to outlive those pages (60 s); each bump stores the larger of the old value + 1 and the current time in milliseconds, so a bump after it expired never reuses a value an old page carried.
- **Consequences of change**:
  - Decreasing below 60 s → a page written before a bump could be read again; never.
  - Increasing → a few more idle Redis keys.
- **Last reviewed**: 2026-12-11

## MESSAGE_MONTH_COUNT_CACHE_TTL_SECONDS

- **Value**: 10 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: The Redis copy of an organization's month count of sent messages (`app:message_month_count:<organization>`, routes-final § 6 SN11, P5), read by route 64's DM meter. Postgres holds the count in 16 slots (`app.message_month_counts`); each add tombstones the copy after its commit, and the send's claim always reads the slots, never the copy. Its own literal, not an alias of another cache's TTL.
- **Consequences of change**:
  - Decreasing → more slot sums on a meter every screen shows.
  - Increasing → a meter a little further behind on a quiet organization; not allowed past 60 s (be-read-cache-guard).
- **Last reviewed**: 2026-11-24

## SEGMENT_COUNT_CACHE_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: The Redis copy of a segment audience count the background `segment-count` task wrote (`app:segment_count:<organization>:<account>:<conditions hash>`, routes-final § 7.B BC14, WC-39, P5), read by route 82 before its inline count. Derived from Postgres; every contact write moves the count, so nothing tombstones it — the TTL is how old a preview number may get. Its own literal, not an alias of another cache's TTL.
- **Consequences of change**:
  - Decreasing → heavy counts run again sooner (each a 30 s database task).
  - Increasing → not allowed past 60 s (be-read-cache-guard).
- **Last reviewed**: 2026-11-25

## API_KEY_LAST_USED_THROTTLE_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: How long one recorded API-key `last_used_at` write suppresses the next. Matches the `interval '1 minute'` predicate the `UPDATE` itself carries (audit-#8) — the two throttle the same thing from opposite sides: the SQL stops the row write, this stops the transaction around it, which was the only transaction an authenticated API-key request opened. Not a cache: the claim is never read back, so nothing about authentication depends on it and a revoked key is still refused on the very next request.
- **Consequences of change**:
  - Decreasing → more transactions per key, approaching one per request at zero.
  - Increasing → the dashboard's "last used" column lags by that much. Nothing else reads the field; there is no retention sweep, audit report or query that filters on it.
- **Last reviewed**: 2026-09-21

## LAST_ACTIVE_WRITE_INTERVAL_SECONDS

- **Value**: 300 seconds (5 minutes)
- **Source**: [src/domains/user/user.service.ts](src/domains/user/user.service.ts) (domain-local constant, not under `shared/constants/` — its only reader is `UserService.recordLastActive`)
- **Rationale**: The shortest gap between two writes of a user's `auth.users.last_active_at` — the "last seen" the member list shows as `user.last_active_at` (change-billing-and-team D12). `POST /auth/refresh` writes it through a guarded `UPDATE` (`UserService.recordLastActive`) that matches no row while the stored time is younger than this, so a burst of refreshes (several tabs, a retry) writes the row once. The write runs in the user's own context and is best-effort: a failure is logged (`auth.refresh.last_active_write_failed`) and never fails the refresh.
- **Consequences of change**:
  - Decreasing → more writes to the user's row, approaching one per refresh at zero.
  - Increasing → "last seen" lags by up to this much more. Nothing else reads the column: no retention sweep, sign-in rule or report filters on it.
- **Last reviewed**: 2026-12-09

## CATALOG_MEMO_TTL_MILLISECONDS

- **Value**: 60 000 ms (one minute)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: How long the public catalogs (plans, permissions) are served from **process memory**. An in-process memo, not a Redis cache: the catalogs are global rather than scope-keyed and cannot change while the process runs — every writer is a migration or a CLI seed in a different process — so there is no invalidation to get wrong, only a staleness window. One minute is far tighter than the staleness those routes already promise: they send `Cache-Control: max-age=300`, so a browser or CDN may serve a five-minute-old catalog regardless.
- **Consequences of change**:
  - Decreasing → more queries on a public unauthenticated route that any caller can drive at the public rate limit.
  - Increasing → a seeded catalog change takes longer to appear in a running process. Defensible up to the 300 s the `Cache-Control` header already allows; beyond that the header becomes the tighter promise, which would be confusing.
- **Last reviewed**: 2026-09-21

## CACHE_INVALIDATION_TOMBSTONE_TTL_SECONDS

- **Value**: 15 seconds
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: How long a **freshness** invalidation tombstone blocks repopulation of a read cache. Sized to the race, not to the cache: it only has to outlive the in-flight read that already fetched a pre-write value and has yet to issue its `SET … NX`, a window the request-path statement timeout (`DATABASE_HTTP_STATEMENT_TIMEOUT_MS`, 5 s) already bounds — so 15 s carries roughly a 3x margin. A **revocation** tombstone is a different quantity and must not use this: it has to outlive the cached positive entry it overrides (see `SESSION_TOKEN_CACHE_TTL_SECONDS`).
- **Consequences of change**:
  - Decreasing below the statement-timeout window → reopens the read-through race the tombstone exists to close: a slow reader can install a pre-write value after the marker expires.
  - Increasing toward a cache's own TTL → correctness is unaffected, but every write leaves its key cold for that long, so the users interacting most lose the cache entirely.
- **Last reviewed**: 2026-09-21

## EMAIL_CODE_WRONG_TRIES_PER_DAY

- **Value**: 20 wrong tries per email per 24 hours (`EMAIL_CODE_WRONG_TRIES_DAY_SECONDS`, from the first wrong try)
- **Source**: [src/domains/auth/sub-domains/auth-method/verification-code.ts](src/domains/auth/sub-domains/auth-method/verification-code.ts)
- **Rationale**: Passwords are off (feat-instagram-dm-sending P84), so the six-digit email code is the main way in; besides the 5 wrong tries per code (`VERIFICATION_CODE_MAX_VERIFY_ATTEMPTS`), one email may spend 20 wrong tries a day before `POST /auth/email/login` answers `429 code_day_limit` with the wait. The email-change confirm (`POST /auth/me/email-change/confirm`) counts its wrong tries on the pending new address's counter and answers the same `429` at the limit — a new change request does not clear it (change-sign-in D-CL1). Counted in Redis by the email's hash (it limits, it does not record — a lost counter only resets the limit); a successful sign-in or email change clears it. A stranger can spend it (routes-final § 10.A.10) — Google, Apple and passkeys still work, and the signed-in step-up has its own count.
- **Consequences of change**:
  - Decreasing → a stranger locks a person's email-code sign-in out sooner.
  - Increasing → more online guesses per email per day against the 10^6 code space.
- **Last reviewed**: 2026-11-24

## STRIPE_WEBHOOK_STUCK_PROCESSING_LEASE_MINUTES

- **Value**: 15 minutes
- **Source**: [src/shared/constants/billing.constants.ts](src/shared/constants/billing.constants.ts)
- **Rationale**: Stripe webhook event reclaim lease. Events stuck in `processing` for longer than this are presumed orphaned (worker crashed or pod evicted) and may be reclaimed for retry. 15 minutes is the upper bound on one legitimate processing run. The mail outbox reclaims `sending` rows on its own env-driven window (`MAIL_OUTBOX_RECLAIM_SENDING_MINUTES`); webhook deliveries need no lease — BullMQ runs one execution per job, so a new execution re-claims any attempt that is not yet `SENT`.
- **Consequences of change**:
  - Decreasing → reclaim races with slow legitimate processing; may produce duplicate Stripe processing (absorbed by the event ledger's claim).
  - Increasing → orphaned events take longer to recover after a worker crash.
- **Last reviewed**: 2026-10-05

## STRIPE_WEBHOOK_MAX_PROCESSING_ATTEMPTS

- **Value**: 25 attempts
- **Source**: [src/shared/constants/billing.constants.ts](src/shared/constants/billing.constants.ts)
- **Rationale**: A Stripe webhook event whose handler keeps failing was reclaimed every five minutes forever, and every reclaim cycle that ran out of BullMQ attempts raised another alert. After this many attempts — counted only when our handler ran, so a Stripe outage costs none — the ledger row turns `abandoned`, the reclaim stops, and one alert fires. Five BullMQ attempts per cycle make it about five cycles (~30 minutes) of a handler failing every time. A failure no retry fixes (conflicting organization metadata, `resource_missing`) is abandoned at once.
- **Consequences of change**:
  - Decreasing → transient bugs or brief data races abandon events sooner (an operator then retries them with `tool:stripe-webhook-replay -- --retry`).
  - Increasing → a broken event retries longer before anyone is told.
- **Last reviewed**: 2026-10-05

## TRIAL_NOTICE_DAYS

- **Value**: 3 and 1 days before `trial_end`
- **Source**: [src/domains/billing/sub-domains/subscription/subscription.constants.ts](src/domains/billing/sub-domains/subscription/subscription.constants.ts)
- **Rationale**: The days on which a trial's billing recipients get the "trial ending" notice (BL17), sent once per subscription and day by the plan-state check (WC-59). Stripe's own `trial_will_end` fires only once, 3 days ahead, so the check sends both. No new trial starts since change-flowdm-no-limits (SB5, D6): the notice serves only a trial started before release 1 (at most 7 days), and release 2 removes it.
- **Consequences of change**:
  - Adding a day → one more notice per trial (its own dedupe key).
  - Removing the 1-day notice → an owner who missed the first may lose the plan without warning.
- **Last reviewed**: 2026-12-08

## PLAN_STATE_CHECK_MINUTES

- **Value**: 15 minutes
- **Source**: [src/domains/billing/sub-domains/subscription/subscription.constants.ts](src/domains/billing/sub-domains/subscription/subscription.constants.ts)
- **Rationale**: How often the plan-state check sweeps (feat-instagram-dm-sending BL17, WC-59, ROUTE row R52): a grace that ended (no Stripe event marks it) stops the lanes with `plan_ended` within 15 minutes, the trial notices go out within 15 minutes of their day, and a subscription on a switched-off plan row is moved to Free's features once. The app's plan-stop backup (`INSTAGRAM_PLAN_STOP_BACKUP_MINUTES`, WC-38) runs at the same pace. A grace that ended more than `PLAN_STATE_CHECK_GRACE_END_LOOKBACK_DAYS` (7) ago is not swept again — the app's plan-change job keeps its id for 7 days, and Stripe cancels the row at the end of its retries. Not environment-varying (P4).
- **Consequences of change**:
  - Decreasing → the stops follow the plan sooner, at one more cross-organization read per run.
  - Increasing → a lapsed plan keeps sending longer after its grace.
- **Last reviewed**: 2026-11-25

## STRIPE_SUBSCRIPTION_QUANTITY

- **Value**: 1
- **Source**: [src/domains/billing/sub-domains/subscription/subscription.constants.ts](src/domains/billing/sub-domains/subscription/subscription.constants.ts)
- **Rationale**: The quantity every Stripe subscription bills (change-flowdm-no-limits SB2, D15): a plan is a flat price and a team has any number of members, so nothing bills per seat. Sent on create and on the next phase of a scheduled move down; the current phase keeps what was billed. Nothing pushes a member count to Stripe — the seat sync, its hourly reconcile and `BILLING_SEAT_SYNC_ENABLED` are gone (SB3). A subscription created before release 1 is set to it once, with no proration, by the one-off `pnpm ops:stripe:quantity-reset` (SB11, D15). A billing product constant, not an environment setting (P4).
- **Consequences of change**:
  - Raising it → every new subscription bills that many times the plan's price; nothing ties it to the team's size.
- **Last reviewed**: 2026-12-08

## INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS

- **Value**: 5 attempts
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: An Instagram webhook event's handling attempts before it is marked `failed` (launch-2026-11-20-ujai WH12, WH14, D16). One account's events run strictly in order (WQ3, D28), so a failing event holds back that account's later events: five attempts with growing waits from 5 seconds keep the hold to about one to two minutes. Counted only when our handling ran — an Instagram outage (open circuit) gives the attempt back. The event-processing queue's BullMQ `attempts` is the same number; the 5th failed attempt marks the event `failed` with a code, and the account's next event runs. A permanent failure (an unreadable payload, a refused token) fails at once.
- **Consequences of change**:
  - Decreasing → a brief outage of the database or Instagram fails events that one more retry would have handled.
  - Increasing → one broken event holds every later event of its account back longer (a DM's answer waits behind it).
- **Last reviewed**: 2026-11-22

## INSTAGRAM_WEBHOOK_EVENT_STUCK_AFTER_MINUTES

- **Value**: 5 minutes
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: The lease (WH12, D15): a claim holds its event this long, so a run that died mid-event frees it; the every-minute pick-up re-adds the intake job of an event that waited `INSTAGRAM_WEBHOOK_EVENT_PICK_UP_AFTER_MINUTES` (1, WH17 — R39) and is not leased this long. A temporary failure ends the lease at once (the attempt kept) so the job's own backoff retry does not wait it out.
- **Consequences of change**:
  - Decreasing → a slow but live handling (many sends with their 200–1000 ms pauses) can lose its lease to another run; the claim's attempt-count guard keeps that run's marks from landing, but the event is handled twice up to the engine's own idempotency.
  - Increasing → an event whose job was lost (a Redis refusal at the receiver, a crash) waits longer before it is picked up.
- **Last reviewed**: 2026-11-22

## INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES

- **Value**: 2 minutes
- **Source**: [src/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.ts](src/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.ts) (domain-local constant)
- **Rationale**: Intake runs chat and Live events at priority 1 and comments at 5 (10 for a flooded account or a past-comments read, `INSTAGRAM_INTAKE_PRIORITY`), so taps and typed answers never wait behind comments — but a steady stream of DM intake jobs could leave a comment job waiting for minutes (fix-instagram-pipeline-tuning T3, P-D7). The every-minute stuck-event pick-up raises a waiting comment intake job at the comments' normal priority (5) added longer ago than this to priority 1, at the head of that priority — a flooded account's or past-comments job at 10 only after `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES` (the flood protection, P-D12 as narrowed by fix-webhook-intake-load): DMs still go first under normal load, and a comment waits at most about this long plus one pick-up minute behind a DM flood. A one-contact tag-intake job (`intake-tag-events`, `INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY`, the same 5) is raised after the same time, but to the **tail** of priority 1 — the team's own tag change never jumps a waiting DM (fix-tag-intake-ageing P-D5, P-D6).
- **Consequences of change**:
  - Decreasing → comments jump ahead of DMs sooner; under a flood more comment jobs (each up to `INSTAGRAM_WEBHOOK_EVENTS_PER_JOB` events) run before waiting DMs.
  - Increasing → comments wait longer behind a DM stream before the pick-up raises them.
- **Last reviewed**: 2026-12-04

## INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES

- **Value**: 10 minutes
- **Source**: [src/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.ts](src/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.ts) (domain-local constant)
- **Rationale**: A flooded account's comment intake jobs (more than `INSTAGRAM_INTAKE_ACCOUNT_SOFT_LIMIT` waiting) and a past-comments read's run at the lowest priority (10) so one busy account never crowds out the others. BullMQ always takes the lowest priority number first, so under a steady DM stream (priority 1) those jobs were never taken — fake test 3 Dec: 17–26 minutes with no attempt while 1,700 DMs a 5 minutes went through — and their comments could miss Meta's 7-day private-reply window (fix-webhook-intake-load P-D7, narrowing fix-instagram-pipeline-tuning P-D12). The every-minute pick-up raises such a job waiting longer than this to priority 1 at the **tail** (`lifo: false`): it goes after the DM jobs already waiting (at most one per account and kind — the deduplication) and before any added later, so the wait is bounded and no waiting DM is delayed. Each raised job handles `INSTAGRAM_WEBHOOK_EVENTS_PER_JOB` (25) events in each of the account's 4 comment slots — about 100 comments per ~11 minutes under a full DM stream, at once when the queue is idle. A bulk tag change's intake jobs (`intake-tag-events`, a piece of up to 500 contacts at 10 — from the tag step's hand-over or the hourly tag pick-up's re-add) are raised after the same time, to the same tail: before, they were never raised, and under a DM stream a bulk change's `tag_added` automations never ran (fake test TB-18, 4 Dec: 1,000 tag events not done after 33 minutes, both jobs never started — fix-tag-intake-ageing P-D1, P-D2).
- **Consequences of change**:
  - Decreasing → a flood's comments and a bulk change's tag events catch up sooner; the flood protection holds for a shorter time.
  - Increasing → a flooded account's comments and a bulk change's tag events wait longer behind DMs and normal comments (at the old "never", they could wait without end).
- **Last reviewed**: 2026-12-04

## INSTAGRAM_WEBHOOK_EVENTS_PER_JOB

- **Value**: 25 events
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: How many events one account's processing job handles before it adds one follow-up job and gives its worker slot up (WH12): a busy account (a viral "comment to get the link" post) never keeps the other accounts waiting, while a normal account's burst finishes in one job.
- **Consequences of change**:
  - Decreasing → more jobs and Redis round trips for a busy account; fairer slot sharing.
  - Increasing → one busy account can hold a slot (of `WORKER_CONCURRENCY_INSTAGRAM`) for longer while other accounts' events wait.
- **Last reviewed**: 2026-11-22

## INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS

- **Value**: 8 days
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: One number for three rules (feat-instagram-dm-sending WH9 step 5, WH19, WH20, WH24; P33, D15): how long a saved Instagram webhook event and its event key are kept (their day parts are dropped after it — the shared upkeep), and the replay guard — an event whose Meta time is older is never saved, because its key's day part may already be gone and a repeat could no longer be recognised. Meta redelivers for at most a few days, and the event list is only a debugging view.
- **Consequences of change**:
  - Decreasing → a late Meta redelivery is refused as a replay sooner; the debugging list covers fewer days.
  - Increasing → more day parts kept (storage), and the event body of a failed event lives longer.
- **Last reviewed**: 2026-11-24

## INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS

- **Value**: 3,000 ms
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: The Instagram webhook's store unit (route 61) caps each of its statements at this `statement_timeout` (feat-instagram-dm-sending WH2, WHC2; plan `WEBHOOK_SAVE_TIMEOUT_MS`). Meta waits about 5 seconds for an answer; a slow Postgres must fail the delivery with a `503` inside that budget — nothing saved, nothing kept in Redis (P32) — so Meta delivers it again, instead of timing out while the unit may still commit.
- **Consequences of change**:
  - Decreasing → more deliveries refused under a briefly slow database (Meta retries them).
  - Increasing → past ~4 s Meta's own timeout fires first and its retry races the still-running unit (the key table keeps it a no-op, but the answer is lost).
- **Last reviewed**: 2026-11-24

## INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS

- **Value**: 100 ms (the wait is 100–199 ms, at random)
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: A store batch of the Instagram webhook (route 61) that Postgres kills as a deadlock victim (`40P01`) or for a serialization failure (`40001`) is tried once more in the same request after this wait plus up to as much again at random (fix-webhook-deadlock-answer P-D2, P-D6). Fake test TB-27: the hourly partition upkeep (`app.fn_manage_time_partitions`, dropping and creating day parts) and the webhook store took `app.instagram_webhook_events` and `tenancy.organizations` / `app.channel_accounts` in opposite orders; three deliveries in one second answered `409` with nothing stored. The victim's unit rolled back in full and the store is idempotent by event key, so the retry saves each event once; the random part spreads the requests that died in the same second. A retry that fails again answers `503` with `Retry-After: 1`, like a store timeout, so Meta delivers again.
- **Consequences of change**:
  - Decreasing → the retry more often meets the upkeep still holding its locks (it then waits for them, inside the unit's `INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS`).
  - Increasing → a longer answer for every delivery that met a deadlock; past a second it eats into Meta's answer budget.
- **Last reviewed**: 2026-12-04

## INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY

- **Value**: 8 accounts
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: How many accounts' entries of one Meta delivery the receiver (route 61) stores at once (feat-instagram-dm-sending WH9, WH2; P253). Meta batches up to 1,000 updates across accounts; stored one after another, a few slow units (each capped at `INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS`) would pass Meta's answer budget and the whole batch would come again. One account's entries still go in delivery order, in batches of `INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS` (fix-webhook-intake-load).
- **Consequences of change**:
  - Decreasing → a large multi-account batch takes longer to answer; at 1 the old serial store.
  - Increasing → one delivery holds more connections of the HTTP pool (`DATABASE_POOL_MAX`) at once, less headroom for the UI and other deliveries.
- **Last reviewed**: 2026-11-25

## INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS

- **Value**: 250 events
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: Meta batches up to 1,000 updates in one webhook delivery, often all of one account. Stored one entry at a time (one organization lookup and one unit each, ~10 round trips), a 1,000-entry delivery of one account took ~60 s under load (fake test TB-28) — far past Meta's ~20 s, so it delivered again. The receiver now stores one account's consecutive entries in batches of up to this many items: one lookup, one unit, one multi-row key insert (`ON CONFLICT DO NOTHING`, every event still once) and one multi-row event insert per batch — 1,000 entries are 4 units, about a second (fix-webhook-intake-load P-D1, P-D5). Order holds: one batch's insert takes its ids in delivery order, and one account's batches run one after another. A batch that fails with a data error is stored again entry by entry (P-D4), so one refused entry costs only itself.
- **Consequences of change**:
  - Decreasing → more units per big delivery (slower answer), a refused entry's retry touches fewer entries.
  - Increasing → larger inserts per unit (closer to `INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS` and Postgres' bind-parameter limit); a timeout fails more entries at once.
- **Last reviewed**: 2026-12-03

## INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS

- **Value**: 2 slots
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: With `FAIR_SENDING_ENABLED` (fix-dm-engine-hardening WH3, D20, F23) one organization's store units hold at most 2 of the webhook store's slots at once, so a viral tenant's burst of Meta deliveries never takes every slot from the other tenants. Its further entries wait for one of its own slots (the limiter's 2 s), then answer `503` — Meta delivers them again.
- **Consequences of change**:
  - Decreasing → at 1 a busy tenant's entries are stored one at a time and more of them come back as Meta retries.
  - Increasing → one tenant can take more of the 8; at 8 the store is first come again.
- **Last reviewed**: 2026-11-28

## INSTAGRAM_WEBHOOK_STORE_POOL_SHARE_DIVISOR

- **Value**: 4 (a quarter of the HTTP pool)
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: With `FAIR_SENDING_ENABLED` (fix-dm-engine-hardening WH3, D20) the webhook store's slots are `min(8, floor(DATABASE_POOL_MAX / 4))`, at least 1, so the store never holds more than a quarter of the connections the UI and the other requests share; the default pool of 80 keeps 8. The organization lookup that comes before each store unit takes a slot of its own limiter of the same size (`instagram-webhook-organization-lookup`, no per-organization cap), so the webhook's lookups and stores together hold at most half the pool.
- **Consequences of change**:
  - Decreasing → the store may take a larger share of a small pool.
  - Increasing → a small pool leaves the store fewer slots, and more deliveries answer `503` under load.
- **Last reviewed**: 2026-11-28

## INSTAGRAM_WEBHOOK_EVENT_KEY_NEARBY_DAYS

- **Value**: 2 days
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: The store function looks for an event's key on the UTC days this far either side of its own before saving it (WH20; P254). A comment change carries no time of its own, so its day is the entry's `time` — Meta's send time, which each retry moves for up to 36 hours (two UTC days at most); the missed-comment check files the same comment under the comment's own time.
- **Consequences of change**:
  - Decreasing → a retry or a missed-comment read whose day moved further saves the comment twice (and its automation answers twice up to the engine's once key).
  - Increasing → a wider read per store unit, for no repeat Meta can send.
- **Last reviewed**: 2026-11-25

## OVERLOAD_SHED_LAST_FACTOR

- **Value**: 2 (times each overload threshold)
- **Source**: [src/shared/middlewares/core/overload-guard.middleware.ts](src/shared/middlewares/core/overload-guard.middleware.ts)
- **Rationale**: A route marked `config.overloadShedLast` — today Meta's Instagram webhook delivery only (feat-instagram-dm-sending S10, P97) — is shed by the overload guard only at twice its event-loop, pool-queue and connection-wait thresholds, so under load the UI sheds first and Meta's deliveries keep their slice: Meta slows, then disables, a subscription that keeps failing.
- **Consequences of change**:
  - Decreasing toward 1 → the webhook sheds with the UI again.
  - Increasing → the webhook keeps being served deeper into an overload, with less headroom for the process itself.
- **Last reviewed**: 2026-11-24

## INSTAGRAM_WEBHOOK_CHALLENGE_MAX_LENGTH

- **Value**: 256 characters
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: The longest `hub.challenge` the Instagram webhook's subscription check (route 16) echoes back (route 60; route 16 in the launch). The route is public and answers the text Meta sent, so the text is bounded; Meta's challenges are short numbers.
- **Consequences of change**:
  - Decreasing → a longer challenge Meta may send one day is refused (`400 invalid_field`) and the subscription check fails.
  - Increasing → the public route echoes longer caller-chosen text.
- **Last reviewed**: 2026-11-22

## APP_PARTITION_MAKE_AHEAD_DAYS / APP_PARTITION_SCALED_MAKE_AHEAD_DAYS / APP_PARTITION_PART_CHANGES_PER_COMMIT / APP_PARTITION_READY_ALERT_DAYS / APP_PARTITION_OVERDUE_ALERT_SECONDS

- **Value**: parts made **14 days** ahead (`SCALED_SWEEPS_ENABLED` off) or **60 days** ahead, **one part per commit** (on — fix-dm-engine-hardening AW1, AW2); an alert below **7** ready days; an alert when the oldest kept part is more than **1 day** (86,400 s) past its drop time; any DEFAULT-part row alerts at once (Sentry) and on the D14 clean-up tier (warn 1 h, page 6 h)
- **Source**: [src/domains/app/workers/app-partition-upkeep.constants.ts](src/domains/app/workers/app-partition-upkeep.constants.ts) — the floors (14 ahead, keep ≥ 8) and the part-change limit are also checked inside `app.fn_manage_time_partitions` (`migrations/20261127180100_app_partition_upkeep_part_per_commit.sql`; its lock rule since `migrations/20261207135229_app_partition_upkeep_locks_up_front.sql`)
- **Rationale**: The shared partition upkeep of the fourteen time-split `app` tables (feat-instagram-dm-sending WC-55, S17, P92, P97; `app.broadcast_recipients` since fix-dm-engine-hardening BC3, `app.instagram_conversation_messages` since feat-instagram-inbox R3, `app.instagram_comments` and `app.instagram_mentions` since feat-instagram-engage R1–R2, `app.instagram_analytics_day_counts`, `app.instagram_insight_snapshots` and `app.instagram_story_insights` since feat-instagram-insights R1–R3): a row whose day has no part lands in the DEFAULT part, and that day cannot get its part until the rows are moved (for `app.automation_runs` only by hand — the open-run key points into it). Sixty days of parts mean an upkeep outage must last two months before a row can land there (F26); one part per commit means a webhook insert waits for at most one part's DDL, never a whole table's loop (F32) — and a limited call ends at its first lock timeout, so a busy parent costs one wait a round, never one per missing part. Each call takes every lock its makes and drops need up front, one at a time against one deadline per try — a quarter of `deadlock_timeout`, at most 300 ms (250 ms with the default 1 s) — and gives them all back past it; once it holds them its DDL waits for nothing. A tenant unit takes the referenced tables and a time-split parent in either order, so the upkeep never makes one wait long enough for its deadlock check (fix-lock-order-upkeep-keys). The overdue alert is P92's "oldest row past its keep time … alerts after 1 day", measured per part: the hourly drop retries a lock time-out 24 times before it fires.
- **Consequences of change**:
  - Decreasing the days ahead → less time between an upkeep outage and rows landing in a DEFAULT part (the function refuses below 14).
  - Raising the parts per commit → each transaction holds the parent's lock across several parts' DDL, so inserts wait longer.
  - Increasing the ready alert → more noise on a normal day; decreasing it → less warning.
  - Decreasing the overdue alert → a lock time-out on a busy hour pages the team.
- **Last reviewed**: 2026-11-27

## AUTOMATION_RUN_KEEP_DAYS / AUTOMATION_RUN_PART_DROP_AFTER_DAYS / AUTOMATION_TOMBSTONE_RETENTION_DAYS

- **Value**: runs, their run events and comment logs are kept **90 days** (`AUTOMATION_RUN_KEEP_DAYS`, feat-instagram-dm-sending D16 — was 180); since the tables are split by month (P96, AU36) a runs part (with its run-events part) is dropped once its month ended more than **98 days** ago (`AUTOMATION_RUN_PART_DROP_AFTER_DAYS` = 90 + the 7-day wait + 1), a comment-log part 90 days after its month; a deleted automation stays **180 days** (`AUTOMATION_TOMBSTONE_RETENTION_DAYS`) once no run or comment log points at it
- **Source**: [src/domains/app/sub-domains/automation/automation-run/automation-run.constants.ts](src/domains/app/sub-domains/automation/automation-run/automation-run.constants.ts), [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: How long the automation history is kept (D16): about three months of runs and comment logs for the team to read, after which they carry personal data for no reason. Expiry drops whole month parts (the shared upkeep, ROUTE row R49) instead of deleting rows in batches — no batch delete remains on these tables (P92, P96). A run goes 90 days or a little more after it ends, never sooner. Product rules, not settings.
- **Consequences of change**:
  - Decreasing → history the team still reads disappears sooner; the once rule (D13) frees a person sooner.
  - Increasing → personal data (comment texts) is kept longer and more parts are kept; check the privacy text first.
- **Last reviewed**: 2026-11-24

## The hourly batch clean-ups — TIME_BUDGETED_CLEAN_UP_* / keep times / per-table caps

- **Value**: each plain-table clean-up runs **hourly** until a **10-minute** budget (`TIME_BUDGETED_CLEAN_UP_BUDGET_MS`) is spent, in units of **10 batches** (50,000 rows, `TIME_BUDGETED_CLEAN_UP_BATCHES_PER_UNIT`), capped per table at the plan's rows a day × 2 (`APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN`, `SESSION_CLEANUP_MAX_ROWS_PER_RUN` 500,000, `TRUSTED_DEVICE_CLEANUP_MAX_ROWS_PER_RUN` 50,000, `AUTOMATION_TOMBSTONE_RETENTION_MAX_ROWS_PER_RUN` 50,000); the gauge `retention_cleanup_oldest_overdue_seconds` alerts after **1 day** (`TIME_BUDGETED_CLEAN_UP_OVERDUE_ALERT_SECONDS`). Keep times: deleted broadcasts and segments **90 days** (`BROADCAST_TOMBSTONE_RETENTION_DAYS`, P75), recipients **90 days** (`BROADCAST_RECIPIENT_KEEP_DAYS`), ended stops **90 days** (`INSTAGRAM_SEND_STOP_KEEP_DAYS`), tag events **8 days** (`CONTACT_TAG_EVENT_KEEP_DAYS`), month counts **13 months** (`MESSAGE_MONTH_COUNT_KEEP_MONTHS`), trusted devices **30 days** after they end (`TRUSTED_DEVICE_ENDED_KEEP_DAYS`)
- **Source**: [src/infrastructure/queue/worker-runtime/time-budgeted-clean-up.util.ts](src/infrastructure/queue/worker-runtime/time-budgeted-clean-up.util.ts), [src/domains/app/workers/app-table-clean-up.constants.ts](src/domains/app/workers/app-table-clean-up.constants.ts), [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts), the sub-domains' constants files
- **Rationale**: feat-instagram-dm-sending P92 (scale review S3): a once-a-day delete of at most 250,000 rows falls behind at the plan's volume; an hourly run within a budget keeps up, short units keep each transaction's locks and WAL small, the cap keeps a backlog from taking the hour, and the gauge says when a table falls behind. The keep times are the plan's (§ 33.4 size table, D51 — contacts are never removed by age).
- **Consequences of change**:
  - Decreasing the budget or a cap → a table may fall behind (the gauge alerts after a day).
  - Increasing a unit's batches → longer transactions and lock waits on the hot tables.
  - Shortening a keep time → history the team or the product reads disappears sooner; check the privacy text and the readers (route 63's months, the pick-up's 24 h).
- **Last reviewed**: 2026-11-25

## PAGINATION

- **Value**: `{ DEFAULT_LIMIT: 25, MAX_LIMIT: 100 }`
- **Source**: [src/shared/constants/pagination.constants.ts](src/shared/constants/pagination.constants.ts)
- **Rationale**: Cursor-only pagination defaults applied to every list endpoint. 25 is large enough for typical UI tables and small enough for sub-100 ms p95; 100 caps DOS exposure on bulk listing.
- **Consequences of change**:
  - Decreasing → more pagination round trips for batch consumers.
  - Increasing past 100 → review query plans for every list endpoint; some indexes assume LIMIT ≤ 100.
- **Last reviewed**: 2026-05-28

## DEFAULT_REPOSITORY_LIST_LIMIT

- **Value**: 500 rows
- **Source**: [src/shared/constants/limits.constants.ts](src/shared/constants/limits.constants.ts)
- **Rationale**: Hard cap for unscoped repository list helpers (used in workers, scripts, internal tooling). Prevents accidental OOM from `findAll()` patterns.
- **Consequences of change**:
  - Decreasing → some workers may need explicit pagination they currently skip.
  - Increasing → wider blast radius for accidental fetch-all queries.
- **Last reviewed**: 2026-05-28

## GDPR_EXPORT_MAX_ROWS_PER_TABLE

- **Value**: 1 000 rows per table
- **Source**: [src/shared/constants/limits.constants.ts](src/shared/constants/limits.constants.ts)
- **Rationale**: Per-table row cap inside a GDPR data export bundle. Keeps export bundles bounded and ensures the download URL TTL window covers the largest legitimate export.
- **Consequences of change**:
  - Decreasing → users with large histories may receive truncated exports; review with legal.
  - Increasing → larger S3 objects, longer worker time-to-complete, larger Redis cardinality.
- **Last reviewed**: 2026-05-28

## ORGANIZATION_API_KEY_RAW_SECRET_BYTE_LENGTH

- **Value**: 32 bytes (256 bits)
- **Source**: [src/shared/constants/limits.constants.ts](src/shared/constants/limits.constants.ts)
- **Rationale**: Raw secret length for organization API keys. 256-bit randomness, the standard for API tokens; only the prefix is stored in plaintext.
- **Consequences of change**:
  - Decreasing → reduced collision-resistance margin; never go below 16.
  - Increasing → cosmetic only; client SDKs may need to widen any fixed-length parsers.
- **Last reviewed**: 2026-05-28

## ORGANIZATION_API_KEY_PREFIX_DISPLAY_LENGTH

- **Value**: 8 characters
- **Source**: [src/shared/constants/limits.constants.ts](src/shared/constants/limits.constants.ts)
- **Rationale**: Prefix length stored in plaintext for human disambiguation in dashboards/logs. Long enough to identify a key visually, short enough that it leaks no usable secret entropy.
- **Consequences of change**:
  - Decreasing → harder to disambiguate keys in audit logs.
  - Increasing → leaks more bits of the raw secret to anyone with read access to the prefix.
- **Last reviewed**: 2026-05-28

## USER_DATA_EXPORT_PRESIGNED_DOWNLOAD_EXPIRY_SECONDS

- **Value**: 900 seconds (15 minutes)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: GDPR export download URL lifetime. sec-U6 shortened this from 24 h to 15 min: an exfiltrated session token used to be able to mint a URL that stayed valid for a full day and replay it. 15 min still gives the legitimate browser pull ample headroom (a single gzip download) while collapsing the stolen-token replay window. Every mint is recorded to `audit.logs` so forensics survive even after the URL expires.
- **Consequences of change**:
  - Decreasing → a slow download or interrupted pull may need a re-export; worker load increases.
  - Increasing → widens the stolen-token replay window; review with security before moving past 15 min (hard S3 SigV4 cap is 7 days, but the privacy posture is the binding limit).
- **Last reviewed**: 2026-07-09 (sec-U6)

## PRESIGNED_URL_EXPIRY_SECONDS

- **Value**: 900 seconds (15 minutes; alias of `ACCESS_TOKEN_EXPIRY_SECONDS`)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Default lifetime for S3 presigned upload/download URLs. Aligned with access-token TTL so a single auth burst (sign in → upload) succeeds end-to-end without refreshing.
- **Consequences of change**:
  - Decreasing → users on slow uploads may retry repeatedly.
  - Increasing → larger window where a leaked URL keeps working; review with security.
- **Last reviewed**: 2026-05-28

## CATALOG_CACHE_MAX_AGE_SECONDS / CATALOG_CACHE_STALE_WHILE_REVALIDATE_SECONDS

- **Value**: 300 s `max-age`, 60 s `stale-while-revalidate`
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Public-catalog (plan list, etc.) HTTP cache headers. Max-age aligned with `PERMISSION_CACHE_DEFAULT_TTL_SECONDS` so policy changes propagate at the same rate; SWR aligned with `SESSION_TOKEN_CACHE_TTL_SECONDS` for snappy follow-up requests.
- **Consequences of change**: Affects CDN behavior; coordinate with whoever owns the edge config.
- **Last reviewed**: 2026-05-28

## HEALTH_READINESS_PROBE_TIMEOUT_MS

- **Value**: 1 500 ms per dependency
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Per-dependency budget inside `GET /readyz`. The `/readyz` endpoint must return within Railway's readiness-probe window; with three probes (Postgres, Redis, BullMQ) running in parallel the worst-case is 1.5 s.
- **Consequences of change**:
  - Decreasing → flapping readiness on slow days; instances cycle.
  - Increasing → readiness probe may exceed Railway's deadline and the platform yanks traffic.
- **Last reviewed**: 2026-05-28

## CORS_PREFLIGHT_MAX_AGE_SECONDS

- **Value**: 86 400 seconds (24 hours)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Browser CORS preflight cache. 24 h reduces preflight chatter for SPAs without making CORS-policy changes propagate dangerously slowly (we don't tighten origins frequently).
- **Consequences of change**: When tightening `ALLOWED_ORIGINS`, expect up to 24 h of legacy clients still sending requests under the old policy.
- **Last reviewed**: 2026-05-28

## BULLMQ_DEFAULT_LOCK_DURATION_MS / BULLMQ_STALLED_INTERVAL_MS

- **Value**: 30 000 ms (30 s) each
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Worker lock duration and stalled-job check interval. 30 s is BullMQ's recommended floor that avoids spurious re-runs on legitimately slow jobs while still recovering quickly from a worker crash.
- **Consequences of change**:
  - Decreasing → spurious re-runs on slow jobs (duplicate emails, duplicate Stripe processing).
  - Increasing → slower recovery from a crashed worker; jobs sit unclaimed longer.
- **Last reviewed**: 2026-05-28

## BULLMQ_WEBHOOK_LOCK_DURATION_MS

- **Value**: 60 000 ms (60 s)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Webhook delivery worker lock. Doubled vs default because the slowest legitimate downstream webhook receiver is allowed up to 60 s before we treat the attempt as failed.
- **Consequences of change**: See `BULLMQ_DEFAULT_LOCK_DURATION_MS`.
- **Last reviewed**: 2026-05-28

## BULLMQ_RETENTION_LOCK_DURATION_MS

- **Value**: 120 000 ms (2 minutes)
- **Source**: [src/shared/constants/ttl.constants.ts](src/shared/constants/ttl.constants.ts)
- **Rationale**: Retention worker lock. Retention sweeps may scan large tables; 2 minutes covers the longest legitimate sweep without triggering spurious re-runs.
- **Consequences of change**: See `BULLMQ_DEFAULT_LOCK_DURATION_MS`.
- **Last reviewed**: 2026-05-28

## QUEUE_RETRY_JITTER_RATIO

- **Value**: 0.2 (up to 20% added to every queue retry delay)
- **Source**: [src/infrastructure/queue/queue.constants.ts](src/infrastructure/queue/queue.constants.ts) — BullMQ's `jitter` on the built-in exponential backoff; `addRetryJitter` ([retry-jitter.util.ts](src/infrastructure/queue/retry-jitter.util.ts)) on the custom ones (mail, Stripe webhook, webhook delivery)
- **Rationale**: Jobs that fail together must not retry together. When a provider's circuit opens, every failing job waits exactly the circuit's remaining open time; without jitter the whole backlog hits the half-open probe in the same instant and opens the circuit again. A delay is never shortened, only lengthened.
- **Consequences of change**:
  - Increasing → retries spread wider, but the schedule stretches (the Stripe webhook curve's ~5-minute dead-letter window grows by up to the ratio).
  - Decreasing → retries bunch up again; 0 restores lockstep retries.
- **Last reviewed**: 2026-10-05

## DEFAULT_BATCH_DELETE_ROW_COUNT

- **Value**: 5 000 rows per batch
- **Source**: [src/shared/constants/limits.constants.ts](src/shared/constants/limits.constants.ts)
- **Rationale**: Batch size for retention and tombstone-purge helpers. Large enough to amortize per-statement overhead, small enough that one batch fits in `BULLMQ_RETENTION_LOCK_DURATION_MS`.
- **Consequences of change**: Tune in lockstep with `BULLMQ_RETENTION_LOCK_DURATION_MS`.
- **Last reviewed**: 2026-05-28

## GLOBAL_ROLES

- **Value**: `{ SUPER_ADMIN: 'super_admin', USER: 'user' }`
- **Source**: [src/shared/constants/roles.constants.ts](src/shared/constants/roles.constants.ts)
- **Rationale**: Two-tier platform role, independent of organization-scoped permissions and granting nothing inside an organization. `super_admin` comes from the `GLOBAL_ADMIN_EMAILS` allowlist, is granted only to an ACTIVE, verified account with an enrolled MFA factor, and is re-derived against live account state on every request; `requireRole` admits it only on a session that proved the second factor (`amr: ['mfa']`, A-2), and the admin delete / suspend / status-edit routes also need a recent strong step-up (the 2FA code — a `super_admin` always holds MFA); `user` is every other active account, and no guard tests for it. A third code, `admin`, was removed as never-issued: no mint path produced it, the auth middleware downgraded it on sight, and nine route guards accepted a value that could not occur.
- **Consequences of change**:
  - Adding a role → add the code that ISSUES it in the same change, then audit every JWT issuance path and `requireRole` call site. A role nobody mints is an authorization surface that reads as real and is not.
  - Removing a role → audit every Postgres row + JWT in flight. `admin` was safe to remove immediately because nothing minted it, and the auth middleware re-derives any claim that is not `user`, so a token carrying the retired value fails closed rather than being trusted.
- **Last reviewed**: 2026-09-20

## DEFAULT_TEAM_ROLES / TENANCY_CUSTOM_ROLES_ENABLED

- **Value**: every TEAM organization holds four locked system roles — Owner (every code), Admin (every code but `organization:delete`), Editor and Viewer — and `TENANCY_CUSTOM_ROLES_ENABLED = false`.

  | Role | Codes |
  | --- | --- |
  | Owner | every code |
  | Admin | every code but `organization:delete` |
  | Editor | `organization:read`, `upload:manage`, `channel-account:read`, `instagram-account:read`, `automation:read` / `:create` / `:update` / `:delete`, `contact:read`, `contact:update` |
  | Viewer | `organization:read`, `channel-account:read`, `instagram-account:read`, `automation:read`, `contact:read` |

  Erasing contacts (`contact:delete`) and exporting them as CSV (`contact:export`, feat-audience CE2) stay with Owner and Admin — Editor and Viewer hold neither.

- **Source**: [src/domains/tenancy/sub-domains/organization/organization-provisioning.ts](src/domains/tenancy/sub-domains/organization/organization-provisioning.ts) (`DEFAULT_TEAM_ROLES`; which app codes Editor and Viewer hold is `APP_PERMISSION_DEFAULT_TEAM_GRANTS`, typed so a new app code does not compile until it names its roles) and [src/domains/tenancy/sub-domains/member-roles/member-role.constants.ts](src/domains/tenancy/sub-domains/member-roles/member-role.constants.ts) (`TENANCY_CUSTOM_ROLES_ENABLED`, checked by `member-role-capability.ts`).
- **Rationale**: the Roles screen of the Instagram DM product is four fixed roles (feat-instagram-dm-sending TN1, D55); Editor is the launch's Member renamed in place (`tenancy_roles_editor_viewer`), so its people keep their access. Custom roles are a platform feature this product switches off (TN3): the five role writes answer `403 custom_roles_off` after the permission gate, and a membership's `role_ids` must be exactly one system role. Role names are never the guard — every check reads `is_system` / `is_locked` and the codes.
- **Consequences of change**:
  - Adding an app code → name its Editor / Viewer holders in `APP_PERMISSION_DEFAULT_TEAM_GRANTS`; provisioning grants it to new teams and `reconcileDefaultTeamRoles` (every deploy, after the migrations) to existing ones. A migration that copies grants is optional.
  - Switching custom roles on → set the constant to true; the role writes and extra roles come back unchanged (the platform tests run with it on).
- **Last reviewed**: 2026-12-09

## ORGANIZATION_TYPE_CAPABILITY_MATRIX

- **Value**: A `PERSONAL` organization cannot exercise the team-only actions — add or invite members, manage custom roles, transfer ownership, delete the organization, manage billing, and use Instagram automation (the `app` domain — writes answer 422, reads `404 team_organization_required` through `assertTeamOrganizationForRead`); a `TEAM` organization can. The organization `type` is the **sole** determinant (no per-organization or plan-based variation today).
- **Source**: [src/domains/tenancy/sub-domains/organization/organization-capability.ts](src/domains/tenancy/sub-domains/organization/organization-capability.ts) (`assertTeamOrganization({ organization, capability })` enforces the rule; capability buckets `MEMBERS | ROLES | MUTATION | BILLING | INSTAGRAM`). Which routes are team-only is declared per route in [tooling/openapi/route-catalog/route-organization-scope.json](tooling/openapi/route-catalog/route-organization-scope.json) (gated by `pnpm validate:route-organization-scope`) and printed as `team` in the `O` column of [docs/routes.txt](docs/routes.txt).
- **Rationale**: There is **one** route surface for both organization types — no personal-only / team-only paths. The team-only actions are structurally unavailable to a single-owner personal workspace. Rather than fork the URL space, the team-only routes are backstopped by a single centralized guard; clients derive availability from the organization `type` (`PERSONAL` vs `TEAM`) and gate the action on the caller's permissions. The API response carries **no** `capabilities` object — it was a redundant projection of `type`; reintroduce a purpose-built `features`/`entitlements` object only if availability ever stops being purely type-derived. The team-only routes are the ones the route catalog marks `team` — read the list there rather than copying it here, so it cannot drift.
- **422-on-personal-organization policy**: `assertTeamOrganization` rejects a personal organization with **HTTP 422** (`unprocessable_entity`), not 409. The organization `type` is **immutable**, so an identical retry can never succeed — 409 (transient state conflict) would mislead clients into retrying. One `team` route answers a personal organization without that guard: `POST /api/v1/tenancy/organization/memberships/{membership_id}/restore` has no guard of its own — a personal workspace has no removed member to bring back, so it ends in 404 (or 409 `membership_not_deleted` for the owner's live membership). See [docs/reference/api/response-codes.md](docs/reference/api/response-codes.md) (`409 vs 422`) and [docs/reference/api/route-consistency-and-organization-model.md](docs/reference/api/route-consistency-and-organization-model.md).
- **Consequences of change**:
  - Adding a team-only action → call `assertTeamOrganization({ organization, capability: <bucket> })` in its service before the mutation, mark the route `team` in `route-organization-scope.json`, and run `pnpm routes:catalog`.
  - Allowing a personal organization to gain a team capability → would require making the organization `type` mutable; that changes the 422 rationale (a retry could then succeed) and must be reviewed against the response-code policy.
  - Re-introducing client-facing availability hints → build a purpose-named `features`/`entitlements` object (not a `type` mirror) when a real per-organization/plan need exists.
- **Last reviewed**: 2026-10-17

## SLUG_REGEX / UUID_REGEX

- **Value**: `^[a-z0-9]+(?:-[a-z0-9]+)*$` / standard 36-char UUID
- **Source**: [src/shared/constants/index.ts](src/shared/constants/index.ts)
- **Rationale**: Bounded patterns used for input validation. The slug regex disallows leading/trailing hyphens and consecutive hyphens — required by URL-segment hygiene and by Postgres index assumptions on slugged columns.
- **Consequences of change**: Loosening either invalidates URL constraints baked into routes and migrations.
- **Last reviewed**: 2026-05-28

## CONNECT_STATE_MINUTES

- **Value**: 10 minutes
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: How long a channel connection's one-use login state (routes 1 and 40, read and deleted by the callback, route 2) stays in Redis (routes-final § 1 MC4, P26, plan:L4567). Long enough for an owner to finish Meta's login screens; short enough that a leaked `state` is soon worthless. Nothing is lost when it goes — the owner starts the login again.
- **Consequences of change**:
  - Decreasing → slow logins (two-factor, choosing assets) fail with `channel_connect_state_invalid`.
  - Increasing → a leaked or abandoned state stays usable longer.
- **Last reviewed**: 2026-11-24

## PROFILE_READ_TIMEOUT_MILLISECONDS

- **Value**: 3000 ms
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: The longest one Instagram profile read may take during a pick (route 3, routes-final § 1 MC7) before the pick goes on without it — it fails open, the username is enough.
- **Consequences of change**:
  - Decreasing → more picks connect without the profile (filled by the connection's next daily token check).
  - Increasing → a slow Meta holds the owner's pick answer longer.
- **Last reviewed**: 2026-11-24

## META_USAGE_SLOW_PERCENT

- **Value**: 80 percent
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: From this Meta usage (the highest of `X-Business-Use-Case-Usage`'s call count, CPU time and total time for that asset and type, kept per connection — routes-final § 1 MC19, P51, S13) every channel's calls on the connection slow down (the reply lane's boxes double), the plan's rule (plan:L2353–L2360).
- **Consequences of change**:
  - Decreasing → slows earlier, wasting headroom.
  - Increasing → less room before Meta blocks the business.
- **Last reviewed**: 2026-11-24

## META_USAGE_WAIT_PERCENT

- **Value**: 95 percent
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: From this Meta usage every channel's calls on that connection wait until the time Meta gave (`estimated_time_to_regain_access`), else `META_USAGE_DEFAULT_WAIT_MINUTES` (routes-final § 1 MC19, P51).
- **Consequences of change**:
  - Decreasing → stops sending while Meta would still accept calls.
  - Increasing → Meta blocks the business before we stop, which costs longer than a wait.
- **Last reviewed**: 2026-11-24

## META_USAGE_DEFAULT_WAIT_MINUTES

- **Value**: 15 minutes
- **Source**: [src/shared/constants/instagram.constants.ts](src/shared/constants/instagram.constants.ts)
- **Rationale**: How long a connection at `META_USAGE_WAIT_PERCENT` waits when Meta's answer names no time to regain access (routes-final § 1 MC19).
- **Consequences of change**:
  - Decreasing → calls resume into a limit that may still be on.
  - Increasing → a business's sends stand still longer than Meta needs.
- **Last reviewed**: 2026-11-24

## MESSAGE_ACCESS_RECHECK_MIN_SECONDS

- **Value**: 60 seconds
- **Source**: [src/domains/app/sub-domains/instagram-account/instagram-account.constants.ts](src/domains/app/sub-domains/instagram-account/instagram-account.constants.ts)
- **Rationale**: The owner's "check Allow access to messages now" (`POST /app/social/instagram/accounts/{channel_account_id}/message-access-checks`, feat-meta-connect-flow IG2) answers the stored result without calling Meta when the last probe of that account is younger than this, so a button pressed again and again spends Meta's usage at most once a minute per account.
- **Consequences of change**:
  - Decreasing → more Meta calls from an impatient owner, on the connection's shared usage.
  - Increasing → an owner who just turned the setting on waits longer to see it.
- **Last reviewed**: 2026-11-26

## CHANNEL_CONNECTION_CALLBACK_CHECK_MAX_ATTEMPTS

- **Value**: 8 tries
- **Source**: [src/domains/app/sub-domains/channel-connection/channel-connection-check.constants.ts](src/domains/app/sub-domains/channel-connection/channel-connection-check.constants.ts)
- **Rationale**: The paced callback check (fix-dm-engine-hardening CC4) tries a check again only while Meta answers busy or down (fix-callback-check-head-of-line B-02); the 8th such try gives it up as `failed` (warn `app.channel_connection.callback_check.gave_up`). With the doubling wait the eight tries span about two hours (1 + 2 + 4 + 8 + 16 + 32 + 60 min), riding out an outage while a check that can never succeed stops being worked. A failure no later try gets past (a token that cannot be decrypted, a malformed answer) fails at once.
- **Consequences of change**:
  - Decreasing → a long Meta outage fails more deauthorize and data-deletion checks (the connection is then neither revoked nor confirmed).
  - Increasing → a hopeless check spends more Meta calls before it is closed.
- **Last reviewed**: 2026-12-06

## CHANNEL_CONNECTION_CALLBACK_CHECK_RETRY_BASE_DELAY_MS

- **Value**: 60 000 ms (1 minute), doubling on each later deferred try (`channelConnectionCallbackCheckRetryDelayMs`)
- **Source**: [src/domains/app/sub-domains/channel-connection/channel-connection-check.constants.ts](src/domains/app/sub-domains/channel-connection/channel-connection-check.constants.ts)
- **Rationale**: A deferred check moves its `next_attempt_at` this far forward after its first try (B-02); the duty reads only due checks, earliest next try first, so newer checks reach the front meanwhile — the duty runs every minute, so one minute is its natural step.
- **Consequences of change**:
  - Decreasing → below the duty's one-minute period, no effect on its order; more retries inside a short throttle.
  - Increasing → a check after a one-minute blip waits longer for its answer.
- **Last reviewed**: 2026-12-06

## CHANNEL_CONNECTION_CALLBACK_CHECK_RETRY_MAX_DELAY_MS

- **Value**: 3 600 000 ms (1 hour)
- **Source**: [src/domains/app/sub-domains/channel-connection/channel-connection-check.constants.ts](src/domains/app/sub-domains/channel-connection/channel-connection-check.constants.ts)
- **Rationale**: The doubling wait between two tries of a callback check stops here (B-02) — Meta's usage windows are an hour long, so a wait past it adds delay without a better chance.
- **Consequences of change**:
  - Decreasing → the late tries come sooner, and the eight tries span less time.
  - Increasing → the eight tries span more of a long outage, and a check's answer can wait longer.
- **Last reviewed**: 2026-12-06

## CHANNEL_CONNECTION_UNPICKED_KEEP_DAYS

- **Value**: 7 days
- **Source**: [src/domains/app/sub-domains/channel-connection/workers/channel-connection-token-check.constants.ts](src/domains/app/sub-domains/channel-connection/workers/channel-connection-token-check.constants.ts)
- **Rationale**: A Meta login nobody picked an account from (feat-meta-connect-flow CN9, C-D3) is revoked by the daily token check, and its token deleted, once its last login that shared an account (a login sharing nothing keeps the clock, C-D21) is this old and it still has no account that is not revoked — one guarded statement, so a pick racing it wins or finds it revoked. A week lets an owner come back to the picker (route 151) without logging in again.
- **Consequences of change**:
  - Decreasing → an owner who left the picker for a few days logs in again.
  - Increasing → unused Meta tokens stay live longer.
- **Last reviewed**: 2026-11-26

## INSTAGRAM_SENDING_REPAIR_CONCURRENCY

- **Value**: 25 jobs at once in one process
- **Source**: [src/domains/app/sub-domains/instagram-sending/workers/instagram-sending-watch.constants.ts](src/domains/app/sub-domains/instagram-sending/workers/instagram-sending-watch.constants.ts)
- **Rationale**: The repair worker gives every scheduler on `instagram-sending-repair` its own job place (feat-instagram-dm-sending P94, the R47 × R48 merge) — the month wake and the plan-stop backup, the three watches, the nineteen every-minute repair duties (change-instagram-ux-polish added the mention text repair and the reply settle) and the canary — so a duty working its 40 s budget never holds another back, the 10-second outage watch above all. The places hold no Postgres: every database unit waits for a slot of the `instagram-database` limiter.
- **Consequences of change**:
  - A duty added to or removed from the repair queue changes this number — `scheduler.unit.test.ts` pins it to the queue's scheduler count.
  - Decreasing below the scheduler count → a long duty delays the others (and the outage watch).
- **Last reviewed**: 2026-11-30

## INSTAGRAM_SEND_REPAIR_DUTY_OFFSET_SECONDS

- **Value**: 3 seconds between two neighbouring repair duties' starts (duty index × 3 s — seconds 0–54 for the nineteen)
- **Source**: [src/domains/app/sub-domains/instagram-sending/workers/instagram-send-repair-duties.processor.ts](src/domains/app/sub-domains/instagram-sending/workers/instagram-send-repair-duties.processor.ts) (domain-local constant; `instagramSendRepairDutyCron` builds each duty's six-field cron `<offset> * * * * *`)
- **Rationale**: The nineteen every-minute repair duties all started at second 0 and asked for the same three `instagram-database` limiter slots at once, at a class above DM sends and intake (fix-instagram-pipeline-tuning T2, P-D6). A stable offset per duty — its index in `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES` — spreads those asks over the minute while each duty still runs once a minute at the same second.
- **Consequences of change**:
  - Increasing → at 4 s the nineteenth duty would start past second 59; `instagramSendRepairDutyCron` refuses an offset past the minute, so a larger gap needs fewer duties (3 s fits twenty).
  - Decreasing → the starts bunch up again toward second 0.
  - Reordering `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES` moves the duties' seconds — `scheduler.unit.test.ts` pins them.
- **Last reviewed**: 2026-12-01

## INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT / INSTAGRAM_COMMENT_REPLY_CHECK_AFTER_MINUTES / INSTAGRAM_COMMENT_REPLY_CHECK_RETRY_MINUTES / INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES

- **Value**: 3 reads at +2, +6 and +15 minutes after the reply; an uncounted wait of 5 minutes; a 60-minute cap
- **Source**: [src/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.constants.ts](src/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.constants.ts)
- **Rationale**: A team reply (route 176) Meta did not answer is kept `unconfirmed` and never re-sent (change-instagram-ux-polish CM1–CM3, U-D10); the `repair-comment-reply-settle` duty reads the comment's replies up to three times over about 15 minutes to catch Meta's late publish (found → answered by the team, not found three times → its earlier state). Meta down, busy or the pace at `wait` moves a read on 5 minutes without counting (also the claim's hold, so a lost task comes due again); past the hour the reply counts as settled wherever it is read, so an outage never keeps a second reply refused (`409 instagram_comment_reply_unconfirmed`) for long.
- **Consequences of change**:
  - The `chk_instagram_comments_reply_check_count` CHECK holds the count (a forward migration).
  - More or later reads → more Meta reads per silent reply and a longer `unconfirmed` window; a shorter cap → a late publish may settle as not posted.
- **Last reviewed**: 2026-11-30

## INSTAGRAM_COMMENT_REPLY_LOCK_TTL_SECONDS

- **Value**: 60 seconds
- **Source**: [src/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.constants.ts](src/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.constants.ts)
- **Rationale**: Two team members replying to the same comment at the same moment with different idempotency keys could both post (fix-instagram-pipeline-tuning T4, P-D8). Route 176 holds a per-comment Redis lock over its whole write — from before the comment is read and its unconfirmed check until the row is saved (P-D13), so a reply arriving right after a maybe-sent one reads it as unconfirmed. The locked section is the Meta Graph call (10 s timeout, no retry) plus a handful of database statements each capped at 5 s (the HTTP statement timeout); 60 s covers that worst case and a slow release (30 s did not once the save moved inside). The lock is released in a `finally` as soon as the row is saved, so the TTL only matters for a process that died holding it. A second reply while it is held is `409 instagram_comment_reply_in_progress`; a transient Redis error → the reply goes ahead (fail open; the release is still tried).
- **Consequences of change**:
  - Shorter than the locked section → a second reply could pass while the first is still with Meta or being saved.
  - Longer → after a crash mid-write the comment refuses new replies until the lock expires.
- **Last reviewed**: 2026-12-01

## INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT / INSTAGRAM_MENTION_TEXT_REREAD_AFTER_MINUTES / INSTAGRAM_MENTION_TEXT_REREAD_HOLD_MINUTES

- **Value**: 3 more reads at +15 minutes, +2 hours and +24 hours after the mention; a 15-minute uncounted hold
- **Source**: [src/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.constants.ts](src/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.constants.ts)
- **Rationale**: A mention whose intake read failed is stored without its text (change-instagram-ux-polish MN4, U-D12); the `repair-mention-text-reread` duty (only while `SENDING_ENABLED`) reads Meta again past a short outage, a long one and a day, within the 90-day keep, then gives up and the list shows "open on Instagram". Meta's usage at 80 % (`INSTAGRAM_MENTION_TEXT_REREAD_USAGE_STOP_PERCENT`, the missed-comment look's line) moves a read on 15 minutes uncounted, so DMs always win.
- **Consequences of change**:
  - The `chk_instagram_mentions_text_reread_count` CHECK holds the count (a forward migration).
  - Increasing → more background Meta calls per blank mention; shorter spacing → fewer outages ridden out.
- **Last reviewed**: 2026-11-30

## INSTAGRAM_INSIGHT_CATCH_UP_DAYS / INSTAGRAM_INSIGHT_CATCH_UP_USAGE_STOP_PERCENT

- **Value**: 7 ended days; stop at 80 % Meta usage
- **Source**: [src/domains/app/sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.constants.ts](src/domains/app/sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.constants.ts)
- **Rationale**: After the day's snapshot the daily task fills the account's missed days among the last 7 ended days, oldest first, only later than its first snapshot (change-instagram-ux-polish IS5, U-D8 — replacing "a day still missing is a gap"); a post's missed day stays a gap. The catch-up stops at the missed-comment look's 80 % line, below the senders' wait.
- **Consequences of change**:
  - `1` turns the catch-up off (yesterday is the task's own day) — the switch if Meta answers no past day (owner test NO1).
  - A wider window → more background Meta reads after an outage.
- **Last reviewed**: 2026-11-30

## FAST_LANE_SETTINGS.contactHeldWakeMax

- **Value**: 20 messages
- **Source**: [src/domains/app/sub-domains/instagram-sending/instagram-sending.constants.ts](src/domains/app/sub-domains/instagram-sending/instagram-sending.constants.ts)
- **Rationale**: "Wake a contact's held messages" (fix-instagram-automation-test-run SN7) — a released conversation, route 159 clearing the holder, the idle release — promotes her oldest waiting fast messages at once and wakes the account's lanes; the rest go on their own delay or the repair.
- **Consequences of change**:
  - Increasing → a longer wake after each release; decreasing → more of her held messages wait for their own delay.
- **Last reviewed**: 2026-11-30

## HEALTH_DELIVERY_FAILING_MIN_SETTLED / HEALTH_DELIVERY_FAILING_SHARE / HEALTH_DELIVERY_WINDOW_HOURS

- **Value**: at least 20 automation messages settled in the last 24 hours, 25 % or more of them failed
- **Source**: [src/domains/app/sub-domains/health-problem/health-problem.constants.ts](src/domains/app/sub-domains/health-problem/health-problem.constants.ts)
- **Rationale**: `delivery_failing` (feat-automation-health HP4, H-D13): below 20 messages one or two failures swing the share; a healthy automation fails a few percent (people who block or never consented), a quarter means something systematic.
- **Consequences of change**:
  - Lower thresholds → earlier, noisier alerts for small automations; higher → a small or mildly failing automation never degrades.
- **Last reviewed**: 2026-12-01

## HEALTH_DELIVERY_STOPPED_GRACE_MINUTES

- **Value**: 30 minutes
- **Source**: [src/domains/app/sub-domains/health-problem/health-problem.constants.ts](src/domains/app/sub-domains/health-problem/health-problem.constants.ts)
- **Rationale**: `delivery_stopped` (HP4) counts only runs older than this — a run a minute old may still be waiting in its lane for its first message.
- **Consequences of change**:
  - Lower → false stops on busy lanes; higher → a real stop is seen later.
- **Last reviewed**: 2026-12-01

## HEALTH_PROBLEM_RESOLVED_KEEP_DAYS

- **Value**: 90 days after `resolved_at`
- **Source**: [src/domains/app/sub-domains/health-problem/health-problem.constants.ts](src/domains/app/sub-domains/health-problem/health-problem.constants.ts)
- **Rationale**: Three months of problem history for route 3 (HP11); open episodes stay while open. The daily clean-up deletes the rest.
- **Consequences of change**:
  - Longer → a bigger table; shorter → less history.
- **Last reviewed**: 2026-12-01

## CONTACT_CHAT_WINDOW_MS / CONTACT_AD_CHAT_WINDOW_MS

- **Value**: 24 h − 15 min after her last DM, story reply or tap; 7 days − 15 min after her first message following a Click-to-Direct ad
- **Source**: [src/domains/app/sub-domains/contact/contact.constants.ts](src/domains/app/sub-domains/contact/contact.constants.ts), the rule in [contact-chat-window.util.ts](src/domains/app/sub-domains/contact/contact-chat-window.util.ts)
- **Rationale**: Meta's standard messaging window (feat-automation-health AW1–AW3; Meta's Instagram Login messaging page, checked 2026-12-01: "the window may last up to 7 days from that message"). Her window ends at the later of the two; the 15-minute margin keeps a send that queues near the end inside it. One rule — every sender, read and filter calls it (a policy test pins it).
- **Consequences of change**:
  - Longer → sends Meta refuses as outside the window; shorter → messages skipped as `window_closed` that Meta would have taken.
- **Last reviewed**: 2026-12-01
