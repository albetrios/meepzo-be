`src/tests/e2e/`

# End-to-end tests

## Purpose

The narrow set of full-platform flows we want a single-file regression for: billing onboarding, GDPR data-export + deletion, invitation accept-and-paint. These tests exercise the same Fastify + Postgres + Redis stack as the integration suite, but each test file represents a single user journey from anonymous → action → final state.

Vitest project: `e2e` (configured in [tooling/vitest/projects.ts](tooling/vitest/projects.ts)).

This is intentionally a small suite. The bulk of regression coverage lives in domain-scoped tests (`src/domains/<domain>/__tests__/<domain>.test.ts`) and integration tests (`src/tests/integration/`).

## Test types

- **User journey tests** — onboarding, data export, deletion, etc., each in its own file.
- **Plan flows** — `plan-move-down.e2e.test.ts` (a move down at the period end: route 103, the signed Stripe webhook, the app's plan-change task) and `trial.e2e.test.ts` (a trial started before change-flowdm-no-limits, run to its end: the trial notices, the trial end with and without a card, a failed payment; `is_trial` on route 102 makes a paid subscription, never a trial); both deliver Stripe through `helpers/stripe-subscription-event.helper.ts`.
- **Account security flow** — `account-security.e2e.test.ts` (change-sign-in R8: a person with 2FA, signed in on two trusted browsers, re-signs in with a settled passkey, revokes the other browser's trusted device and moves their email — the other sessions end, this browser and its device stay — with each new action in the audit trail in order; and a passkey not settled yet, whose weak re-sign-in the strong gate refuses with a 403).

## How to run

```bash
pnpm compose:up && pnpm compose:wait
pnpm db:migrate
pnpm test:e2e
```

## Fixtures and helpers

Same as integration tests — see [src/tests/integration/integration.overview.md](src/tests/integration/integration.overview.md).

## Dependencies

- **Postgres** + **Redis** — required.
- **No outbound HTTP** — Stripe / Resend / S3 calls are mocked.

## Failure modes

- **Flaky billing onboarding** → typically a Stripe stub mismatch; check the contract test in `contract/` for an expected-payload diff.
- **Data export fails to find rows** → cross-domain reads expect minimal seed data; run `pnpm db:seed` before running locally.
