# Brief — Keyword match modes, date windows on every trigger, "this post and newer", any ad, a draft keyword test, story repost, and the untested list

<!-- Source: 2026-12-08_flowdm-plan-v5_developer-a.md § 6 (A2), v18 #1 #4 #5 #10 #11 #12 #16 #17 #20, 2A-A2 2A-A5
     2A-A12 2A-A13 2A-B3 2A-B4 2A-B5 2A-B11 2A-B12 2A-B15 2A-B16 2A-B17 2A-B22 2A-G13 2A-G14 2A-K2 2A-K7, M6, M8.
     Builds on A1 (change-automation-lifecycle, frozen): "newest wins" by published_at and the keyword_shared warning by
     trigger type. Owner decisions taken 2026-12-09 (opening questions) are written into Rules. -->

## What changes

1. **Keyword match modes.** New `keyword_match: 'contains' | 'exact' | 'similar' | 'any'` on the automation, always
   stored, default `contains`. `exact` = the whole message equals one keyword; `contains` = a keyword appears in the
   message; `similar` = `contains` plus a one-letter typo on words of 5+ letters (today's rule); `any` = every message.
   Keywords are required unless `any`. `dm_keyword` may now use `any`. The saved keyword test reads the mode too. The
   go-live check "Add at least one keyword" is skipped for `any`.
2. **Date window on every trigger.** New `active_starts_at` and `active_ends_at` (ISO date-times, nullable) on every
   trigger type. An automation outside its window never starts a run; it stays `live` (it is not paused). The read
   model says whether the window is upcoming, active or ended. `story_reply` may use `target_scope: between` (the
   story's publish time).
3. **Window checks at go-live.** For `target_scope: between` and for the active window: `window_order` (start must be
   before end), `window_too_short` (shorter than 1 hour), `window_ended` (end already past).
4. **"This post and newer".** New `target_scope: 'from_post'` with a required `target_instagram_media_id`: matches the
   picked post and every post published after it.
5. **Any ad + boosted post.** `ad_id: null` means any ad for `ad_comment` and `ad_message`. A comment on a boosted
   post's ad (the webhook's `original_media_id`) also matches a comment automation that targets that post.
6. **Keyword test without saving.** New `POST /app/automations/keyword-test` (no automation id): body
   `{channel_account_id, trigger_type, keywords[], keyword_match, text}`; it answers like the saved keyword test.
7. **Clash warning by match mode.** The `keyword_shared` warning also compares `keyword_match`: `any` clashes with
   every live automation of the same trigger type.
8. **Story repost.** A DM whose attachment is `story` or `ig_story` (someone shares a story into the DM; not a story
   reply, not a story mention) starts `story_repost` automations.
9. **The untested list.** `ad_comment`, `ad_message` and `story_repost` leave `APP_UNTESTED_META_TRIGGER_TYPES`;
   `cards` and `quick_replies` leave `APP_UNTESTED_META_MESSAGE_KINDS`; `mark_seen` leaves
   `APP_UNTESTED_META_FEATURES`. `live_comment` and `mention` stay.

## Why

Creators need precise matching ("exactly PRICE", or "any comment"), automations that run only during a launch window,
automations for every new post from a point on, ad automations that are not tied to one ad id, a keyword test in the
builder before saving, and the ways to start that Meta has now confirmed (v18 decision 18).

## Affected screens, entities and routes

- Screens: automation builder (trigger step: keywords and match mode, date window, post picker with "this post and
  newer", ad picker with "any ad", the keyword test box), automation list (window state).
- Entities: `app.automations` (new `keyword_match`, `active_starts_at`, `active_ends_at`; `target_scope` adds
  `from_post`).
- Routes: `POST /app/automations`, `PATCH /app/automations/{automation_id}`, `GET` reads (new fields);
  `POST /app/automations/{automation_id}/go-live` (new checks); `POST /app/automations/{automation_id}/keyword-test`
  (reads the mode); `POST /app/automations/keyword-test` (new).

## Rules

- **Match modes:** matching is case-insensitive. `exact` trims leading and trailing whitespace, punctuation and emoji,
  and collapses inner spaces, on both sides. Existing automations keep today's behaviour: rows with keywords are
  backfilled `similar`; rows with no keywords on a trigger that allows "any" are backfilled `any`; other rows
  `contains`. With `any`, stored keywords are kept but ignored. "Also start from DM / story reply" still needs
  keywords (an `any` comment automation never starts from every DM). Only triggers that read keywords use the mode.
- **Ranking:** an automation whose keywords matched beats an `any` one on the same target, then the newest
  `published_at` wins (A1). A specific ad beats "any ad", then newest wins.
- **Date window:** compared with the event's time from Meta, not processing time (the missed-comment catch-up honours
  it). No background work at the window's end: it simply stops matching. `active_ends_at` must be after
  `active_starts_at` when both are set.
- **Window checks:** run at go-live and on every save of a live automation, the same path as today's go-live checks.
- **`from_post`:** comment triggers only; the picked post must be one of the account's stored posts; it includes the
  picked post.
- **`story_reply` `between`:** uses the stored story's publish time; an unknown story never matches.
- **Boosted post:** applies to every comment automation that targets the post (always on); Meta sends
  `original_media_id` only under Facebook Login for Business.
- **Story repost:** scope `any` only (the attachment carries no story id); a story mention or a story reply wins over
  a story attachment in the same message.
- **Draft keyword test:** no writes; same permission, limits and organization scoping as the saved test; another
  organization's account answers 404.
- **Not built:** "what the dates apply to" (`schedBy`): `target_*` (post publish time) and `active_*` (when replies
  run) already cover both meanings.

## Acceptance criteria

- [ ] All 4 match modes work in matching, the go-live check and both keyword tests; existing automations match as
      before.
- [ ] `dm_keyword` with `any` goes live and answers every DM with text, ranked below keyword matches.
- [ ] Date windows work on every trigger: no run before the start or after the end; the read model shows the state.
- [ ] `window_order`, `window_too_short` and `window_ended` block go-live for both `between` and the active window.
- [ ] `from_post` matches the picked post and newer posts, never older ones.
- [ ] `ad_id: null` matches any ad for `ad_comment` and `ad_message`; a specific ad wins over it.
- [ ] A comment on a boosted post's ad starts the comment automation that targets the post.
- [ ] `POST /app/automations/keyword-test` answers like the saved test without saving.
- [ ] The `keyword_shared` warning accounts for `keyword_match`.
- [ ] A shared story in the DM starts a `story_repost` automation.
- [ ] Ads, cards, quick replies, mark-seen and story repost are off the untested lists; Live and mention stay.
- [ ] Tests, `docs/routes.txt`, OpenAPI and locale keys are updated.

## Out of scope

The follow trigger and Live (A3), message versions (A3), a synonym list for `similar`, a worker that pauses an
automation at its window's end, `schedBy`, `live_comment` and `mention` on the untested list.
