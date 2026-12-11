# Coverage — feat-automation-triggers-2026-12-09-kgvj

MODE initial · Intake mode brief (from scratch) · Intake hash `401d522262de` · 2026-12-09.
The only intake file is `intake-files/BRIEF.md`; the reference for "today" is the code at A1's frozen tip `2d6f7e2`.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:10` | Keyword match modes | `operations.keyword-match-modes`, `data.keyword-match` | keyword-match-modes | A-1, A-2 | covered |
| `BRIEF.md:15` | Date window on every trigger | `operations.active-window`, `data.active-window` | active-window | A-3 | covered |
| `BRIEF.md:19` | Window checks at go-live | `operations.window-checks` | active-window | A-4 | covered |
| `BRIEF.md:21` | "This post and newer" | `operations.from-post` | post-and-ad-targets | A-5 | covered |
| `BRIEF.md:23` | Any ad + boosted post | `operations.any-ad`, `integrations.boosted-post` | post-and-ad-targets | A-6, A-7 | covered |
| `BRIEF.md:25` | Keyword test without saving | `operations.draft-keyword-test` | draft-keyword-test | A-8 | covered |
| `BRIEF.md:27` | Clash warning by match mode | `operations.clash-warning-by-mode` | keyword-match-modes | A-9 | covered |
| `BRIEF.md:29` | Story repost | `integrations.story-repost` | story-repost | A-10 | covered |
| `BRIEF.md:31` | The untested lists | `integrations.untested-lists` | untested-lists | A-11 | covered |
| `BRIEF.md:53` | Rules — match modes, backfill, `any` | `operations.keyword-match-modes`, `data.keyword-match` | keyword-match-modes | A-1 | covered |
| `BRIEF.md:58` | Rules — ranking | `operations.clash-ranking` | keyword-match-modes | A-2, A-6 | covered |
| `BRIEF.md:60` | Rules — window against the event's time | `operations.active-window` | active-window | A-3 | covered |
| `BRIEF.md:67` | Rules — boosted post, always on | `integrations.boosted-post` | post-and-ad-targets | A-7 | covered |
| `BRIEF.md:69` | Rules — story repost scope and priority | `integrations.story-repost` | story-repost | A-10 | covered |
| `BRIEF.md:71` | Rules — draft keyword test | `operations.draft-keyword-test`, `access.keyword-test` | draft-keyword-test | A-8 | covered |
| `BRIEF.md:73` | Not built: `schedBy` | — | — | — | out-of-scope (T-D11) |
| `BRIEF.md:90` | Docs, OpenAPI, locales | `quality.docs-and-copy` | all | A-12 | covered |
| `BRIEF.md:92` | Out of scope: follow, Live, versions, synonyms, end-of-window worker | — | — | — | out-of-scope (BRIEF, T-D7, T-D8) |

## Reconciliation

Brief mode from scratch: no `PRD.md` or `schema-routes.md` to reconcile. Checked against the code instead:

| # | Item | Brief says | Code / decision says | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| R-1 | Draft test, another organization's account | `BRIEF.md:71` "answers 404" | create answers an unknown account with a `400` field error on `channel_account_id` (`automation.service.ts` `createAutomation`) | follow the code (one behaviour per field) | T-D23; routes-final 1.A.9 |
| R-2 | `similar` = today's rule | `BRIEF.md:12` | `matchAutomationKeyword` (`automation-run-matching.util.ts`) | consistent | — |
| R-3 | Story repost event | `BRIEF.md:29` | Meta documents `story` / `ig_story` attachments, no repost event ([webhook examples](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples), read 2026-12-09) | follow T-D6 | — |

## Delta

n/a — initial.
