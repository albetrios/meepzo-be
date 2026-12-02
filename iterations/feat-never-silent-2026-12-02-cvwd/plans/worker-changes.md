# Worker changes — feat-never-silent-2026-12-02-cvwd

MODE initial · Intake hash `05090ad57aca` · 2026-12-02 · matched to the route review (final 2026-12-02)

| Change | Count |
| --- | --- |
| NEW | 0 |
| CHANGED | 5 |
| REMOVED | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the health evaluation | every 5 minutes, as today | health problems, the account's routing facts | logged; the next run tries again; one problem per episode | the account's team, once per episode (existing alert) | `background.routing-problem` | BRIEF.md:9 |
| WC-2 | CHANGED | the webhook intake | per event, as today | the account's routing facts (hand-off fields; standby / handover if delivered) | as today | nobody | `data.handoff-facts`, `integrations.routing-webhooks` | BRIEF.md:9 |
| WC-3 | CHANGED | the webhook subscription (connect and the 10-minute check) | as today | the account's subscribed fields: adds `message_edit` (+ standby / handover if supported) | as today | nobody | `integrations.message-edit` | BRIEF.md:10 |
| WC-4 | CHANGED | the daily account-insight snapshot | daily, as today | insight snapshots: the retired names no longer asked for (N-D15) | as today (refusal recorded) | nobody | `integrations.insight-metric-names` | BRIEF.md:10 |
| WC-5 | CHANGED | the story-insights intake | per webhook, as today | story insights: the retired names no longer listed (N-D16) | as today | nobody | `integrations.story-metric-names` | BRIEF.md:10 |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | health evaluation | a new account problem | silent when another app owns threads | opens and resolves "another app owns these conversations" | BRIEF.md:9 |
| WC-2 | webhook intake | hand-off notices | recognised and dropped | recorded on the account | RC-c |
| WC-3 | webhook subscription | fields | eight (+ story insights) | + `message_edit` (+ routing fields if supported) | catalog v6 F2, F4 |
| WC-4 | account-insight snapshot | metric names | includes retired `profile_views`, `website_clicks` | the two retired names dropped, no replacement (N-D15) | catalog v6 F1 |
| WC-5 | story-insights intake | metric names | `impressions`, `taps_forward`, `taps_back`, `exits` listed | removed, no replacement (N-D16) | catalog v6 F3 |
