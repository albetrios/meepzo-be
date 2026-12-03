# Brief — The follow-request profile button opens `https://www.instagram.com/<username>` of the sending account, built from its stored username, with nothing else added

Target iteration: `fix-profile-button-link-2026-12-01-ccyq` (status `implementing`, not frozen).
This brief replaces that iteration's earlier solution with a simpler one. It is a scope change to
the same iteration, not a new one.

## What changes

The follow-request DM sent through the Meta Graph API (Instagram Messaging) has a profile button.
Before this iteration, its URL was built from the channel account's **display name**, which is
stored as `@<username>`, so every button opened `https://www.instagram.com/@<username>` instead of
the profile.

After this change:

- The profile button URL is `https://www.instagram.com/<username>`, with **no `@`**.
- `<username>` is the **sending professional account's stored Instagram username**
  (`app.instagram_accounts.username`, the Instagram extension of the message's own channel
  account), used **as it is stored**: no parsing, no lower-casing, no pattern check.
- The username comes from where the account is connected: the connect step
  (`channel-account.service.ts` › `connectPickedAccount`) already saves the Instagram username into
  `app.instagram_accounts.username`, and the daily profile refresh keeps it current. The send reads
  that value. The build confirms the connect step saves the username and the send reads it.
- The **display name stays as it is** (`@<username>` on the channel account) everywhere it is used
  today. Only the profile button stops reading it.

## Why

The button must open the profile of the professional account that sends the message, so the
recipient can follow it. The earlier solution in this iteration added a helper, a handle pattern
and length rule, a new skip reason with a database migration, and a rule that drops the DM when no
valid username exists. That is more than the fix needs. The bug is only that the display name
(with its `@`) was used instead of the username.

## Remove from the iteration (everything the earlier solution added beyond the fix)

- The helper `src/domains/app/sub-domains/instagram-account/instagram-account-profile-link.util.ts`
  (`InstagramUsername`, `parseInstagramUsername`, `buildInstagramProfileUrl`) and its unit test
  `instagram-account/__tests__/unit/instagram-account-profile-link.util.unit.test.ts`.
- The username pattern and max length: `INSTAGRAM_USERNAME_PATTERN` and
  `INSTAGRAM_USERNAME_MAX_LENGTH` in `src/shared/constants/instagram.constants.ts`. Restore
  `USER_INSTAGRAM_HANDLE_PATTERN` / `USER_INSTAGRAM_HANDLE_MAX_LENGTH` in
  `src/domains/user/user.constants.ts` to their own values, and the three seed fakers
  (`contact.faker.ts`, `instagram-account.faker.ts`, `instagram-webhook-event.faker.ts`) to their
  own local constant, as on `HEAD`.
- The database change: the migration
  `migrations/20261201120000_app_instagram_outgoing_messages_no_profile_link_reason.sql` and the
  `no_profile_link` value in `INSTAGRAM_MESSAGE_REASONS`
  (`instagram-outgoing-message.constants.ts`).
- The "no profile link → no DM" rule: the `no_profile_link` skip in
  `instagram-outgoing-message-compose.util.ts`, and the F-D10 run-path test in
  `automation-run/__tests__/unit/automation-run.service.db.unit.test.ts`.
- The lines about the helper, the handle rule and the skip in the three overviews
  (`instagram-account.overview.md`, `instagram-sending.overview.md`,
  `instagram-outgoing-message.overview.md`) and in `docs/reference/architecture/src-structure-tree.txt`.

## Keep

- `instagram-send-compose.service.ts` reads the sending account's username from
  `InstagramAccountRepository.findByChannelAccountIds` (the message's own `channel_account_id`),
  for both the automation and the broadcast paths, and passes it as `accountUsername` (a plain
  `string | null`), never `display_name`.
- `instagram-outgoing-message-compose.util.ts` builds the first button as
  `https://www.instagram.com/<accountUsername>`.
- The database test `instagram-sending/__tests__/unit/instagram-follow-ask-profile-link.db.unit.test.ts`,
  trimmed to: display name differs from username (the `@` bug), rename (the new username is used),
  and several accounts in one organization (each button opens its own account). Remove its cases
  that expect a skip.
- The Meta contract test for the follow ask's button template
  (`src/tests/contract/meta-graph.contract.test.ts`), using a plain username instead of
  `parseInstagramUsername`.

## Affected screens, entities and routes

- Screens: none.
- Entities: `instagram-account` (its `username` is read), `instagram-outgoing-message` (the button
  URL). No table, column or check changes.
- Routes: none. Background work: none. Env flags: none.

## Rules

- Record the change in the iteration as add-only: a new decision in `plans/decisions.md` (the user,
  2026-12-02) that replaces F-D2, F-D7, F-D8 and F-D10; a new ROUTE row in `KICKOFF.md` for this
  simplification, with R4 (Close) reopened; an `AS-BUILT.md` row for it; `plans/db-changes.md`
  updated to "no database change"; the lower-case Standing deviation removed.
- Follow agent-os (skills, rules, naming, TSDoc, tests). Where this brief and agent-os disagree,
  agent-os wins and the difference goes in `AS-BUILT.md`.
- Ask with AskUserQuestion when something cannot be decided from the code. Never guess.
- Do not touch the unrelated working-tree changes in `SETUP.md`, `src/scripts/ops/db-prepare.ts`
  and `tooling/dev/setup-local.ts`.
- Git: nothing staged, committed or pushed. The work stays in the local working tree on
  `feat/instagram-automation`.

## Acceptance criteria

- [ ] For an account whose display name is `@shop.account` and whose username is `shop.account`,
      the profile button is `https://www.instagram.com/shop.account` (no `@`). The test fails on
      `HEAD` and passes after.
- [ ] After the stored username changes (rename picked up by the refresh), the button uses the new
      username.
- [ ] In an organization with several connected accounts, each message's button opens its own
      sending account's profile.
- [ ] The connect step saves the Instagram username into `app.instagram_accounts.username`, and the
      send reads it from there (checked in the code, and covered by the tests above).
- [ ] The display name is unchanged everywhere it is shown or returned.
- [ ] The helper file, the username pattern and max length, the `no_profile_link` reason, its
      migration and the skip are all gone. `git status` shows no new migration and no new util file.
- [ ] The Meta contract test for the button template passes with a plain username.
- [ ] `pnpm typecheck`, Biome, `pnpm tsdoc:check` and the tests these files reach are green.

## Out of scope

- Any change to the display name, the automation editor screens or the button copy.
- A fallback for an account with no username, a username refresh more often than daily, or any
  check on the username's characters.
- Pushing, opening a PR or merging.
