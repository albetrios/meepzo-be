# Environment variable catalog

> **Generated** by `pnpm env:catalog` from `ENV_VAR_REGISTRY` + the env schema. Do not edit by hand.
> `pnpm env:catalog:check` verifies it is in sync (CI gate).

Allowed values + description come from the explicit registry; the **default** and **required/optional**
status are read from each Zod field, so this can never disagree with what boots. Registry coverage:
**34 / 271** variables migrated to an explicit `{ allowed, description }` entry.

| Variable | Allowed values | Default | In registry | Description |
| --- | --- | --- | :---: | --- |
| `ALLOWED_ORIGINS` | — | — *(required)* |  | — |
| `API_DOCS_BASE_URL` | — | — *(optional)* |  | — |
| `API_REFERENCE_ALLOW_PRODUCTION` | — | `false` |  | — |
| `AUDIT_EXPORT_BATCH_SIZE` | — | `5000` |  | — |
| `AUDIT_EXPORT_CRON` | — | — *(optional)* |  | — |
| `AUDIT_EXPORT_ENABLED` | — | `false` |  | — |
| `AUDIT_EXPORT_S3_PREFIX` | — | `audit/export` |  | — |
| `AUDIT_OUTBOX_DRAIN_BATCH_SIZE` | — | — *(optional)* |  | — |
| `AUDIT_OUTBOX_DRAIN_CRON` | — | — *(optional)* |  | — |
| `AUDIT_OUTBOX_DRAIN_MAX_ATTEMPTS` | — | — *(optional)* |  | — |
| `AUDIT_RETENTION_CRON` | — | — *(optional)* |  | — |
| `AUDIT_RETENTION_DAYS` | — | `365` |  | — |
| `AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED` | — | `true` |  | — |
| `AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS` | — | `43200` |  | — |
| `AUTH_SESSION_CLEANUP_CRON` | — | — *(optional)* |  | — |
| `AUTH_SESSION_IDLE_TIMEOUT_SECONDS` | — | `1800` |  | — |
| `AUTH_SESSION_RETENTION_DAYS` | — | `30` |  | — |
| `BACKLOG_ALERTS_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Step 0 of the DM engine hardening: the backlog alert duties (repair-duty age reporting beyond the metrics, the canary). Off keeps the previous behaviour. |
| `BILLING_DUNNING_GRACE_DAYS` | — | `14` |  | — |
| `BILLING_PERIOD_COUNTERS_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Step 1 of the DM engine hardening: counting the DM quota by billing period, delta counters, the in-memory Meta usage meter and the write-through caches. Off keeps the previous behaviour. |
| `BLOCK_DISPOSABLE_EMAIL` | — | `true` |  | — |
| `CAPTCHA_BYPASS_ALLOWED` | — | `false` |  | — |
| `CAPTCHA_BYPASS_HEADER` | — | — *(optional)* |  | — |
| `CAPTCHA_FAIL_OPEN` | — | `false` |  | — |
| `CAPTCHA_PROVIDER` | — | `disabled` |  | — |
| `CAPTCHA_SECRET` | — | — *(optional)* |  | — |
| `COMMIT_DISPATCH_RECOVERY_CRON` | — | — *(optional)* |  | — |
| `COOKIE_SAMESITE` | — | `strict` |  | — |
| `COOKIE_SECURE` | — | `true` |  | — |
| `DATABASE_CONNECTION_BUDGET_ENFORCED` | — | `true` |  | — |
| `DATABASE_HTTP_STATEMENT_TIMEOUT_MS` | — | `5000` |  | — |
| `DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS` | — | — *(optional)* |  | — |
| `DATABASE_LOCK_TIMEOUT_MS` | — | `3000` |  | — |
| `DATABASE_MAINTENANCE_POOL_MAX` | — | `10` |  | — |
| `DATABASE_MAINTENANCE_URL` | — | — *(required)* |  | — |
| `DATABASE_MIGRATION_URL` | — | — *(optional)* |  | — |
| `DATABASE_OPERATOR_URL` | — | — *(optional)* |  | — |
| `DATABASE_POOL_ACQUIRE_TIMEOUT_MS` | integer 0–60000 (ms; 0 disables) | `10000` | ✓ | Deadline for a unit of work to get a pooled connection. Past it the caller gets 503 + Retry-After, and a connection that arrives later rolls the transaction back unrun. |
| `DATABASE_POOL_ACTIVE_CRITICAL_RATIO` | — | `0.95` |  | — |
| `DATABASE_POOL_ACTIVE_WARN_RATIO` | — | `0.8` |  | — |
| `DATABASE_POOL_ALERT_CONSECUTIVE_POLLS` | — | `2` |  | — |
| `DATABASE_POOL_ALERT_POLL_INTERVAL_MS` | — | `5000` |  | — |
| `DATABASE_POOL_CLUSTER_CRITICAL_RATIO` | — | `0.95` |  | — |
| `DATABASE_POOL_CLUSTER_WARN_RATIO` | — | `0.8` |  | — |
| `DATABASE_POOL_CONNECT_TIMEOUT_SECONDS` | — | — *(optional)* |  | — |
| `DATABASE_POOL_IDLE_TIMEOUT_SECONDS` | — | — *(optional)* |  | — |
| `DATABASE_POOL_MAX` | — | `80` |  | — |
| `DATABASE_POOL_MAX_LIFETIME_SECONDS` | — | — *(optional)* |  | — |
| `DATABASE_RLS_SAFETY_ENFORCED` | — | `true` |  | — |
| `DATABASE_SSL_ENABLED` | — | `true` |  | — |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | — | — *(optional)* |  | — |
| `DATABASE_STATEMENT_TIMEOUT_MS` | — | — *(optional)* |  | — |
| `DATABASE_TLS_ENFORCED` | — | `true` |  | — |
| `DATABASE_URL` | — | — *(required)* |  | — |
| `DATABASE_WORKER_LOCK_TIMEOUT_MS` | — | `30000` |  | — |
| `DATABASE_WORKER_STATEMENT_TIMEOUT_MS` | — | `300000` |  | — |
| `DEPLOYMENT_API_REPLICA_COUNT` | — | — *(optional)* |  | — |
| `DEPLOYMENT_TOTAL_REPLICA_COUNT` | — | — *(optional)* |  | — |
| `DEPLOYMENT_WORKER_REPLICA_COUNT` | — | — *(optional)* |  | — |
| `DLQ_AUTO_RETRY_BATCH_SIZE` | — | `20` |  | — |
| `DLQ_AUTO_RETRY_COOLDOWN_MINUTES` | — | `30` |  | — |
| `DLQ_AUTO_RETRY_CRON` | — | — *(optional)* |  | — |
| `DLQ_AUTO_RETRY_ENABLED` | — | `true` |  | — |
| `DLQ_AUTO_RETRY_MAX_COUNT` | — | `3` |  | — |
| `DLQ_DEPTH_CRON` | — | — *(optional)* |  | — |
| `DLQ_DEPTH_WARN_THRESHOLD` | — | `10` |  | — |
| `EMAIL_FROM_ADDRESS` | — | — *(optional)* |  | — |
| `EMAIL_FROM_NAME` | — | — *(optional)* |  | — |
| `ENABLE_API_REFERENCE` | — | `false` |  | — |
| `ENABLE_MCP_SERVER` | — | `false` |  | — |
| `ENABLE_QUEUE_DASHBOARD` | — | `false` |  | — |
| `ENABLE_QUEUE_DASHBOARD_MUTATIONS` | — | `false` |  | — |
| `ENABLE_RESPONSE_ENCRYPTION` | — | `false` |  | — |
| `FAIR_SENDING_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Step 5 of the DM engine hardening: admission before enqueue, jittered backoff, the organization-scoped app-limit stop, per-conversation intake and the fair webhook store. Off keeps the previous behaviour. |
| `FASTIFY_CONNECTION_TIMEOUT_MS` | integer 0–600000 (optional; unset or 0 disables) | — *(optional)* | ✓ | Socket inactivity timeout in milliseconds; when set, at least DATABASE_POOL_ACQUIRE_TIMEOUT_MS + STRIPE_HTTP_TIMEOUT_MS. |
| `FASTIFY_HEADERS_TIMEOUT_MS` | integer 1000–600000 (optional) | — *(optional)* | ✓ | Fastify headers timeout in milliseconds. |
| `FASTIFY_KEEP_ALIVE_TIMEOUT_MS` | integer 1000–600000 (optional) | — *(optional)* | ✓ | Fastify keep-alive timeout in milliseconds. |
| `FASTIFY_REQUEST_TIMEOUT_MS` | integer 1000–600000 (optional) | — *(optional)* | ✓ | Fastify request timeout in milliseconds. |
| `FRONTEND_URL` | — | — *(optional)* |  | — |
| `GLOBAL_ADMIN_ACCESS_TOKEN_EXPIRY_SECONDS` | — | `300` |  | — |
| `GLOBAL_ADMIN_EMAILS` | — | — *(optional)* |  | — |
| `HEALTH_VERBOSE_BODY_ENABLED` | — | `false` |  | — |
| `HOSTED_DEPLOYMENT` | — | `false` |  | — |
| `HSTS_INCLUDE_SUBDOMAINS` | — | `false` |  | — |
| `HSTS_PRELOAD_REGISTERED` | — | `false` |  | — |
| `HTTP_BIND_HOST` | non-empty string (host or IP) | `0.0.0.0` | ✓ | Fastify HTTP bind address (the worker health server also binds here). |
| `HTTP_SERVER_TIMING_ENABLED` | true \| false (or 1 \| 0) | `true` | ✓ | Emit a Server-Timing response header carrying total server-side processing time. |
| `I18N_REPORT_MISSING_KEYS` | — | `true` |  | — |
| `IDEMPOTENCY_CARDINALITY_CRITICAL_THRESHOLD` | — | `200000` |  | — |
| `IDEMPOTENCY_CARDINALITY_CRON` | — | — *(optional)* |  | — |
| `IDEMPOTENCY_CARDINALITY_SCAN_MAX` | — | `200000` |  | — |
| `IDEMPOTENCY_CARDINALITY_WARN_THRESHOLD` | — | `50000` |  | — |
| `IDEMPOTENCY_PER_ACTOR_CAP` | — | `1000` |  | — |
| `IDEMPOTENCY_PER_ACTOR_CAP_WINDOW_SECONDS` | — | `3600` |  | — |
| `INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID` | an organization public id (`org_` + 21 lower-case letters or digits); unset by default | — *(optional)* | ✓ | The synthetic canary's organization (fix-dm-engine-hardening R8b): its Instagram messages go through the dry-run sender (no Meta call, a `mid.canary.<uuid>` id), and the canary duty sends one message every 10 minutes through it while BACKLOG_ALERTS_ENABLED is on, setting instagram_canary_last_pass_timestamp_seconds on each full pass. Unset, no organization is the canary. |
| `INVITATION_MAX_PENDING_PER_ORG` | — | `100` |  | — |
| `JWT_PRIVATE_KEY` | — | — *(required)* |  | — |
| `JWT_PUBLIC_KEY` | — | — *(required)* |  | — |
| `JWT_SIGNING_KID` | — | `default` |  | — |
| `LAPSED_PLAN_READ_ONLY_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Read-only mode for lapsed paid plans: a TEAM organization whose paid plan lapsed reports plan_access read_only once its grace ends (BILLING_DUNNING_GRACE_DAYS after the period end), and a cancelled paid plan from its period end. Free never ends. While read-only, only POST /app/automations/{automation_id}/go-live and POST /app/broadcasts/{broadcast_id}/send answer 403 organization_read_only (P10); drafts, edits, pause and delete stay open, as do billing, auth, team management and data export, so the owner can always pay. Off, every organization reports plan_access active. |
| `LINK_REDIRECT_BASE_URL` | — | — *(optional)* |  | — |
| `LOG_LEVEL` | fatal \| error \| warn \| info \| debug \| trace \| silent | `info` | ✓ | Pino log level. Enum-constrained so a typo fails at boot instead of silently degrading. |
| `LOG_PRETTY` | — | `false` |  | — |
| `MAIL_OUTBOX_RECLAIM_SENDING_MINUTES` | — | `30` |  | — |
| `MAIL_OUTBOX_SWEEP_BATCH_SIZE` | — | `100` |  | — |
| `MAIL_OUTBOX_SWEEP_PENDING_MINUTES` | — | `3` |  | — |
| `MAIL_OUTBOX_SWEEPER_CRON` | — | — *(optional)* |  | — |
| `MAIL_RESERVED_DOMAIN_SKIP_ENABLED` | — | `false` |  | — |
| `MAX_TEAM_ORGANIZATIONS_PER_OWNER` | — | `20` |  | — |
| `MCP_CALL_API_ALLOW_MUTATIONS` | — | `false` |  | — |
| `MCP_CALL_API_ALLOWED_PATH_PREFIXES` | — | `` |  | — |
| `MEMBER_ROLE_MAX_PER_ORG` | — | `50` |  | — |
| `MEMBER_ROLE_TOMBSTONE_RETENTION_CRON` | — | — *(optional)* |  | — |
| `MEMBERSHIP_INVITATION_TOKEN_ECHO_ENABLED` | — | `false` |  | — |
| `MEMBERSHIP_TOMBSTONE_RETENTION_CRON` | — | — *(optional)* |  | — |
| `META_APP_ID` | non-empty string (the app ID from the Meta App Dashboard) | — *(optional)* | ✓ | The Meta app id: the client_id of the Unified Login address and its code exchange (public — the login address carries it). Unset, the Instagram routes answer 503 instagram_not_configured. |
| `META_APP_SECRET` | string of at least 32 characters (the Meta app secret; a GitHub Secret), or unset | — *(optional)* | ✓ | The Meta app's one secret: the client_secret of the code exchange, the key of every call's appsecret_proof, and the HMAC-SHA256 key that checks Meta's signed requests and the webhook's X-Hub-Signature-256. Unset, every route that needs it answers 503. |
| `META_CALLBACK_VERIFY_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Step 6 of the DM engine hardening: verifying a Meta deauthorize or data-deletion callback with a token check before revoking anything. Off keeps the previous behaviour. |
| `META_CONFIG_ID` | non-empty string (the Facebook Login for Business configuration ID), or unset | — *(optional)* | ✓ | The Unified Login configuration id (config_id of the login address): which permissions and assets the login asks for. Not secret. Unset, the Instagram routes answer 503 instagram_not_configured. |
| `META_PAGE_CONFIG_ID` | non-empty string (a second Facebook Login for Business configuration ID — the one that also requests the linked Facebook Page and pages_show_list), or unset | — *(optional)* | ✓ | The second Unified Login configuration id, for an Instagram account shared without its linked Facebook Page (Meta's temporary limit: such an account may receive no messages webhooks). It asks for the Page and pages_show_list, so the login goes through Facebook. Not secret. Routes 1 and 40 use it only when their body says with_page: true; unset, that answers 400 instagram_page_login_not_configured and the default login (META_CONFIG_ID) is unaffected. |
| `META_REDIRECT_URI` | absolute URL | — *(optional)* | ✓ | The frontend's return page of the Meta login. It must equal one of the Meta app's valid OAuth redirect URIs exactly — the code exchange sends it again. Unset, the Instagram routes answer 503 instagram_not_configured. |
| `META_WEBHOOK_VERIFY_TOKEN` | string of at least 32 characters (a GitHub Secret), or unset | — *(optional)* | ✓ | The Meta webhook's verify token: the value typed into the Meta App Dashboard's webhook setup, which Meta sends back as hub.verify_token when it checks the subscription (GET /api/v1/app/social/channel-connections/meta/webhooks/instagram). Unset, that check answers 503 instagram_webhook_not_configured — in production too, which still boots. |
| `METRICS_AUTH_REQUIRED` | — | `true` |  | — |
| `METRICS_ENABLED` | — | `true` |  | — |
| `METRICS_SCRAPE_TOKEN` | — | — *(optional)* |  | — |
| `MONTHLY_DATABASE_RESTORE_DRILL_NEON_API_KEY` | — | — *(optional)* |  | — |
| `NODE_ENV` | local \| development \| production | `local` | ✓ | Runtime environment name; names the .env file and gates the production-only refines. |
| `NOTIFICATION_RETENTION_CRON` | — | — *(optional)* |  | — |
| `NOTIFICATION_RETENTION_DAYS` | — | `90` |  | — |
| `OAUTH_APPLE_CLIENT_ID` | — | — *(optional)* |  | — |
| `OAUTH_APPLE_KEY_ID` | — | — *(optional)* |  | — |
| `OAUTH_APPLE_PRIVATE_KEY` | — | — *(optional)* |  | — |
| `OAUTH_APPLE_REDIRECT_URI` | — | — *(optional)* |  | — |
| `OAUTH_APPLE_TEAM_ID` | — | — *(optional)* |  | — |
| `OAUTH_GOOGLE_CLIENT_ID` | — | — *(optional)* |  | — |
| `OAUTH_GOOGLE_CLIENT_SECRET` | — | — *(optional)* |  | — |
| `OAUTH_GOOGLE_REDIRECT_URI` | — | — *(optional)* |  | — |
| `OPENAPI_SPEC_PATH` | — | — *(optional)* |  | — |
| `OPS_ADMIN_TOKEN` | — | — *(optional)* |  | — |
| `ORGANIZATION_API_KEY_MAX_PER_ORG` | — | `25` |  | — |
| `ORGANIZATION_API_KEY_TOMBSTONE_RETENTION_CRON` | — | — *(optional)* |  | — |
| `ORGANIZATION_NOTIFICATION_POLICY_MAX_PER_ORG` | — | `100` |  | — |
| `ORGANIZATION_NOTIFICATION_POLICY_TOMBSTONE_RETENTION_CRON` | — | — *(optional)* |  | — |
| `ORGANIZATION_TOMBSTONE_RETENTION_CRON` | — | — *(optional)* |  | — |
| `OVERLOAD_DB_ACQUIRE_WAIT_SHED_MS` | integer 0–60000 (ms; 0 disables) | `2000` | ✓ | Overload-guard shed threshold: how long the oldest unit of work may wait for a pooled connection before new requests get a 503. |
| `OVERLOAD_DB_POOL_SHED_RATIO` | number 0–10 | `10` | ✓ | Multiple of DATABASE_POOL_MAX in-flight units of work (running plus waiting for a connection) at which the overload guard sheds requests; above 1 lets a bounded queue form. |
| `OVERLOAD_MAX_EVENT_LOOP_DELAY_MS` | integer 1–60000 | `250` | ✓ | Overload-guard shed threshold: p99 event-loop delay (ms) above which requests get a 503. |
| `PASSWORD_ROUTES_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Registers the four password routes (POST /auth/login, /auth/password/forgot, /auth/password/reset, /auth/password/change). Off (the default), they are not registered and answer 404; sign-in is the email code, Google, Apple or a passkey. |
| `PERSONAL_ORGANIZATION_ENABLED` | — | `true` |  | — |
| `PORT` | integer 1–65535 | `3000` | ✓ | HTTP port the API server binds to. |
| `POSTGRES_MAX_CONNECTIONS` | — | — *(optional)* |  | — |
| `POSTGRES_RESERVED_CONNECTIONS` | — | `10` |  | — |
| `POSTHOG_HOST` | — | — *(optional)* |  | — |
| `POSTHOG_KEY` | — | — *(optional)* |  | — |
| `POSTMAN_API_KEY` | — | — *(optional)* |  | — |
| `POSTMAN_WORKSPACE_ID` | — | — *(optional)* |  | — |
| `PROCESS_RSS_WARN_THRESHOLD_MB` | — | `512` |  | — |
| `QUEUE_DASHBOARD_ALLOW_PRODUCTION` | — | `false` |  | — |
| `QUEUE_WAITING_DEPTH_WARN_THRESHOLD` | — | `1000` |  | — |
| `RAILWAY_GIT_COMMIT_SHA` | — | — *(optional)* |  | — |
| `RAILWAY_SERVICE_ID` | — | — *(optional)* |  | — |
| `RAILWAY_TOKEN` | — | — *(optional)* |  | — |
| `RAILWAY_WORKER_SERVICE_ID` | — | — *(optional)* |  | — |
| `RATE_LIMIT_IN_MEMORY_FALLBACK_ALLOWED` | — | `false` |  | — |
| `RATE_LIMIT_MAX` | — | `100` |  | — |
| `RATE_LIMIT_RELAXED_CAPS` | — | `false` |  | — |
| `RATE_LIMIT_WINDOW_MS` | — | `60000` |  | — |
| `READYZ_503_ON_OPEN_CIRCUIT` | — | `false` |  | — |
| `READYZ_QUEUE_DEPTH_503_THRESHOLD` | — | `0` |  | — |
| `REDIS_BULLMQ_URL` | — | — *(optional)* |  | — |
| `REDIS_KEY_PREFIX` | — | — *(optional)* |  | — |
| `REDIS_MEMORY_CRITICAL_RATIO` | — | `0.95` |  | — |
| `REDIS_MEMORY_WARN_RATIO` | — | `0.85` |  | — |
| `REDIS_READY_CHECK_ENABLED` | — | `true` |  | — |
| `REDIS_TLS_ENFORCED` | — | `true` |  | — |
| `REDIS_URL` | — | — *(required)* |  | — |
| `RELEASE_PLEASE_TOKEN` | — | — *(optional)* |  | — |
| `RESEND_API_KEY` | — | — *(optional)* |  | — |
| `RESEND_HTTP_TIMEOUT_MS` | — | `30000` |  | — |
| `RESEND_MAX_REQUESTS_PER_SECOND` | — | `10` |  | — |
| `RESPONSE_ENCRYPTION_CURRENT_VERSION` | — | `v1` |  | — |
| `RESPONSE_ENCRYPTION_KEY` | — | — *(optional)* |  | — |
| `RESPONSE_ENCRYPTION_KEYS` | — | — *(optional)* |  | — |
| `RESUME_SWEEPS_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Step 3 of the DM engine hardening: resuming broadcasts and bulk contact actions from their row. Off keeps the previous behaviour. |
| `S3_ACCESS_KEY_ID` | — | — *(optional)* |  | — |
| `S3_BUCKET` | — | — *(optional)* |  | — |
| `S3_CONNECTION_TIMEOUT_MS` | — | `5000` |  | — |
| `S3_ENDPOINT` | — | — *(optional)* |  | — |
| `S3_FORCE_PATH_STYLE` | — | `false` |  | — |
| `S3_MAX_ATTEMPTS` | — | `3` |  | — |
| `S3_REGION` | — | — *(optional)* |  | — |
| `S3_REQUEST_TIMEOUT_MS` | — | `15000` |  | — |
| `S3_SECRET_ACCESS_KEY` | — | — *(optional)* |  | — |
| `SCALAR_API_KEY` | — | — *(optional)* |  | — |
| `SCALAR_NAMESPACE` | — | — *(optional)* |  | — |
| `SCALAR_SLUG` | — | — *(optional)* |  | — |
| `SCALED_SWEEPS_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Step 4 of the DM engine hardening: the budgeted 7-day expiry, the due-date comment sweep, webhook hygiene and the partition safety changes. Off keeps the previous behaviour. |
| `SCHEDULER_ENABLED` | — | `true` |  | — |
| `SCHEDULER_REGISTRY_AUDIT_STRICT` | — | `true` |  | — |
| `SCHEDULER_TIMEZONE` | — | `UTC` |  | — |
| `SECRETS_ENCRYPTION_CURRENT_VERSION` | — | `v1` |  | — |
| `SECRETS_ENCRYPTION_KEY` | — | — *(required)* |  | — |
| `SECRETS_ENCRYPTION_KEYS` | — | — *(optional)* |  | — |
| `SEND_FENCE_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Step 2 of the DM engine hardening: the fenced send (the claim as the fence, Meta ids saved first, the three duplicate nets, the deploy drain, and settings version 2 so servers without the fence take no tickets). Off keeps the previous behaviour. |
| `SENDING_ENABLED` | true \| false (or 1 \| 0) | `false` | ✓ | Whether this deployment may send Instagram messages: off, no send worker, Meta-calling task or repair duty runs (webhooks are still saved). Also needs SENDING_ENVIRONMENT_ID to match the database. |
| `SENDING_ENVIRONMENT_ID` | string, 1–64 characters (e.g. production, development, local) | — *(optional)* | ✓ | This deployment's sending environment id: must equal the database's app.sending_states.environment_id, which prepareDatabase writes when the row is missing — so a restored or copied database never sends from another server. Required in production while SENDING_ENABLED is on. |
| `SENTRY_DEBUG` | — | `false` |  | — |
| `SENTRY_DSN` | — | — *(optional)* |  | — |
| `SENTRY_ENVIRONMENT` | — | — *(optional)* |  | — |
| `SENTRY_PROFILE_SAMPLE_RATE` | — | — *(optional)* |  | — |
| `SENTRY_REDUCED_SAMPLING` | — | `true` |  | — |
| `SENTRY_SLOW_TRANSACTION_MS` | — | `3000` |  | — |
| `SENTRY_TRACES_SAMPLE_RATE` | — | — *(optional)* |  | — |
| `SERVER_TIMING_COARSE` | — | `true` |  | — |
| `SESSION_ORIGIN_CSRF_REQUIRED` | — | `true` |  | — |
| `SESSION_PLACE_DATABASE_PATH` | — | — *(optional)* |  | — |
| `SHUTDOWN_DRAIN_ENABLED` | — | `true` |  | — |
| `SHUTDOWN_SKIP_SHARED_TEARDOWN` | — | `false` |  | — |
| `SHUTDOWN_TIMEOUT_MS` | — | — *(optional)* |  | — |
| `SONAR_ADMIN_PASSWORD` | — | — *(optional)* |  | — |
| `SONAR_TOKEN` | — | — *(optional)* |  | — |
| `STRIPE_HTTP_TIMEOUT_MS` | — | `30000` |  | — |
| `STRIPE_SECRET_KEY` | — | — *(optional)* |  | — |
| `STRIPE_WEBHOOK_EVENT_CATCHUP_CRON` | — | — *(optional)* |  | — |
| `STRIPE_WEBHOOK_EVENT_CATCHUP_PAGE_SIZE` | — | `100` |  | — |
| `STRIPE_WEBHOOK_EVENT_CATCHUP_WINDOW_MINUTES` | — | `60` |  | — |
| `STRIPE_WEBHOOK_EVENT_RECLAIM_BATCH_SIZE` | — | `100` |  | — |
| `STRIPE_WEBHOOK_EVENT_RECLAIM_CRON` | — | — *(optional)* |  | — |
| `STRIPE_WEBHOOK_EVENT_RETENTION_CRON` | — | — *(optional)* |  | — |
| `STRIPE_WEBHOOK_EVENT_RETENTION_DAYS` | — | `90` |  | — |
| `STRIPE_WEBHOOK_SECRET` | — | — *(optional)* |  | — |
| `STRIPE_WEBHOOK_TOLERANCE_SECONDS` | — | `150` |  | — |
| `TEAM_ORGANIZATION_ENABLED` | — | `true` |  | — |
| `TEST_DATABASE_NAME_SUFFIX` | 1–32 lower-case letters, digits or underscores (e.g. `lane_b`); unset by default | — *(optional)* | ✓ | Test harness only: isolates this checkout's test run to a lane — the test databases become `<project>_test_<suffix>` and `<project>_test_<suffix>_worker_<n>`, the wipe guard accepts only those, the database-suite lock follows them, and the Redis test namespace (and with it the BullMQ prefix) becomes `<stem>:<suffix>:worker-<n>:test:`. Unset, the unsuffixed names. |
| `TEST_MODE` | — | `false` |  | — |
| `TEST_REDIS_DATABASE` | integer 0–15; unset by default | — *(optional)* | ✓ | Test harness only: the Redis logical database the harness points `REDIS_URL` at, so a lane keeps its keys out of the dev stack's database 0. Unset, the database of `REDIS_URL` itself. |
| `TOMBSTONE_RETENTION_DAYS` | — | `90` |  | — |
| `TRUST_PROXY` | false \| 0, integer 1–10, or comma-separated IP/CIDR list | `false` | ✓ | Reverse proxies Fastify trusts for X-Forwarded-* headers: a hop count, or the proxy addresses (CIDR list). |
| `TRUST_PROXY_REQUIRED` | — | `true` |  | — |
| `UPLOAD_ALLOW_SVG` | — | `false` |  | — |
| `UPLOAD_MAX_PENDING_PER_ORGANIZATION` | — | `2000` |  | — |
| `UPLOAD_MAX_PENDING_PER_USER` | — | `100` |  | — |
| `UPLOAD_PENDING_SWEEP_CRON` | — | — *(optional)* |  | — |
| `UPLOAD_PENDING_SWEEP_GRACE_SECONDS` | — | `3600` |  | — |
| `UPLOAD_TOMBSTONE_RETENTION_CRON` | — | — *(optional)* |  | — |
| `UPLOAD_USE_PRESIGNED_POST` | — | `true` |  | — |
| `USER_DATA_EXPORT_RETENTION_CRON` | — | — *(optional)* |  | — |
| `USER_TOMBSTONE_RETENTION_CRON` | — | — *(optional)* |  | — |
| `WEBAUTHN_RP_ID` | — | — *(optional)* |  | — |
| `WEBAUTHN_RP_NAME` | — | — *(optional)* |  | — |
| `WEBHOOK_ALLOWLIST_REQUIRED` | — | `true` |  | — |
| `WEBHOOK_DELIVERY_ATTEMPT_RETENTION_CRON` | — | — *(optional)* |  | — |
| `WEBHOOK_DELIVERY_ATTEMPT_RETENTION_DAYS` | — | `30` |  | — |
| `WEBHOOK_MAX_PER_ORG` | — | `25` |  | — |
| `WEBHOOK_SECRET_ROTATION_OVERLAP_HOURS` | — | `24` |  | — |
| `WEBHOOK_TOMBSTONE_RETENTION_CRON` | — | — *(optional)* |  | — |
| `WEBHOOK_URL_ALLOWLIST` | — | — *(optional)* |  | — |
| `WORKER_CONCURRENCY` | — | `4` |  | — |
| `WORKER_CONCURRENCY_INSTAGRAM` | — | — *(optional)* |  | — |
| `WORKER_CONCURRENCY_INSTAGRAM_DATABASE_TASKS` | — | `4` |  | — |
| `WORKER_CONCURRENCY_INSTAGRAM_SEND_FAST` | — | `100` |  | — |
| `WORKER_CONCURRENCY_INSTAGRAM_SEND_SLOW` | — | `50` |  | — |
| `WORKER_CONCURRENCY_INSTAGRAM_TASKS` | — | `20` |  | — |
| `WORKER_CONCURRENCY_MAIL` | — | — *(optional)* |  | — |
| `WORKER_CONCURRENCY_NOTIFY` | — | — *(optional)* |  | — |
| `WORKER_CONCURRENCY_STRIPE` | — | — *(optional)* |  | — |
| `WORKER_CONCURRENCY_WEBHOOK` | — | — *(optional)* |  | — |
| `WORKER_HEALTH_PORT` | — | `9090` |  | — |
| `WORKER_HEALTH_STALL_TIMEOUT_MS` | — | `300000` |  | — |
| `WORKER_INSTAGRAM_DATABASE_SLOTS` | — | `3` |  | — |
| `WORKER_QUEUE_FAMILIES` | — | `all` |  | — |
