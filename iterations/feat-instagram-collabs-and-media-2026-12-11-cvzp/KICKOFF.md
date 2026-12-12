# KICKOFF — feat-instagram-collabs-and-media-2026-12-11-cvzp

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `feat-instagram-collabs-and-media-2026-12-11-cvzp` (plan v5, Developer A, A5) |
| Mode | initial (Baseline `none`) — the reference is the code on `main` `f7456ca` |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Drop placed | 2026-12-11 |
| Intake hash | `85babc2ed67d` |
| Schema-routes | — |
| Branch | `feat/instagram-collabs-and-media` (local; pushed once after the freeze — C-D4) |
| Date | 2026-12-11 |

## 2. Goal and scope

**Goal:** a better post picker for the automation builder — collab partners, Reels and carousel filters, a carousel
picture, a 60 s cache, a read-only list of other creators' collab posts — plus a "post deleted" health alert and MP4
voice notes.

**In scope:** routes-final § 1–5 (1 new route, 9 changed, 0 removed; 2 tables changed; 3 background pieces changed).

**Out of scope:** collab invites; automating other creators' collab posts ([C-D9](plans/decisions.md)); a periodic
deleted-post check ([C-D12](plans/decisions.md)); a failed reply marking a post gone ([C-D16](plans/decisions.md));
MP3 ([C-D13](plans/decisions.md)); the ad-account list cache ([C-D15](plans/decisions.md)); email templates (A4);
the frontend ([C-D3](plans/decisions.md)); Developer B's folders.

**Owner actions (C-D6, C-D18):**
1. In the Meta app dashboard → Facebook Login for Business → the login configuration whose `config_id` the backend
   sends → add the permission **`pages_read_engagement`** (request Advanced Access / app review if Meta asks).
2. Before the freeze, with a real connected account: `GET /v27.0/{ig_media_id}/collaborators?fields=id,username,invite_status`
   on a collab post you created, and `GET /v27.0/{deleted_ig_media_id}` on a post you deleted — send me both answers
   (error code and subcode for the second).

## 3. Locked decisions

| # | Summary |
| --- | --- |
| [C-D1](plans/decisions.md)–[C-D5](plans/decisions.md) | this iteration, initial; branch from `main`; backend only; push once after freeze, merge only on approval, no PR; **no test, build, typecheck, lint or validation until every row is built, then your go** |
| [C-D6](plans/decisions.md) | build collabs fail-open; your real Meta test before the freeze decides whether they stay |
| [C-D7](plans/decisions.md), [C-D18](plans/decisions.md) | `pages_read_engagement` optional; you add it to Meta's login configuration |
| [C-D8](plans/decisions.md), [C-D20](plans/decisions.md) | partners via the list call's expansion + stored; fallback one call per eligible post |
| [C-D9](plans/decisions.md) | read-only list of other creators' collab posts |
| [C-D10](plans/decisions.md) | filters fill up to 3 Meta pages |
| [C-D11](plans/decisions.md), [C-D15](plans/decisions.md) | 60 s cache on post, story, collab-media and ads lists (not ad accounts) |
| [C-D12](plans/decisions.md), [C-D16](plans/decisions.md), [C-D17](plans/decisions.md) | `post_unavailable` from post reads only, code 100 / subcode 33, degrading |
| [C-D13](plans/decisions.md) | `video/mp4` voice notes, no MP3 |
| [C-D14](plans/decisions.md) | carousel shows its first child's picture |
| [C-D21](plans/decisions.md)–[C-D25](plans/decisions.md) | route review § 1 (rev 2) – § 5 confirmed; final 2026-12-11 |

## 4. Features and order

1. [collab-partners](plans/features/collab-partners/story.md) (screen)
2. [picker-filters](plans/features/picker-filters/story.md) (screen)
3. [other-collabs](plans/features/other-collabs/story.md) (screen) — after 1
4. [picker-cache](plans/features/picker-cache/story.md) (screen) — after 1–3
5. [voice-notes](plans/features/voice-notes/story.md) (screen)
6. [post-unavailable](plans/features/post-unavailable/story.md) (flow) — after 1

