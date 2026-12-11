# KICKOFF — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` (Developer A · A4) |
| Mode | initial |
| Baseline | `none` (the code at A3's frozen tip `ee1a756`, with A1 and A2, is the reference) |
| Intake | mode `brief` · note "1 received (BRIEF.md) · from scratch" · placed 2026-12-10 · hash `1778c285466b` · Schema-routes — |
| Branch | `feat/notifications-links-tags-and-inbox` (from `origin/feat/automation-messages`) |
| Date | 2026-12-10 |

## 2. Goal and scope

**Goal:** know who opened our links, manage tags, see in the inbox what we sent and what people tapped, retry a
failed team reply, and make the app's notifications email only.

**In scope:** tracked links (redirect, clicks, the URL rewrite at send for automations and broadcasts), contact
tags (rename, colour, merge, delete), the inbox's sent content, tap and retry, email-only notifications with new
defaults, the inbox email limit and complete copy, and two additive tie-ins in Developer B's area
(`clicked_link`, `counts.link_clicks`).

**Out of scope:** merging `main` (B1/B2/B3) — at the final merge ([L-D2](plans/decisions.md)); editing automations
or segments when a tag changes ([L-D13](plans/decisions.md)); a contact-list click filter; web push / in-app for
app kinds; the frontend ([L-D5](plans/decisions.md)); split path and follow trigger.

## 3. Locked decisions

All in [`plans/decisions.md`](plans/decisions.md) (L-D1 … L-D37). The ones that shape the build:

- **Base / push / merge** — A3 only (L-D2); commit per green row, push once after freeze (L-D6); A1–A4 merge to
  `main` together only with your approval, no PR (L-D4).
- **Links** — `LINK_REDIRECT_BASE_URL` (L-D7); automations + broadcasts (L-D8); forever (L-D9); unique per button
  (L-D10); definer resolver, no global table (L-D33 supersedes L-D11); `/l/<code>`, clicks 13 months (L-D29); soft
  300 / hard 3,000 per min per IP (L-D33).
- **Tags** — `app.contact_tags` (L-D26, L-D30); 10 colours (L-D31); merge keeps the target (L-D32); internal
  `rename_tag`, no cap (L-D25, L-D27); rename / merge start no automation; on-demand rows; `contact:update`
  (L-D34).
- **Inbox** — `sent_content` on the inbox message (L-D35 supersedes L-D20); retry re-sends the same team reply,
  `confirm_resend` when maybe delivered (L-D35 corrects L-D19); typed `tap` (L-D23, L-D35).
- **Notifications** — the nine grid kinds email only (L-D24); 422 for a not-offered channel (L-D36 refines
  L-D18); all on by default, saved choices kept (L-D16, L-D17); 15-minute slots (L-D36).
- **Developer B** — additive only, close notes (L-D21); `clicked_link` with `not_clicked`, batched `link_clicks`
  (L-D37).

## 4. Features and order

1. [link-tracking](plans/features/link-tracking/story.md) — screen
2. [tag-manager](plans/features/tag-manager/story.md) — screen
3. [inbox-sent-content](plans/features/inbox-sent-content/story.md) — screen (after link-tracking: the composer)
4. [inbox-retry](plans/features/inbox-retry/story.md) — screen
5. [email-only-notifications](plans/features/email-only-notifications/story.md) — flow

## 5. ROUTE

Spec for every row: [`plans/routes-final.md`](plans/routes-final.md) (final 2026-12-10). Commit after each green row;
no push until the freeze (L-D6).

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema — `app.tracked_links`, `app.tracked_link_clicks` (monthly), the resolver function + grants, RLS, the partition-upkeep row; env `LINK_REDIRECT_BASE_URL` — TLC1, TLC5, TLC6 | table | — | staged-build prompt (NEW table) | A-9 | Claude | done |
| R2 | Tracked-link sub-domain — `GET /l/{tracked_link_code}` (302, root path, status + param exceptions), open/record service, crawler list, soft/hard limits, fail-open — TLC2, TLC4, TLC7 | sub-domain | R1 | `/be-build-requirement` | A-2, A-3 | Claude | done |
| R3 | URL rewrite at send — `ensureTrackedLinks` upsert per (message, slot), compose util swap for automation + broadcast sends, every version — TLC3 | sub-domain | R2 | `/be-build-requirement` | A-1 | Claude | done |
| R4 | Schema — `app.contact_tags` (+ RLS, backfill), `contact_bulk_actions.target_tag` + `rename_tag` CHECK — CGC1 | table | — | staged-build prompt (NEW table) | A-4, A-9 | Claude | done |
| R5 | Contact tags — `contact/contact-tag/` routes 3–5, the list's new fields + on-demand rows, `rename_tag` piece (no tag events), 409 running, in-use warnings — CGC2–CGC4 | sub-domain | R4 | `/be-build-requirement` | A-4 | Claude | done |
| R6 | Schema — `app.instagram_conversation_messages.sent_content`, `.tap_payload` — IXC1 | table | — | `/be-build-requirement` (CHANGE table) | A-9 | Claude | done |
| R7 | Sent content and taps — the send core hands the composed content to the result save; the webhook keeps tap payloads; serializer `sent_content` + typed `tap` — IXC2–IXC4 | sub-domain | R3, R6 | `/be-build-requirement` | A-5 | Claude | open |
| R8 | Team-reply retry — route 7, same-row re-send, window, `confirm_resend`, idempotency — IXC4, IXC5 | sub-domain | R6 | `/be-build-requirement` | A-6 | Claude | open |
| R9 | Notifications — `offeredChannels`, defaults, once-check on the outbox, 15-minute slot key, preferences refusal + `is_offered` (Developer B's `user/`, additive), copy — NTC1–NTC6 | background | — | `/be-build-requirement` | A-7, A-8 | Claude | done |
| R10 | Developer B tie-ins — `clicked_link` condition (+ broadcast ids), `counts.link_clicks` batched — BTC1–BTC3 | sub-domain | R2 | `/be-build-requirement` | A-3 | Claude | done |
| R11 | Docs and copy — route text, OpenAPI (`en`, `es`), locales, `docs/routes.txt`, overviews, seeds, Developer B close notes | flow | R2–R10 | `/be-routes-sync` + be-change-completeness-guard | A-9 | Claude | open |
| R12 | Acceptance and Close — `plans/acceptance.md`, the Close gates, `/be-pre-merge-review`, the frontend route map, the test report | flow | R1–R11 | be-kickoff-iteration › Close | A-1–A-9 | Claude | open |

## 6. Requirements index

| File | Identifiers |
| --- | --- |
| [data](plans/requirements/data.md) | `data.tracked-link`, `data.link-click`, `data.link-code-resolver`, `data.contact-link-clicks`, `data.contact-tag`, `data.bulk-rename-tag`, `data.sent-content`, `data.tap-payload` |
| [access](plans/requirements/access.md) | `access.link-redirect-public`, `access.tenant-isolation`, `access.tag-manage`, `access.team-reply-retry` |
| [operations](plans/requirements/operations.md) | `operations.link-redirect`, `operations.clicked-link-condition`, `operations.tag-manage`, `operations.tag-in-use-warning`, `operations.inbox-sent-content`, `operations.inbox-tap-payload`, `operations.team-reply-retry` |
| [background](plans/requirements/background.md) | `background.tag-change-job`, `background.tag-backfill`, `background.click-retention` |
| [notifications](plans/requirements/notifications.md) | `notifications.no-in-app-rows`, `notifications.email-only-preferences`, `notifications.email-defaults`, `notifications.inbox-email-throttle`, `notifications.email-copy` |
| [realtime](plans/requirements/realtime.md) | `realtime.inbox-message-fields` |
| [integrations](plans/requirements/integrations.md) | `integrations.link-rewrite`, `integrations.meta-no-url-webhook` |
| [files](plans/requirements/files.md) | `files.sent-content-uploads` |
| [quality](plans/requirements/quality.md) | `quality.link-env-flag`, `quality.no-open-redirect`, `quality.redirect-fail-open`, `quality.redirect-rate-limit`, `quality.unique-clicks`, `quality.tag-counts-right`, `quality.no-double-email`, `quality.retry-idempotent`, `quality.backward-compatibility` |

## 7. Open AMBER items

None.

## 8. Standing deviations

Baseline `none`. A1's, A2's and A3's standing deviations are untouched by this iteration — kept. A3's D53 ("no text
on the outgoing row") is kept on purpose (L-D35).

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with your OK); `plans/acceptance.md` filled; the `AS-BUILT.md` summary,
Standing deviations and the Developer B close notes written; the Close gates green; `plans/test-report.md` and its
log row written.

## 10. Verification

Brief mode: A-1 to A-9 (`intake-files/BRIEF.md:104–118`). Tests by the selection rules (be-kickoff-iteration › How
tests are chosen): each row runs what its change can reach. The plan touches code on the escalation list —
`src/shared/config/` (the env var), `src/shared/middlewares/` (the status-policy exception), `src/shared/locales/`
and `src/routes.ts` (the root path) — so the Close runs the full suite once (`pnpm ci:local --selected` escalates),
with `pnpm test:rls-role` and `pnpm sonar:scan`; the Close writes the test report (`pnpm iteration:test-report`).
