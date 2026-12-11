# Data — feat-automation-messages-2026-12-10-dfga

Diagrams and per-table detail: [`db-changes.md`](../db-changes.md) (stages 1–4).

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `data.message-versions` | NEW | An automation's or broadcast's message may hold 1–3 versions of its kind; the versions replace the message's own body ([db-changes § Stage 1, Stage 3](../db-changes.md); M-D7, M-D18). |
| `data.run-version-draw` | NEW | A run keeps the version drawn for each message; a broadcast recipient keeps one drawn version; each sent row keeps the version it sent ([Stage 2](../db-changes.md); M-D6, M-D21). |
| `data.live-scopes` | CHANGED | A Live automation targets every Live or the next Live (locked to that Live once seen); stored Live automations target every Live ([Stage 1](../db-changes.md); M-D13, M-D16). |
| `data.replied-reason` | NEW | A message skipped because she answered is recorded with the reason `replied` ([Stage 4](../db-changes.md); M-D9). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.live-scopes` | a Live automation had no target choice (stored "any") | every Live (`any_live`, the stored rows) or the next Live (`next_live`) | M-D13, M-D16 |
