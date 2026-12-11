Status: ready
Kind: screen
Depends on: in-a-flow, chat-filters

## Stories

- As an Owner, Admin or Editor I want a broadcast to skip people who are in an automation so that nobody gets a broadcast in the middle of a flow.
- As an Owner, Admin or Editor I want the audience preview to say how many would be skipped for that reason so that the preview matches what is sent.

## Rules

- `skip_in_automation` on create (on by default) and on change, while the broadcast is a draft only; existing drafts on, every other existing broadcast off (`data.broadcast-skip-in-automation`, `operations.broadcast-skip-in-automation`; AU-D12).
- The skip happens when the audience is built, for a broadcast sent now or scheduled: she is recorded skipped `in_automation`, sent nothing, and counted in matched and skipped; someone who starts a run after the build still gets it (`background.broadcast-audience-build`, `data.broadcast-recipient-reasons`; AU-D10).
- A "when the chat opens" broadcast keeps today's wait until her runs end, whatever the flag (`background.broadcast-audience-build`; AU-D11).
- The preview returns `skipped_in_automation`, the open-run part of "can receive now" (`operations.segment-audience-count`, `background.segment-count`).
- The existing open-run read is reused, and the sending lane does not change (`quality.sending-lane-untouched`; BRIEF.md:35, BRIEF.md:36).
- Built after the chat filters, in the brief's order (AU-A8).

## Acceptance criteria

- AC-10 — a broadcast with the flag skips contacts holding an open run at the build; "when the chat opens" and the sending lane behave as today — intake-files/BRIEF.md:47
- AC-11 — the audience count returns `skipped_in_automation` — intake-files/BRIEF.md:47
- AC-12 — the flag defaults to on; existing drafts on, others off; draft-only changes — intake-files/BRIEF.md:10

## Work items

- `data.broadcast-skip-in-automation`
- `data.broadcast-recipient-reasons`
- `operations.broadcast-skip-in-automation`
- `operations.segment-audience-count`
- `background.broadcast-audience-build`
- `background.segment-count`
- `quality.sending-lane-untouched`
