# Feature — plan-text-and-prices (job 9; the close sweep)

Status: ready
Kind: module (backend only; no screen)
Depends on: plan-switches, audit-log-studio, no-dm-limit, no-account-cap, no-seats, no-trial, release-held-accounts
ROUTE: R8 (close sweep: prices verified, copy and docs, route catalog, the acceptance searches)

## Stories

- As a visitor on the pricing page I want plans that differ only by features and support, at the prototype's prices,
  so that the choice is easy to explain.
- As the frontend I want the plan answers to carry no limits so that the feature list I build from `features` never
  shows a limit.

## Rules

- No answer carries a DM, account or seat limit; plans differ only by switches and priority support; prices are the
  prototype's; the feature-list text is the frontend's (`operations.plan-list-no-limits`).
- No backend copy speaks of a limit, a new trial or the picker; tests, English and Spanish messages, API docs, the
  route catalog and docs move with each change (`quality.copy-and-docs-in-step`).
- The acceptance searches hold as written for release 1, and fully in release 2 (`quality.acceptance-searches`).
- The whole change ships in two releases (`quality.two-release-deploy`); the edits in Developer A's folders are the
  listed minimal ones (`quality.developer-a-minimal-edits`); the ignored request fields are accepted for one release
  only (`quality.removed-request-fields-ignored`).

## Acceptance criteria

- AC-40 — Prices match the prototype: Free 0, Creator $29 / $23 billed yearly, Studio $79 / $63 billed yearly —
  intake-files/BRIEF.md:31, intake-files/BRIEF.md:86
- AC-41 — No answer carries `message_month_limit`, `channel_accounts_max` or a seat limit — intake-files/BRIEF.md:16,
  intake-files/BRIEF.md:86
- AC-42 — No limit wording in backend copy; the feature-list text is the frontend's — intake-files/BRIEF.md:32,
  plans/decisions.md D8
- AC-43 — The search for `message_month_limit`, `channel_accounts_max`, `seat_limit` finds no reader (release 1) and
  only history (release 2) — intake-files/BRIEF.md:72
- AC-44 — Tests, `docs/routes.txt`, locale keys and API docs are updated — intake-files/BRIEF.md:88
- AC-45 — Developer A's folders hold only the listed edits; the automation validator is unchanged —
  intake-files/BRIEF.md:87, plans/decisions.md D10
- AC-46 — Permission names and the frontend's notification kinds (but `direct_message_limit`) are unchanged —
  intake-files/BRIEF.md:63
- AC-47 — Release 1 removes nothing the old code reads strictly; release 2 is named — intake-files/BRIEF.md:56,
  plans/decisions.md D12
- AC-48 — `is_trial` and `keep_channel_account_ids` are accepted and ignored; other unknown fields still refused —
  plans/decisions.md D13

## Work items

- `operations.plan-list-no-limits`
- `quality.copy-and-docs-in-step`
- `quality.acceptance-searches`
- `quality.two-release-deploy`
- `quality.developer-a-minimal-edits`
- `quality.removed-request-fields-ignored`
