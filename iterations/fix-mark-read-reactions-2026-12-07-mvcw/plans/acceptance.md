# Acceptance — fix-mark-read-reactions-2026-12-07-mvcw

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close and step 8.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — after M the contact sends 1 text and 2 reactions → route 162 with `up_to_message_id` M answers `unread_count` 1; red today (3), green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | integration "marks read up to a message — her reactions after it never count as unread …": the text after the reactions → `unread_count` 1 ([AS-BUILT](../AS-BUILT.md) › R2 verification) |
| AC-2 — after M only reactions → `unread_count` 0; red today, green with the fix | `intake-files/BRIEF.md` (item 2) | pass | same case: 2 reactions only → 0; **red on the old code** `expected 2 to be +0` (R1 verification), green with the fix (R2 verification) |
| AC-3 — 2 texts after M → 2; no body → 0; another conversation's message → 404 `instagram_conversation_message_not_found` (unchanged) | `intake-files/BRIEF.md` (item 3) | pass | the existing case "marks read — all, or up to a message — and answers 404 …" green before and after (texts after the cut → 1 of 1, no body → 0, 404); the whole file 24/24 |
| AC-4 — the intake and the recount read the same constant; an inbound reaction still adds nothing to `unread_count` | `intake-files/BRIEF.md` (item 4) | pass | `INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS` read by `recordInboundMessage` and `countContactMessagesAfter` (and the two fills, M-D12); db unit "her text counts as unread, her reaction after it does not" → 1 |
| AC-5 — step 8 webhook replay: a signed inbound text, then a reaction, through the receiver and the real intake → `unread_count` 1; route 162 up to a message before both → `unread_count` 1 in the database | `intake-files/BRIEF.md` (item 5), [M-D6](decisions.md) | | |
