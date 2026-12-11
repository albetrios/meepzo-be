`src/domains/tenancy/sub-domains/membership/`

# Membership

Parent: [tenancy](../../tenancy.overview.md)

## Purpose

The link between users and organizations: who is in which organization with which roles (launch
§2.B). Includes the nested [membership-invitation](membership-invitation/membership-invitation.overview.md)
resource — the invite of an invited member — and the nested
[membership-additional-roles](membership-additional-roles/membership-additional-roles.overview.md)
persistence module (the roles a person holds besides the main one).

## Staff profile (launch ROUTE #4)

A membership is also the person's staff profile in the organization: `staff_number` (the "#12" of
the team table — per organization, assigned at insert by the `trg_memberships_staff_number` trigger
under a per-organization advisory lock, never reused), `phone`, `tone`, `working_days`,
`work_starts_at` / `work_ends_at` and `commission_percent`. A person holds **several roles** (D5):
the main one stays `role_id`, the rest live in `tenancy.membership_additional_roles`, and the API
speaks `role_ids` (main first — there is no separate `role_id` / `role`, T16). Access is the union
of every role held — the permission resolution, the permission holder lookup, the role member counts
and the role delete guard all read both (`membershipHoldsRole`).

## Routes

One code set (launch T8): `membership:read|create|update|delete`; every `POST` takes
`X-Idempotency-Key` (T13).

| Route | Gate | Note |
| --- | --- | --- |
| `GET /tenancy/organization/memberships` | `membership:read` | every status; `q`, `status`, `role_id`, `include_ended` (D58), `sort` `created_at` / `name`; `estimated_total` on the first page; a bad filter is 400 invalid input on the field (USERS-M5); `meta.counts_by_role` — live members per main role, Owner first, whatever the filters (feat-instagram-dm-sending TN9) |
| `POST /tenancy/organization/memberships` | `membership:create` | invite 1–20 `emails` with exactly one `role_ids` (feat-instagram-dm-sending TN10, P82 — a system role, never the Owner role, 400); one line per email in order, each its own unit of work: `invited` · `already_member` · `already_invited` · `invalid_email`, plus `invited_count`; one audit entry per invited membership; the same login added again gets its ended membership back (K7); the dev-only `debug_invitation_token` echo on an invited line (ROUTE #164); staff details only by `PATCH` |
| `GET /tenancy/organization/memberships/{membership_id}` | `membership:read` | live or ended (D58) |
| `PATCH /tenancy/organization/memberships/{membership_id}` | `membership:update` | live: `status` `active` ↔ `suspended` (T10), `role_ids` (never one's own, unless the owner — 403 `own_role_fixed`, D11), profile; ended: `display_name` only (K6, D58); `expected_updated_at` (T14) |
| `DELETE /tenancy/organization/memberships/{membership_id}?reason=&note=` | `membership:delete` | soft delete with `delete_reason` (+ `delete_note` for `other`) |
| `POST /tenancy/organization/memberships/{membership_id}/restore` | `membership:delete` | undo a manager's removal; 409 when live or rejoined, and `membership_not_restorable` when the person left, deleted their account or declined, or the invite expired or was revoked; 403 when the roles hold a code you lack; API keys stay revoked |
| `GET /tenancy/organization/memberships/{membership_id}/permissions` | `membership:read` | `{ permission_codes }` — every code of every role held (T15) |
| `DELETE /tenancy/organization/memberships/{membership_id}/invitation` | `membership:delete` | revoke the pending invite; the invited membership ends (`not_needed`); role ordering as for a removal |
| `POST /tenancy/organization/memberships/{membership_id}/invitation/resend` | `membership:update` | new token and expiry, an expired invite too (T11); returns the invitation (+ the dev-only `debug_invitation_token`, ROUTE #164) |

## Response shape

The Membership object (launch §2.B.6) carries the staff profile (`staff_number`, `phone`, `tone`,
`role_ids`, `working_days`, `work_starts_at`, `work_ends_at`, `commission_percent`),
the organization's name for the member (`display_name`, K3), `ended_at` / `end_reason` (D58) and
the member's `user` summary (`id`, `email`, `first_name`, `last_name`, presigned `avatar_url`,
`last_active_at` — the user's last sign-in refresh, written at most once per 5 minutes, null when
never, change-billing-and-team D12), so a members table renders without an N+1 per-row fetch. `is_owner` names the organization's owner (from
`organizations.owner_user_id`, launch D81 (4)); the organization object names them too
(`owner_user_id`). User summaries are resolved via the
`auth.resolve_user_summaries_by_ids` SECURITY DEFINER function (auth.users is FORCE RLS, unreachable
by a plain join under organization-only context). Live `invited` rows also carry
`invitation: { id, expires_at }` (the pending invite) so the frontend can Resend/Revoke straight
from the row; other rows have `invitation: null`. Status values are lowercase (T17).

## Key invariants

- **One live membership per login and organization** (`idx_memberships_user_org_unique`): the same
  login added again revives its ended membership — same id, staff number and history (K7); a
  different login is always a new member.
- **Membership change invalidates the permission cache**: every create / update / soft-delete
  invalidates the `(user, organization)` Redis key after commit.
- **The owner's membership (sec-new-T1, launch D81 (4))**: their status and main role never change
  and they are never removed — 403 `reason: owner_membership_fixed` (transfer ownership first); they
  cannot leave — 403 `reason: owner_cannot_leave`. They **may hold extra roles**: a `role_ids` that keeps their main role first is taken, through the same
  grant guard as any member's (the caller must hold every code of every role in the set — so in
  practice the owner sets their own). Their staff profile stays editable.
