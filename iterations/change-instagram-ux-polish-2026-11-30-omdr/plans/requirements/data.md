# Requirements — data

What is stored, owned by whom, kept how long and removed how. The diagrams and every field live in
[`db-changes.md`](../db-changes.md) — each requirement links to its table's section there. No new table; every change is
additive. `B:<line>` = `intake-files/BRIEF.md`; the route review is [`routes-final.md`](../routes-final.md).

| Identifier | Change | Requirement | Source | Route review |
| --- | --- | --- | --- | --- |
| `data.insights-refusal` | CHANGED | When Meta refuses the insights permission for an account (a refusal that is not a token expiry), Meepzo records it on the account's own permission list — the permission left out and the time Meepzo learned it noted; a repeat changes nothing. A reconnect empties the account's own list, so the new login's permissions stand (granted → insights allowed again; not granted → still refused). Owned by the organization, kept with the account — [db-changes § channel_account](../db-changes.md#channel_account--the-insights-refusal-u2) | B:8, B:49 | IS1, IS3; [U-D7](../decisions.md) |
| `data.mention-contact` | CHANGED | A mention whose author Meta names by Instagram user id keeps that id and is linked to exactly one contact of the account — her existing one, else a new one; a mention without the id is stored as today (linked by username when she is already a contact, else to nobody). Her "came in via" is written by her first run only, as for every contact — [db-changes § contact](../db-changes.md#contact--a-contact-from-a-mention-u4), [§ instagram_mention](../db-changes.md#instagram_mention--the-author-and-the-text-re-read-u4-u5) | B:15, B:53 | MN1, MN2; [U-D9](../decisions.md), [U-D19](../decisions.md) |
| `data.comment-reply-unconfirmed` | CHANGED | A public reply Meepzo sent without an answer from Meta is kept on the comment as unconfirmed — its text, when and by which team member it was sent, how many settle reads were made and when the next is due. The comment's stored answered state does not change; "unconfirmed" is shown while the reply is held. It is emptied when the reply settles, when the comment is deleted and by the contact erase; the sender's link is emptied when the user is removed. Kept within the comment's 90 days — [db-changes § instagram_comment](../db-changes.md#instagram_comment--the-unconfirmed-reply-u6) | B:21, B:55 | CM1, CM2, CM6; [U-D10](../decisions.md) |

Notes, no requirement of their own:

- **A mention's text reads** — the mention also keeps how many repair reads of its text were made (0–3) and when the
  next is due; emptied by the contact erase so an erased person's mention is never refilled. It serves
  `background.mention-text-reread` — [db-changes § instagram_mention](../db-changes.md#instagram_mention--the-author-and-the-text-re-read-u4-u5).
- **The daily insight numbers** keep their shape — a filled day is an ordinary day's account row, the once-per-day
  rule making a late day a replace. It serves `background.insights-catch-up` —
  [db-changes § instagram_insight_snapshot](../db-changes.md#instagram_insight_snapshot--the-catch-up-u3).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.insights-refusal` | a refusal is only logged; the account's own permission list is never written (the connection's stands) | the refusal is kept on the account's list until a reconnect empties it | U2, [U-D7](../decisions.md) |
| `data.mention-contact` | a mention keeps no author id and links only an existing contact matched by username | the author's id kept when Meta gives it, and one contact — existing or new — linked | U4, [U-D9](../decisions.md) |
| `data.comment-reply-unconfirmed` | a reply Meta may have taken leaves no trace on the comment | kept as an unconfirmed reply until it settles | U6, [U-D10](../decisions.md) |
