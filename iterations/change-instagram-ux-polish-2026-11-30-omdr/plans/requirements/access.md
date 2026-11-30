# Requirements — access

Which role may see or do what. No permission changes — every route keeps its gate and its default holders as built.
`B:<line>` = `intake-files/BRIEF.md`.

| Identifier | Change | Requirement | Source | Route review |
| --- | --- | --- | --- | --- |
| `access.insights-reconnect` | CHANGED | Once Meta's refusal is recorded (`data.insights-refusal`), the account's capabilities read (route 153) answers the `insights` feature as not allowed — the permission not granted, the fix a reconnect — with the answer's shape unchanged, so the insights screens can show a reconnect prompt instead of an empty chart. The hourly snapshot sweep tasks only accounts whose permissions hold insights, so a refused account costs nothing until it reconnects. A reconnect that grants the permission allows insights again. Only Meta's token expiry (190) breaks the whole account, as today. Who reads route 153 is unchanged | B:8, B:49, B:64 | IS2, IS4; [U-D7](../decisions.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.insights-reconnect` | route 153 still says `insights` is allowed after Meta refused it; the sweep tasks the refused account every hour | route 153 says reconnect; the sweep skips the account until a reconnect grants the permission | U2, [U-D7](../decisions.md) |
