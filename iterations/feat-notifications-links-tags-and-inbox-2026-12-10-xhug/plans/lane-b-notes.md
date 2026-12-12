# Lane B notes — R7 and R8 (both built in full)

Worktree `/home/user/meepzo-be-lane-b`, branch `feat/a4-lane-inbox` (base `714e30f`, R1–R6 done). Nothing is committed,
pushed or stashed; lane A applies the diff and merges these rows into `AS-BUILT.md` and `plans/decisions.md`. No
migration was added (routes-final § 3 calls for none beyond R6). No STOP conflicts were found.

## Draft AS-BUILT rows

| # | Planned | Actually built | Difference | Why | Decision |
| --- | --- | --- | --- | --- | --- |
| R7 | Sent content and taps — the send core hands the composed content to the result save; the webhook keeps tap payloads; serializer `sent_content` + typed `tap` — IXC2–IXC4 (A-5) | **Composer** (`instagram-outgoing-message-compose.util.ts`): every send variant of `InstagramComposedMessage` now carries `content` (IX2 shape or `null`) built from the ORIGINAL message, never the tracked `/l/` URLs — hello buttons (`url` · `tap`), the follow ask (profile url button + tap), text buttons (empty title → translated default title), cards (title/subtitle filled, `image_upload_id`, `url`, one url button per card button, `button_title ?? default`), quick replies (`{title}`), `version_number` = the drawn version; file / post / plain text → `null`. Card building moved into `composeCardsMessage` (function-length lint). **Send core**: `InstagramSendComposition.content` → `sendComposed` → `callAndSettle` → `settle({ sent: { text, uploadPublicId, content } })` → outgoing-message `recordConversationMessage` → inbox `recordSentMessage` writes `sent_content` through `boundedSentContent` (over 16384 bytes → `null`, the save never fails). **Webhook**: `readInstagramTapPayload` (one reader for `starter:` · `<brc_…>::<igm_…>` · `<aut_…>::<run_…>[::<igm_…>]`, reused by the dispatch readers, behaviour unchanged); postback / ice-breaker / quick-reply messages keep `tap_payload` (1..1000 chars, else `null`); `recordInboundMessage` writes it. **Serializer** (route 164 + reaction answer): `sent_content` passthrough and typed `tap` `{source: button · quick_reply · starter, title, automation, broadcast}` — names read in one query (`findTapNames`, organization-scoped, soft-deleted rows still named) | `tap.automation` / `tap.broadcast` are always present and `null` when not named (instead of omitted); an older tap without a payload still answers `tap` with source `button` and its title; the follow ask's buttons are part of `content` | repo serializer convention (fixed keys, `null` for absent); older rows keep a readable tap; the follow ask is a real sent message with buttons | L-D70, L-D71, L-D72, L-D73, L-D74 |
| R8 | Team-reply retry — route 7, same-row re-send, window, `confirm_resend`, idempotency — IXC4, IXC5 (A-6) | `POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/retry` — `contact:update`, team organizations only (422 personal), `X-Idempotency-Key` required, 200 with the message (same id). Body `{ confirm_resend?: boolean }` (`.strict().nullish()`; empty body = plain retry). Order of checks: conversation 404 → message 404 → not a failed team reply → 409 `instagram_message_not_retryable` → `failure_reason = no_answer` without `confirm_resend: true` → 409 `instagram_message_maybe_delivered` → 24 h window closed → 409 (existing window error) → access / sending guards → stored file resolved (missing / unusable → 409 not_retryable). One guarded `UPDATE … WHERE send_status = 'failed' AND failure_reason IS NOT DISTINCT FROM <read>` claims the row (`sending`, `failure_reason = null`, `sent_at` = now); a lost race → 409 not_retryable. Meta called with the stored text / file / reply_to; settled with the existing `finishTeamReply`; success moves only the conversation's newest-message columns; a failure restores the original `sent_at` and re-throws the nothing-reached-Meta errors (503/409), a maybe-delivered answer returns 200 with `failed`. Audit `app.instagram_conversation.reply_retry` (public ids + `send_status`). Upkeep WC-12 `listStuckTeamReplies` also requires `sent_at < now − 5 min`. Errors `errors:instagramMessageNotRetryable` / `errors:instagramMessageMaybeDelivered` (en + es) | `sent_at` moves at the claim (spec moves it on success) and is restored on failure; the upkeep query gained a `sent_at` condition; API keys may retry (no membership needed); audit event added | the claim's `sent_at` keeps WC-12 from settling an in-flight retry as `worker_lost` (its `created_at` is old) and lets the Meta echo match the row; on failure the row is as it was | L-D75, L-D76, L-D77, L-D78, L-D79 |

