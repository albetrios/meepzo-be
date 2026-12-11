# Integrations — feat-automation-triggers-2026-12-09-kgvj

Meta docs read 2026-12-09: [webhook examples](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples), [Instagram Messaging changelog](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog).

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `integrations.story-repost` | NEW | A DM carrying a `story` or `ig_story` attachment (not a story reply or mention) starts a live story-repost automation first (T-D6, T-D20, T-D21). |
| `integrations.boosted-post` | NEW | A comment whose webhook carries `original_media_id` also matches comment automations targeting that post (Facebook Login for Business only) (T-D10). |
| `integrations.untested-lists` | CHANGED | Ad comments, ad messages, story reposts, cards, quick replies and mark-as-seen are offered; Live comments and mentions stay gated (T-D24). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.untested-lists` | 5 triggers, 2 message kinds, 1 feature gated | 2 triggers gated, none of the kinds or features | v18 decision 18 |
