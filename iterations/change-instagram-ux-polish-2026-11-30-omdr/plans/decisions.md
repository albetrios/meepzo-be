# Decisions — change-instagram-ux-polish-2026-11-30-omdr

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| U-D1 | Push policy | push during the build · commit locally after every green row and push once after the freeze | **commit locally, push once after the freeze** ("don't push anything until it freezes") | 2026-11-30 | user | RED |
| U-D2 | Scope | the core six (U1, U2, U4, U5, U6, U9) · + U3 · + U7 real-time · + the hardening items · everything except U8 | **U1–U6 and U9** — U7 (real-time push), U8 (backfill) and the hardening items are out of scope | 2026-11-30 | user | RED |
| U-D3 | Type and name | `change-` · `fix-` · `feat-instagram-ux-polish` | **`change-instagram-ux-polish`** — reshapes built behaviour, no new product area | 2026-11-30 | user | RED |
| U-D4 | Repositories | both (`--both`) · backend only | **backend only** — meepzo-fe takes the API changes from this iteration's route map | 2026-11-30 | user | RED |
| U-D5 | Branch | stay on `feat/instagram-automation` · new `change/instagram-ux-polish` | **stay on `feat/instagram-automation`**, like inbox, engage and insights | 2026-11-30 | user | RED |
| U-D6 | Baseline and intake | a named Baseline · none; full · overlay · brief | **Baseline `none`, Intake mode `brief`** (`intake-files/BRIEF.md`, from `2026-11-29_next-iteration-ux-pending_v1.md`) | 2026-11-30 | user | RED |
