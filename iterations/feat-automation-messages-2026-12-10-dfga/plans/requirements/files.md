# Files — feat-automation-messages-2026-12-10-dfga

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `files.version-uploads` | CHANGED | Every version's files count as the automation's or broadcast's files: checked at go-live / send, uploaded to Instagram ahead of time (M-D7). |
| `files.card-picture` | NEW | A card's picture must be a confirmed message file of the organization; one deleted after go-live is left out of the card (routes-final AS5). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `files.version-uploads` | the top-level body's files only | every version's files | M-D7 |