## Decisions (open points)

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| L-D70 | Which titles and card shape `sent_content` keeps | raw message fields · as sent | **As sent**: card title / subtitle with fields filled, the translated default link title where the message had none; a card keeps `url` and one `{kind: url}` button per card button; original URLs, never `/l/` links | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D71 | Does the follow ask's message carry `sent_content` | no · yes | **Yes** — its profile url button and tap button are recorded like any buttons message | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D72 | `sent_content` over the 16 KB CHECK | fail the save · trim · `null` | **`null`** — a conservative byte estimate (JSON bytes + one per `:` / `,`) drops it before the insert, so the result save never fails on it | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D73 | `tap.automation` / `tap.broadcast` when unknown | omit the key · `null` | **Always present, `null` unless named** (repo convention); named only when the row is found in the organization (soft-deleted rows still named) | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D74 | How `tap.source` is chosen | by payload only · by row kind + payload | **`starter`** when the payload is `starter:…`; **`button`** for a button tap (also an older tap without payload); **`quick_reply`** for a text message with a payload; `title` is the tapped text or `null` | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D75 | When the retried row's `sent_at` moves | on success only · at the claim, restored on failure | **At the claim, restored on failure** (the net effect matches the spec); WC-12 `listStuckTeamReplies` adds `sent_at < now − 5 min` so an in-flight retry is not settled `worker_lost` | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D76 | What a successful retry updates on the conversation | as a new reply (state, assignment, counts) · newest message only | **Newest-message columns only** — the reply was already counted when first sent | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D77 | Who may retry | members only · any caller with `contact:update` | **Any caller with `contact:update`** in a team organization (an API key too), as the team reply itself | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D78 | The stored file is gone or unusable | 422 file error · 409 not retryable | **409 `instagram_message_not_retryable`** — the row cannot be re-sent as it was | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |
| L-D79 | Audit and body details | no audit · audit; body required · optional | **Audit `app.instagram_conversation.reply_retry`** (public ids, `send_status`); body optional (`null` / `{}` = plain retry); check order not_retryable → maybe_delivered → window | 2026-12-11 | Claude — user's /goal 2026-12-11 | AMBER |

## Routes and background work built

- RC-6 (changed): `GET /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages` — each message
  gains `sent_content` and `tap` (the reaction answer too).
- RC-7 (new): `POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/retry`
  — 200, idempotency `req`, organization scope `team`, `contact:update`. Registered in
  `route-organization-scope.json`, `route-authorization-model.json`, `route-success-statuses.json`,
  `authz-runtime-coverage.global.test.ts`, `permission-route-matrix.security.test.ts`, `app.domain-wiring.unit.test.ts`;
  `docs/routes.txt` regenerated (260 routes).
- WC-1: the send result save (every send path through the send core) writes `sent_content`; the webhook intake writes
  `tap_payload`. No new queue, job or worker.
- WC-12 (changed query): `instagram-conversation-upkeep.repository.ts` › `listStuckTeamReplies` also requires
  `sent_at` older than the cut-off.

## Tests written or changed (not run — lane A runs them)

New:

- `src/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/unit/instagram-outgoing-message-compose-content.util.unit.test.ts`
- `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/__tests__/unit/instagram-conversation-message-sent-content.db.unit.test.ts`

Changed:

- `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/__tests__/unit/instagram-conversation-message.serializer.unit.test.ts`
- `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/__tests__/unit/instagram-conversation-message.validator.unit.test.ts`
- `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/__tests__/integration/instagram-conversation-message.integration.test.ts`
- `src/domains/app/sub-domains/instagram-conversation/__tests__/unit/instagram-conversation-upkeep.processor.db.unit.test.ts`
- `src/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.ts`
  (`insertInstagramConversationMessage` takes `overrides`)
- `src/domains/app/sub-domains/instagram-webhook/__tests__/unit/instagram-webhook-conversation-message.util.unit.test.ts`
- `src/domains/app/sub-domains/instagram-webhook/__tests__/unit/instagram-webhook-event-dispatch.util.unit.test.ts`
- `src/domains/app/__tests__/unit/app.domain-wiring.unit.test.ts`
- `src/tests/global/authz-runtime-coverage.global.test.ts`
- `src/tests/security/infrastructure/permission-route-matrix.security.test.ts`

## Checks run here (all exit 0)

`pnpm format`, `typecheck`, `lint` (only the existing `app.container.ts` warning), `tsdoc:check` (0/0),
`validate:domain`, `validate:route-http-coverage`, `validate:route-success-statuses`, `validate:route-schema-docs`,
`validate:route-param-schemas`, `validate:route-organization-scope`, `routes:catalog:check`, `docs:lint`,
`tool:project-structure-tree:check` (tree regenerated for the two new test files).

## For lane A (outside this lane's scope)

- Run Vitest on the files above plus `src/tests/global`, `src/tests/security`, `src/tests/unit/api` (snake-case
  body-key policy), `src/domains/app/__tests__/unit` and the `instagram-conversation/**`, `instagram-sending/**`,
  `instagram-webhook/**` suites (other composer / send-core tests may assert the exact settle payload and now see
  `content`).
- Regenerate OpenAPI / Postman (`pnpm docs:all`) and run `validate:route-success-coverage` at Close.
- Merge the R7 / R8 rows and L-D70..L-D79 into `AS-BUILT.md` and `plans/decisions.md`; fill the Built columns of
  RC-6, RC-7, WC-1 and WC-12 in `plans/route-changes.md` / `plans/worker-changes.md`.
- meepzo-fe: route 7 and the new `sent_content` / `tap` fields need the client side (not built here).
