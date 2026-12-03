# Route changes — fix-automation-leftovers-2026-12-02-xxmg

Iteration `fix-automation-leftovers-2026-12-02-xxmg` · MODE initial (lite) · Intake hash `329b1530417f` · 2026-12-02

| Change | Count |
| --- | --- |
| NEW | 0 |
| CHANGED | 1 (behaviour only — no path, input or output change) |
| REMOVED | 0 |

## Team inbox

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED — what `is_window_closing` selects | GET | `/api/v1/app/social/instagram/conversations` | inbox · view (unchanged) | route 155, list conversations | `intake-files/BRIEF.md:8` |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /api/v1/app/social/instagram/conversations` | behaviour of `is_window_closing=true` | conversations whose 24-hour window ends within 2 hours, leaving out any whose ad window lasts longer | conversations whose window — the 24-hour one or the 7-day ad one, whichever ends later — ends within 2 hours; the same set the notice tells | [L-D5](decisions.md), [L-D8](decisions.md) |
