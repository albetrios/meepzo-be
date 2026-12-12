# KICKOFF — fix-dependency-security-2026-12-09-lhaj

## 1. Header

Iteration `fix-dependency-security-2026-12-09-lhaj` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `b1b287946209`) · Schema-routes — · 2026-12-09.

## 2. Goal and scope

The dependency tree and the deployed surface scan clean. On main (2026-12-09) `pnpm audit` reports 31 transitive
advisories (25 high, 5 moderate, 1 low) in `tar`, `minimatch`, `ws`, `dompurify` and `glob`; every Dependabot PR since
the launch closed red — the open one, PR #27 (40 non-major updates), fails Typecheck and Build verify (the Stripe
`apiVersion` literal), Security audit, the two unit lanes, the tenancy + billing + upload lane, Actionlint and
Dependency review; and the code-scanning page (CodeQL `security-extended`, Trivy `trivy-config` / `trivy-api` /
`trivy-worker`) cannot be read from this session (HTTP 403), so the same tools at CI's versions run locally.

In scope: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` (`overrides`); `src/infrastructure/payment/stripe.client.ts`
(the API version); the PR CI blockers that predate the update — the two unit tests that reach Postgres, the membership
integration test's `documentation_url`, `cleanup-ghcr.yml`'s SC2337, `tooling/semgrep/rules.yml`'s unanchored exclude;
every finding of the local CodeQL / Trivy / semgrep runs on the deployed surface; the docs and skills that name a
changed version or override.

Out of scope ([BRIEF](intake-files/BRIEF.md) › Out of scope): major upgrades that are not the sole fix for an advisory;
repository settings (the dependency graph, the GitHub App's alert permissions); the non-dependency CI issues (#4, #9,
#14, #15, #22) and #8's meepzo-fe mirror check; meepzo-fe; routes, tables, env vars, behaviour.

## 3. Locked decisions

- Full sweep, lite fix, backend only, `fix/dependency-security` ([U-D1](plans/decisions.md), [U-D2](plans/decisions.md)).
- Commit locally after each green row; push once, after the freeze; the user raises the PR ([U-D3](plans/decisions.md), RED).
- The user's `/goal` (2026-12-09) is the lite plan's go: rows run on ([U-D4](plans/decisions.md)).
- Transitive advisories by scoped `overrides`, never an open-ended floor ([U-D5](plans/decisions.md)); majors deferred
  ([U-D6](plans/decisions.md)); the Stripe API version moves only within `.endive` ([U-D7](plans/decisions.md)).

## 4. Features and order

One flow. R1 (updates) → R2 (overrides, audit zero) → R3 (PR CI blockers that predate the update) → R4 (code-scanning
findings) → R5 (close). R2 depends on R1's lockfile; R4's Trivy image scan runs on R1 + R2's tree.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Apply the pending non-major updates — Dependabot PR #27's set, each at the newest version in its major — with `pnpm update`; fix what breaks: `STRIPE_API_VERSION` to the SDK's `LatestApiVersion` within `.endive` (U-D7), typecheck, build | change | — | be-dependency-security | AC-2, AC-3 | Claude | planned |
| R2 | Scoped `overrides` for what the updates leave: `ws@<8.23.0` → `^8.23.0`; `minimatch@>=11.0.0 <11.0.10` → `^11.0.10` and the `@stryker-mutator/core>minimatch` entry raised to `^11.0.10`; `@quobix/vacuum>tar` → `^8.0.2` (its only use is the denied postinstall); `@stoplight/spectral-ruleset-bundler>@rollup/plugin-commonjs` → `^29.1.0` (drops glob 7; peer rollup ^2.68 kept); each with its advisory comment; remove any entry no longer needed | change | R1 | be-dependency-security | AC-1 | Claude | planned |
| R3 | PR CI blockers that predate the update: `instagram-analytics.service.unit.test.ts` passes an `outcomes` repository mock; `instagram-webhook-event.service.unit.test.ts` mocks the inline `InstagramAccountRepository`; the membership seat-limit test's `documentation_url` (reproduce, then fix the cause); `cleanup-ghcr.yml` SC2337 (no `grep -q` in a pipeline); `tooling/semgrep/rules.yml` exclude anchored explicitly | change | R1 | be-test-generator, be-code-quality-guard | AC-4, AC-5 | Claude | planned |
| R4 | Code-scanning findings: CodeQL `security-extended` with `.github/codeql/codeql-config.yml` (its query filters applied), Trivy `trivy-api` / `trivy-worker` on the built images (CRITICAL, HIGH, ignore-unfixed — CI's flags), semgrep's deployed-`src/` hits — each fixed, or suppressed at the narrowest scope with a written reason | change | R1, R2 | be-production-hardening-guard, be-code-quality-guard | AC-6 | Claude | planned |
| R5 | Close — `pnpm ci:local --selected`, the application-role tests, `pnpm sonar:scan`, `/be-pre-merge-review`, `plans/acceptance.md`, `pnpm iteration:test-report`, `done` → `frozen`, then the one push (U-D3) | flow | R1–R4 | be-kickoff-iteration | AC-1–AC-7 | Claude | planned |

## 6. Requirements index

`flow.dependency-security` (AC-1–AC-7); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). No table, no route, no background work — no `db-changes.md`,
`route-changes.md` or `worker-changes.md`.

## 7. Open AMBER items

U-D5 (the override shapes), U-D6 (majors deferred), U-D7 (Stripe `.endive`), U-D8 (the local scans stand in for the
alert pages), U-D9 (Dependency review needs a repository setting) — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its rows; the Close gates green;
`plans/test-report.md`; Status `done`, then `frozen`; the branch pushed once.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-7). The change touches `package.json` / `pnpm-lock.yaml`,
which the test selection treats as reaching everything, so the full suite is expected at Close; the candidate tests
per row come from `pnpm test:select`. The Close writes `plans/test-report.md` (`pnpm iteration:test-report`).
