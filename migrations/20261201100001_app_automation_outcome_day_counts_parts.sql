-- Migration: app_automation_outcome_day_counts_parts
-- Created: 2026-12-01T10:00:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-automation-health-2026-12-01-wegr, ROUTE row R1 (AO8, the SQL design review): the one-time fill
-- rebuilds up to 13 months back (the conversation messages are kept a year), so the month parts must
-- reach that far — as the analytics day counts' (20261129100000). 20261201100000 made them from 3
-- months back only; a row of an earlier month would land in the DEFAULT part, which the upkeep never
-- drops. The DEFAULT part is still empty, so the new parts attach.

SELECT app.fn_create_monthly_partitions('app.automation_outcome_day_counts'::regclass, ((now() AT TIME ZONE 'UTC')::date - INTERVAL '13 months')::date, ((now() AT TIME ZONE 'UTC')::date - INTERVAL '3 months')::date);
