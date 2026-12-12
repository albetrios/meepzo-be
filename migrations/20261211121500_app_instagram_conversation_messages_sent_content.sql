-- Migration: app_instagram_conversation_messages_sent_content
-- Created: 2026-12-11T12:15:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-notifications-links-tags-and-inbox-2026-12-10-xhug, ROUTE row R6 (routes-final § 3.3, IX1, IX2, IX5, IXC1):
--
--   app.instagram_conversation_messages.sent_content  + JSONB — what we sent beyond the text (buttons, quick
--                                                       replies, cards, the drawn version, original URLs),
--                                                       written by the sender's result save (IX1, IX2)
--   app.instagram_conversation_messages.tap_payload   + VARCHAR(1000) — the raw payload of a button, starter or
--                                                       quick-reply tap (IX5, L-D23), internal
--   chk_instagram_conversation_messages_sent_content  + a JSON object of at most 16 KB of text (IX2)
--
-- Both columns are new and nullable: every existing row reads NULL (older messages show the text / the tap's
-- title only), no back-fill, so no NO FORCE bracket. The table is split by month: ADD COLUMN on the parent
-- reaches every month part; a nullable column with no default rewrites nothing. The check is added NOT VALID
-- (a partitioned table takes it — docs/reference/data/migrations.md) and validated in 20261211121501, a
-- SHARE UPDATE EXCLUSIVE scan of its own. The previous release never reads or writes the two columns, so the
-- check accepts everything it writes. No index (read with the message row); RLS unchanged.
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages ADD COLUMN IF NOT EXISTS sent_content JSONB;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages ADD COLUMN IF NOT EXISTS tap_payload VARCHAR(1000);
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages
  DROP CONSTRAINT IF EXISTS chk_instagram_conversation_messages_sent_content,
  ADD CONSTRAINT chk_instagram_conversation_messages_sent_content CHECK (
    sent_content IS NULL OR (jsonb_typeof(sent_content) = 'object' AND octet_length(sent_content::text) <= 16384)
  ) NOT VALID;
