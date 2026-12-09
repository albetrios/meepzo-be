# Worker changes — feat-automation-triggers-2026-12-09-kgvj

MODE initial · Intake mode brief · Intake hash `401d522262de` · 2026-12-09

No new background work (T-D8: a window's end is checked when an event is matched, not by a schedule). Three existing
pieces change what they do.

| Change | Count |
| --- | --- |
| NEW | 0 |
| CHANGED | 3 |
| REMOVED | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | match an incoming comment, DM, tap or tag change to a live automation | every incoming event | Automation run | unchanged: retried; never doubled (event key) | nobody | `operations.keyword-match-modes`, `operations.active-window`, `operations.from-post`, `operations.any-ad` | `BRIEF.md` What changes 1, 2, 4, 5 | no new job — the run engine (`automation-run.service.ts`, `listRunCandidates` at the event time) — R2, R3, R6, R8 |
| WC-2 | CHANGED | read an incoming webhook delivery | every delivery | Webhook event | unchanged | nobody | `integrations.story-repost`, `integrations.boosted-post` | `BRIEF.md` What changes 5, 8 | no new job — `instagram-webhook-intake` dispatch (`isStoryShare`, `originalMediaId`) — R6, R8 |
| WC-3 | CHANGED | catch up missed comments and read past comments | its existing schedule / on request | Automation run | unchanged | nobody | `operations.active-window` | `BRIEF.md` Rules "Date window" | no new job — `instagram-past-comment-read` (window, mode, `from_post`) — R3, R5 |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | matching | which automations compete and who wins | every live automation; keywords by one rule; newest wins | only those inside their window at the event's time; keywords by the match mode; keyword-matched before "any", then newest; "any ad" after a specific ad; `from_post` and `story_reply` `between` | T-D7, T-D8, T-D9, T-D16 |
| WC-2 | webhook reading | what it reads from a delivery | a shared story is a plain message; an ad comment's original post is not read | a shared story is marked for `story_repost`; `original_media_id` is read for boosted posts | T-D6, T-D10, T-D20 |
| WC-3 | catch-up and past comments | which automations it offers a comment to | every live comment automation | only those inside their window at the comment's time | T-D16 |
