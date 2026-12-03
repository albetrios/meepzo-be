# Worker changes — feat-automation-health-2026-12-01-wegr

Mode initial · Intake hash `dab4192df8d7` · 2026-12-01 · What happens without a user, in plain words; kickoff names the
jobs and records them in `AS-BUILT.md`.

| Change | Count |
| --- | --- |
| NEW | 4 |
| CHANGED | 3 |
| REMOVED | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | NEW | count every automation outcome — triggered, sent, skipped (reason), failed (reason), replied — into the day counts | as each outcome is recorded, in the same unit of work | automation outcome day counts, the automation's last delivered / failed | the outcome's own retry; a count is never doubled | nobody | `data.delivery-counts` | `BRIEF.md:5` |
| WC-2 | NEW | fill the day counts once from the rows still kept (about 30 days of messages, 90 days of runs and comment logs) | once, at deploy | automation outcome day counts | resumable; safe to rerun (no double counts) | nobody | `data.delivery-counts` | `BRIEF.md:5` |
| WC-3 | NEW | evaluate the health of every live automation and every connected account from what the checks record (connection status and token expiry, granted permissions, the insights refusal, webhook silence, the last 24 h of messages and runs); open, refresh or resolve its problems; set the automation's health status ([routes-final § 2](routes-final.md) HP3, HP4) | every 5 minutes, one job per organization | health problems, automation health fields | retried next round; a missed round changes nothing | nobody directly (WC-6 tells) | `background.health-evaluation` | `BRIEF.md:10,63` |
| WC-4 | CHANGED | the missed-comment look records when an account went silent (comments Meta has that never arrived as webhooks); webhook intake records the last event received (at most once every 5 minutes) and clears the silence; the evaluation (WC-3) opens or resolves "webhooks silent" ([routes-final § 3](routes-final.md) AH3, AH4) | as today (the 30-minute look; each stored event) | instagram accounts | as today | the look's existing notice (no second one) | `background.webhook-silence` | `BRIEF.md:19` |
| WC-5 | — (no change) | the daily token check and the insights read keep recording their facts as today; the evaluation (WC-3) turns them into "token expiring", "token expired", "permission missing" and "insights refused" problems (HP3) | as today | — | as today | via WC-6 | `notifications.health-alerts` | `BRIEF.md:22` |
| WC-6 | NEW | tell the team about a problem: once when it opens, again only when a resolved one comes back; not at all where a check already sent a notice for the same problem (HP6) | when a problem opens | notifications (in-app + email), the problem's notified time | retried; never doubled (one notice per episode) | every owner and admin, by preference ([H-D7](decisions.md)) | `notifications.health-alerts` | `BRIEF.md:21–26` |
| WC-7 | CHANGED | webhook intake: an inbound message that carries an ad referral starts the person's ad-started conversation; every window check then allows up to 7 days from it (Meta confirmed, [H-D18](decisions.md); [routes-final § 4](routes-final.md) AW2, AW3) | as each referral arrives | contact activity | as today | nobody | `operations.ad-window` | `BRIEF.md:27` |
| WC-8 | CHANGED | clean-up: the day counts kept 13 months; resolved problems kept 90 days ([H-D9](decisions.md)) | daily, with the existing retention | automation outcome day counts, health problems | retried next day | nobody | `quality.retention` | `BRIEF.md:5` |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-4 | missed-comment look, webhook intake | also records silence | missed comments → `automation.stopped` notice only | + `webhooks_silent_since` set by the look, cleared by intake; + the last event received | `BRIEF.md:19` |
| WC-7 | webhook intake | ad referral | stored on the first run only (`came_in_via`) | + the ad-started conversation's start time | `BRIEF.md:27` |
| WC-8 | retention clean-up | new tables | — | + day counts 13 months, resolved problems 90 days | `BRIEF.md:5` |
