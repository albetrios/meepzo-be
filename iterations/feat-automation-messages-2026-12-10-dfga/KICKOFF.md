# KICKOFF — feat-automation-messages-2026-12-10-dfga

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `feat-automation-messages-2026-12-10-dfga` |
| Mode | initial (Baseline `none`; the code at A2's frozen tip `963f53c` is "today") |
| Intake | mode `brief` · note "1 received (BRIEF.md) · from scratch" · placed 2026-12-10 · hash `e9c2c7f87599` · Schema-routes — |
| Branch | `feat/automation-messages` (M-D2) |
| Date | 2026-12-10 |

## 2. Goal and scope

**Goal:** richer automation messages — up to three versions (A/B/C) of a message in automations and broadcasts, "only if
they didn't reply", a wait before the hello, pictures on cards, and two Live scopes (`any_live`, `next_live`); plus the
F2 fix (a text message's picture is sent).

**In scope:** `intake-files/BRIEF.md` What changes 1–5 (routes-final § 1 and § 2; 8 routes changed, 1 unchanged; 4
tables changed, no new table; no new background job — the existing workers change).

**Out of scope:** the `new_follower` trigger (Meta has no follow event — M-D5), a split path or per-version counters
(M-D15), and the A4 items in the plan.

## 3. Locked decisions

- M-D2 — build on A2's frozen tip `963f53c`, branch `feat/automation-messages`; the merge to `main` carries A1 + A2 + A3.
- M-D3 — backend only. M-D4 — commit per green row, push once after freeze approval; no PR; merge only after a separate
  approval.
- M-D5 — `new_follower` dropped. M-D6 — one random draw per message per run. M-D7 — each version has its own fields.
- M-D8 — reuse the `message_versions` plan gate. M-D9 — a reply = DM, story reply or tap
  (`contact_activity.last_direct_message_received_at`).
- M-D10 — hello wait `now` / `human` 30–90 s / `slow` 5 min, on top of the account delay.
- M-D11, M-D22 — card pictures by the 15-minute signed link from `findUsableMessageFile`; `card_images` untested.
- M-D12 — a wait before the first Live DM is refused at go-live. M-D13 — `next_live` locks to the next Live, then stops
  matching.
- M-D15 — store the pick only. M-D16 — stored `live_comment` rows → `any_live`. M-D17 — the Live end reuses the existing
  sending watch.
- M-D18 — `versions` holds every version and replaces the top-level body; both set → `versions_and_body`.
- M-D20 — F2 fixed in A3, in the port. M-D21 — one draw per broadcast recipient in `broadcast_recipients.version_number`;
  Developer B is told first.
- M-D19, M-D23 — route review final (rev 1, both sub-domains).

All rows: [`plans/decisions.md`](plans/decisions.md).

## 4. Features and order

1. [`message-versions`](plans/features/message-versions/story.md) (screen)
2. [`text-pictures`](plans/features/text-pictures/story.md) (flow)
3. [`no-reply-condition`](plans/features/no-reply-condition/story.md) (screen)
4. [`hello-wait`](plans/features/hello-wait/story.md) (screen)
5. [`card-pictures`](plans/features/card-pictures/story.md) (flow)
6. [`live-scopes`](plans/features/live-scopes/story.md) (screen)
7. [`broadcast-versions`](plans/features/broadcast-versions/story.md) (screen)

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema — `app.automations` target-scope checks (`any_live`, `next_live`) + backfill `live_comment` → `any_live` (deleted rows too); `app.instagram_outgoing_messages` reason `replied` — spec [`routes-final.md`](plans/routes-final.md) AMC1, ASC1 | table | — | `/be-build-requirement` (CHANGE table) | A-4, A-7 (data part) | Claude | done |
| R2 | Message versions in automations — DTO (`versions`), per-version checks (`steps.messages.<n>.versions.<v>`), `versions_and_body`, pro features, uploads per version, run draw (`pickVersions`), compose picks `versions[version_number-1]` — AMC3–AMC6, AMC8, ASC2 | sub-domain | R1 | `/be-build-requirement` | A-1, A-3, A-8 | Claude | done |
| R3 | Text picture row (F2) — the port saves an `image` row for a text version's picture — ASC6 | flow | R2 | `/be-build-requirement` | A-9 | Claude | todo |
| R4 | No reply — `condition: no_reply`, `no_reply_first`, compose skip + claim check, `replied` moves the run on — AMC4, ASC4, ASC5 | sub-domain | R2 | `/be-build-requirement` | A-4 | Claude | todo |
| R5 | Hello wait — `steps.hello.wait`, `not_before` on the hello row — AMC9 | sub-domain | R2 | `/be-build-requirement` | A-5 | Claude | todo |
| R6 | Card pictures — compose `image_url` from the presigned GET, warn and send without on an unusable upload, `card_images` untested — AMC2, ASC3 | flow | R2 | `/be-build-requirement` | A-6 | Claude | todo |
| R7 | Live scopes — constants, matcher, `next_live` lock (`linkNextPost`), `live_wait_not_allowed`, `live_comment` off the untested list — AMC1, AMC2, AMC4, AMC10 | sub-domain | R1 | `/be-build-requirement` | A-7 | Claude | todo |
| R8 | Broadcast versions + `replied` in broadcasts — per-recipient draw (`broadcast-recipient.service.ts`, Developer B told first, draft shown to the user), result save moves on — ASC7, ASC8 | sub-domain | R2, R4 | `/be-build-requirement` | A-2 | Claude | todo |
| R9 | Docs and copy — route text, OpenAPI (`en`, `es`), locales, `docs/routes.txt`, overviews, seeds | flow | R2–R8 | `/be-routes-sync` + be-change-completeness-guard | A-10 | Claude | todo |
| R10 | Acceptance and Close — `plans/acceptance.md`, the Close gates, the frontend route map, the test report | flow | R1–R9 | be-kickoff-iteration › Close | A-1–A-10 | Claude | todo |

## 6. Requirements index

| Identifier | File |
| --- | --- |
| `data.message-versions`, `data.run-version-draw`, `data.live-scopes`, `data.replied-reason` | [data.md](plans/requirements/data.md) |
| `operations.message-versions`, `operations.broadcast-versions`, `operations.no-reply-condition`, `operations.hello-wait`, `operations.live-scopes`, `operations.go-live-checks` | [operations.md](plans/requirements/operations.md) |
| `background.version-draw-once`, `background.replied-skip`, `background.hello-wait-timing`, `background.text-picture-row`, `background.live-end-reuse` | [background.md](plans/requirements/background.md) |
| `integrations.card-picture-link`, `integrations.live-private-reply-rule`, `integrations.untested-lists`, `integrations.no-follow-event` (removed) | [integrations.md](plans/requirements/integrations.md) |
| `files.version-uploads`, `files.card-picture` | [files.md](plans/requirements/files.md) |
| `quality.backward-compatibility`, `quality.no-double-draw`, `quality.scale` | [quality.md](plans/requirements/quality.md) |
| access, notifications, realtime | n/a |

## 7. Open AMBER items

None.

## 8. Standing deviations

Baseline `none`. A1's and A2's standing deviations are untouched by this iteration — kept.

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with the user's OK); `plans/acceptance.md` filled; the `AS-BUILT.md` summary and
Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written.

## 10. Verification

Brief mode: A-1 to A-10 (`intake-files/BRIEF.md`). Tests by the selection rules (be-kickoff-iteration › How tests are
chosen): each row runs what its change can reach. The plan touches code on the escalation list — a migration and
`src/shared/locales/` (new keys) — so the Close runs the full suite once (`pnpm ci:local --selected` escalates), with
`pnpm test:rls-role` and `pnpm sonar:scan`; the Close writes the test report (`pnpm iteration:test-report`).
