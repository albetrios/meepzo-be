# feat-instagram-collabs-and-media-2026-12-11-cvzp — as built

Baseline: none · KICKOFF.md approved 2026-12-11 ([C-D26](plans/decisions.md))

Build mode: two parallel lanes in the one checkout, on disjoint file sets (no worktree: C-D5 runs no test, so no
lane needs its own databases; nothing is committed until the user's go — C-D4, and the pre-commit hook runs tests).
Every row was `built` (code + tests written, nothing run) until R11 ran after the user's go; R11 verified all of them
(see R11 below).

- **Lane A** (main session): R1 → R9 → R8 → R7 (schema, uploads, health, webhook workers).
- **Lane B** (one worker): R2 → R3 → R4 → R5 → R6 (Meta client, permission flags, pickers, collab list,
  connection, caches, the media service and repository).
- Then R10 (docs) in lane A after both lanes.

Interface between the lanes (agreed before the build, so neither waits):

| Owner | Export | Used by |
| --- | --- | --- |
| B | `isMetaMediaNotFound(error: unknown): boolean` (`meta-graph-error.util.ts`) | A — R7 |
| B | `InstagramMediaService.markMediaUnavailable` / `clearMediaUnavailable({ scope, channelAccount, instagramMediaId, now })` | A — R7 |
| B | `upsertFromInstagram` stores `collaborators` read from the Meta item | A — R7 |
| B | `readInstagramMediaItem({ …, isCollaboratorsIncluded })` — when Meta refuses the expansion it reads again without it and answers the item with no `collaborators` (the retry lives in the client) | A — R7 |
| B | `InstagramWebhookProcessingAccount.isCollaboratorsAccessGranted` | A — R7 |
| A | `app.instagram_media.collaborators` / `unavailable_at` (schema, R1) | B — R3, R7 repo |

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | One migration: `instagram_media` + `collaborators`, `unavailable_at`, check, partial index; both health checks | Five migrations `20261211100000`–`20261211100400`: the columns + check `NOT VALID`; `chk_health_problems_kind_subject` + `post_unavailable`; `chk_automations_health_reason` from the whole kind list; one file validating the three checks; the partial index `CONCURRENTLY` (non-transactional). Drizzle schema: `collaborators` (`InstagramMediaCollaborator[]`, default `[]`), `unavailable_at`, `chk_instagram_media_collaborators`, `idx_instagram_media_unavailable` | One migration → five files | `docs/reference/data/migrations.md`: a VALIDATE in its own file holds only SHARE UPDATE EXCLUSIVE; `CREATE INDEX CONCURRENTLY` must be non-transactional. The automations check also gains `conversation_routing`, which its Drizzle check already listed but no migration had added (drift fixed) | agent-os (be-db-migration-maintainer) | — (C-D4) | — |
| R2 | Meta client: picker / item field lists, `listInstagramMediaCollaborators`, `listInstagramCollaborativeMedia`, `isMetaMediaNotFound`; `META_PAGES_ENGAGEMENT_PERMISSION`; flags on read access + processing account | As planned (Lane B). Also `isMetaCollaboratorsExpansionRefused`; `listInstagramMedia` answers `isCollaboratorsExpansionRefused`; the read access and processing account read the flag from the connection's stored `scopes` in one `findConnectionAccess` read | none in shape; the list result gained a field | IM2's fallback needs to know the page's expansion was refused | ditto | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R3 | Post picker: `collaborators` + fallback, `kind` / `media_type` fill loop, carousel picture, serializer, DTO / validator | As planned (Lane B): ≤ 3 Meta pages asking only for the missing count; carousel = first child's `thumbnail_url ?? media_url`; fallback one paced, fail-open `/collaborators` read per feed / reel item | none | — | ditto | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R4 | Collab media list (route 3) | `GET …/collaborative-media` with schema docs, controller, service, serializer (`owner_username`, `is_automatable: false`, `not_automatable_reason: 'not_owner'`) | none | Meta's field list from its docs, unverified until A-9 | ditto | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R5 | Connection: `has_collaborators_access`, per-connection generation, ads cache | As planned (Lane B): `channel-connection-list-cache-generation.cache.ts` (bump = max(old + 1, now ms), 1-day key), bumped after commit in the four methods; `channel-connection-ads.cache.ts` | Disconnecting **one channel account** bumps nothing — an ad page may name it for ≤ 60 s | routes-final CC4 lists only the four connection changes | within CC4 (recorded) | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R6 | Picker cache: routes 1–3 behind the access check, keyed with the generation | `instagram-media-picker.cache.ts`, `INSTAGRAM_PICKER_CACHE_TTL_SECONDS = 60`; IA16's "no read cache" doc replaced. Route 181 (tagged media) stays live | none | — | ditto | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R7 | Webhook workers + media repository | Media repository / service (Lane B): `markMediaUnavailable` (sets once), `clearMediaUnavailable`, upsert writes `collaborators` and clears `unavailable_at`. Workers (Lane A): the missed-comment check marks a gone post and moves its next check `+ INSTAGRAM_GONE_POST_RECHECK_HOURS` (6) in one unit, clears on a good read; the intake passes `isCollaboratorsIncluded` (the client retries without the expansion) | none | — | ditto | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R8 | Health: kind, degrading, facts join, `targetProblems`, notice, copy | As planned: `post_unavailable` after `delivery_stopped` and after `delivery_failing` in the degrading list; `readAutomationFacts` left join (specific, or next + `linked`); `targetProblems()` outside the Meta-down skip; `isDeliveryKind` excludes it so Meta's outage neither hides nor keeps it; notice `automation.post_unavailable`; copy `en` + `es` | `isDeliveryKind` changed | HL3 "not skipped while Meta is down" needs the resolve skip to exclude it too | ditto (HL3) | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R9 | Voice notes: `video/mp4` in `message_media` + attachment map | As planned, plus a test that every `message_media` type has an attachment type | none | — | ditto | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R10 | Docs and copy | Overviews (instagram-media, channel-connection, health-problem, instagram-webhook, upload), `POLICIES.md` (three TTLs), `docs/reference/runtime/read-caching.md` (two caches, the pagination exception), route descriptions in `*.routes.ts`, OpenAPI response map (Lane B). **Not yet:** `docs/routes.txt` and `docs/openapi/*` are generated (`pnpm routes:catalog`, `pnpm docs:all`) — run at R11 | OpenAPI copy is English-only | Operation text lives only in the route `schema` (be-openapi-multilingual: no per-locale operation copy exists); `es` covers the notice copy | agent-os | — (C-D4) | R11 2026-12-11 — tests green, pre-merge review clean |
| R11 | Verify after the user's go: the tests the change can reach, typecheck, lint, `tsdoc:check`, route catalog; fixes ≤ 2 rounds | Generated `docs/routes.txt` (269 routes), OpenAPI `en` + `es`, Postman, the structure tree. Fixes, each first try: a fixture missing `isCollaboratorsAccessGranted`; Biome on 8 files; route 3 added to the rate-limit allowlist, the authorization model, the runtime authorization map, the app wiring test, the success-status and organization-scope maps and the OpenAPI query map (`/media` now documents `kind` / `media_type`); 3 stale tests (limit cap, carousel picture, the health fixture's `target_starts_at` for `next`); 2 cache tests compared `request_id`. Review fixes: the collaborators fallback capped at 25 a page and stopped after its first failed read, that page not cached (MAJOR, C-D20, C-D27); SonarQube S2301 (a boolean-switch helper → a constant); 2 tests the verifier asked for (stopped page not cached; ads error not cached + ad-account list live). Results: selected suite (= full: a shared locale changed) 6 lanes green — fast 9247, unit-db 1501, e2e 355, integration 2064, security 1729, performance 24; `test:rls-role` 2410 passed; SonarQube 0 issues / 0 hotspots; pre-merge review: RLS, idempotency none; SQL 2 nits (kept); hardening 1 MAJOR (fixed) + 2 minors (1 fixed, 1 accepted — C-D28); verifier PASS | Gate red on `main`, not this change: `validate:domain:unit-matrix` (missing `contact-export` / `contact-property` unit tests) and `validate:constants` (`100_000` in two contact files) fail the same on a clean `f7456ca` | Out of scope; reported to the user for a separate fix | C-D27, C-D28 | — (C-D4) | R11 2026-12-11 |

