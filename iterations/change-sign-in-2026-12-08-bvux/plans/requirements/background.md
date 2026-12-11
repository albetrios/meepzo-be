# Background — change-sign-in

Answers: the rules every piece of background work follows (timing, retries, quiet hours) — the list of
background work itself is [`../worker-changes.md`](../worker-changes.md).

No new background work. Ending the other sessions and trusted devices after an email change happens in the
request, not later; the new emails ride the existing mail sending (`integrations.mail-outbox`).

### background.token-retention — EXISTING

Old password-reset codes, and email-change codes once confirmed, cancelled, used up or expired, age out
through the existing clean-up of single-use codes, on its existing schedule. Nothing is deleted by hand in
this iteration, and no clean-up rule changes.

- Source: intake-files/BRIEF.md:78, :151-152 (rule 20)
- Decisions: D-C11

## Before → after

none — the one requirement here is EXISTING (unchanged).
