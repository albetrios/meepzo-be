# Brief — Track clicks on our link buttons, manage tags, show the buttons we sent in the inbox, and email-only notifications

<!-- Source: 2026-12-08_flowdm-plan-v5_developer-a.md § 8 (A4), v18 AU2 AU8 AU10 N1 N2 E1 E2 E3.
     Builds on A3 (feat-automation-messages-2026-12-10-dfga, frozen) → A2 → A1: branch
     feat/notifications-links-tags-and-inbox starts from origin/feat/automation-messages (ee1a756).
     main (B1 no-limits, B2 sign-in, B3 audience) is NOT merged in (owner decision); the B3 overlap
     (contact `counts`, segment conditions) is resolved when A1–A4 merge into main.
     Owner decisions taken 2026-12-10 (one round of opening questions, 20 answers) are written into Rules. -->

## What changes

1. **Link tracking — redirect and clicks.** Instagram sends no webhook for a `web_url` button tap (only `postback`
   taps arrive, as `messaging_postbacks`). So every URL we send in a button, a button template or a card (its
   buttons **and** its own `url`, which opens on a card tap) is sent as `<LINK_REDIRECT_BASE_URL>/l/<code>`. A
   public route `GET /l/{code}` (no sign-in) records the click on the contact and on the automation run or the
   broadcast, then redirects (302) to the original URL. One tracked link = one (outgoing message × URL slot). Links
   live in a new sub-domain folder owned by Developer A.
2. **Link tracking — rewrite at send.** The compose util rewrites URLs when it composes a send — automations **and**
   broadcasts, including the URLs inside the message version drawn for the run/recipient (A3). With
   `LINK_REDIRECT_BASE_URL` unset, URLs go out untouched (no tracking).
