# No fix waits for a flag

Status: ready
Kind: flow
Depends on: prompt-sending, broadcast-counting

## Stories
- As the owner I want these fixes live in production without turning on the hardening flags.

## Rules
- `quality.flag-off`
- `quality.reuse`

## Acceptance criteria
- AC-17 Flags: every fix works with every hardening flag at its default (off); each flag has a flag-off test — intake-files/BRIEF.md:109

## Work items
- `quality.flag-off`
- `quality.reuse`
