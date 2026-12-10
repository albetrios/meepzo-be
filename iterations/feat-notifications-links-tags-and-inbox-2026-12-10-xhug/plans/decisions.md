# Decisions — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

Source of the work: plan v5, Developer A, § 8 (A4), carried into `intake-files/BRIEF.md`. The user answered one
consolidated round of opening questions (20 answers) on 2026-12-10, before the iteration was opened.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| L-D1 | Iteration, mode, Baseline | this iteration · none other in `planning` | **`feat-notifications-links-tags-and-inbox-2026-12-10-xhug`**, MODE initial, Baseline `none` (brief from scratch; the current code — A1, A2, A3 included — is the reference) | 2026-12-10 | user | RED |
| L-D2 | Base (A1–A3 frozen, none on `main`; `main` has B1/B2/B3) | merge `main` first · A3 only | **A3 only**: `feat/notifications-links-tags-and-inbox` from `origin/feat/automation-messages` `ee1a756`; no `main` merge in this iteration; the B3 overlap is resolved at the final merge | 2026-12-10 | user | RED |
| L-D3 | Branch | `feat/notifications-links-tags-and-inbox` · `feat/instagram-automation` | **`feat/notifications-links-tags-and-inbox`** (the plan's shared branch is not used) | 2026-12-10 | user | RED |
| L-D4 | Merge scope | A1–A4 together · ask at merge time | **A1–A4 together into `main`**, direct merge, no PR, only with the user's explicit approval | 2026-12-10 | user | RED |
| L-D5 | Repositories | backend · `--both` | **Backend only** | 2026-12-10 | user | RED |
| L-D6 | Push policy | after each green row · once after freeze | **Commit locally after every green row; push once after the freeze** (the user's approval of the freeze first) | 2026-12-10 | user | RED |
| L-D7 | Tracked-link web address | new env var on the API domain · separate short domain · frontend domain | **New env var `LINK_REDIRECT_BASE_URL`** (the API domain); unset → URLs sent untracked | 2026-12-10 | user | RED |
| L-D8 | Which sends are tracked | automations and broadcasts · automations only | **Automations and broadcasts** | 2026-12-10 | user | RED |
| L-D9 | Link life | forever · 1 year · 90 days | **Forever**; click rows follow a retention | 2026-12-10 | user | RED |
| L-D10 | What `link_clicks` / `clicked_link` count | unique per sent button · every click | **Unique per sent button per contact**; repeat taps and crawler hits don't count; raw clicks stored | 2026-12-10 | user | RED |
| L-D11 | Public redirect design (no JWT → no RLS context) | global code → organization lookup · signed code · maintenance bypass | **Global code → organization lookup**; organization-scoped read and insert under RLS; fail-open insert; per-IP rate limit | 2026-12-10 | user | RED |
| L-D12 | How a tag is addressed | tag row with public id · raw text in path | **Tag row with a public id** (`{contact_tag_id}`), colour on it, backfilled from existing tags | 2026-12-10 | user | RED |
| L-D13 | Rename / merge / delete of a tag in use | only warn · warn and update · block | **Only warn** (`meta.warnings` lists the automations and segments) | 2026-12-10 | user | RED |
| L-D14 | Tag change on many contacts | background job · synchronous | **Background job**, in batches, through the existing tag paths | 2026-12-10 | user | RED |
| L-D15 | Stop in-app rows for app events | stop · keep | **Stop**; existing rows stay until retention; email never doubles | 2026-12-10 | user | RED |
| L-D16 | Email default for every kind | all on, inbox throttled · all on · all except inbox | **All on; "new message in inbox" at most 1 email per conversation per 15 min** | 2026-12-10 | user | RED |
| L-D17 | People with saved preferences | new defaults only · reset everyone | **New defaults only** | 2026-12-10 | user | RED |
| L-D18 | Preferences shape for app kinds | keep shape, honour EMAIL only · return EMAIL only | **Keep the shape**; other channels read `false`; turning them on is refused | 2026-12-10 | user | RED |
| L-D19 | Retry a failed team reply | same message, window open · new message | **Same outgoing message**, only `failed`, only while the 24-hour window is open, idempotent; otherwise refused with a reason | 2026-12-10 | user | RED |
| L-D20 | Storing what we sent | `content` json on the outgoing message · separate parts table | **`content` json on the outgoing message**, written at send, size-capped | 2026-12-10 | user | RED |
| L-D21 | Developer B's files (job 3, `contact/contact-tag/`) | build, resolve at merge · skip job 3 | **Build minimal and additive**; listed in the close notes; the user tells Developer B | 2026-12-10 | user | RED |
| L-D22 | Steps 1–3 review | continue · change | **Continue** to Step 4 | 2026-12-10 | user | RED |
| L-D23 | F1 — tap payloads (dropped today) | store from now on · title is enough | **Store `tap_payload`** on inbox messages for postback, starter and quick-reply taps from now on; older taps show the title only | 2026-12-10 | user | RED |
| L-D24 | F8 — which kinds are "app events" | all 9 grid kinds · Instagram kinds only | **All 9 kinds of the settings grid** are email-only with no in-app rows; types in no kind (`system.*`, `security.alert`, `webhook.delivery_failed`) keep in-app rows | 2026-12-10 | user | RED |
| L-D25 | F3 — rename / merge on contacts | add `rename_tag` bulk action · remove then add | **Add a `rename_tag` bulk action** (one additive value in Developer B's list + processor): old → new in one step per contact, tag events as remove + add | 2026-12-10 | user | RED |
| L-D26 | F2 — where a tag's id and colour live | new `app.contact_tags` · columns on the count row | **New `app.contact_tags`** in `contact/contact-tag/`; Developer B's count table unchanged | 2026-12-10 | user | RED |
| L-D27 | F4 — 100k bulk cap for tag jobs | no cap · same cap | **No cap** for tag jobs (scoped by one tag, 500-contact pieces, resumable) | 2026-12-10 | user | RED |
| L-D28 | F12 — email-only enforcement (route in B's `user/`) | drive from constants · constants only | **Drive it from constants**: a per-kind offered-channels list in `notification.constants.ts`; B's preferences code reads it generically (like `lockedChannels`); the user tells Developer B | 2026-12-10 | user | RED |
| L-D29 | Link path and click retention | `/l/<code>` + 13 months · `/api/v1/l/<code>` · `/l/<code>` + 90 days | **`/l/<code>`** outside `/api/v1` (a registered contract exception); raw clicks kept **13 months**; per-link first-click time and count kept forever | 2026-12-10 | user | RED |
| L-D30 | Where the new tables live | all under `app` · rename | **`app.contact_tags`, `app.tracked_links`, `app.tracked_link_codes` (global), `app.tracked_link_clicks`**; folders `contact/contact-tag/` and a new `tracked-link/` sub-domain | 2026-12-10 | user | RED |
| L-D31 | Tag colour values | fixed palette · any hex | **10 names**: gray, red, orange, yellow, green, teal, blue, indigo, purple, pink; default gray | 2026-12-10 | user | RED |
| L-D32 | Merge / rename into an existing name | target keeps its colour · first source's colour | **Target keeps its id and colour**; contacts hold it once; source rows deleted when the job finishes (then 404) | 2026-12-10 | user | RED |
| L-D33 | Route review § 1 Tracked links | confirm · change | **§ 1 final (rev 1)**: TL1 the definer resolver over `tracked_links.code` **supersedes L-D11** (no global code table); TL5 owner `http(s)` URLs only (not the follow-profile button); TL7 soft 300 / min per IP (redirect, no record), hard 429 past 3,000 / min; the rest as recommended | 2026-12-10 | user | RED |
| L-D34 | Route review § 2 Contact tags | confirm · change | **§ 2 final (rev 1)**: CG1 rename / merge record no tag events (no `tag_added` starts), delete records `removed` as today; CG2 tag rows by backfill + on demand from the list; CG10 `contact:update` for all three; the rest as recommended | 2026-12-10 | user | RED |
| L-D35 | Route review § 3 Inbox and sent content | confirm · change | **§ 3 final (rev 1)**: IX1 `sent_content` on the inbox message (**supersedes L-D20**; D53 kept); IX3 retry re-sends the same failed team reply inline (**corrects L-D19** — a team reply has no outgoing row); IX4 a `no_answer` failure needs `confirm_resend` (else 409); IX5 raw `tap_payload` stored, typed `tap` returned | 2026-12-10 | user | RED |
| L-D36 | Route review § 4 Notifications | confirm · change | **§ 4 final (rev 1)**: NT1 `offeredChannels` (EMAIL) on the nine kinds; NT2 a not-offered channel set on → **422** `notification_channel_not_offered` (**refines L-D18's 400**); NT3 `is_offered`; NT5 15-minute slots in the dedupe key; NT6 the once-check also reads the outbox | 2026-12-10 | user | RED |
| L-D37 | Route review § 5 Developer B tie-ins | confirm · change | **§ 5 final (rev 1)**: BT1 `clicked_link` with `clicked` · `not_clicked`, automation / broadcast / any, 1–90 days; BT3 `counts.link_clicks` read batched per page via the tracked-link service; **route review final** | 2026-12-10 | user | RED |
| L-D38 | Approve the plan; how to run the kickoff | approve · change | **Approved 2026-12-10.** The user's standing go: build R1 → R12 without stopping for a review after each row (a conflict with routes-final, a scope change or a RED question still stops) | 2026-12-10 | user | RED |