- **No member changes their own roles (change-billing-and-team D11)**: a `PATCH` whose `role_ids`
  would change the caller's own roles — another main role, or another set of extra roles — is a
  403 `reason: own_role_fixed`; another admin changes them. Their current roles sent back unchanged
  with a profile edit pass (the order of the extra roles is not a change). The owner is exempt (they
  set their own extra roles, above); an API key is not a member, so it is never refused this way.
- **Ownership transfer moves the Owner role**: `POST /organization/transfer-ownership` flips
  `owner_user_id`, makes the owner's main role (the locked Owner role) the new owner's main role —
  their previous main role stays as an extra — and moves the former owner to Admin (or the optional
  `former_owner_role_id`, never the Owner role), in one transaction; both permission caches are
  purged after commit (B2-1).
- **A refused add provisions nothing**: the team, role and grant checks run before the invitee's
  login is found or created, and again inside the write (B2-7).
- **Restore is a manager's undo only**: it runs role ordering and the grant guard over the roles it
  brings back (B2-2) and refuses an end only the person can undo (B2-6).
- **Accept is gated on proven email control**: the accept route requires authentication, an email
  **matching** the invitee, **and a verified email** (`403 errors:invitationRequiresVerifiedEmail`
  otherwise). This stops a forwarded invite token from joining the organization.
- **Activation is invitation-driven only (T10)**: accepting the invite flips the membership to
  `active` and stamps `joined_at` in the same transaction as `accepted_at`. A `PATCH` moves status only
  between `active` and `suspended` (`400` on `status` otherwise) and never touches `joined_at`.
  While a member is `suspended`, every organization API key they created stops authenticating (the
  key resolver requires an `active` creator membership).
- **Invitation tokens are hashed at rest**: same construction as email verification-code /
  verification tokens (`sha256(raw)`).
- **Role ordering**: a member manager (`membership:update` / `membership:delete`) suspends,
  reactivates, re-roles or removes only a member whose role's permissions it holds itself
  (`assertCallerHoldsMemberPermissionCodes` — an API key's scopes stand in for its held set);
  anyone else is `403 errors:cannotManageMemberWithPermissionsNotHeld`. The owner is never reachable
  this way (above); assigning a role still needs every permission it grants
  (`cannotGrantPermissionNotHeld`).
- **One leave step (launch K4)**: a removal (the manager's reason), revoking the invite
  (`not_needed`), leaving (`left`) and a deleted account (`account_deleted`, every membership of the
  login) all end a membership the same way — the guarded soft delete, the person's API keys revoked —
  in one organization transaction.
- **The organization keeps the name (launch K3)**: `display_name` is copied from the login when the
  membership is created or comes back (`trg_memberships_display_name`, on insert and on restore) and
  follows every profile name change while the membership is live
  (`trg_users_sync_membership_display_names` on `auth.users`); once it ends it is frozen, and only
  a rename of the ended membership changes it (K6).
- **`(organization_id, id)` is unique (launch K8)** — the target of composite membership
  foreign keys, so a record can only name a member of its own organization.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> invited: member added (invite emailed)
  invited --> active: invite accepted
  invited --> ended: invite revoked (not_needed)
  active --> suspended: PATCH status
  suspended --> active: PATCH status
  active --> ended: leave step (removed with a reason, left, or account deleted)
  suspended --> ended: leave step
  ended --> invited: the same login added again (K7)
  ended --> active: restore (undo) — back with its status
  ended --> [*]: retention worker purges after window
```

## Events

- Emits: `MEMBERSHIP_INVITATION_EVENT.CREATED`, `MEMBERSHIP_INVITATION_EVENT.RESENT` (each handler
  enqueues mail, written in the organization's language and naming the inviter — `inviter_name`,
  `locale`), `MEMBERSHIP_INVITATION_EVENT.ACCEPTED` and `.DECLINED` (each notifies the
  `membership:create` holders; the payload carries `invitation_public_id`, the notification's once key).
- Emits `MEMBERSHIP_NOTICE_EVENT.ROLE_CHANGED` (a joined member's main role changed — PATCH or an
  ownership transfer — with the previous and the new role names) and `.REMOVED` (a manager removed a
  joined member): internal, recipients resolved here (`membership:update` holders + the member, minus
  whoever made the change); notify turns them into `membership.role_changed` / `membership.removed`
  (feat-instagram-dm-sending UN8). Kept apart from the webhook resource events below.
- Emits `MEMBERSHIP_EVENT.CREATED` (a member added), `.UPDATED` (status or roles changed, an invite
  accepted) and `.DELETED` (the leave step, a revoked invite included) with the membership's public
  JSON — the notify domain fans each out to the organization's subscribed webhooks.

## External integrations

- **Resend** (via mail outbox) for invitation emails.

## Failure modes

- **Login already a live member** (any status) → 409 `membership_already_exists`.
- **Disposable email blocked on invite** → 400 `disposable_email`.
- **Stale save** → 409 `record_changed` (T14).
- **Ended member** → `PATCH` takes `display_name` only (400 `membership_ended`); `DELETE` and the
  permissions read are 404.
- **Invitation** → resend of an accepted / revoked invite is 400 (`invitation_already_accepted` /
  `invitation_revoked`); accept of a revoked / accepted / expired one is 400, a bad token 400, a
  member no longer invited 404.
