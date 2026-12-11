# Brief — the dependency tree and the deployed surface scan clean

## What changes

No screen changes. The backend's dependency tree and its security scanners go clean:

1. **`pnpm audit` reports zero findings** on the dev and the production tree (`pnpm deps:audit`,
   `pnpm deps:audit:prod`). On main on 2026-12-09 it reports 31 — 25 high, 5 moderate, 1 low — all
   transitive:
   - `tar` 7.5.22 (via `@scalar/cli` › `@quobix/vacuum`) — 22 advisories, patched in `>=8.0.2`
   - `minimatch` 11.0.3 (via `@stryker-mutator/core`) and 11.0.9 (via `@fastify/static` › `glob`,
     `@sentry/node` › `@sentry/bundler-plugins` › `glob`) — patched in `>=11.0.10`
   - `ws` 8.21.3 / 8.22.0 (via `@scalar/cli` › `@scalar/mock-server` / `void-server`) — patched in
     `>=8.23.0`
   - `dompurify` 3.4.17 (via `isomorphic-dompurify`) — patched in `>=3.5.0`
   - `glob` 7.2.3 (via `@scalar/cli` › `@stoplight/spectral-ruleset-bundler` ›
     `@rollup/plugin-commonjs`) — patched in `>=14.0.6`
2. **The pending non-major updates land.** Dependabot PR #27 ("Bump the npm-non-major group across
   1 directory with 40 updates") is red on Typecheck (`stripe.client.ts`: the pinned
   `'2026-09-30.endive'` API version no longer matches the SDK's `LatestApiVersion`), Build verify,
   Security audit, Unit + global, Unit coverage and the DB-backed matrix lanes; nine earlier
   Dependabot PRs were closed unmerged. The same non-major set (43 at `pnpm outdated` time) is applied
   here, and whatever it breaks is fixed.
3. **Code scanning reports no open finding on the deployed surface.** The repository's
   code-scanning page is fed by CodeQL (`security-extended`, `.github/codeql/codeql-config.yml`),
   Trivy (`trivy-config`, `trivy-api`, `trivy-worker` SARIF) and semgrep in PR CI. This session's
   GitHub token cannot read the alert list (HTTP 403), so the same tools at the same versions are
   run locally and every finding is fixed or recorded as a reasoned false positive.

## Why

The security page carries open Dependabot and code-scanning alerts, the main quality canary
(issue #8) names the production-tree audit as one of its failures, and every Dependabot PR since
the launch has been closed red — so the dependency tree has drifted behind its patched releases
for weeks. Operators and the team carry the risk; end users carry none of the change.

## Affected screens, entities and routes

- Screens: none
- Entities: none
- Routes: none

## Rules

- **No breaking changes by default** (be-dependency-security): patch / minor updates within the
  declared major; a transitive advisory is fixed by a scoped `overrides` entry in
  `pnpm-workspace.yaml` (never an open-ended floor), with the advisory, the fixed version and the
  pinning dependency named in a comment above it.
- A major upgrade is in scope only when it is the sole fix for an advisory; otherwise majors
  (`i18next` 27, `posthog-node` 6, `disposable-email-domains-js` 2, `light-my-request` 7, `ora` 10,
  `@types/node` 26 — Node stays 24) are recorded and deferred.
- The Stripe API version moves only within the same named major release (`.endive`), which Stripe
  documents as backward compatible; anything else needs the user.
- No route, table, env var, API contract or behaviour changes. A scanner false positive is
  suppressed only with a written reason at the narrowest scope (a query filter, a `.trivyignore`
  entry with its CVE, an inline `nosemgrep` with its rule id).

## Acceptance criteria

- [ ] `pnpm deps:audit` and `pnpm deps:audit:prod` report no known vulnerabilities.
- [ ] Every non-major update Dependabot PR #27 proposes is applied (same or newer version).
- [ ] `pnpm typecheck`, `pnpm build` and `pnpm build:check` pass.
- [ ] `pnpm validate` passes.
- [ ] The tests the change can reach pass (`pnpm ci:local --selected`), and the application-role
      lanes pass.
- [ ] Local CodeQL `security-extended` (with the repository's config) reports no open finding on
      the deployed surface; Trivy config / filesystem report no fixable HIGH or CRITICAL finding;
      semgrep `p/default` + `tooling/semgrep/rules.yml` reports nothing new.
- [ ] `pnpm sonar:scan` passes the pre-push quality gate.

## Out of scope

- Major-version upgrades that are not the only fix for an advisory.
- Repository settings this session cannot change: enabling the dependency graph (PR CI's
  "Dependency review" fails with "not supported on this repository") and the GitHub App's
  permission to read code-scanning / Dependabot alerts.
- The non-dependency CI issues (#4, #9, #14, #15, #22 — restore drills, release guard, RLS parity),
  and the meepzo-fe mirror check in #8 (the sibling repository is not reachable from here).
- meepzo-fe.
