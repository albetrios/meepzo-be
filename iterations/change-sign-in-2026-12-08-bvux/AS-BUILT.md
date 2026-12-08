# change-sign-in-2026-12-08-bvux — as built

Baseline: none · KICKOFF.md approved 2026-12-08 · build started 2026-12-08 (rows one by one, a stop after each)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `auth.webauthn_credentials` CHANGED: `name` (NOT NULL, default "Passkey"), the two "not settled" marks, two checks — one migration file (`routes-final.md` § 2.3, PKC1) | The three columns and two checks as planned; migration `20261208183354_auth_webauthn_credentials_name_and_settle_marks.sql` adds the columns and both checks `NOT VALID`, `20261208183356_auth_webauthn_credentials_checks_validate.sql` validates them; Drizzle schema declares the columns and checks; seeds give each demo passkey a name ("Chrome on Mac" style); `docs/database/meepzo-be.dbml` regenerated | Two migration files, not one | The repository validates a `NOT VALID` check in its own later file (precedent `20261201110000` + `20261201110001`), so the long validate scan never shares a transaction with the column add | agent-os wins (iteration rule 6) — no behaviour change | _pending_ | |

## Revisions to upcoming rows

None yet.

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: drop the four password columns once this is live (D-B8).

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

None yet. Rows that build a deliberate difference from `intake-files/BRIEF.md` add it here (R6 adds
the email-change paths, D-F2, and the global-admin address rule, D-F3).
