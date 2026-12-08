# Re-test on the real account — fix-instagram-automation-test-run-2026-11-29-diec (ROUTE R19)

Run on local Meepzo (API + worker) with channel account `cha_wryvfor4jknskycwkkbap` (@rm_learn.ai) and the customer
account (@r_mavani_), exactly as the 2026-11-27 test run: reset the customer before each case (`DELETE
/app/contacts/<contact_id>`), create the automation, go live, watch the worker log, the `instagram_outgoing_messages`
rows, the fast-queue jobs in Redis and the run.

Run every case **twice**: once with the 7 hardening flags at their schema default (all off — remove them from
`.env.local`), once at `.env.example` (all on). Record each result in the table (pass / fail + the measured number).

| Case | Proves | Pass when | Flags off | Flags on |
| --- | --- | --- | --- | --- |
| C01, C03 | T1 (AC-1), T6 (AC-6) | first DM ≤ 3 s after the comment (no gap applies); public reply at its planned time (≥ 20 s gap only if "Reply like a person" is on); nothing clusters at `:00`; C03's comment log has `public_reply_text` + `public_reply_at` though the run is `completed`; the inbox comment shows the reply text | | |
| DK05, C05, SR05 | T2 (AC-2) | email re-ask ≤ 3 s after it is ready; in Redis the re-ask is a new job id (`fast-<igm>-r<n>-0`) added at reopen time | | |
| C02, DK02, SR02 | T2 (AC-2), T5 (AC-5) | follow re-check ≤ 3 s; the contact ends `is_following_account = true` with `follow_checked_at` = the last read; SR02 end to end < 15 s excluding her own delay | | |
| DK01 | T3 (AC-3) | the email and phone questions are one Meta call each (200), no `outbound.call.failed` | | |
| 20 min idle | T4 (AC-4) | after the account is re-subscribed (all 8 fields), two 10-minute checks show no `webhook_subscription_lost` and no `POST subscribed_apps` | | |
| DK08, SR08 | T7 (AC-7) | the second event shows `processed` + `ignored_reason` = `once_per_day` / `once_per_story` in route 62 | | |
| Hide automation on a comment | N2 (AC-9) | route 175 shows `is_hidden: true`; unhide (route 178) unhides it on Instagram | | |
| Broadcast while automations off | N3 (AC-10) | her reply and button tap are counted | | |
| Owner retry of a failed DM | N10 (AC-16) | leaves at once | | |
| Release a taken conversation | N7 (AC-13) | the held DM leaves at once | | |

## Meta questions only the real account answers (R16 findings)

| # | Question | How to check | Answer |
| --- | --- | --- | --- |
| M1 | Does `mentioned_comment` return `username`? (Meta does not document it; without it a comment @mention links no contact and the mention automation never starts) | @mention the business in a comment from @r_mavani_; read the mention row and the worker log | |
| M2 | Does the follower-demographics read work without `timeframe`? (Meta documents it as required) | trigger the daily insight snapshot; check the snapshot's demographics | |
| M3 | Does the comments edge return a `paging` object? (needed for the missed-comment look past 50) | a post with > 50 comments | |
| M4 | Does `mentioned_media` return `permalink`? | @mention the business in a caption | |
| M5 | Which fields does `GET subscribed_apps` list after the re-subscribe? (8 expected) | the worker log of the subscription check | |
