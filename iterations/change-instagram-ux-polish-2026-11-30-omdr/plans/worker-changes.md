# Worker changes — change-instagram-ux-polish-2026-11-30-omdr

Mode initial · Intake mode `brief` · Intake hash `eb8578b8e9f9` · 2026-11-30 · Step 4 — every RED answered.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 2 | 3 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the daily insights snapshot records Meta's refusal of the insights permission | when a snapshot read is refused (not a token expiry) | the account's permissions | safe to repeat — the same mark | nobody (route 153 shows reconnect) | `data.insights-refusal` | BRIEF.md:8 |
| WC-2 | CHANGED | the hourly snapshot sweep skips accounts whose insights were refused | every hour, as today | which accounts get a snapshot task | as today | nobody | `access.insights-reconnect` | BRIEF.md:8 |
| WC-3 | CHANGED | the hourly snapshot sweep also reads an account's missed past days | every hour, as today, at the lowest priority | account snapshots | retried next hour; a day Meta no longer returns stays "no data"; never doubled (once per day) | nobody | `background.insights-catch-up` | BRIEF.md:12 |
| WC-4 | NEW | re-read a mention's missing text | spaced after intake, up to 3 more reads ([U-D12](decisions.md)), within the 90-day keep, at the lowest priority, paced by Meta usage | the mention's text | given up after the last try (the row keeps no text); never doubled | nobody | `background.mention-text-reread` | BRIEF.md:18 |
| WC-5 | NEW | settle an unconfirmed public reply | after the reply had no answer — up to 3 reads over about 15 minutes ([U-D10](decisions.md)) | the comment's reply state | after the last read: settled as not posted; never re-sends the reply | nobody (the comment's state updates) | `background.comment-reply-settle` | BRIEF.md:21 |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | the daily snapshot | a permission refusal | logged only | recorded on the account | U2 |
| WC-2 | the hourly sweep | refused accounts | tasked every hour (one Meta call each) | skipped until a reconnect grants the permission | U2 |
| WC-3 | the hourly sweep | missed days | yesterday only — a missed day stays a gap | up to 7 ended days back, the account only ([U-D8](decisions.md)) | U3 |
