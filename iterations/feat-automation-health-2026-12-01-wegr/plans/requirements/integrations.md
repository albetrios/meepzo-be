# Integrations — feat-automation-health

| Id | Requirement | New / changed |
| --- | --- | --- |
| `integrations.meta-window` | Meta's standard window for Click-to-Direct ad conversations (up to 7 days from the first message after the ad), as stated on Meta's Instagram Login messaging page, read 2026-12-01 ([H-D18](../decisions.md)) | CHANGED |
| `integrations.no-new-meta-calls` | Nothing in this iteration makes a new call to Meta; every health value comes from what the checks already read | NEW |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.meta-window` | 24 h for every conversation | 7 days for ad-started conversations | Meta's rule |
