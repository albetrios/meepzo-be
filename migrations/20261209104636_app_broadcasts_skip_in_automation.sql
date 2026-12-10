-- Migration: app_broadcasts_skip_in_automation
-- Created: 2026-12-09T10:46:36.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-audience R4 (routes-final § 2.A BC1, BC2, BCC3; AU-D10, AU-D11, AU-D12):
--   app.broadcasts.skip_in_automation   + BOOLEAN NOT NULL DEFAULT true — whether the audience build
--                                         of a `now` or `scheduled` broadcast records a matched
--                                         contact who holds an open automation run as skipped
--                                         (`in_automation`) instead of sending to her; a
--                                         `when_chat_opens` broadcast keeps its wait whatever it says
--                                         (AU-D11). Changed only while the broadcast is a draft.
--
-- The column comes with a constant default, so the ADD is metadata only (no table rewrite). The fill
-- (BC2, AU-D12): drafts keep the new default `true`; every broadcast that is not a draft — sent,
-- scheduled, sending, waiting for chats, done or cancelled — is set to `false`, so its history stays
-- honest and a build already running keeps today's behaviour. app.broadcasts is FORCE RLS, so the
-- one UPDATE sits between NO FORCE and FORCE ROW LEVEL SECURITY (the owner's own write; the policy
-- stays as built). The previous release never reads or writes the column (its inserts take the
-- default).

ALTER TABLE app.broadcasts ADD COLUMN IF NOT EXISTS skip_in_automation BOOLEAN NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE app.broadcasts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE app.broadcasts SET skip_in_automation = false WHERE status <> 'draft';
--> statement-breakpoint
ALTER TABLE app.broadcasts FORCE ROW LEVEL SECURITY;
