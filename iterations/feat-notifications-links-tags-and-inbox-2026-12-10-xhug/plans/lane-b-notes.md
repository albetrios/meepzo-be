# Lane B notes — R6 only (scope cut by the user: R7, R8 not built)

Worktree `/home/user/meepzo-be-lane-b`, branch `feat/a4-lane-inbox`, uncommitted. Lane A merges these rows into
`AS-BUILT.md` and `plans/decisions.md`.

## Draft AS-BUILT row

| # | Planned | Actually built | Difference | Why | Decision |
| --- | --- | --- | --- | --- | --- |
| R6 | Schema — `app.instagram_conversation_messages.sent_content`, `.tap_payload` (IXC1; routes-final § 3.3) | `migrations/20261211121500_app_instagram_conversation_messages_sent_content.sql`: `sent_content JSONB` (nullable), `tap_payload VARCHAR(1000)` (nullable), `chk_instagram_conversation_messages_sent_content` (NULL or a JSON object of ≤ 16384 bytes of text) added `NOT VALID`; `…_121501_…_checks.sql` validates it in its own file (SHARE UPDATE EXCLUSIVE scan of the month parts). Drizzle schema: the two columns, the check, the `InstagramConversationMessageSentContent` shape (IX2: `version_number`, `buttons?` `{title, kind: url · tap, url?}`, `quick_replies?` `{title}`, `cards?` `{title, subtitle?, image_upload_id?, url?, buttons?}`). Constants `INSTAGRAM_CONVERSATION_MESSAGE_SENT_CONTENT_MAX_BYTES` (16384), `INSTAGRAM_CONVERSATION_MESSAGE_TAP_PAYLOAD_MAX_LENGTH` (1000). RLS, policies, indexes unchanged | `version_number` typed `number \| null` (the composer's drawn version is nullable for a single-version message); `tap_payload` has no named CHECK — its 1000-character cap is the column type | the composer already carries a nullable `version_number`; Meta caps postback / quick-reply payloads at 1000 characters, which the `varchar(1000)` enforces | L-D50, L-D51 |

## Decisions (open points)

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| L-D50 | IX2 `sent_content.version_number` when the message has one version | required number · nullable | **Nullable** (`number \| null`), as the composer's `version_number` already is; the CHECK only bounds type and size | 2026-12-11 | Claude — user's go (L-D38) | AMBER |
| L-D51 | IXC1 "(+ CHECKs)" for `tap_payload` | named CHECK (length / sender) · the column type | **The column type** `varchar(1000)` (Meta's payload cap) — no extra named CHECK, nothing beyond routes-final § 3.3; the one named CHECK is `chk_instagram_conversation_messages_sent_content` | 2026-12-11 | Claude — user's go (L-D38) | AMBER |
| L-D52 | How the check lands on the month-split table | in the ADD file · `NOT VALID` + VALIDATE file | **`NOT VALID` in the column file, VALIDATE in `…_121501_…_checks.sql`** (docs/reference/data/migrations.md › Partitioned tables), so the year-long scan never holds ACCESS EXCLUSIVE | 2026-12-11 | Claude — user's go (L-D38) | AMBER |

## Routes and background work changed

None in R6 (schema only). RC-6 / RC-7 and WC-1 land with R7 / R8.

## Tests written

- `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/__tests__/unit/instagram-conversation-message.schema.db.unit.test.ts`
  — two new cases: both columns read null when not given and round-trip a full IX2 shape / a tap payload; the
  check refuses a non-object (`[]`) and an over-16 KB `sent_content`, and a 1001-character `tap_payload` is refused.
- `…/__tests__/unit/instagram-conversation-message.serializer.unit.test.ts` — fixture row gains `sent_content: null`,
  `tap_payload: null` (the row type now carries them).

Not run here (no env); lane A runs them.
