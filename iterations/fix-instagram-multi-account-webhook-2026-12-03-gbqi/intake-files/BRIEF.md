# Brief — Every Instagram account in an organization gets its webhook events saved

## What changes

- **The webhook store finds the account by its own Instagram id.** When Meta sends a webhook entry for an account,
  the receiver looks up that account inside the resolved organization by the entry's Instagram user id, instead of
  taking the organization's oldest-connected account and comparing ids. Every live account's events are saved and
  reach the intake worker, so their automations run.
- **The one-account read goes.** The oldest-connected "the organization's account" read
  (`InstagramAccountRepository.findLiveByOrganizationId`) and the two unused service methods built on it
  (`InstagramAccountService.findLiveAccount`, `findAutomationAccountAccess` — no production caller) are replaced or
  removed, so the single-account assumption is not left beside the fix (reuse rule).

## Why

With several Instagram accounts connected to one team (organization), only the oldest-connected account's webhook
events are saved. Entries for the other accounts are dropped as "unknown account" (`instagram.webhook.unknown_account`,
metric `instagram_webhook_unknown_account_entries_total`), so their automations never run. Night test: 3 accounts in
one organization, only 1 got events (the run's ids and log lines are not in the repository — unverified).

Root cause (read in code): `InstagramWebhookService.storeEntry` resolves the organization correctly through
`app.resolve_organization_public_id_for_instagram_user` (keyed per account), then `storeEntryEvents` calls
`InstagramAccountService.findWebhookAccountState`, which reads `findLiveByOrganizationId` (ordered by
`connected_at`, first row) and returns `null` when that account's `instagram_user_id` is not the entry's —
`instagram-account.service.ts:300-301`. The receiver then records the entry as an unknown account
(`instagram-webhook.service.ts:491-493`). This is the single-account launch's read, never updated for multi-account.
Tests missed it because the test factory derives the Instagram id from the organization (one account per
organization), and one unit test asserts "null when another account is connected now".

## Affected screens, entities and routes

- Screens: none — backend only
- Entities: none new; no table, column, index or migration change (the read uses the existing unique index
  `(organization_id, instagram_user_id)` on `app.instagram_accounts`)
- Routes: route 60–61 (`POST /social/channel-connections/meta/webhooks/instagram`) — its behaviour for an
  organization with more than one live account; no contract change

## Rules

- A revoked account, an unknown Instagram id, or an id that belongs to another organization is still dropped as an
  unknown account (no change for those).
- The read stays in the organization's verified scope (WH9) under RLS, one row, no cross-organization read.
- No new table, route, env variable or migration.
- Tests run only as the user picks them from a numbered list (bug fix process v4, Test selection rule).

## Acceptance criteria

- [ ] One organization with three live accounts (connected oldest → newest): one signed delivery with an entry per
      account stores events for all three — no `unknown_account` entry.
- [ ] `findWebhookAccountState` with the newer account's Instagram id answers that account's state (not `null`).
- [ ] A revoked account's id, an unknown id, and another organization's id still answer `null` / unknown account.
- [ ] Step 8 webhook replay through the running stack (API + worker): entries for a second and third account in one
      organization are stored and processed (database proof).

## Out of scope

The frontend; the organization lookup SQL function; the webhook subscription per account; recovering events already
dropped during the night test (they were never stored, so `ops:instagram-webhook:replay` cannot re-queue them).
