-- Migration: app_instagram_inbox_review_fixes
-- Created: 2026-11-28T01:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_foreign_key_without_not_valid reason="the three membership keys are re-added with ON DELETE SET NULL (column); a partitioned table cannot take a NOT VALID foreign key, and the inbox tables are new (feat-instagram-inbox, not yet deployed)"
-- migration-safety: allow add_check_without_not_valid reason="chk_instagram_conversation_messages_sent_by is replaced by a weaker one (every row passing the old passes the new); a partitioned table cannot take a NOT VALID check here, and the table is new (not yet deployed)"
-- migration-safety: allow create_index_without_concurrently reason="the inbox tables are new and not yet deployed; a partitioned table cannot build an index CONCURRENTLY"
-- migration-safety: allow drop_index_without_concurrently reason="the two replaced indexes are on new, small inbox tables not yet deployed; the swap runs in the one migration transaction"
--
-- feat-instagram-inbox-2026-11-26-bcar, Close — the pre-merge review's fixes:
--
-- 1. The membership keys no longer block the user purge: a user's tombstone purge deletes
--    `auth.users`, which cascades to `tenancy.memberships`; a key with NO ACTION refused it. Each key
--    now clears only its own column (`ON DELETE SET NULL (<column>)`, PostgreSQL 15+), so the
--    organization column stays:
--      app.instagram_conversation_notes.author_membership_id     (now nullable — the note stays, no author)
--      app.instagram_conversation_messages.sent_by_membership_id  (the team reply stays, no sender)
--      app.instagram_conversations.taken_by_membership_id         (the hold stays `team_member`, no member)
--    and chk_instagram_conversation_messages_sent_by weakens to "a member only on a team reply".
-- 2. The conversation sweeps read an index that matches them: the idle release orders taken
--    conversations by id; the snooze wake-up reads the due snoozes.
-- 3. A read receipt reads only our messages not seen yet (a partial index on the month parts).
-- 4. The saved replies' most-used index runs both keyset directions (organization_id, use_count, id).

ALTER TABLE app.instagram_conversation_notes ALTER COLUMN author_membership_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_notes DROP CONSTRAINT IF EXISTS instagram_conversation_notes_author_membership_fk;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_notes ADD CONSTRAINT instagram_conversation_notes_author_membership_fk FOREIGN KEY (organization_id, author_membership_id) REFERENCES tenancy.memberships (organization_id, id) ON DELETE SET NULL (author_membership_id);
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages DROP CONSTRAINT IF EXISTS instagram_conversation_messages_sent_by_membership_fk;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages ADD CONSTRAINT instagram_conversation_messages_sent_by_membership_fk FOREIGN KEY (organization_id, sent_by_membership_id) REFERENCES tenancy.memberships (organization_id, id) ON DELETE SET NULL (sent_by_membership_id);
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages DROP CONSTRAINT IF EXISTS chk_instagram_conversation_messages_sent_by;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages ADD CONSTRAINT chk_instagram_conversation_messages_sent_by CHECK (sender_type = 'team_member' OR sent_by_membership_id IS NULL);
--> statement-breakpoint
ALTER TABLE app.instagram_conversations DROP CONSTRAINT IF EXISTS instagram_conversations_taken_by_membership_fk;
--> statement-breakpoint
ALTER TABLE app.instagram_conversations ADD CONSTRAINT instagram_conversations_taken_by_membership_fk FOREIGN KEY (organization_id, taken_by_membership_id) REFERENCES tenancy.memberships (organization_id, id) ON DELETE SET NULL (taken_by_membership_id);
--> statement-breakpoint
DROP INDEX IF EXISTS app.idx_instagram_conversations_idle_release;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_instagram_conversations_idle_release ON app.instagram_conversations USING btree (id) WHERE taken_by IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_instagram_conversations_snoozed_until ON app.instagram_conversations USING btree (snoozed_until) WHERE snoozed_until IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_instagram_conversation_messages_unseen ON app.instagram_conversation_messages USING btree (instagram_conversation_id, sent_at) WHERE seen_at IS NULL AND sender_type <> 'contact';
--> statement-breakpoint
DROP INDEX IF EXISTS app.idx_saved_replies_organization_use_count;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_saved_replies_organization_use_count ON app.saved_replies USING btree (organization_id, use_count, id);
