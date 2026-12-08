# Requirements — background work

The rules every piece of background work in this iteration follows. The list of the work itself — when it runs, what it
touches, on failure, who is told — is [`worker-changes.md`](../worker-changes.md) (WC-1–WC-6). `B:<line>` =
`intake-files/BRIEF.md`.

## Rules for all background work here

- **Pull-based**: every later read is a due time kept in the database, picked up by the existing workers on their
  regular pass, claimed one organization at a time and moved on in the same step — a repeat does the work once.
- **Bounded**: each repair stops on its own — the insights catch-up within 7 ended days, each day tried at most once a
  day; the mention text at most 3 more reads; the reply settle at most 3 answered reads and never past one hour.
- **DMs first**: the catch-up and the text re-read run at the lowest priority, the reply settle just above it (a person
  waits on it) and below every message send; every Meta call records its usage and a background read stops at 80 %
  usage, so it never takes the budget DMs need (B:51).
- **Only while sending is on**: the new repairs run only where this deployment may send, as the snapshot sweep does.
- **Organization-scoped**: every task names its organization and works in that organization's own context; another
  organization's rows are never touched.
- **Nobody is told**: none of this work notifies anyone; its results show on the next read.

| Identifier | Change | Requirement | Source | Route review |
| --- | --- | --- | --- | --- |
| `background.insights-catch-up` | CHANGED | The account's daily snapshot also fills the account's missed days — within the 7 ended days before today, never before its first snapshot, each missed day tried at most once a day. A day Meta answers with no numbers stores nothing and shows "no data"; Meta down or busy stops the catch-up for that day. A post's missed day stays "no data" (Meta gives a post's numbers as lifetime totals only) — WC-3 | B:12, B:51, B:66 | IS5, IS6; [U-D8](../decisions.md) |
| `background.mention-text-reread` | NEW | A mention stored without its text is read again, at most 3 more times — about 15 minutes, 2 hours and 24 hours after it came in — within its 90-day keep. A read fills the text and the author; it links her contact when one exists by then but creates no contact and starts no run. A usage wait postpones a read without counting it; after the third, the mention keeps no text ("open on Instagram"); a token expiry or a disconnected account gives up. Mentions stored before this change get the same reads; an erased person's mention is never refilled — WC-4 | B:18, B:51, B:70 | MN4–MN7; [U-D12](../decisions.md) |
| `background.comment-reply-settle` | NEW | An unconfirmed reply is settled by reading the comment's replies from Meta up to 3 times — about 2, 6 and 15 minutes after it was sent: the account's reply with the same text found → sent, by the team member who sent it, at Meta's time; not found three times → not posted, the comment back to its earlier state. Meta down or busy reads again 5 minutes later without counting, never past one hour after the reply; the comment gone → marked deleted; a token expiry breaks the connection as the writes do. Meepzo never re-sends the reply — WC-5 | B:21, B:55, B:71 | CM3; [U-D10](../decisions.md) |

The other three changed pieces of background work serve requirements of their own: WC-1 (`data.insights-refusal`),
WC-2 (`access.insights-reconnect`), WC-6 (`data.mention-contact`).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.insights-catch-up` | the snapshot reads yesterday only; a missed day stays a gap | the account's missed days within 7 ended days are read once a day; a post's stays "no data" | U3, [U-D8](../decisions.md) |