## Revisions to upcoming rows

None yet.

## Summary

- Planned, not built (deferred — user OK): none.
- Built, not planned: `isMetaCollaboratorsExpansionRefused`; the `message_media` ↔ attachment-map test; the
  automations health-reason check drift fix (`conversation_routing`).
- Follow-ups: owner's Meta test (A-9) confirms code 100 / subcode 33, the collaborators read and the
  collab-media fields; the owner adds `pages_read_engagement` to the Facebook Login for Business configuration
  (C-D18); single channel-account disconnect does not bump the list-cache generation (≤ 60 s stale ad page);
  `main`'s two red gate steps (unit matrix, constants — `contact`) need their own fix.
- Verification: R11 green — see the R11 row; `plans/test-report.md`. Acceptance A-1–A-8, A-10 pass; A-9 waits for the
  owner.

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration),
minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| One migration (R1) | one file | five files (`20261211100000`–`20261211100400`) | this | `docs/reference/data/migrations.md` |
| CC4 invalidation | four connection changes bump the generation | a single channel-account disconnect bumps nothing: an ad page may name it ≤ 60 s | this | within CC4 |
| IM2 fallback | one read per eligible post, ≤ 25 | stops after the first failed read; that page answers `[]` for the rest and is not cached | this | C-D27 |
| IM9 stored partners | upsert writes the item's `collaborators` | a read without the expansion (refused, or no `pages_read_engagement`) stores `[]` over earlier partners | this | IM9 as written; known limit |
| Expansion retry | one pace check per Meta call | the refusal retry spends two calls under one check | this | C-D28 |
| OpenAPI copy | `en` + `es` | operation text English-only (no per-locale operation copy exists) | this | R10 |
