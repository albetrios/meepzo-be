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
| U-D7 | U2 — where the insights refusal is kept (coverage RC2) | remove the permission from the account's `scopes` · a new `insights_access` field | **remove it from `app.channel_accounts.scopes`** (and set `scopes_read_at`); route 153 and the sweep read the list as today; a reconnect that grants it rewrites the list | 2026-11-30 | user | RED |
| U-D8 | U3 — catch-up window and subject (coverage RC3, RC4) | account only 7 · 3 · 30 days | **the account's missed days, up to 7 ended days back**; a post's missed day stays "no data" (Meta's post numbers are lifetime only) | 2026-11-30 | user | RED |
| U-D9 | U4 — a mention from someone new (coverage RC5) | read the author's id, no id → no contact · also a username-only contact | **read the author's Instagram user id on the mention read; with an id, one contact (`came_in_via` `mention`) and the run; without one, stored as today** — the id on a caption mention is unverified (owner test EO1) | 2026-11-30 | user | RED |
| U-D10 | U6 — how an unconfirmed reply settles (coverage RC8) | 3 checks then "not posted", block a second reply · 3 checks, allow a second · mark only | **read the comment's replies from Meta up to 3 times over about 15 minutes: found → `team`; not found → back to `none`; a second reply is refused while `unconfirmed`** — the replies read is unverified with Meta | 2026-11-30 | user | RED |
| U-D11 | U1 — the reset date in the copy (coverage RC1) | interpolate the refusal's `resets_on` · a generic "at the next reset" | **interpolate `resets_on`** in both keys (`en`, `es`), and give the go-live `month_limit_reached` problem the same date | 2026-11-30 | Claude | AMBER |
| U-D12 | U5 — how many text re-reads (coverage RC7) | 3 · 5 · until the keep ends | **up to 3 more reads, spaced, within the 90-day keep**, at the lowest priority, paced by Meta usage | 2026-11-30 | Claude | AMBER |
| U-D13 | U9 — which reads and the wait answer (coverage RC9, RC10) | routes 13, 14, 181 · 503 + Retry-After · 429 | **routes 13, 14 and 181**; a pace wait answers **503 `instagram_unavailable` + Retry-After**, as the comment writes and the live reads' Meta failures already do | 2026-11-30 | Claude | AMBER |
| U-D14 | Route review — sub-domain 1, month-limit copy (ML1–ML4) | confirm · change | **confirmed, final rev 1** | 2026-11-30 | user | RED |
| U-D15 | Route review — sub-domain 2, Instagram insight (IS1–IS6) | confirm · change | **confirmed, final rev 1** | 2026-11-30 | user | RED |
| U-D16 | Route review — sub-domain 3, Instagram mention (MN1–MN7) | confirm · change | **confirmed, final rev 1** | 2026-11-30 | user | RED |
| U-D17 | Route review — sub-domain 4, Instagram comment (CM1–CM6) | confirm · change | **confirmed, final rev 1** | 2026-11-30 | user | RED |
| U-D18 | Route review — sub-domain 5, Instagram media (MD1–MD4) | confirm · change | **confirmed, final rev 1** | 2026-11-30 | user | RED |
| U-D19 | MNQ2 — when a mention contact's `came_in_via` is written | by her first run only · at creation as `mention` | **by her first run only**, as for every contact today — a mention contact with no run shows none | 2026-11-30 | user | RED |
| U-D20 | Plan approval | approve · change | **approved** — kickoff under the user's /goal: complete every row, freeze, then push; afterwards update every doc the latest code affects | 2026-11-30 | user | RED |
| U-D21 | R3 open point — a mention whose writer was erased before intake | make her a contact again · skip as the comment path does | **skip her contact (and run) when her erase marker exists**, as the comment path's `erased` skip — the mention is still stored without a contact | 2026-11-30 | user /goal 2026-11-30 | AMBER |
| U-D22 | R3 open point — a re-read of a mention whose writer was erased | store the text · give up | **give up without storing** when the re-read names a writer with an erase marker | 2026-11-30 | user /goal 2026-11-30 | AMBER |
| U-D23 | R3 open point — a mention whose organization is no longer live | list it again every 15 min · give up | **give up** (clear its next read) when its organization is no longer live | 2026-11-30 | user /goal 2026-11-30 | AMBER |
| U-D24 | R4 open point 4 — an erased writer's mention (U-D21) still stores her text, username and id | store it unlinked · skip the event | **skip the event entirely** (`erased`), as the comment path does — nothing of hers is stored after her erase | 2026-11-30 | user /goal 2026-11-30 | AMBER |
