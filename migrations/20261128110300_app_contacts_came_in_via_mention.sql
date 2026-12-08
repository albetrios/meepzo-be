-- Migration: app_contacts_came_in_via_mention
-- Created: 2026-11-28T11:03:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-instagram-engage-2026-11-26-suzw, Close (the verifier's findings): a contact's first run
-- started by a `mention` saves `came_in_via = 'mention'` (CT3 — the way to start of her first run,
-- `CONTACT_CAME_IN_VIA_VALUES`), which the contacts CHECK still refused. The CHECK is replaced by a
-- wider one (one more value, none removed): added NOT VALID, then validated, so the scan takes no
-- ACCESS EXCLUSIVE lock. The previous release never writes the new value.

--> statement-breakpoint
ALTER TABLE app.contacts DROP CONSTRAINT IF EXISTS chk_contacts_came_in_via;
--> statement-breakpoint
ALTER TABLE app.contacts
  ADD CONSTRAINT chk_contacts_came_in_via CHECK (came_in_via IN ('comment', 'live_comment', 'story_reply', 'story_mention', 'story_repost', 'mention', 'dm_keyword', 'first_message', 'shared_post', 'starter_question', 'ref_link', 'default_reply', 'ad_comment', 'ad_message', 'tag_added', 'tag_removed')) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.contacts VALIDATE CONSTRAINT chk_contacts_came_in_via;
