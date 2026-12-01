# Requirements — operations

What the team can do and what it is answered. `B:<line>` = `intake-files/BRIEF.md`.

| Identifier | Change | Requirement | Source | Route review |
| --- | --- | --- | --- | --- |
| `operations.month-limit-reset-date` | CHANGED | When the organization's monthly messages are used up, the broadcast send's refusal (route 75) and the go-live refusal's month-limit problem (route 32) say the day sending resumes, taken from the refusal's own reset date — the calendar month's next 1st, or the billing period's end with billing-period counting on. The go-live refusal also carries that date as a field of its own, beside its problem list. The copy never works a date out itself; the refusal's other fields are unchanged | B:5, B:62 | ML1–ML4; [U-D11](../decisions.md) |
| `operations.mention-run-new-person` | CHANGED | A mention from a new person (her contact just created, `data.mention-contact`) starts the `mention` automation under today's rules: the trigger stays gated by owner test EO1 (it cannot go live before), a caption mention needs her open 24-hour window and a mention opens none (so a new person from a caption mention gets no message), a comment mention takes the private-reply path | B:15, B:68 | MN3 |
| `operations.comment-reply-unconfirmed` | CHANGED | The team sees a public reply Meta may have taken as `unconfirmed` on the comment, with its text and time, in the comment inbox (route 175), and can filter the inbox on it. While a reply is unconfirmed, another reply on that comment is refused before Meta is called (route 176); the same request repeated answers as the first did. Hide, unhide and delete are unaffected | B:21, B:71 | CM1, CM4, CM5; [U-D10](../decisions.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.month-limit-reset-date` | both messages say "wait until the 1st" — wrong under billing-period counting; the go-live problem carries no date | the messages name the refusal's reset date; the go-live refusal carries it as a field | U1, [U-D11](../decisions.md) |
| `operations.mention-run-new-person` | a mention starts a run only for an existing contact matched by username | also for the new person her mention created, under the same rules | U4, [U-D9](../decisions.md) |
| `operations.comment-reply-unconfirmed` | a reply Meta may have taken answers with the comment unchanged; the reply looks lost and a second one is posted | the comment shows `unconfirmed`; a second reply is refused until it settles | U6, [U-D10](../decisions.md) |
