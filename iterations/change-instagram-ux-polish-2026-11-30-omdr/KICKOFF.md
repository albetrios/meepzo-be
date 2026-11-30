# KICKOFF — change-instagram-ux-polish-2026-11-30-omdr

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `change-instagram-ux-polish-2026-11-30-omdr` |
| Mode | initial (Baseline `none`) |
| Baseline | none |
| Intake mode | brief — from scratch |
| Intake note | 1 received (`BRIEF.md`) · from scratch |
| Drop placed | 2026-11-30 |
| Intake hash | `eb8578b8e9f9` |
| Schema-routes | — (brief) |
| Branch | `feat/instagram-automation` ([U-D5](plans/decisions.md)) |
| Date | 2026-11-30 |

## 2. Goal and scope

Smooth the Instagram rough edges users meet after inbox, engage and insights, so the product feels reliable: the real
reset date at the monthly limit, a reconnect prompt when Meta refused insights, no holes in the account chart, mention
automations that start for new people, no blank mention rows, replies that are neither lost nor posted twice, and DMs
no longer slowed by browsing. Backend only; every API change is additive. Route review:
[`plans/routes-final.md`](plans/routes-final.md) (final 2026-11-30).

- **In scope:** U1 the month-limit refusal names its reset date (routes 75, 32); U2 Meta's insights refusal recorded,
  route 153 says reconnect, the hourly sweep skips the account, a reconnect clears it; U3 the account's missed insights
  days filled, up to 7 ended days back; U4 a mention from a new person creates her one contact and starts the `mention`
  automation under today's rules; U5 a mention's missing text re-read up to 3 times; U6 a public reply with no answer
  from Meta shown unconfirmed, settled by up to 3 reads, a second reply refused meanwhile (routes 175, 176); U9 routes
  13, 14 and 181 record Meta usage and wait on the pace.
- **Out of scope:** U7 real-time inbox push, U8 conversation backfill at connect, the hardening items, the three
  product choices, publishing and AI ([U-D2](plans/decisions.md)); the meepzo-fe screens — the frontend takes the API
  changes from this iteration's route map ([U-D4](plans/decisions.md)); a post's missed insights day, which stays "no
  data" because Meta gives a post's numbers as lifetime totals only ([U-D8](plans/decisions.md)).

## 3. Locked decisions

| # | Summary |
| --- | --- |
| [U-D1](plans/decisions.md) | Commit locally after every green row; push once after the freeze |
| [U-D2](plans/decisions.md) | Scope U1–U6 and U9; U7, U8 and the hardening items out |
| [U-D3](plans/decisions.md) | A `change` iteration — `change-instagram-ux-polish` |
| [U-D4](plans/decisions.md) | Backend only; meepzo-fe takes the route map |
| [U-D5](plans/decisions.md) | Stay on `feat/instagram-automation` |
| [U-D6](plans/decisions.md) | Baseline `none`, Intake mode `brief` |
| [U-D7](plans/decisions.md) | The insights refusal kept on the account's own permission list; a reconnect rewrites it |
| [U-D8](plans/decisions.md) | Catch-up: the account's missed days, up to 7 ended days back; a post's day stays "no data" |
| [U-D9](plans/decisions.md) | A mention's author id read; with it one contact and the run, without it stored as today |
| [U-D10](plans/decisions.md) | An unconfirmed reply settled by up to 3 replies reads over ~15 minutes; a second reply refused meanwhile |
| [U-D14](plans/decisions.md)–[U-D18](plans/decisions.md) | Route review sub-domains 1–5 confirmed, final rev 1 |
| [U-D19](plans/decisions.md) | A mention contact's "came in via" is written by her first run only |

## 4. Features and order

Screen features first, each flow after the features it involves ([stories](plans/features/)):

1 [`month-limit-copy`](plans/features/month-limit-copy/story.md) (screen) → 2
[`insights-refusal`](plans/features/insights-refusal/story.md) (screen) → 3
[`insights-catch-up`](plans/features/insights-catch-up/story.md) (flow, after 2) → 4
[`mention-new-person`](plans/features/mention-new-person/story.md) (flow) → 5
[`mention-text-reread`](plans/features/mention-text-reread/story.md) (flow, after 4) → 6
[`comment-reply-unconfirmed`](plans/features/comment-reply-unconfirmed/story.md) (screen) → 7
[`live-read-pace`](plans/features/live-read-pace/story.md) (screen).

## 5. ROUTE