3. **Link tracking — 2 tie-ins (Developer B's area; additive, minimal).**
   (a) A `clicked_link` broadcast-segment condition: clicked any tracked link of a given automation (or broadcast)
   within a time window (constants, DTO, repository, count cache of `broadcast-segment/`).
   (b) `link_clicks` on the contact: `counts: { link_clicks }` in the contact read model (this branch has no `counts`
   yet; B3's `counts` on main gets `link_clicks` added beside its 3 counts at the merge).
4. **Manage tags.** A new `contact/contact-tag/` sub-folder: a `contact_tags` row per (channel account, tag name) with
   a public id and a colour, backfilled from existing `contacts.tags`. New routes:
   `PATCH /app/contact-tags/{contact_tag_id}` (rename, colour), `POST /app/contact-tags/merge`,
   `DELETE /app/contact-tags/{contact_tag_id}`. `GET /app/contact-tags` stays where it is and gains `id` and `color`
   (additive). Rename / merge / delete change contacts in a background job.
5. **Inbox — rich sent messages.** At send we keep a snapshot of what was sent (`content` jsonb on the outgoing
   message: text, buttons, quick replies, cards, the chosen version) and the inbox message read model returns it so
   the inbox can draw it. Older messages have no snapshot and show as today.
6. **Inbox — Retry.** `POST` retry on a failed **team** reply re-queues the same outgoing message.
7. **Inbox — payload check.** Quick-reply taps and ice-breaker (starter) taps arrive as `button_tap`; the message read
   model must return their payload. Check; fix if missing.
8. **Stop in-app rows for app events.** App notification kinds write no in-app notification rows any more. The
   in-app routes (`/notify/notifications`: list, read, read all, unread count, delete) stay — operators use them.
9. **Email-only preferences.** For app users only EMAIL is honoured for app kinds. Every kind is email-on by default
   (today `contact_details_left`, `broadcast_or_past_comments_done`, `instagram_conversation_new_message` are off).
10. **Email copy.** Every kind in the settings list sends a real email with en + es copy, incl. "Broadcast finished"
    (`broadcast.done`) and "New message in inbox" (`instagram.conversation_new_message`).

## Why

Owners can't see who clicked the links their automations and broadcasts send (Instagram reports no URL taps), can't
tidy their tags, can't see in the inbox the buttons/cards they sent, and get notifications in a place the app no
longer shows (in-app) instead of email.

## Affected screens, entities and routes

- Screens: automation builder (link stats), audience (tags manager, `clicked_link` filter, `link_clicks`), inbox
  (rich sent messages, Retry), notification settings (email only).
- Entities: tracked link (new), link click (new), tracked-link code lookup (new, global), contact tag (new),
  outgoing message (`content` new), contact (read model `counts.link_clicks`), broadcast segment condition
  (`clicked_link`), notification preference defaults.
- Routes: `GET /l/{code}` (new, public), `PATCH /app/contact-tags/{contact_tag_id}` (new),
  `POST /app/contact-tags/merge` (new), `DELETE /app/contact-tags/{contact_tag_id}` (new),
  `GET /app/contact-tags` (adds `id`, `color`), retry on a failed team reply under the inbox message routes (new),
  inbox message reads (adds the sent snapshot), contact reads (adds `counts.link_clicks`), segment create/update/count
  (adds `clicked_link`), notification preferences reads/writes (email only for app kinds).

## Rules

Owner decisions (2026-12-10):

- **Base:** A3 only; no main merge in this iteration. Developer B's files touched (job 3, `contact/contact-tag/`) are
  minimal and additive and listed in the close notes; the owner tells Developer B.
- **Link address:** new env var `LINK_REDIRECT_BASE_URL` (the API domain), optional; a production `.refine()` if
  needed; unset → no tracking. Runtime reads the one flag (env-flag principles).
- **Link scope:** automations **and** broadcasts.
- **Link life:** a tracked link redirects **forever**; click rows follow a retention.
- **No open redirect:** `/l/{code}` redirects only to the URL we stored when we sent; unknown code → 404 page, never
  a redirect to anything taken from the request.
- **Public route design:** a small global lookup table (`code` → organization), no tenant data in it; the link read
  and the click insert run organization-scoped under RLS (`withAppDatabaseContext`). Codes are 12 random `[a-z0-9]`.
  The click insert is fail-open (the redirect happens even if recording fails) and the route is rate-limited per IP.
- **Click counting:** `link_clicks` and `clicked_link` count **unique** clicks per sent button per contact; repeat taps
  and known crawler/prefetch user agents (`facebookexternalhit`, `meta-externalagent`, …) don't count; every raw click
  is still stored.
- **New tables:** organization-scoped tables are FORCE RLS with USING + WITH CHECK; the global code table holds no
  tenant data. Indexes for the segment query (organization, automation/broadcast, time).
- **Tag addressing:** tags get a row with a public id (`{contact_tag_id}`, registered in `PARAM_NAME_TO_ENTITY`); no
  `{tag}` text path param.
- **Tag in use:** rename / merge / delete of a tag used by an automation (`steps.tags.list`) or a broadcast segment
  only **warns** (`meta.warnings` lists them); they are not edited.
- **Tag changes on contacts:** a background job, in batches, only through the existing tag paths
  (`contact-bulk-action/`, `contact-tag-event/`) so tag counts stay right — call them, never a second tag-update path.
  Rename/merge into a name that exists merges; tag rules (trim, lowercase, ≤ 50 chars, contact max tag count) apply.
- **In-app rows:** stop for app kinds; de-duplication moves from the in-app rows to the notice key (lock/outbox) so an
  email is never sent twice. Existing rows stay until normal retention.
- **Email defaults:** every kind email-on by default; `instagram_conversation_new_message` sends at most **one email
  per conversation per 15 minutes**. Only people with no saved choice get the new defaults; saved choices are kept.
- **Preferences shape:** unchanged (EMAIL / IN_APP / WEB_PUSH); for app kinds only EMAIL is honoured, the others read
  `false` and a write turning them on is refused (400).
- **Never** add email copy for `direct_message_limit` or `billing.trial_ending` (B1 deletes them).
- **Retry:** only a **team** reply whose status is `failed`, only while the 24-hour reply window is open; re-queues the
  **same** outgoing message; `X-Idempotency-Key`; otherwise 409 with a reason.
- **Snapshot:** `content` jsonb on the outgoing message, written at send, size-capped by a check; the URLs shown are
  the original URLs, not the tracked ones.
- **Push:** once, after freeze, to `feat/notifications-links-tags-and-inbox`. Merge to main only with the owner's
  explicit approval, no PR.

## Acceptance criteria

- [ ] A URL button, button-template URL and card URL in an automation or a broadcast are sent as `/l/<code>` when
      `LINK_REDIRECT_BASE_URL` is set, and unchanged when it is not — incl. inside message versions.
- [ ] `GET /l/{code}` redirects to the stored URL, records the click (contact, run or broadcast), works without
      sign-in, never redirects to a URL from the request, and redirects even when recording fails.
- [ ] Repeat taps and crawler hits don't raise `link_clicks`; the `clicked_link` segment condition finds contacts who
      clicked an automation's/broadcast's link in the window.
- [ ] Tags can be renamed, coloured, merged and deleted by id; contacts and tag counts end up right; in-use tags warn.
- [ ] The inbox returns what we sent (buttons, quick replies, cards); a failed team reply can be retried once the
      rules allow; quick-reply and ice-breaker tap payloads are returned.
- [ ] App kinds write no in-app rows; no email is sent twice; every kind is email-on by default; the inbox email is
      throttled to 1 per conversation per 15 min; app preferences honour email only.
- [ ] Every kind in the settings list has en + es email copy (none for `direct_message_limit`, `billing.trial_ending`).
- [ ] New tables are FORCE RLS (organization-scoped ones); migrations, tests, `docs/routes.txt`, OpenAPI and locale
      keys are updated; the gates are green.

## Out of scope

- Merging main (B1/B2/B3) into this branch — done at the final merge.
- Updating automations or segments when a tag they use is renamed/merged/deleted (warn only).
- A contact-list filter for clicks (B3's filter language makes segment conditions work on the list).
- Web push and in-app delivery for app kinds; SMS.
- The frontend (backend only).
- Split path (dropped in v18); the follow trigger (dropped in A3).
