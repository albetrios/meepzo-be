# Acceptance — fix-instagram-automation-test-run-2026-11-29-diec

Brief mode: every criterion is a `BRIEF.md` acceptance line. Result and Evidence are filled at Close from each row's
verification in [`AS-BUILT.md`](../AS-BUILT.md). Each fix is tested with the hardening flags off **and** on (D8).

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 T1: the first DM and the public reply leave at their planned time, never clustered at `:00` ([prompt-sending](features/prompt-sending/story.md)) | `intake-files/BRIEF.md:93` | | |
| AC-2 T2: each re-ask ≤ 3 s after it is ready, flag off and on; a new job id at reopen ([prompt-sending](features/prompt-sending/story.md)) | `intake-files/BRIEF.md:94` | | |
| AC-3 T3: the wrong-email copy names no button (en, es) ([complete-records](features/complete-records/story.md)) | `intake-files/BRIEF.md:95` | | |
| AC-4 T4: two 10-minute checks, no `webhook_subscription_lost`, no `POST subscribed_apps` ([meta-answers](features/meta-answers/story.md)) | `intake-files/BRIEF.md:96` | | |
| AC-5 T5: the contact keeps Meta's last follow answer and its time ([complete-records](features/complete-records/story.md)) | `intake-files/BRIEF.md:97` | | |
| AC-6 T6: the comment log has the reply text and time though the run completed; the inbox shows the text ([complete-records](features/complete-records/story.md)) | `intake-files/BRIEF.md:98` | | |
| AC-7 T7: an ignored DM / story event keeps its reason by start type ([complete-records](features/complete-records/story.md)) | `intake-files/BRIEF.md:99` | | |
| AC-8 N1: a DM proved sent after unknown counts for its broadcast, saves message 2, appears in the thread and in `dms_sent` ([broadcast-counting](features/broadcast-counting/story.md)) | `intake-files/BRIEF.md:100` | | |
| AC-9 N2: an automation-hidden comment shows hidden and unhide works ([complete-records](features/complete-records/story.md)) | `intake-files/BRIEF.md:101` | | |
| AC-10 N3: with automations off, a broadcast reply, tap and chat-open are counted ([broadcast-counting](features/broadcast-counting/story.md)) | `intake-files/BRIEF.md:102` | | |
| AC-11 N4: every reply skip keeps `skipped` + reason; a hide skip keeps its reason ([complete-records](features/complete-records/story.md)) | `intake-files/BRIEF.md:103` | | |
| AC-12 N5: a mention without Meta's text is stored not read ([complete-records](features/complete-records/story.md)) | `intake-files/BRIEF.md:104` | | |
| AC-13 N7: after a release the held DM leaves within its lane's time ([prompt-sending](features/prompt-sending/story.md)) | `intake-files/BRIEF.md:105` | | |
| AC-14 N8: after route 154 answers on, the lanes take their turn at once ([prompt-sending](features/prompt-sending/story.md)) | `intake-files/BRIEF.md:106` | | |
| AC-15 N9: a tag change and a new tag show at once, counters flag on and off ([tag-counts](features/tag-counts/story.md)) | `intake-files/BRIEF.md:107` | | |
| AC-16 N10: an owner's retry leaves at once on every lane, with a new fast id ([prompt-sending](features/prompt-sending/story.md)) | `intake-files/BRIEF.md:108` | | |
| AC-17 Flags: every fix works with every hardening flag at its default (off); each flag has a flag-off test ([flag-off](features/flag-off/story.md)) | `intake-files/BRIEF.md:109` | | |
| AC-18 N6: each listed reader has a fixture of Meta's documented answer; an undocumented field is marked unverified ([meta-answers](features/meta-answers/story.md)) | `intake-files/BRIEF.md:110` | | |
| AC-19 `pnpm ci:local` green; `pnpm test:rls-role` green for the touched domains; the re-test checklist passes ([real-account-retest](features/real-account-retest/story.md)) | `intake-files/BRIEF.md:111` | | |
