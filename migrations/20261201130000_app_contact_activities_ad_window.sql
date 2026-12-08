-- Migration: app_contact_activities_ad_window
-- Created: 2026-12-01T13:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-automation-health-2026-12-01-wegr, ROUTE row R4 (routes-final § 4.3, AW2, AWC1): Meta's
-- standard window of a conversation started from a Click-to-Direct ad lasts up to 7 days from her
-- first message after the ad (Meta's Instagram Login messaging page, checked 2026-12-01).
--   app.contact_activities.ad_conversation_started_at   + TIMESTAMPTZ — set by intake from an ad-carrying message
-- New, so every existing row reads NULL (no longer window); no index (read with the activity row by
-- key); RLS unchanged.

ALTER TABLE app.contact_activities
  ADD COLUMN IF NOT EXISTS ad_conversation_started_at TIMESTAMPTZ;