## 5. ROUTE

Every row writes its code **and its tests**, but runs nothing (C-D5): no test, build, typecheck, lint or validation
until R1–R10 are built. R11 runs them only after your explicit go. A row is `built` when its code and tests are
written; `done` only after R11 is green.

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema — `app.instagram_media` + `collaborators` (≤ 5, check), + `unavailable_at`, partial index; `chk_health_problems_kind_subject` and `chk_automations_health_reason` + `post_unavailable` — one migration, Drizzle schemas — spec [`routes-final.md`](plans/routes-final.md) IMC6 (schema), HLC4 | table | — | `/be-build-requirement` (CHANGE table) | A-1, A-7 (data part) | Claude | done (R11 2026-12-11) |
| R2 | Meta client and permission — picker / item field lists (expansion when allowed, children `thumbnail_url`), `listInstagramMediaCollaborators`, `listInstagramCollaborativeMedia`, `isMetaMediaNotFound`; `META_PAGES_ENGAGEMENT_PERMISSION`; the flag on the read access and the webhook processing account — IMC1 (client), IMC2, CCC1, WKC3 | sub-domain | — | `/be-build-requirement` | A-1, A-2 | Claude | done (R11 2026-12-11) |
| R3 | Post picker — `collaborators` + fallback, `kind` / `media_type` fill loop, carousel picture, serializer, DTO / validator — IMC1, IMC3 | sub-domain | R2 | `/be-build-requirement` | A-1, A-4, A-5 | Claude | done (R11 2026-12-11) |
| R4 | Collab media list — route 3 (routes with schema docs, controller, service, serializer) — IMC4 | sub-domain | R2 | `/be-build-requirement` | A-3 | Claude | done (R11 2026-12-11) |
| R5 | Connection — `has_collaborators_access`; the per-connection list-cache generation (bumped after commit in `finishLogin`, `pickAccounts`, `markConnectionBroken`, `disconnectConnection`); the ads cache — CCC2–CCC4 | sub-domain | R2 | `/be-build-requirement` + be-read-cache-guard | A-2, A-6 | Claude | done (R11 2026-12-11) |
| R6 | Picker cache — routes 1–3 behind the access check, keyed with the generation — IMC5 | sub-domain | R3, R4, R5 | `/be-build-requirement` + be-read-cache-guard | A-6 | Claude | done (R11 2026-12-11) |
| R7 | Webhook workers + media repository — `markMediaUnavailable` / clear / upsert with `collaborators`; the missed-comment check marks, clears and backs off 6 h; the intake stores partners, retrying without the expansion — IMC6 (repository), WKC1, WKC2 | background | R1, R2 | `/be-build-requirement` + be-workers-events | A-1, A-7 | Claude | done (R11 2026-12-11) |
| R8 | Health — `post_unavailable` kind, degrading; the facts join; `targetProblems`; notice type, `NOTICE_OF_KIND`, copy `en` + `es` — HLC1–HLC3 | sub-domain | R1, R7 | `/be-build-requirement` | A-7 | Claude | done (R11 2026-12-11) |
| R9 | Voice notes — `video/mp4` in `message_media` and the attachment map — UPC1 | sub-domain | — | `/be-build-requirement` | A-8 | Claude | done (R11 2026-12-11) |
| R10 | Docs and copy — route catalog, OpenAPI `en` + `es`, locales, overviews (`instagram-media`, `health-problem`, `instagram-webhook`, `upload`), `POLICIES.md` (two caches), seeds if touched — IMC7, CCC5, HLC5, WKC4, UPC2 (docs parts) | flow | R1–R9 | `/be-routes-sync` + be-change-completeness-guard | A-10 | Claude | done (R11 2026-12-11) |
| R11 | **Verify — only after your explicit go (C-D5)**: the tests the change can reach, typecheck, lint, `tsdoc:check`, route catalog check; fixes (max 2 rounds, then stop and ask) | flow | R1–R10 | be-kickoff-iteration › How tests are chosen | A-1–A-8, A-10 | Claude | done (2026-12-11) |
| R12 | Acceptance and Close — your real Meta test (A-9), `plans/acceptance.md`, the Close gates, the frontend route map, the test report; freeze only on your approval | flow | R11 | be-kickoff-iteration › Close | A-1–A-10 | Claude + owner | done — frozen 2026-12-12 on approval; A-9 waits for the owner |

