# Brief — Collab posts in the picker, Reels and carousel filters, a faster picker, a "post deleted" alert and voice-note types

Source: plan v5 Developer A § 9 (A5 · `feat-instagram-collabs-and-media`), v18 items M1, M2, M4, M5,
A13, S1, #24, 2A-G15. Meta docs read 2026-12-11 (Graph API v27.0). Owner decisions D1–D10 below.

## What changes

1. **Collabs we own (M4).** The post picker (`GET …/accounts/{channel_account_id}/media`) returns,
   per post, `collaborators[]` (`id`, `username`, `invite_status`: `accepted` | `pending`; at most 5)
   so the builder shows "with @partner". Read through Meta's field expansion
   `collaborators{id,username,invite_status}` in the same list call; when Meta refuses the
   expansion, fall back to one `GET /{ig_media_id}/collaborators` per feed/reel/carousel item on the
   page. A refused permission or any Meta error on the collaborators read gives `collaborators: []`,
   never a failed picker (D1). Stored posts (`app.instagram_media`) also keep `collaborators`
   (migration, jsonb, default `[]`), refreshed whenever a post is upserted.
2. **Permission (D2).** Request `pages_read_engagement` at Meta login as an **optional** permission
   (like `ads_read`): existing connections keep working and show no partners until they reconnect.
3. **Other creators' collabs (M5, optional → yes, D4).** New read-only route
   `GET /app/social/instagram/accounts/{channel_account_id}/collaborative-media` — live from Meta
   `GET /{ig_user_id}/collaborative_media`, paged like the picker (`limit`, `after`), each item
   marked `is_automatable: false` with the reason "Only the post's owner can automate its comments".
   Counts only (likes, comments); nothing stored; no invites screen.
4. **Filters (M1, M2, D5).** The picker accepts `kind=post|reel|ad_post` and
   `media_type=image|video|carousel_album`. Meta's media edge has no filter, so we filter each Meta
   page on our side and keep reading — at most **3 Meta pages** — until `limit` items are found;
   the answer carries Meta's cursor where reading stopped.
5. **Carousel thumbnail (D9).** A `carousel_album` with no top-level `thumbnail_url` returns its
   first child's picture (`thumbnail_url` for a video child, `media_url` for an image child).
6. **Faster pickers (A13, D6).** A read cache of **60 s** on the post, story, ad and
   collaborative-media lists. Replaces "No read cache (IA16)". Rules (be-read-cache-guard): key from
   the verified scope (organization + channel account + list + limit + cursor + filters), tombstone
   invalidation when the account disconnects, is deleted or reconnects, fail-open on Redis errors,
   tests.
7. **"Post deleted" alert (S1, D7).** New health-problem kind `post_unavailable` (subject:
   `automation`), raised for every live automation that targets the media when an existing media
   lookup or a reply on it gets Meta's "not found". It **degrades** the automation (does not stop
   it) and resolves when the media is read again. No new Meta calls, no new worker.
8. **Voice notes (#24, 2A-G15, D8).** `message_media` uploads also accept `video/mp4` (Meta's Send
   API lists audio as aac, m4a, wav, mp4; 25 MB). **No MP3**: Meta does not list it — the prototype
   drops MP3.

## Why

The builder's post picker can't tell collab posts apart, can't filter Reels or carousels, is slow
(every page is a live Meta call), and an automation silently stops matching when its post is
deleted. Voice notes recorded as MP4 are refused today.

## Affected screens, entities and routes

- Screens: the automation builder's post / story / ad picker; the health panel; the message composer's audio upload
- Entities: `app.instagram_media` (new `collaborators` column), `app.health_problem` (new kind), upload purpose `message_media`
- Routes: `GET /app/social/instagram/accounts/{channel_account_id}/media` (filters, `collaborators`),
  `GET …/stories` (cache), `GET /app/social/channel-connections/{channel_connection_id}/ads` (cache),
  **new** `GET /app/social/instagram/accounts/{channel_account_id}/collaborative-media`,
  `GET …/health`, `POST /uploads` (message_media types)

## Rules

- Collaborators only for media we created; Stories never have collaborators.
- A missing `pages_read_engagement` never fails a login or a picker.
- Collab media another creator owns is never automatable (Meta: comment webhooks, replies and
  moderation work only on media the account owns).
- The cache never serves one organization's or account's page to another; Redis down → read Meta.
- At most 3 Meta calls for one filtered picker page; the account's Meta pace check still applies to each.
- `post_unavailable` only from lookups we already make; deduplicated per automation (one open problem).

## Acceptance criteria

- [ ] The picker returns `collaborators[]` for our collab posts, and `[]` when Meta refuses.
- [ ] `pages_read_engagement` is requested, optional; old connections still work.
- [ ] `GET …/collaborative-media` lists other creators' collab posts as not automatable.
- [ ] `kind=reel` and `media_type=carousel_album` filter the picker; ≤ 3 Meta calls per page.
- [ ] Carousels show the first child's picture.
- [ ] The post, story, ad and collaborative-media lists are cached 60 s, scoped, invalidated, fail-open.
- [ ] A deleted targeted post raises `post_unavailable` on its live automations, and it resolves.
- [ ] `message_media` accepts `video/mp4`; MP3 stays refused.
- [ ] Before freeze, the owner runs one real `GET /{ig_media_id}/collaborators` (D1); if it fails, items 1–3 come out.

## Out of scope

Collab invites; automating other creators' collab posts; a periodic deleted-post worker; MP3; any
frontend change; Developer B's folders.
