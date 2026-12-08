# Pre-merge review — fix-broadcast-missing-automation-2026-12-07-mesw

2026-12-07 · `/be-pre-merge-review` over the uncommitted working tree (`git diff HEAD` + untracked) ·
reviewers: be-sql-design-reviewer, be-rls-reviewer, be-idempotency-reviewer,
be-production-hardening-reviewer, be-verifier (static gates only — no test runs, P-D7).

## Findings (critical first)

No critical or major finding.

- **minor** · `src/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.ts:399`
  (the notice: `broadcast-automation-check.service.ts:72`) · retry behaviour / failure isolation —
  the chat-opens match runs inside the webhook intake event's unit (and the run engine's run-end
  commit); a throwing `broadcast.stopped` notice (recipient or locale lookup, `ConfigurationError`)
  rolls back the contact's whole inbound processing and retries the event, up to the DLQ →
  fix: the repo precedent `instagram-conversation-notice.service.ts:88-118` — the notice in
  `withSavepoint` + `catch` → `logger.warn` (be-workers-events). *production-hardening reviewer;
  confirmed by reading the code.*
- **minor** · `src/domains/app/sub-domains/broadcast/broadcast.overview.md:63` · docs match code —
  `scheduled --> cancelled: … automation_gone` cannot happen: every caller acts only on `sending`
  (`buildAudiencePiece` returns early otherwise, `broadcast-recipient.service.ts:206`) or
  `waiting_for_chats`; the start duty moves `scheduled → sending` first → fix: restore
  `scheduled --> cancelled: route 76 or plan_feature_off` (be-overview-doc-maintainer). *verifier;
  confirmed.*
- **nit** · `migrations/20261207120000_app_broadcasts_cancel_reason_automation_gone.sql:12` · header
  accuracy — "metadata-only", but the re-added CHECK scans the table (no cost here: `app.broadcasts`
  is not on `origin/main`, verified) → fix: reword (be-db-migration-maintainer). *SQL design reviewer.*
- **nit** · `docs/openapi/*.json` (gitignored, local only) · `pnpm docs:check` exits 1 — the local
  spec predates R4's `broadcast.stopped` → fix: `pnpm docs:all` (output not committed). *verifier;
  confirmed.*

Dropped (nit cap): the DROP + ADD as two `ALTER TABLE` statements instead of one (newer style).

## Verifier

**PASS.** Static: typecheck, lint (3401 files), `tsdoc:check` 0/0, `validate:domain`,
`db:migrate:lint` 0 violations, `routes:catalog:check` — all exit 0; `docs:check` exit 1 (nit above).
Every post-Send path that builds segment SQL goes through the check (piece :240, chat-opens :399,
matched count `broadcast.service.ts:535`; the start duty and the audience resume go through the
piece). Route 82 with a purged automation still answers the existing 400 (`foreignConditionIdError`),
never the new throw. en/es key parity holds. Untested: the real notice path (the db-unit tests mock
`notifyOrganizationKind`) → the step 8 replay (AC-6).

## Satisfied

- **SQL design** — constraint name, schema ↔ migration ↔ constant agree, `automation_gone` fits
  `varchar(16)`, waiver valid (table undeployed, same as `20261127140000`).
- **RLS** — the cancel's `RETURNING` sub-select on `tenancy.organizations` returns the row whenever
  the UPDATE moved one (the broadcasts policy resolves its organization through the same RLS);
  every caller runs in a `PRINCIPAL_SCOPE.JOB` context; the notice joins the same unit.
- **Idempotency** — a refused Send writes and caches nothing; the same key replays a fresh 422 and
  can send once the draft is fixed; fingerprint and status order unchanged.
- **Production hardening** — rolling deploy safe (migrate before deploy, widened list); log line has
  public ids only; at most one notice per broadcast (guarded cancel + dedupe key); lock order kept.

## Gates (P-D7 picks)

`test:global` 177/177 · `test:rls-role:changed` exit 0 but **selected nothing** (the change is
uncommitted) · `sonar:scan` 0 issues / 0 hotspots · `ci:local --selected` skipped by the user.

## Resolution (2026-12-07, the user's choice: fix all)

All four fixed — see [AS-BUILT › Pre-merge review](../AS-BUILT.md). Fix-round tests (the user's picks):
28/28 across 5 broadcast files (incl. the new failed-notice case) and `test:global` 177/177; static
gates green, `docs:check` in sync.
