# Quality — feat-automation-triggers-2026-12-09-kgvj

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `quality.backward-compatible` | NEW | Existing automations match exactly as before; new fields are optional; responses only gain fields (K4). |
| `quality.hot-path-cost` | NEW | Matching adds no query per event: the window, mode and rank are checked on the candidates already loaded; `from_post` needs no lookup (T-D18). |
| `quality.migration-safety` | NEW | New checks are added without a long table lock (added unchecked, then validated). |
| `quality.docs-and-copy` | NEW | Route text, OpenAPI (`en`, `es`), locale keys, `docs/routes.txt` and the overview docs move with the change. |

## Before → after

none — every requirement here is NEW
