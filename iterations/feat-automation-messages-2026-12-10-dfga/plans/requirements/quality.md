# Quality — feat-automation-messages-2026-12-10-dfga

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `quality.backward-compatibility` | NEW | A message without versions, condition or hello wait, and a stored Live automation, behave exactly as before (K4). |
| `quality.no-double-draw` | NEW | No version is ever drawn twice for the same message of a run or recipient (K5). |
| `quality.scale` | NEW | No new table, Redis state or background work; the "no reply" check reads one row already read at send; the draw is O(1) per run or recipient. |

## Before → after

none — every requirement here is NEW.
