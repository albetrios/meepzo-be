# Quality — feat-automation-health

| Id | Requirement | New / changed |
| --- | --- | --- |
| `quality.no-personal-data` | Counts, problems, alerts and logs hold ids, counts and codes only (K2) | NEW |
| `quality.counts-in-commit` | A count never outlives its event and is never doubled (K1) | NEW |
| `quality.no-edit-conflicts` | The evaluation never changes an automation's last-edited time, so a person's save never meets a conflict it caused (HP5) | NEW |
| `quality.contention` | Busy automations and accounts do not queue on one row: counts spread over 8 slots; the last-event stamp at most once per 5 minutes | NEW |
| `quality.rls` | Every new table organization-scoped, enabled and forced; workers carry the organization (K4) | NEW |
| `quality.one-window-rule` | One standard-window rule, used by every caller; a policy test finds no other (AW3) | NEW |

## Before → after

none — every requirement here is NEW.