One `sub-domain` row per sub-domain of the route review, in its build order; each row's spec is its routes-final
section and its checklist that section's code changes. No new table: each changed table is built inside its
sub-domain's row (its forward migration first). Every piece of background work is built inside its sub-domain's row
too — WC-1–WC-3 in R2, WC-4 and WC-6 in R3, WC-5 in R4 ([`worker-changes.md`](plans/worker-changes.md)) — so there is
no separate background row. R1, R2 and R5 are independent and may run in parallel lanes.

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | 1 Month-limit copy — the reset date in the broadcast send's refusal (route 75) and the go-live month-limit problem (route 32) — spec [`routes-final.md` § 1](plans/routes-final.md); checklist MLC1–MLC3 | sub-domain | — | `/be-build-requirement` | BRIEF-1; AC-1.1–AC-1.3 | Claude | done |
| R2 | 2 Instagram insight — the refusal recorded (WC-1), route 153 says reconnect, a reconnect clears it, the sweep skips a refused account (WC-2), the account's missed days filled (WC-3) — spec [`routes-final.md` § 2](plans/routes-final.md); checklist ISC1–ISC5 | sub-domain | — | `/be-build-requirement` | BRIEF-2, BRIEF-3; AC-2.1–AC-2.4, AC-3.1–AC-3.3 | Claude | done |
| R3 | 3 Instagram mention — the author's id read and her one contact at intake (WC-6), the run under today's rules, the text re-read (WC-4) with its forward migration and back-fill, the contact erase — spec [`routes-final.md` § 3](plans/routes-final.md); checklist MNC1–MNC5 | sub-domain | — | `/be-build-requirement` | BRIEF-4, BRIEF-5; AC-4.1–AC-4.3, AC-5.1–AC-5.3 | Claude | open |
| R4 | 4 Instagram comment — the unconfirmed reply kept and shown (routes 175, 176), a second reply refused, the settle (WC-5) with its forward migration, the contact erase — spec [`routes-final.md` § 4](plans/routes-final.md); checklist CMC1–CMC5 | sub-domain | R3 (the repair pattern it reuses) | `/be-build-requirement` | BRIEF-6; AC-6.1–AC-6.4 | Claude | open |
| R5 | 5 Instagram media — routes 13, 14 and 181 record Meta usage and wait on the pace — spec [`routes-final.md` § 5](plans/routes-final.md); checklist MDC1–MDC2 | sub-domain | — | `/be-build-requirement` | BRIEF-7; AC-7.1–AC-7.3 | Claude | done |
| R6 | Acceptance and close — every BRIEF criterion end to end; the rules (additive API and the eight routes' descriptions, i18n `en` then `es`, forward migrations, row-level security as built); the existing end-to-end tests of everything touched; `plans/frontend-route-map.md` for meepzo-fe | flow | R1–R5 | `/be-build-requirement` | BRIEF-1–BRIEF-7; AC-Q.1–AC-Q.3 | Claude | open |

## 6. Requirements index

| File | Identifiers |
| --- | --- |
| [data.md](plans/requirements/data.md) | `data.insights-refusal`, `data.mention-contact`, `data.comment-reply-unconfirmed` |
| [access.md](plans/requirements/access.md) | `access.insights-reconnect` |
| [operations.md](plans/requirements/operations.md) | `operations.month-limit-reset-date`, `operations.mention-run-new-person`, `operations.comment-reply-unconfirmed` |
| [background.md](plans/requirements/background.md) | `background.insights-catch-up`, `background.mention-text-reread`, `background.comment-reply-settle` |
| [integrations.md](plans/requirements/integrations.md) | `integrations.live-read-pace` |
| [quality.md](plans/requirements/quality.md) | `quality.additive-api`, `quality.i18n-messages`, `quality.bounded-repairs`, `quality.one-contact-per-mention`, `quality.reply-never-resent`, `quality.pace-fails-soft`, `quality.forward-migrations`, `quality.rls-unchanged` |
| [notifications.md](plans/requirements/notifications.md) | n/a — nobody is told anything new |
| [realtime.md](plans/requirements/realtime.md) | n/a — U7 out of scope ([U-D2](plans/decisions.md)) |
| [files.md](plans/requirements/files.md) | n/a — no file changes |

## 7. Open AMBER items

| # | Default | Settles when |
| --- | --- | --- |
| [U-D11](plans/decisions.md) | the refusal's reset date interpolated in both messages (`en`, `es`), the go-live problem too | the user's review of R1 |
| [U-D12](plans/decisions.md) | up to 3 more text reads, spaced, within the 90-day keep, at the lowest priority | the user's review of R3 |
| [U-D13](plans/decisions.md) | routes 13, 14 and 181; a pace wait answers as Meta being down, with a time to retry | the user's review of R5 |
| ISQ1 (owner test NO1) | Meta answers a past day's account insights read with that day's numbers; if not, the catch-up is turned off by its window, no route changes | the Meta dev app, before R2 closes |
| MNQ1 (owner test EO1) | Meta returns the author's id on both mention reads; what it leaves out reads empty and that mention is stored as today | the Meta dev app, before R3 closes |
| MNQ3 (owner test EO1) | the author id is the same Instagram-scoped id the comment path and DMs key her by; if not, a mention links by username only and creates no contact | the Meta dev app, before R3 closes |
| CMQ1 (unverified Meta read) | Meta's replies read lists the account's own reply with its author and text; a refused read counts as "not found" | an owner check before R4 builds its settle (CMC3) |

## 8. Standing deviations

`n/a — Baseline none`. The frozen iterations' built behaviour this change touches:

| Item | Design says | Built as | Since iteration | Decision | This iteration |
| --- | --- | --- | --- | --- | --- |
| Who a mention starts a run for | the person | an existing contact only, matched by username | feat-instagram-engage | [E-D12](../feat-instagram-engage-2026-11-26-suzw/plans/decisions.md) | **changed** by [U-D9](plans/decisions.md) — also a new person when Meta names the author's id; without the id, as built |
| A caption mention without an open window | the run ends with no message path | no run; the trigger gated on owner test EO1 | feat-instagram-engage | [E-D11](../feat-instagram-engage-2026-11-26-suzw/plans/decisions.md) | **kept** (MN3) — a new person's caption mention gets no message either |
| A comment's "answered by automation" state | stored | derived at read | feat-instagram-engage | [AS-BUILT R1](../feat-instagram-engage-2026-11-26-suzw/AS-BUILT.md) | **kept**, and `unconfirmed` is derived the same way (CM2) |
| A reply Meta may have taken (route 176) | not stated | answered with the comment unchanged; the key replays it | feat-instagram-engage | [AS-BUILT R3 (2)](../feat-instagram-engage-2026-11-26-suzw/AS-BUILT.md) | **changed** by [U-D10](plans/decisions.md) — kept as unconfirmed, settled, a second reply refused meanwhile |
| The mention text read | not stated | read once at intake; a failed read stores the mention without text, never retried | feat-instagram-engage | [pending-and-deferred § 3](../feat-instagram-engage-2026-11-26-suzw/plans/pending-and-deferred.md) | **changed** by [U-D12](plans/decisions.md) — up to 3 more reads |
| A missed insights day | IN2: a day still missing is a gap, never back-filled | retried by the next hourly task within the day, then a gap | feat-instagram-insights | [IN2](../feat-instagram-insights-2026-11-26-cwae/plans/routes-final.md), [AS-BUILT R8](../feat-instagram-insights-2026-11-26-cwae/AS-BUILT.md) | **changed** by [U-D8](plans/decisions.md) — the account's missed days within 7 ended days filled; a post's stays a gap |
| Meta refusing the insights permission | route 153 says reconnect without the permission | the refusal is not recorded: route 153 still says allowed and the sweep tasks the account every hour | feat-instagram-insights | [pending-and-deferred § 2](../feat-instagram-insights-2026-11-26-cwae/plans/pending-and-deferred.md) | **resolved** by [U-D7](plans/decisions.md) |

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with the user's OK); `plans/acceptance.md` filled with evidence for every item;
the `AS-BUILT.md` summary and Standing deviations written (the rows of § 8 this iteration changes or resolves);
`plans/frontend-route-map.md` written for meepzo-fe; the three change files and `plans/routes-final.md` synced to what
was built; the repository's gates green; one push after the freeze ([U-D1](plans/decisions.md)).

## 10. Verification

Brief mode: every `BRIEF.md` acceptance criterion (B:62–73) traced in `plans/acceptance.md` as BRIEF-1–BRIEF-7, each
proven by its feature items (AC-1.1–AC-7.3) and the rules by AC-Q.1–AC-Q.3. The existing end-to-end and integration
tests of everything touched stay green: the broadcast send and go-live, the capabilities read and the insights routes
and snapshot, the webhook mention intake and the mention list, the comment inbox and reply, the post, story and
tagged-media pickers, the contact erase. Gates: `pnpm ci:local`, `pnpm test:rls-role`, `pnpm sonar:scan` with 0 open
issues, and `pnpm iteration:frontend-map change-instagram-ux-polish-2026-11-30-omdr --check`.
