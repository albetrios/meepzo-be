# Coverage — change-automation-lifecycle-2026-12-08-qvyl

MODE initial · Intake mode `brief` · Intake hash `7ebdfb52a4ec` · 2026-12-08. Sources are `intake-files/BRIEF.md`.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| BRIEF.md:8 | Restore (undo delete) | `operations.restore-automation`, `data.automation-restore`, `access.restore-automation` | automation-restore | AC-1, AC-2, AC-3, AC-4 | covered |
| BRIEF.md:12 | 10-second change lock | `operations.state-change-lock`, `data.automation-state-changed-at` | automation-state-lock | AC-5 | covered |
| BRIEF.md:14 | Newest wins + `keyword_shared` by trigger type | `operations.newest-wins`, `data.automation-published-at`, `operations.keyword-shared-warning` | newest-wins | AC-6, AC-7 | covered |
| BRIEF.md:18 | "No cap" on public replies | `data.public-reply-hour-limit-no-cap`, `background.reply-pacing-no-cap` | public-reply-no-cap | AC-8 | covered |
| BRIEF.md:20 | ≥ 3 reply lines stays; 20 % skip documented | `quality.reply-like-person-docs` | public-reply-no-cap | AC-12 | covered |
| BRIEF.md:22 | Clean tags on save | `data.automation-tags-clean` | automation-tags | AC-9 | covered |
| BRIEF.md:24 | `steps.tags.when` | `data.automation-tags-when` | automation-tags | AC-10 | covered |
| BRIEF.md:25 | Duplicate with fresh reply lines | `operations.duplicate-fresh-lines` | automation-duplicate | AC-11 | covered |
| BRIEF.md:27 | Delete reason and note stay optional | `operations.delete-reason-optional` | automation-restore | AC-12 | covered |
| BRIEF.md:79 | Tests, routes catalog, OpenAPI, locales en + es | `quality.docs-and-locales` | every feature | AC-13 | covered |
| BRIEF.md:83 | Out of scope (A2 match modes, windows, A3, contact-tag lowercasing, retention worker, front end, B1) | — | — | — | out-of-scope (BRIEF.md:81) |

## Reconciliation

Brief from scratch: there is no `PRD.md` or `schema-routes.md` to reconcile. The brief was reconciled against the
current code (main `5a3cd47`) instead:

| # | Item | Brief says | Code today | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| R1 | Restore | new route (BRIEF.md:8) | delete is soft (`automation.schema.ts` `deleted_at`), the DELETE text says "cannot be restored" (`automation.routes.ts:146`) | brief wins | new route; text changed |
| R2 | Lock mechanism | Postgres timestamp (BRIEF.md:53) | plan v5 said Redis; `withRedisLock` (`src/infrastructure/cache/redis-lock.util.ts:114`) releases after the action | brief wins (L-D10) | `state_changed_at` |
| R3 | Clash winner | newest `published_at` (BRIEF.md:56) | oldest `created_at` (`byAge`, `automation-run-matching.util.ts:144`; `listRunCandidates` and `listLiveOfAccount` order by `created_at` ASC) | brief wins (L-D11, L-D21) | change the sort everywhere a match order is read |
| R4 | `keyword_shared` | same `trigger_type`, "any" counts (BRIEF.md:14) | any trigger type, an empty keyword list never warns (`automation.repository.ts:700–727`) | brief wins | new query rule |
| R5 | Hour limit `0` | no per-automation cap (BRIEF.md:58) | `replyBoxMilliseconds` clamps to `Math.max(hourLimit, 1)` → `0` would mean **1 reply an hour** (`instagram-send-pace.util.ts:158`) | brief wins — **bug guard** | an explicit no-cap branch in the reply lane |
| R6 | Tag cleaning | case-insensitive dedupe, no lowercasing (BRIEF.md:60) | plan v5 said lowercase; contact tags are trimmed only (`contact.validator.ts:208`) | brief wins (L-D13) | keep first spelling |
| R7 | Duplicate body | optional `public_reply_texts` (BRIEF.md:25) | duplicate and go-live share a strictly empty body schema (`automation.dto.ts:170`) | brief wins (L-D9) | a separate duplicate body schema |

## Delta

n/a — initial (Baseline `none`).
