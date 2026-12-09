# feat-automation-triggers-2026-12-09-kgvj — as built

Baseline: none · KICKOFF.md approved 2026-12-09 (T-D27) · rows run on to Close without stops (T-D26); rows are
reviewed at Close.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema: `keyword_match` (+ backfill), `active_starts_at`, `active_ends_at`, `from_post`, the checks (ATC1) | `migrations/20261209092314_app_automations_triggers.sql` (3 columns, back-fill between NO FORCE / FORCE RLS, 2 new checks, 3 re-added NOT VALID) + `…092315_…_checks.sql` (VALIDATE each); `automation.schema.ts`, `automation.constants.ts` (`AUTOMATION_KEYWORD_MATCHES`, `AUTOMATION_DEFAULT_KEYWORD_MATCH`, `AUTOMATION_KEYWORD_MATCH_TRIGGER_TYPES`, `AUTOMATION_WINDOW_MIN_MILLISECONDS`, `AUTOMATION_WINDOW_STATES`, `from_post`, story `between`); `docs/database/meepzo-be.dbml`. Verified: `pnpm db:migrate:lint` 0 violations; `pnpm db:migrate --reset` + `db:seed:full` green; `constraint-validation.integration` + `automation.repository.db.unit` 6/6 | `chk_automations_live_trigger_fields` requires a keyword for `dm_keyword` only (unless `any`), not for all six keyword triggers | the first draft refused live comment automations with no keywords and the default mode — exactly what today's frontend and the previous release write during a rolling deploy | T-D28 | — | — |
| R2 | Match modes (AT4, AT9, AT12) | `automation-run-matching.util.ts`: `matchAutomationKeyword` by mode (`contains` substring · `exact` normalised whole text · `similar` + one-letter typo on 5+ letters · `any`), `effectiveAutomationKeywordMatch`, `isKeywordSpecific`, `byKeywordThenNewest` (keyword before `any` after target and own-way ranks); DTO/validator/serializer/types carry `keyword_match`; repository `keywordClashCondition` + `listOtherLiveSharingKeywords` by mode; service warning `keywordSharedWithAny`; saved test reads the mode | the effective mode (no keywords on the five "any" triggers = `any`) applied at save, read, matcher, go-live; new warning key; restart on keywords as written | rolling deploy + today's frontend never send `keyword_match`; old text named the wrong winner | T-D28, T-D29, T-D31, T-D32 | the R2–R10 commit | — |
| R3 | Active window (AT5) | `active_starts_at` / `active_ends_at` read and written; `automationWindowStateAt` (half-open) → `window_state`; `listRunCandidates({at})` filters by the event's time on every engine path; past-comments read counts only comments inside the window; story reply `between` on the stored story's publish time | none beyond the edges | routes-final left the edges open | T-D16, T-D30 | the R2–R10 commit | — |
| R4 | Window checks (AT6) | `listAutomationWindowProblems`: `window_order`, `window_too_short` (< 1 h), `window_ended` for `between` (`target_ends_at`) and the active window (`active_ends_at`), at go-live (`409 automation_not_ready`) and every live save (`400 validation_failed`) | go-live refusal stays 409 (routes-final rev 1 said 400 — erratum) | backward compatibility of the existing go-live contract | T-D17, T-D36 | the R2–R10 commit | — |
| R5 | `from_post` (AT7) | service `withFromPostTarget` stores the picked stored post's `published_at` in `target_starts_at` (body value ignored), clears the end and story id; port `AutomationStoredPostPort` wired in `app.container.ts` (`createStoredPostPort`); matcher links the picked post or later; go-live `target_post_not_found`; past comments scan like `between` | none | — | T-D18, T-D19 | the R2–R10 commit | — |
| R6 | Any ad + boosted post (AT8) | `ad_id: null` = any ad (go-live no longer requires it); a specific ad ranks first in comment and `ad_message` matching; dispatch reads `media.original_media_id`; intake reads the original post's stored publish time; comment matching links the original post | an unstored original post never matches a dated scope; an any-ad past-comments read reads nothing | no Meta call on the hot path | T-D10, T-D33 | the R2–R10 commit | — |
| R7 | Draft keyword test (AT11) | `POST /api/v1/app/automations/keyword-test` — `draftKeywordTestDto` (strict), `validateDraftKeywordTest`, controller `testDraftKeyword`, route schema, `AutomationTestService.testDraftKeyword` (read-only; `automation:read`; team only; organization-scoped rate limit; no idempotency); saved test gains `outside_window` (live step stopped) and skips live ones outside their window | steps `live`/`allowed`/`started` `not_checked` (`draft_not_saved`) | a draft has no status or saved once rule | T-D23, T-D34 | the R2–R10 commit | — |
| R8 | Story repost (AT10) | classifier unchanged (event stays `message`); dispatch sets `isStoryShare` for a `story` / `ig_story` attachment (`INSTAGRAM_STORY_SHARE_ATTACHMENT_TYPES`); intake → `handleDirectMessage` → `chooseMessageAutomation` offers it to the newest live `any` story repost first | a `specific` story scope never matches | the share names no story of the account | T-D20, T-D21, T-D35 | the R2–R10 commit | — |
| R9 | Untested lists (ATC3) | `instagram-sending.constants.ts`: triggers `['live_comment','mention']`; message kinds `[]`; features `[]` | none | — | T-D24 | the R2–R10 commit | — |
| R10 | Docs and copy (ATC2, ATC11) | route schema text (routes 6, 8); `docs/routes.txt` (255 routes); `en`/`es` `errors.json` (warning + 4 problem keys); `automation.overview.md`, `instagram-sending.overview.md`; OpenAPI per-route text comes from the route schemas (the `es` locale file carries only shared copy) | no seed change — existing seed rows take the backfilled modes; no OpenAPI locale edit needed | the locale file has no per-route text | — | the R2–R10 commit | — |

## Revisions to upcoming rows

none

## Summary

(written at Close)

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration),
minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| Keywords on comment-type triggers | keywords are required unless `any` (`BRIEF.md:10`) | on `comment`, `live_comment`, `ad_comment`, `story_reply`, `shared_post` no keywords is `any`, whatever the stored or sent mode; keywords required only on `dm_keyword` (unless `any`) and for "also start from" | feat-automation-triggers-2026-12-09-kgvj | T-D28, T-D31 |
