# Acceptance — fix-dependency-security-2026-12-09-lhaj

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — `pnpm deps:audit` and `pnpm deps:audit:prod` report no known vulnerabilities | `intake-files/BRIEF.md` (Acceptance, item 1) | | |
| AC-2 — every non-major update Dependabot PR #27 proposes is applied (same or newer version) | `intake-files/BRIEF.md` (item 2) | | |
| AC-3 — `pnpm typecheck`, `pnpm build` and `pnpm build:check` pass | `intake-files/BRIEF.md` (item 3) | | |
| AC-4 — `pnpm validate` passes | `intake-files/BRIEF.md` (item 4) | | |
| AC-5 — the tests the change can reach pass (`pnpm ci:local --selected`), and the application-role lanes pass | `intake-files/BRIEF.md` (item 5) | | |
| AC-6 — local CodeQL `security-extended` (the repository's config) reports no open finding on the deployed surface; Trivy config / images report no fixable HIGH or CRITICAL; semgrep reports nothing new | `intake-files/BRIEF.md` (item 6) | | |
| AC-7 — `pnpm sonar:scan` passes the pre-push quality gate | `intake-files/BRIEF.md` (item 7) | | |
