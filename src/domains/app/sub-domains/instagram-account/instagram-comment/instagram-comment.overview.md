`src/domains/app/sub-domains/instagram-account/instagram-comment/`

# Instagram comment

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

The comment inbox (feat-instagram-engage routes-final § 1, IC1–IC6): `app.instagram_comments` — every comment on
the account's posts and reels, matched by an automation or not, with the team's reply, hide and delete state. ROUTE
row R1 built the table; R3 built routes 175 (the list), 176 (reply), 177 (hide), 178 (unhide) and 179 (delete); R5
the webhook comment processing's write (WC-1).

## Layout

- `instagram-comment.schema.ts` — the table, split by month of `commented_at` (primary key `(id, commented_at)`):
  the account and contact keys (`RESTRICT`), the replying user (`SET NULL`), once per Meta comment id per account,
  the live-list keyset index, the post filter, the checks, RLS with the retention arm
- `instagram-comment.constants.ts` — reply states, the `answered` filter, the text cap (2,200), the list cap (50),
  the 90-day keep time, the audit resource
- `instagram-comment.repository.ts` — the keyset page (with the post, the contact and the automation's latest public
  reply from `app.automation_comment_logs`), one live comment, the intake's insert-once, the state update, the
  automation's hide by Meta's comment id, the contact erase step
- `instagram-comment.service.ts` — route 175's read; routes 176–179: the team check, the account, the comment, the
  send access (K4), one direct Meta call, the row saved once Meta answered; `recordAutomationHide` — the run
  engine's hide (fix-instagram-automation-test-run IA1)
- `instagram-comment.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` —
  routes 175–179, the audit entries `app.instagram_comment.reply` / `hide` / `unhide` / `delete`
- `__tests__/unit/` — the table's database suite, the validator, the serializer and the service
- `__tests__/integration/` — routes 175–179 over HTTP

## Key invariants

- **One writer per source (K1):** the webhook processing creates the row once per Meta comment id; the routes change
  its reply, hide and delete state; the automation's own reply stays in the comment log and is read beside it —
  `reply_state` stores `none` or `team`, and the list shows `automation` when the log holds a sent public reply.
- **The automation's hide (IA1):** a hide the automation sent marks the comment hidden (`is_hidden`, `hidden_at`)
  in the run engine's result commit (the service is Instagram's `ChannelCommentHidePort`, wired as the engine's
  `commentHidePorts`, AR6), matched by the channel account and Meta's comment id; no Meta call (the sender
  made it). A comment not in the inbox (its month part dropped after 90 days, never stored), deleted or already
  hidden (the team's `hidden_at` kept) changes nothing. Route 178 then unhides it on Meta like any hidden comment.
- **Meta first (K4):** nothing changes in the row unless Meta answered; Meta's `190` breaks the connection
  (`409 instagram_not_connected`), Meta down or busy is `503 instagram_unavailable` with `Retry-After`.
- **Never twice:** a reply Meta may have taken (`no_answer`) answers `200` with the row unchanged — route 176's
  idempotency key replays it.
- **A repeat changes nothing:** hiding a hidden comment or unhiding a shown one answers `200` with no Meta call; a
  comment Meta no longer has is marked deleted (`404` on 176–178, `204` on 179).
- **Soft delete** (`deleted_at`) after Meta confirmed; the row stays for the 90 days and leaves the list.
- **Retention:** monthly parts dropped by the shared partition upkeep after 90 days (E-D3); the contact erase empties
  `text`, `commenter_username` and `commenter_instagram_user_id`.
- **Names** of repliers come through `OrganizationService.resolveUserPublicIdsByInternalIds` — never a join on
  `auth.users`.
- **Text never reaches a log** (K2): the audit entries carry public ids only.
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only (K3).
