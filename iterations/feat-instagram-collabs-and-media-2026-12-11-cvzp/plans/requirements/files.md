# Files — feat-instagram-collabs-and-media-2026-12-11-cvzp

| Id | Kind | Requirement |
| --- | --- | --- |
| `files.voice-note-types` | CHANGED | `message_media` accepts `video/mp4` (25 MB, leading bytes checked) and sends it as Meta `audio`; MP3 stays refused (C-D13, UP1–UP3). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `files.voice-note-types` | aac, mp4 audio, m4a, wav | + `video/mp4` as a voice note | C-D13 |
