# Integrations — feat-never-silent-2026-12-02-cvwd

- `integrations.routing-webhooks` — NEW: standby / handover subscribed only if owner test OT-1 shows our login type receives them (RG5).
- `integrations.message-edit` — CHANGED: `message_edit` joins the webhook subscription; a refusal is recorded, the other fields kept (MF2, OT-2).
- `integrations.insight-metric-names` — CHANGED: the daily account snapshot no longer asks for `profile_views`, `website_clicks` (MF1, N-D15).
- `integrations.story-metric-names` — CHANGED: the retired story metric names are removed, with no replacement (MF3, N-D16).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.message-edit` | not subscribed; edits never arrive | subscribed (refusal tolerated) | catalog v6 F2 |
| `integrations.insight-metric-names` | six names, two retired | four names | catalog v6 F1, N-D15 |
| `integrations.story-metric-names` | `impressions`, `reach`, `taps_forward`, `taps_back`, `exits`, `replies` | `reach`, `replies` | catalog v6 F3, N-D16 |
