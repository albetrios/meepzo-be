# Route changes — change-automation-lifecycle-2026-12-08-qvyl

MODE initial · Intake mode `brief` · Intake hash `7ebdfb52a4ec` · 2026-12-08. Proposals: kickoff confirms each route
and `docs/routes.txt` is the built truth.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Automations | 1 | 7 | 0 |

## Automations

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | POST | `/api/v1/app/automations` | automation · create | create an automation | BRIEF.md:18, :22, :24 | R1/R6: hour limit `0`; R7: tags cleaned, `steps.tags.when` |
| RC-2 | CHANGED | PATCH | `/api/v1/app/automations/{automation_id}` | automation · update | change an automation | BRIEF.md:14, :18, :22, :24 | R3: `keyword_shared` by trigger type, names the winner; R7: tags cleaned, `steps.tags.when` |
| RC-3 | CHANGED | DELETE | `/api/v1/app/automations/{automation_id}` | automation · delete | delete an automation | BRIEF.md:8, :27 | R5: the text says restorable until the purge |
| RC-4 | NEW | POST | `/api/v1/app/automations/{automation_id}/restore` | automation · delete | restore a deleted automation | BRIEF.md:8, :48 | R5: `POST /api/v1/app/automations/:automation_id/restore` · 200 · req · team · `automation:delete` |
| RC-5 | CHANGED | POST | `/api/v1/app/automations/{automation_id}/go-live` | automation · update | go live / resume | BRIEF.md:12, :14 | R2: sets `published_at`; R3: the clash warning; R4: `409 automation_recently_changed` within 10 s |
| RC-6 | CHANGED | POST | `/api/v1/app/automations/{automation_id}/pause` | automation · update | pause | BRIEF.md:12 | R4: `409 automation_recently_changed` within 10 s of the last status change (live → paused only) |
| RC-7 | CHANGED | POST | `/api/v1/app/automations/{automation_id}/duplicate` | automation · create | duplicate | BRIEF.md:25 | R8: body `duplicateAutomationBodyDto` — optional `public_reply_texts` |
| RC-8 | CHANGED | POST | `/api/v1/app/automations/{automation_id}/keyword-test` | automation · read | test a keyword | BRIEF.md:14 (L-D21) | R2: newest `published_at` first |

The read routes (`GET /app/automations`, `GET /app/automations/{automation_id}`) gain the read-only `published_at`
field (L-D18) and answer `steps.tags.when`; their inputs do not change.

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `POST /app/automations` | input | hour limit 10/20/30/60/100 or empty; tags stored as sent | also `0`; tags cleaned; `steps.tags.when` | L-D12, L-D13, L-D19 |
| RC-2 | `PATCH /app/automations/{automation_id}` | input, behaviour | as RC-1; `keyword_shared` warns on any trigger type, never for an empty keyword list | as RC-1; warns only on the same trigger type, and an "any" automation clashes | L-D12, L-D13, BRIEF.md:14 |
| RC-3 | `DELETE /app/automations/{automation_id}` | behaviour (text) | "cannot be restored" | restorable until the 180-day purge | L-D7 |
| RC-5 | `POST …/go-live` | behaviour, errors | always allowed; oldest live wins a clash | sets `published_at` (newest wins); `409 automation_recently_changed` within 10 s of the last status change | L-D10, L-D11 |
| RC-6 | `POST …/pause` | errors | always allowed | `409 automation_recently_changed` within 10 s of the last status change | L-D10 |
| RC-7 | `POST …/duplicate` | input | body strictly empty; reply lines copied | optional `public_reply_texts` replaces the copied lines | L-D9 |
| RC-8 | `POST …/keyword-test` | behaviour | oldest live automation listed first | newest `published_at` first, as the matcher | L-D21 |