Parallel lanes (when you say go for the build): **lane 1** R1 → R7 → R8; **lane 2** R2 → R3 → R4; **lane 3** R9;
then R5 → R6 → R10. Lanes never touch the same file (R2 owns the Meta client; R7 owns the media repository).

## 6. Requirements index

| Identifier | File |
| --- | --- |
| `data.media-collaborators`, `data.media-unavailable`, `data.health-kind` | [data.md](plans/requirements/data.md) |
| `access.collaborators-permission`, `access.unchanged-gates` | [access.md](plans/requirements/access.md) |
| `operations.picker-collaborators`, `operations.picker-filters`, `operations.carousel-thumbnail`, `operations.collaborative-media-list` | [operations.md](plans/requirements/operations.md) |
| `background.post-unavailable-fact`, `background.gone-post-backoff`, `background.fail-open` | [background.md](plans/requirements/background.md) |
| `notifications.post-unavailable` | [notifications.md](plans/requirements/notifications.md) |
| — | [realtime.md](plans/requirements/realtime.md) (n/a) |
| `integrations.collaborators-read`, `integrations.collaborative-media-read`, `integrations.meta-not-found`, `integrations.owner-meta-test` | [integrations.md](plans/requirements/integrations.md) |
| `files.voice-note-types` | [files.md](plans/requirements/files.md) |
| `quality.picker-cache`, `quality.filter-call-cap`, `quality.backward-compatibility` | [quality.md](plans/requirements/quality.md) |

## 7. Open AMBER items

- [C-D19](plans/decisions.md) — `invite_status` lowered (`accepted` · `pending`).
- [C-D20](plans/decisions.md) — the collaborators fallback: one call per eligible post on the page, at most 25, paced, fail-open.
- Code 100 / subcode 33 as "does not exist" — decided (C-D17) but unverified until A-9.

## 8. Standing deviations

n/a — Baseline `none`. The code reference is `main` `f7456ca`; this change touches no standing deviation recorded by
A1–A3.

## 9. Definition of done

- Every ROUTE row `done` (or `deferred` with your OK).
- `plans/acceptance.md` filled, A-9 with your Meta test's answers.
- `AS-BUILT.md` with every row's decisions, its summary and Standing deviations.
- The Close gates green; `plans/test-report.md` and its row in `docs/reference/testing/test-selection-log.md`.
- Frozen only on your approval; pushed once after it; merged to `main` only on your separate approval; no PR.

## 10. Verification

- Acceptance: the `BRIEF.md` acceptance criteria (brief mode), traced in `plans/acceptance.md` (A-1–A-10).
- Tests are chosen by the selection rules (`pnpm test:select`), run only at R11 after your go. The plan **touches the
  escalation list**: `src/shared/locales/` (the notice copy, R8; the OpenAPI copy, R10) is a `src/shared/` folder
  other than `constants/` (`testing-conventions.md:260`), so the selection runs **the full suite once** at R11.
  `src/infrastructure/` is untouched (the caches are domain `*.cache.ts` files on the existing util); the RLS-role
  lane runs for the touched domains.
- The Close writes the test report: `pnpm iteration:test-report feat-instagram-collabs-and-media-2026-12-11-cvzp`.
