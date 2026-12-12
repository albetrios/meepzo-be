-- Migration: app_instagram_conversation_messages_sent_content_checks
-- Created: 2026-12-11T12:15:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-notifications-links-tags-and-inbox-2026-12-10-xhug, ROUTE row R6 (routes-final § 3.3, IXC1): validates
-- the check 20261211121500 added NOT VALID — in a file of its own so the validating scan of every month part
-- takes only a SHARE UPDATE EXCLUSIVE lock. Every existing row passes: sent_content is NULL on all of them.
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages VALIDATE CONSTRAINT chk_instagram_conversation_messages_sent_content;
