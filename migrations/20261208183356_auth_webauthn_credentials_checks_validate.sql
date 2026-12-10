-- Migration: auth_webauthn_credentials_checks_validate
-- Created: 2026-12-08T18:33:56.000Z
-- Reference: docs/reference/data/migrations.md
--
-- change-sign-in-2026-12-08-bvux, ROUTE row R1 (routes-final § 2.3, PK1, PK5): validates the two
-- CHECKs 20261208183354 added NOT VALID on auth.webauthn_credentials — in a file of its own so the
-- validating scan takes only a SHARE UPDATE EXCLUSIVE lock. Every existing row passes: `name` is the
-- default 'Passkey' and both settle marks are NULL.
--   chk_webauthn_credentials_name         1–100 characters after trimming
--   chk_webauthn_credentials_provisional  the two settle marks set together, or both empty

ALTER TABLE auth.webauthn_credentials VALIDATE CONSTRAINT chk_webauthn_credentials_name;
--> statement-breakpoint
ALTER TABLE auth.webauthn_credentials VALIDATE CONSTRAINT chk_webauthn_credentials_provisional;
