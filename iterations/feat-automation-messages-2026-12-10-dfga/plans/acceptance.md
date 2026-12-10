# Acceptance — feat-automation-messages-2026-12-10-dfga

Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| A-1 Message versions: one version per run, stored on the run and the sent row, the same on retry; version 1 without the `message_versions` switch | `intake-files/BRIEF.md:81` | | |
| A-2 Broadcast versions: one version per recipient; Developer B told of the recipient change | `intake-files/BRIEF.md:83` | | |
| A-3 Each version checked as its kind; a 4th version, another kind, or versions with a body refused | `intake-files/BRIEF.md:85` | | |
| A-4 `no_reply`: skipped `replied` after her DM or tap and the run moves on; sent when silent; a reaction does not skip; refused on the first message | `intake-files/BRIEF.md:86` | | |
| A-5 Hello wait: `human` 30–90 s, `slow` 5 min; `now` / absent unchanged | `intake-files/BRIEF.md:88` | | |
| A-6 Card pictures sent as `image_url`; card pictures untested until the owner's send | `intake-files/BRIEF.md:89` | | |
| A-7 Live: `any_live`, `next_live` (lock), stored Live rows match as before, a wait before the first DM refused, a late first reply skipped `live_ended`, `live_comment` off the untested list | `intake-files/BRIEF.md:91` | | |
| A-8 Backward compatibility: messages without the new fields behave as before | `intake-files/BRIEF.md:77` | | |
| A-9 A text version's picture and text go from the same version (F2 fixed) | `intake-files/BRIEF.md:48` | | |
| A-10 Tests, `docs/routes.txt`, OpenAPI text and locale keys (en + es) updated; `pnpm ci:local --selected` green | `intake-files/BRIEF.md:94` | | |
