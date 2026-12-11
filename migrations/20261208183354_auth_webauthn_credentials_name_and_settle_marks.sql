-- Migration: auth_webauthn_credentials_name_and_settle_marks
-- Created: 2026-12-08T18:33:54.217Z
-- Reference: docs/reference/data/migrations.md
--
-- change-sign-in-2026-12-08-bvux, ROUTE row R1 (routes-final § 2.3, PK1, PK5, PKC1): a passkey gets
-- the name its owner sees and can change, and the two "not settled" marks an authenticator app
-- already carries on auth.auth_methods.
--   name                           1–100 characters after trimming; NOT NULL with the constant
--                                  default 'Passkey', so Postgres fills every existing row without
--                                  a rewrite or an UPDATE (no NO FORCE / FORCE bracket needed), and a
--                                  server still on the previous release keeps inserting (it sends no
--                                  name) while the rolling deploy runs. The app always sends one.
--   provisional_until              until when the passkey is not settled (72 hours after it was added
--                                  under an email-code or not-settled window, D-B2, D-F1)
--   enrolled_on_session_public_id  the session that added it (never settled there)
-- Both marks NULL = settled (every existing passkey). The two CHECKs are added NOT VALID here and
-- validated in 20261208183356, in a file of its own, so the validating scan takes only a
-- SHARE UPDATE EXCLUSIVE lock.

ALTER TABLE auth.webauthn_credentials
  ADD COLUMN IF NOT EXISTS name VARCHAR(100) NOT NULL DEFAULT 'Passkey',
  ADD COLUMN IF NOT EXISTS provisional_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS enrolled_on_session_public_id VARCHAR(28);
--> statement-breakpoint
ALTER TABLE auth.webauthn_credentials
  ADD CONSTRAINT chk_webauthn_credentials_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100) NOT VALID,
  ADD CONSTRAINT chk_webauthn_credentials_provisional CHECK ((provisional_until IS NULL) = (enrolled_on_session_public_id IS NULL)) NOT VALID;
