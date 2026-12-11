Status: ready
Kind: screen
Depends on: none

## Stories
- As a builder I want an automation to run only between two dates so that a launch campaign stops on its own.

## Rules
- Window compared with the event's time; no work at the end (`operations.active-window`, `background.event-time-window`, `background.no-end-of-window-work`)
- Go-live and live-save checks (`operations.window-checks`)
- Story replies between dates (`operations.story-reply-between`)

## Acceptance criteria
- Date windows work on every trigger: no run before the start or after the end; the read model shows the state — intake-files/BRIEF.md:81
- `window_order`, `window_too_short` and `window_ended` block go-live for both `between` and the active window — intake-files/BRIEF.md:82

## Work items
- `data.active-window`, `operations.active-window`, `operations.window-checks`, `operations.story-reply-between`, `background.event-time-window`, `background.no-end-of-window-work`, `quality.migration-safety`
