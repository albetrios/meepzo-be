# Acceptance — feat-automation-health-2026-12-01-wegr

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — an automation shows triggered, sent, skipped (by reason), failed (by reason) and replied for today / 7 d / 30 d, and the counts survive after the raw message rows are dropped | `intake-files/BRIEF.md:61` | | |
| AC-2 — an automation's status changes to degraded or stopped with a reason (token expired, disconnected, permission missing, failures over the threshold, webhooks silent) and back to healthy when the cause is gone | `intake-files/BRIEF.md:63` | | |
| AC-3 — a contact lookup lists every automation that considered her in the kept period with the outcome and reason | `intake-files/BRIEF.md:66` | | |
| AC-4 — one account-health read returns connection, token expiry, permissions, webhook subscription and last event, message access, sending stops, Meta usage and Meta's own state | `intake-files/BRIEF.md:67` | | |
| AC-5 — Owner, Admin and Editor get one alert per new problem (in-app and email, by preference), a repeat only when a fixed problem returns, and none while it continues | `intake-files/BRIEF.md:69` | | |
| AC-6 — a conversation started from a Click-to-Direct ad keeps automation follow-ups open for up to 7 days; others still close at 24 hours | `intake-files/BRIEF.md:71` | | |
