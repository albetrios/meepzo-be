# Pending and deferred — feat-instagram-engage-2026-11-26-suzw

What the iteration leaves open. Sections 1 and 3–5 are written at the freeze; section 2 starts with the pre-merge
review's round one.

## 2. Review findings reported, not fixed (minor — no stop for done)

| Finding | Where | Why left |
| --- | --- | --- |
| The rate-limit coverage gate's header regex does not match a call with a type argument (`zodApplication.get<{ Params: … }>(`): about 45 routes across the app, billing, notify and tenancy are never scanned (the comment, conversation, note and saved-reply routes among them) | `src/tests/global/route-rate-limit-coverage.global.test.ts` | predates this iteration; fixing the regex turns ~45 existing routes red at once — a change of its own (each route: a preset or a reviewed allowlist entry). The comment writes' preset is now named `COMMENT_WRITE_RATE_LIMIT_CONFIG`, so the marker sees it once the regex is fixed |
| `chk_automations_mention_sources` accepts a repeated source (`{caption,caption}`) | `migrations/20261128110000_app_instagram_mentions.sql` | a CHECK cannot hold a subquery (`DISTINCT unnest`); the DTO refuses repeats on every write (`automationMentionSourcesRepeated`) |
| Route 181's tagged-media read records no Meta usage and checks no pace | `instagram-media.service.ts` `readLivePage` | as the post and story pickers, whose live reads share `readLivePage` and record none either — one change for all three |
