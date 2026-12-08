# Decisions — fix-selection-and-debt-2026-12-02-flgd

Add-only. Kind: `RED` (answered by the user), `AMBER` (safe default, still open), `SCOPE`.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| S-D1 | What this iteration covers | the four follow-ups of feat-never-silent (3 selection escalation, 4 selector fixture, 5 k6 for the new reads, 6 debt sweep) · plus the silent hooks | **items 3–6** ("go ahead with next iteration 3-6") | 2026-12-02 | user | RED |
| S-D2 | Type and process | fix, lite · change, full | **fix, lite** — no route, table or user-facing change | 2026-12-02 | user | RED |
| S-D3 | Repositories | backend only, mirrors noted for meepzo-fe · both | **backend only**; the AS-BUILT names what meepzo-fe should mirror (its selector rule) for a later sibling | 2026-12-02 | user | RED |
| S-D4 | The two silent hooks (`be-push-ci-watch`, `be-injection-scan`) | investigate first · move to `_to_delete/` · leave out | **left out** of this iteration | 2026-12-02 | user | RED |
| S-D5 | Branch, push and tests | stay on `feat/instagram-automation`, one push after the freeze, affected tests only · a new branch | **stay, one push after the freeze, only the tests each row reaches** (feat-never-silent N-D21 carried over); the pre-push gate still runs its own checks | 2026-12-02 | user | RED |
| S-D6 | How far to narrow the escalation | `src/shared/constants/**` judged by the import graph · all of `src/shared/**` · locales too | **`src/shared/constants/**` only** — a constant is imported, so the graph reaches every reader; locales are read at run time (not imported) and the rest of `src/shared/` (middlewares, errors, config, utils) reaches nearly every test, so both stay on the escalation list | 2026-12-02 | Claude | AMBER |
| S-D7 | The migration guidance's false premise | edit the 10 old migration files · correct the guidance that teaches it | **correct the guidance only** (the migration reference / lint text); the old files are history (the SQL review's advice in feat-never-silent) | 2026-12-02 | Claude | AMBER |
| S-D8 | The k6 scenario's data | seed new rows · discover ids through the list routes on the demo data | **discover through the list routes** — no new seed; the scenario skips a route it finds no id for, and says so | 2026-12-02 | Claude | AMBER |
