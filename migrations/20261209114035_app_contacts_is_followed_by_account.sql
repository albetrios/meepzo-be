-- Migration: app_contacts_is_followed_by_account
-- Created: 2026-12-09T11:40:35.211Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-audience R8 (routes-final § 1.A CT11, CT12, CTC14; AU-D23, AU-A24):
--   app.contacts.is_followed_by_account   + BOOLEAN NULL — whether the account follows her (Meta's
--                                           `is_business_follow_user`); NULL = never read. Written
--                                           only by the profile read, never blanked when Meta says
--                                           nothing; no back-fill — older contacts stay NULL.
--   app.contacts  chk_contacts_erased      rebuilt to list the new column with the other personal
--                                           columns: an erased contact holds none of them.
--
-- Expand only. The ADD is metadata only (nullable, no default — no table rewrite, no row change).
-- The erased-contact CHECK is replaced by a stricter one that every existing row already meets
-- (the new column is NULL on every row), added NOT VALID here: new and changed rows are checked at
-- once, and nothing scans the table under this file's ACCESS EXCLUSIVE lock. The scan of the rows
-- already there is 20261209170200_app_contacts_erased_check_validate.sql, in a transaction of its
-- own (feat-audience AU-D36). The previous release never writes the column, so its erase meets the
-- new CHECK on every contact it alone has read; only a contact the new release read and the
-- previous one erases during the rollout overlap is refused (the delete answers an error and can be
-- retried).

ALTER TABLE app.contacts ADD COLUMN IF NOT EXISTS is_followed_by_account BOOLEAN NULL;
--> statement-breakpoint
ALTER TABLE app.contacts DROP CONSTRAINT IF EXISTS chk_contacts_erased;
--> statement-breakpoint
ALTER TABLE app.contacts
  ADD CONSTRAINT chk_contacts_erased CHECK (
    (deleted_at IS NULL) = (instagram_user_id IS NOT NULL)
    AND (
      deleted_at IS NULL
      OR (
        num_nonnulls(username, full_name, profile_picture_url, followers_count, is_following_account, follow_checked_at, is_followed_by_account, email, email_collected_at, phone, phone_collected_at, note, opted_out_at, automations_off_at, automations_off_by_user_id, came_in_ref) = 0
        AND cardinality(tags) = 0
      )
    )
  ) NOT VALID;
