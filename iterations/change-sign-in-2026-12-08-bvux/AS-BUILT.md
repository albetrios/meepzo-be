# change-sign-in-2026-12-08-bvux — as built

Baseline: none · KICKOFF.md approved 2026-12-08 · build started 2026-12-08 (rows one by one, a stop after each)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `auth.webauthn_credentials` CHANGED: `name` (NOT NULL, default "Passkey"), the two "not settled" marks, two checks — one migration file (`routes-final.md` § 2.3, PKC1) | The three columns and two checks as planned; migration `20261208183354_auth_webauthn_credentials_name_and_settle_marks.sql` adds the columns and both checks `NOT VALID`, `20261208183356_auth_webauthn_credentials_checks_validate.sql` validates them; Drizzle schema declares the columns and checks; seeds give each demo passkey a name ("Chrome on Mac" style); `docs/database/meepzo-be.dbml` regenerated | Two migration files, not one | The repository validates a `NOT VALID` check in its own later file (precedent `20261201110000` + `20261201110001`), so the long validate scan never shares a transaction with the column add | agent-os wins (iteration rule 6) — no behaviour change | `0976d5c` (local) | 2026-12-08 · user (go to R2, taken as OK of R1) |
| R2 | Password code removal (`routes-final.md` § 1, PWC1–PWC10): routes 1–4, `PASSWORD_ROUTES_ENABLED`, `argon2`, the password mails, events and 11 locale keys, the catalog and OpenAPI entries; the four `auth.users` columns kept (D-B8) | As planned: nothing registers the four routes (catalog 253 → 249 routes, public 23 → 20); `PasswordAuthService`, the password handlers and `password.util.ts` gone; the 3 `UserService` + 3 `UserRepository` methods, the reset token kind, the reset event + mail and the password-changed notice, the lockout and per-IP constants, the `/auth/login` idempotency exclusion, the env flag (`env-schema.ts`, `.env.example`, harness, env catalog), `argon2` (package, build allow-list, lockfile, CI image check), the 11 keys in en + es, the OpenAPI / catalog tooling entries, the tests; docs and overviews updated. `user.schema.ts` and the stored `PASSWORD` values untouched | (1) The five removed files were moved to a git-ignored `_to_delete/`, not deleted — to git they are deletions. (2) Also removed: the `cross-spawn` override in `pnpm-workspace.yaml` (only argon2 needed it; every `cross-spawn` still resolves to 7.1.2) and 5 packages that came only with argon2; the `PasswordResetEmailPayload` re-export in `auth/events/index.ts`; the `Password` tag in the OpenAPI tag group; the `password` / `current_password` / `new_password` field descriptions and examples. (3) The 401 text in OpenAPI now names `POST /auth/email/login`. (4) Stale lines fixed outside the plan's list: the session and passkey overviews, the hardening skill (relocked), one test heading, one helper comment. (5) Not done here: deleting `PASSWORD_ROUTES_ENABLED` from the GitHub Environments (`pnpm github:sync` talks to GitHub). (6) `auth.password.change` / `auth.password.reset` left the audit catalog table for a history note above it (7) The pre-commit dependency audit (it runs when the lockfile is staged) failed on 3 production-path advisories already on main — DOMPurify GHSA-hrxw-jjj6-2g2j (high) and GHSA-qm7q-q8h9-jg8q (moderate), minimatch GHSA-3924-r96c-gp9w (low); re-resolved inside the declared ranges (dompurify 3.4.17 → 3.5.1, minimatch 11.0.3 / 11.0.9 → 11.0.11), lockfile only, no override; `pnpm audit --prod` clean, SVG sanitizer tests green (2 unit, 17 security). | (1) owner's rule: never delete, move to `_to_delete/`. (2)–(4) be-dependency-security and be-change-completeness: nothing may name a removed route, type or package. (5) no push or remote change before the freeze (D-A5). (6) the catalog test admits only actions the code emits (7) be-dependency-security: the fix exists inside the ranges, so re-resolve rather than override (`pnpm-workspace.yaml` rule); the commit is blocked otherwise. | agent-os wins (iteration rule 6); (5) → Summary follow-up | _pending_ | |

## Revisions to upcoming rows

None yet.

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: drop the four password columns once this is live (D-B8); delete
  `PASSWORD_ROUTES_ENABLED` from each GitHub Environment after merge (R2).

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

None yet. Rows that build a deliberate difference from `intake-files/BRIEF.md` add it here (R6 adds
the email-change paths, D-F2, and the global-admin address rule, D-F3).
