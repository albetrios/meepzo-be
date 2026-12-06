# Brief — a comment's first DM proved `sent` late still gets its public reply and hide

## What changes

No screen changes. Background engine only, one bug (B8).

A comment run whose first DM (the opening message) came back `unknown` waits for `any` (D17). When
a late proof then shows that DM went out (Meta's id written late, Meta's echo, or her tap on its
button — fix-late-send-proof B1 / B2), the run now also makes the public reply and the hide (when
they are on), exactly as for a first DM that came back `sent` at once (AU24, plan §7.2). They are
made once, only for the first DM, never for a later DM.

## Why

Problem (bug fix process step 1). Fake-Instagram bulk case TB-42 on the test copy (meepzo-be on
3100, database `meepzo_ti`), 5–6 Dec, the fake answering about 20 % of sends with an error or no
answer. Automations `aut_knofqu5bvf3c38ttg626u` and `aut_z72a4xo4rrzzvh3b7g9gg` (comment trigger,
public reply ON, hide off).

| Run | Opening DM row | Its one send attempt | Run went `waiting` (`any`) | Proved `sent` (her tap) | Comment log |
| --- | --- | --- | --- | --- | --- |
| 199192 | 459241 | `no_answer` 23:31:53.703 | 23:32:04.525 | 23:32:12.852 | `public_reply_status` `off` |
| 199421 | 459525 | `no_answer` 00:14:53.569 | 00:15:03.671 | 00:15:05.050 | `off` |
| 199447 | 459555 | `no_answer` 00:13:17.269 | 00:13:27.374 | 00:13:28.748 | `off` |
| 199616 | 459743 | `no_answer` 00:02:50.466 | 00:03:00.697 | 00:03:02.790 | `off` |
| 199780 | 459925 | `no_answer` 23:35:19.141 | 23:35:29.516 | 23:35:31.784 | `off` |

Each run's `direct_message_sent_at` is the time it went `waiting` (the `unknown` result set it); its
`hello_tapped` event is the proof's time; every run `completed`; no `public_reply` row was ever saved
for any of them. Across those two automations 23:00–01:00 UTC all 8 comment logs with
`public_reply_status` `off` had a `no_answer` opening DM; every answered one got its reply.

Cause (`automation-run.service.ts`, `applyBlockingResult` ~3104–3131): `isFirstDirectMessage` is
`run.direct_message_sent_at === null`; the run update sets `direct_message_sent_at` for every
result that is not `failed` / `skipped` — `unknown` included — and an `unknown` then waits for `any`
and returns before `makePublicReplyAndHide`. When the late proof arrives (`applyResult`'s
`isProvedAfterUnknown` path, fix-late-send-proof B1 → `applyBlockingResult` again),
`direct_message_sent_at` is already set, so `isFirstDirectMessage` is `false` and the public reply
and hide are never made. fix-late-send-proof-2026-12-05-ddcw left this on purpose (its P-D8,
"leave"); this brief revises that.

## Affected screens, entities and routes

- Screens: none
- Entities: `app.automation_runs` (read only), `app.automation_comment_logs`,
  `app.instagram_outgoing_messages` (the public reply's and hide's waiting rows, through the port)
  — values only, no schema change, no migration
- Routes: none

## Rules

- The public reply and hide follow the run's first DM when it is `sent` — at once or proved late
  after an `unknown`. Same rules as today: the reply's duplicate check and "Reply like a person"
  draw, the hide when on, nothing for a Live comment.
- Made once: a second proof of the same DM (the run has moved on) makes nothing.
- Never for a later DM: a later DM (message 1, the follow ask after a sent hello, …) that comes
  back `unknown` and is proved late makes no reply or hide.
- A first DM that came back `unknown` and then `failed` makes nothing (the late `failed` is still
  dropped).
- An `unknown` first DM is never treated as sent: no reply before the proof.

## Acceptance criteria

- [ ] A comment run with public reply and hide on, its hello `unknown` (waiting `any`), then proved
      `sent`: one public reply and one hide saved, the comment log `public_reply_status` and
      `hide_status` `waiting`. Red today, green with the fix.
- [ ] The same run, a hello `sent` at once: the reply and hide as today (unchanged).
- [ ] The hello `unknown`, then a late `failed`: no reply, no hide, the run still waits for `any`.
- [ ] The hello `unknown`, proved `sent`, then a second `sent` for it: still one reply and one hide.
- [ ] A hello `sent` at once, message 1 `unknown` then proved `sent`: no second reply or hide.
- [ ] lint, typecheck, the one-options-object rule, and the automation-run / instagram-sending /
      outgoing-message unit and unit-db suites pass.

## Out of scope

D17's re-ask (her next message or tap sends the `unknown` first DM once more, and that send comes
back `sent` while the run is `running`): it still makes no reply — it needs a stored marker (a
column → a migration) or a read of the run's sent history; not seen in the data. The `unknown`
itself (the outbound timeout); `direct_message_sent_at`'s meaning (the once rule and the private
reply choice read it); a repair of the TB-42 rows in `meepzo_ti`; any migration, route or screen.
