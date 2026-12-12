Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want to attach an MP4 voice note so that recordings from my phone send.

## Rules
- `video/mp4` is sent as audio; MP3 refused (`files.voice-note-types`).

## Acceptance criteria
- `message_media` accepts `video/mp4`; MP3 stays refused — intake-files/BRIEF.md:76

## Work items
- `files.voice-note-types`
