# Decisions — fix-profile-button-link-2026-12-01-ccyq

Add-only. Kind: `RED` (answered by the user), `AMBER` (safe default, still open), `SCOPE`.

## Root cause — with evidence (BRIEF rule 2)

The follow ask's profile button is built from the channel account's **display name**, not the
Instagram **username**:

| # | Failing case | Code today | Proof |
| --- | --- | --- | --- |
| C1 | display name used as the username → `https://www.instagram.com/@shop.account` | `src/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.ts:210` (automation) and `:300` (broadcast) pass `read.account?.display_name` as `accountUsername`; `channel-account.service.ts:1694` (the pick) and `:1398` (the daily profile refresh) write `display_name` as `` `@${username}` `` | Meta's IG User reference: `username` is the handle, `name` the display name ([M3](#meta-docs)); the `@` is never part of a handle ([M5](#meta-docs)) |
| C2 | username unknown at the pick → display name `@<numeric id>` → `https://www.instagram.com/@1784…` | `channel-account.service.ts:1688` — `profile?.username ?? username ?? providerAccountId` | an Instagram user id is not a handle ([M3](#meta-docs)) |
| C3 | account row missing → `https://www.instagram.com/` (the home page) | `instagram-outgoing-message-compose.util.ts:223` — `` `${INSTAGRAM_PROFILE_URL}${input.accountUsername ?? ''}` `` | BRIEF › Rules: never a link that is not the sending account's profile |
| C4 | characters that break the URL | `:223` concatenates without a check; today only `@` reaches it (C1) | handle rule `[A-Za-z0-9._]{1,30}` ([M5](#meta-docs)) |
| C5 | stale after a rename | the real username (`app.instagram_accounts.username`, `instagram-account.schema.ts:59`) is refreshed by the daily token check (`CHANNEL_CONNECTION_TOKEN_CHECK_INTERVAL_MS`, one day) and at reconnect | Meta sends no webhook for a username change ([M4](#meta-docs)) — accepted as ≤ ~1 day, F-D3 |
| — | wrong account in an organization with several | **not a failing case**: the account is read by the message's own `channel_account_id` (`instagram-send-compose.service.ts:176`, `:278`) | kept, with a test (AC-5) |
| — | URL format / button type Meta no longer supports | **not a failing case**: `web_url` + `postback`, 1–3 buttons, is the documented button template ([M1](#meta-docs)) | contract test (AC-6) |
| — | mobile vs web | a `web_url` opens the in-app browser ([M1](#meta-docs)); Meta documents no native profile deep link ([M2](#meta-docs)); the generic template (not this message) is not on desktop | `https://www.instagram.com/<username>` is the one public profile address on every surface |

Why tests never caught it: the compose unit tests pass `accountUsername: 'shop.account'` straight in
(`instagram-outgoing-message-compose.util.unit.test.ts:55`), so nothing ever fed it a display name.

Other links checked: the `ref_link` chat link (`automation.serializer.ts:71-82`, `https://ig.me/m/<username>`)
already takes the real username — not this bug, and not a profile link (out of scope). The hello
step's link buttons carry the owner's own URL. No other code builds an Instagram profile link.

## Alternatives (BRIEF rules 3–4)

| Option | Correct for C1–C5 | Meta support | Reliability | Freshness | Queued messages / frontend | Size |
| --- | --- | --- | --- | --- | --- | --- |
| A — the stored `username` of the sending account, validated, one profile-link helper; no valid handle → skip | C1–C4 yes; C5 ≤ ~1 day | uses the documented `username` field | no new Graph call | daily refresh + reconnect | composed at send time, so every queued follow ask is fixed; no API or frontend change | small |
| B — A + re-read the username from Graph when older than 1 h | all, C5 ≤ 1 h | same | adds a Graph call and a failure path (rate limit 80002) | ≤ 1 h | same | medium |
| C — read the username from Graph at every follow ask | all | same | one Graph call per follow ask | live | same | medium |
| D — a profile link from a stable id | — | **not documented** ([M2](#meta-docs)); `instagram.com/<id>` is not a profile | — | — | — | — |
| E — keep the display name, strip the `@` | C1 only; C2 still a numeric id | — | — | — | — | tiny, wrong |

**Chosen: A** (F-D1, F-D2, F-D3).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| F-D1 | Which value builds the profile button | A stored `username` · B re-read when stale · C re-read every send · D stable id · E display name without `@` | **A** — the sending account's stored Instagram `username` (the extension of the message's own channel account), never the display name | 2026-12-01 | user | RED |
| F-D2 | No valid username (missing, or not a valid handle) | skip with a new reason · skip with an existing reason · send without the profile button | **skip with a new reason** — the follow ask is not sent and records a new reason (working name `no_profile_link`; agent-os names it); one migration adds the value to the outgoing message's reason check | 2026-12-01 | user | RED |
| F-D3 | Freshness after a rename | stored, refreshed daily · re-read when older than 1 h · re-read every send | **stored, refreshed daily** (and at reconnect): the button may show the old handle for up to about a day after a rename; no extra Graph call | 2026-12-01 | user | RED |
| F-D4 | Git | push during the build · commit locally after every green row, push after the freeze · nothing in git | **nothing in git** — no `git add`, commit or push; all work stays in the local working tree on `feat/instagram-automation` (the user, 2026-12-01). This overrides the commit-per-row default of be-kickoff-iteration | 2026-12-01 | user | RED |
| F-D5 | Process | lite · full | **lite** — one column-value change (the reason check), no table, route or background-work change | 2026-12-01 | user | RED |
| F-D6 | Branch | `fix/profile-button-link` · current branch | **current branch** `feat/instagram-automation`, kept identical to its origin before the work | 2026-12-01 | user | RED |
| F-D7 | The URL's exact shape | `https://www.instagram.com/<username>` · with a trailing `/` | **without** the trailing slash, as the BRIEF's acceptance writes it and as today's code builds it; the handle lower-cased is not needed (Instagram is case-insensitive) and it is sent as stored | 2026-12-01 | Claude | AMBER |
| F-D8 | What counts as a valid handle | Meta defines none ([M5](#meta-docs)) | 1–30 of letters, digits, `.` and `_` (Instagram's published rule); a value with `@`, a space or anything else is not a handle → F-D2. Checked by the one helper right before the Graph call | 2026-12-01 | Claude | AMBER |
| F-D9 | The display name itself (`@username` in the channel account) | change it · leave it | **leave it** — it is the account's label in the app and its API; only the button stops reading it | 2026-12-01 | Claude | SCOPE |
| F-D10 | What a skipped follow ask does to its run | — | the build reads how a skipped `follow_request` moves the run today and keeps that path; if the new reason needs a run rule of its own (end the run, or wait), that is a scope change → ask. **Resolved at R2:** no run rule needed — a skip whose reason is not a cancel reason ends the run `failed` (`skipped:no_profile_link`), as every other skip does (AS-BUILT R2) | 2026-12-01 | Claude | AMBER |
| F-D11 | The brief of 2026-12-02: how much the fix builds | keep the earlier solution (helper, handle rule, `no_profile_link` skip and its migration) · the stored username, as stored, nothing else | **the stored username, as stored** — the follow ask's first button is `https://www.instagram.com/<username>` from the sending account's `app.instagram_accounts.username` (the extension of the message's own channel account, read by `InstagramAccountRepository.findByChannelAccountIds`), a plain `string \| null`: no parsing, lower-casing or pattern check. The helper, `INSTAGRAM_USERNAME_PATTERN` / `_MAX_LENGTH`, `no_profile_link`, its migration and the skip are removed. **Replaces F-D2, F-D7, F-D8 and F-D10**; F-D1, F-D3, F-D9 stand | 2026-12-02 | user | RED |
| F-D12 | The button when the username is null | as on HEAD · send no profile button | **as on HEAD** — `https://www.instagram.com/${accountUsername ?? ''}`. Null happens only on a revoked account whose profile was erased (`eraseProfile`, `instagram-account.repository.ts`; `chk_instagram_accounts_username_unless_erased`), and a revoked account does not send | 2026-12-02 | user | RED |
| F-D13 | Connect saves the numeric Instagram user id as the username when Meta names none (`channel-account.service.ts:1688`, `profile?.username ?? username ?? providerAccountId`) | leave it and record it · store null (needs a check change and a migration) | **leave it, record it** — out of this brief's scope (no fallback, no character check); the daily refresh (`instagram-account.repository.ts:724`) overwrites it once Meta names the username. A follow-up in AS-BUILT › Summary | 2026-12-02 | user | SCOPE |

## Meta docs

| Ref | Page | Used for |
| --- | --- | --- |
| M1 | <https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api/button-template> | button types `web_url` / `postback`, 1–3 buttons, text ≤ 640; `web_url` opens the in-app browser |
| M1b | <https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api/generic-template> | generic template: only `web_url` / `postback`, not on desktop |
| M1c | <https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/buttons/url> | Messenger's URL button (title 20 characters) — Instagram states no limit; the app's existing title limit stays |
| M2 | <https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/ig-me> | `ig.me/m/<username>` opens a chat, not a profile; no profile link or deep link is documented |
| M3 | <https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user> and <https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started> | `username` = the handle, `name` = the display name, `user_id` / `id` = ids |
| M4 | <https://developers.facebook.com/documentation/instagram-platform/webhooks/fields> | no webhook field for a username or profile change |
| M5 | <https://help.instagram.com/182492381886913> (no rule text returned) — the handle rule (≤ 30 of letters, digits, `.`, `_`) is Instagram's public rule, not in Meta's developer docs | F-D8 |
| M6 | <https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api> | "Links must be valid formatted URLs"; the permissions and the 24-hour window — unchanged |
