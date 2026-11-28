`src/domains/app/sub-domains/instagram-conversation/instagram-conversation-note/`

# Instagram conversation note

Parent: [Instagram conversation](../instagram-conversation.overview.md)

## Purpose

The team's internal notes on a conversation (feat-instagram-inbox routes-final § 2.C.3, CV3):
`app.instagram_conversation_notes` — never sent, never shown to the contact. ROUTE row R4 built the table; ROUTE row
R9 built routes 167 (the list), 168 (add a note) and 169 (remove a note).

## Layout

- `instagram-conversation-note.schema.ts` — the table: the conversation key (`CASCADE`) and the author's membership
  (kept as history), the live-notes list index, the key indexes, the text check, RLS
- `instagram-conversation-note.constants.ts` — the text cap (2,000)
- `instagram-conversation-note.repository.ts` — the keyset page of live notes with their authors, one live note, the
  insert and the soft delete
- `instagram-conversation-note.service.ts` — routes 167–169: the team check, the conversation, the author check
- `instagram-conversation-note.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` /
  `.types.ts` — routes 167–169, the audit entries `app.instagram_conversation.note_add` / `note_delete`
- `__tests__/unit/` — the table's database suite, the validator, the serializer and the service
- `__tests__/integration/` — routes 167–169 over HTTP

## Key invariants

- **Soft delete** (`deleted_at`): the list reads live notes only; a removed note answers `404`.
- **Own or `contact:delete`**: a member removes their own note with `contact:update`; another member's needs
  `contact:delete` (`403 instagram_conversation_note_not_author`), read by the controller through
  `hasOrganizationPermission` — the delete widens with it, the route's gate stays `contact:update`.
- **A member writes it**: an API key holds no membership, so route 168 answers `403 membership_required`.
- **The author stays** when the member leaves — a membership is ended; once the author's user is
  purged the key clears (`ON DELETE SET NULL (author_membership_id)`) and the note shows no author.
- **Names** come through the `auth.resolve_user_summaries_by_ids` resolver (`OrganizationService.resolveUserNamesByInternalIds`) —
  `auth.users` is FORCE RLS, so a join would show only the caller's own name.
- **Text never reaches a log** (K2): the audit entries carry public ids only.
- **RLS:** the organization policy only — nothing reads notes across organizations.
