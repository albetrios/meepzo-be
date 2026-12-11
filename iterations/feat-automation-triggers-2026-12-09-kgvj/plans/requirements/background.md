# Background — feat-automation-triggers-2026-12-09-kgvj

The list of background work is [`../worker-changes.md`](../worker-changes.md) (3 CHANGED, none NEW).

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `background.event-time-window` | NEW | Every piece of work that matches an event to an automation compares the window with the event's own time, never the time it runs (T-D16). |
| `background.no-end-of-window-work` | NEW | Nothing runs at a window's start or end (T-D8). |

## Before → after

none — every requirement here is NEW
