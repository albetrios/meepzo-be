Status: ready
Kind: screen
Depends on: link-tracking

## Stories
- As a team member I want to see the buttons, quick replies and cards we sent, and what a person tapped, so that I understand the conversation.

## Rules
- see `data.sent-content`
- see `data.tap-payload`
- see `operations.inbox-sent-content`
- see `operations.inbox-tap-payload`
- see `realtime.inbox-message-fields`
- see `files.sent-content-uploads`

## Acceptance criteria
- The inbox returns what we sent and the tap — BRIEF.md:113 (A-5)

## Work items
- `data.sent-content`
- `data.tap-payload`
- `operations.inbox-sent-content`
- `operations.inbox-tap-payload`
- `realtime.inbox-message-fields`
- `files.sent-content-uploads`
- `access.tenant-isolation`
- `quality.backward-compatibility`
