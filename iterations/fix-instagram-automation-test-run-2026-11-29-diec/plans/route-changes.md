# Route changes — fix-instagram-automation-test-run-2026-11-29-diec

Mode initial · Intake mode brief · Intake hash `07f3f58e86eb` · 2026-11-29 · Stage: Step 4 (D4–D9 applied).
Proposals; the built truth is `docs/routes.txt`. **No route is added or removed.** Every change below is a behaviour or
output fix on an existing route; paths are as built today.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Webhook events | 0 | 1 | 0 |
| Comments | 0 | 2 | 0 |
| Conversations | 0 | 2 | 0 |
| Accounts | 0 | 1 | 0 |
| Contacts and tags | 0 | 2 | 0 |
| Failed messages | 0 | 2 | 0 |
| **Total** | **0** | **10** | **0** |

## Webhook events

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED: output adds `ignored_reason` ([D4](decisions.md)) | GET | `/api/v1/app/social/instagram/webhook-events` | instagram-webhook-event · read | list webhook events | T7, `BRIEF.md:23` | GET `/api/v1/app/social/instagram/webhook-events` unchanged path; each item adds `ignored_reason` (string or null, `AUTOMATION_RUN_IGNORED_REASONS`), no new filter — R10 ([AS-BUILT](../AS-BUILT.md), [D23](decisions.md)) |

## Comments

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-2 | CHANGED: the automation reply's text, `is_hidden` and the skip reasons are filled | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments` | instagram-account · read | the comment inbox | T6, N2, N4 || GET `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments` unchanged shape; `automation_reply.text` from the log's `public_reply_text` — R9; `is_hidden` true after an automation hide — R12 |
| RC-3 | CHANGED: unhides a comment the automation hid | POST | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/unhide` | instagram-comment · manage | unhide a comment | N2 || POST `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/unhide` unchanged; `InstagramCommentService.recordAutomationHide` marks the comment hidden — R8, called by the run engine on a sent hide — R12 ([AS-BUILT](../AS-BUILT.md)) |

## Conversations

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-4 | CHANGED: the release wakes the held DMs | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/release` | contact · update | release a conversation | N7 | POST `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/release` unchanged; after the commit `InstagramConversationService` wakes her held messages through `InstagramConversationHeldMessageWaker` (the lane service's `wakeContactHeldMessages`) — R14 ([AS-BUILT](../AS-BUILT.md)) |
| RC-5 | CHANGED: unassign / close wakes the held DMs | PATCH | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}` | contact · update | change a conversation | N7 | PATCH `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}` unchanged; the same wake when it clears the holder (unassign, or close while held) — R14 |

## Accounts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-6 | CHANGED: an `on` answer starts the lanes' next turn | POST | `/api/v1/app/social/instagram/accounts/{channel_account_id}/message-access-checks` | instagram-account · manage | check message access | N8 | POST `/api/v1/app/social/instagram/accounts/{channel_account_id}/message-access-checks` unchanged; `on` → `wakeLaneTurns` (port `Pick` swaps `wakeLanes` for it) — R14; only when the answer ended an `access_off` stop ([D31](decisions.md)) |

## Contacts and tags

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-7 | CHANGED: the counts include changes not yet folded ([D7](decisions.md)) | GET | `/api/v1/app/contact-tags` | contact · read | list tags with counts | N9 | GET `/api/v1/app/contact-tags` unchanged; `ContactRepository.listTagCounts` adds each tag's pending `contact_tag_count_deltas` in one statement — R17 ([AS-BUILT](../AS-BUILT.md)) |
| RC-8 | CHANGED: `is_following_account` and its filter work ([D5](decisions.md)) | GET | `/api/v1/app/contacts` | contact · read | list contacts | T5 | GET `/api/v1/app/contacts` unchanged; `is_following_account` / `follow_checked_at` now filled by the profile read and the follow check, the filter proved on checked contacts — R11 ([AS-BUILT](../AS-BUILT.md)) |

## Failed messages

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-9 | CHANGED: the retry sends at once on every lane | POST | `/api/v1/app/automations/{automation_id}/failed-messages/retry` | automation · update | retry failed messages | N10 | POST `/api/v1/app/automations/{automation_id}/failed-messages/retry` unchanged; the `retry-failed` task tickets its fast messages and lane turns — R3 ([AS-BUILT](../AS-BUILT.md)) |
| RC-10 | CHANGED: the same | POST | `/api/v1/app/contacts/{contact_id}/failed-messages/retry` | contact · update | retry a contact's failed messages | N10 | POST `/api/v1/app/contacts/{contact_id}/failed-messages/retry` unchanged; the same task — R3 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET …/webhook-events` | output | a held DM or story event shows `processed` with no reason | it shows why no run started, named by start type | T7 |
| RC-2 | `GET …/accounts/{channel_account_id}/comments` | output | reply text always empty; an automation-hidden comment shows `is_hidden: false`; most reply skips read `failed` | reply text, hidden state and the skip reason as they happened | T6, N2, N4 |
| RC-3 | `POST …/comments/{instagram_comment_id}/unhide` | behaviour | `changed: false` for an automation-hidden comment, Meta not called | unhides it on Meta | N2 |
| RC-4, RC-5 | release, `PATCH` conversation | behaviour | held DMs wait up to 5 min (fast) or the repair (slow, broadcast) | they leave at their lane's normal time | N7 |
| RC-6 | `POST …/message-access-checks` | behaviour | slow / reply / broadcast lanes wait 60–120 s for the repair | the next turn starts at once | N8 |
| RC-7 | `GET /app/contact-tags` | output | stale until the 1-minute fold; a new tag missing | current at once | N9 |
| RC-8 | `GET /app/contacts` | output | `is_following_account` always null; the filter matches nobody | the last answer from Meta | T5 |
| RC-9, RC-10 | the two retries | behaviour | the retry waits 60–120 s for the repair | it leaves at once | N10 |
