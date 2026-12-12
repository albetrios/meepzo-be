# Decisions — feat-instagram-collabs-and-media-2026-12-11-cvzp

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

Source of the work: plan v5, Developer A, § 9 (A5), carried into `intake-files/BRIEF.md`. The user answered one
consolidated round of opening questions on 2026-12-11, before the iteration was opened (all recommended options).
Meta docs read 2026-12-11 (Graph API v27.0): IG Media collaborators, Collaboration (Facebook Login), webhook fields,
IG User media, Instagram messaging API.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| C-D1 | Iteration, mode, Baseline | this iteration · none other in `planning` | **`feat-instagram-collabs-and-media-2026-12-11-cvzp`**, MODE initial, Baseline `none` (brief from scratch; the current code on `main` `f7456ca` — A1, A2, A3 included — is the reference) | 2026-12-11 | user | RED |
| C-D2 | Base and branch | `feat/instagram-automation` · `feat/instagram-collabs-and-media` from `main` | **`feat/instagram-collabs-and-media` from `main` `f7456ca`** (the session branch renamed locally) | 2026-12-11 | user | RED |
| C-D3 | Repositories | backend only · both | **backend only** | 2026-12-11 | user | RED |
| C-D4 | Push policy | push during the build · push once after the freeze | **commit locally only with the user's go; push once after the freeze and the user's freeze approval; no PR; merge to `main` only after a separate explicit approval** (supersedes the plan's "push after each green row") | 2026-12-11 | user | RED |
| C-D5 | Testing during the build | per row · after every row | **no test, build, typecheck, lint or validation command until every ROUTE row is built**; then a consolidated report and the user's explicit go before any of them | 2026-12-11 | user | RED |
| C-D6 | The real Meta collaborators test (plan job 1; this container cannot reach `graph.facebook.com`) | build, owner tests before freeze · owner tests first · skip collabs | **build; a refused or failed collaborators read gives `collaborators: []`; the owner runs one real `GET /{ig_media_id}/collaborators` (and one read of a deleted media id, F4) before the freeze — if it fails, the collab rows come out before the freeze** | 2026-12-11 | user | RED |
| C-D7 | `pages_read_engagement` | optional · required | **optional, like `ads_read`** — a connection without it works and shows no partners until it reconnects (see F8: added in Meta's login configuration, not in code) | 2026-12-11 | user | RED |
| C-D8 | How the picker gets partners | in the list call + stored · one call per post · background fill | **in the list call** (`collaborators{id,username,invite_status}` expanded) **+ stored on `app.instagram_media`** at every upsert; fallback one call per eligible post when Meta refuses the expansion | 2026-12-11 | user | RED |
| C-D9 | Other creators' collab posts | read-only route · no | **new read-only list** of `collaborative_media`, live from Meta, paged like the picker, each item not automatable | 2026-12-11 | user | RED |
| C-D10 | Filters | fill up to 3 Meta pages · one page · stored only | **filter on our side, read at most 3 Meta pages to fill `limit`**, answer Meta's cursor where reading stopped | 2026-12-11 | user | RED |
| C-D11 | Picker cache (reverses "No read cache (IA16)") | 60 s · first page only · none | **60 s on the post, story, ad and collaborative-media lists**, keyed by the verified scope + list + query, tombstone-invalidated, fail-open | 2026-12-11 | user | RED |
| C-D12 | `post_unavailable` — when to check | existing lookups only · + daily check | **existing lookups only**; degrades the automation (never stops it); resolves when the post reads again; no new Meta calls (see F2, F3) | 2026-12-11 | user | RED |
| C-D13 | Voice-note types | `video/mp4`, no MP3 · + MP3 | **accept `video/mp4` as a voice note; MP3 stays refused** (Meta's Send API lists aac, m4a, wav, mp4 — no mp3); the prototype drops MP3 | 2026-12-11 | user | RED |
| C-D14 | Carousel thumbnail | first child's picture · as today | **first child's picture** when the carousel has no top-level `thumbnail_url` | 2026-12-11 | user | RED |
| C-D15 | F1 — which ad list is cached | ads only · ads + ad accounts | **the ads list only** (the builder's paged ad picker); the ad-account list stays live (read once per screen, no paging) | 2026-12-11 | user | RED |
| C-D16 | F3 — what marks a post as gone | post reads only · + failed replies | **post reads only**: the 30-minute missed-comment check and the comment intake's post read; a failed reply never marks the post (its "not found" may be the comment) | 2026-12-11 | user | RED |
| C-D17 | F4 — Meta's "not found" for a deleted media id | code 100 / subcode 33 · any code 100 | **Graph code 100 with subcode 33, behind one helper**; confirmed by the owner's real read of a deleted media id before the freeze (C-D6); until then the alert can stay silent but never false-fires | 2026-12-11 | user | RED |
| C-D18 | F8 — adding `pages_read_engagement` to Meta's login configuration (Facebook Login for Business `config_id`) and any app review | owner · not yet | **the owner does it**; the code only reads whether it was granted (optional, like `ads_read`) and works without it; the steps are written in `KICKOFF.md` | 2026-12-11 | user | RED |
| C-D19 | Collaborator `invite_status` casing | as Meta sends (`Accepted`) · lowered | **lowered** (`accepted` · `pending`), as every other Meta value the API answers (e.g. `media_type`) | 2026-12-11 | default | AMBER |
| C-D20 | Collaborators fallback (Meta refuses the expansion) | one call per eligible post on the page · none | **one call per feed / reel / carousel post on the returned page, at most 25, each fail-open and through the account's Meta pace check**; logged so the expansion's refusal is visible | 2026-12-11 | default | AMBER |
| C-D21 | Route review § 1 Instagram media (IM1–IM9, routes 1–3) | confirm · change | **confirmed, rev 1** | 2026-12-11 | user | RED |
| C-D22 | Route review § 2 Channel connection (CC1–CC5, routes 4–6) and § 1 rev 2 (IM7 invalidation by the per-connection generation, CC4) | confirm · change | **confirmed: § 2 rev 1, § 1 rev 2** | 2026-12-11 | user | RED |
| C-D23 | Route review § 3 Health problems (HL1–HL5, routes 7–9), HL4's notice copy as proposed | confirm · change | **confirmed, rev 1** | 2026-12-11 | user | RED |
| C-D24 | Route review § 4 Instagram webhook (WK1–WK4, incl. WK2's 6-hour back-off for a gone post) | confirm · change | **confirmed, rev 1** | 2026-12-11 | user | RED |
| C-D25 | Route review § 5 Uploads + Instagram sending (UP1–UP3, route 10) — the route review is final | confirm · change | **confirmed, rev 1; route review final** | 2026-12-11 | user | RED |
| C-D26 | Plan approval (`KICKOFF.md` + `plans/`, the step reviews of record) and the build mode | approve · change · back to planning | **approved; build R1–R10 in parallel lanes, writing code and tests but running nothing until the user's go (C-D5)** | 2026-12-11 | user | RED |
| C-D27 | R11 hardening review — the collaborators fallback when a read fails | keep reading the page · stop | **stop after the first failed fallback read**: the page's remaining posts answer `collaborators: []` with no call, and that page is **not cached** (a later read retries); the cap of 25 a page (C-D20) is `INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS` | 2026-12-11 | default | AMBER |
| C-D28 | R11 hardening review — the expansion-refusal retry spends two Meta calls under one pace check | add a second pace check · accept | **accept**: the retry happens only when Meta refuses the `collaborators` expansion (a permission the owner can grant — C-D18), is one extra call, and is logged; recorded as a known cost | 2026-12-11 | default | AMBER |
