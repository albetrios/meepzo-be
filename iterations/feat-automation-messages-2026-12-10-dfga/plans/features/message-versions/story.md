Status: ready
Kind: screen
Depends on: none

## Stories
- As a creator I want up to three versions of a message so that I can see which wording, picture or buttons work best.

## Rules
- Each version is a full message of the message's kind; versions replace the message's own body (`data.message-versions`, `operations.message-versions`)
- One version per message is drawn at the run's start and reused on every retry (`data.run-version-draw`, `background.version-draw-once`)
- More than one version follows the plan's `message_versions` switch (M-D8); each version is checked at go-live (`operations.go-live-checks`, `files.version-uploads`)

## Acceptance criteria
- An automation message with 2–3 versions sends one version per run, stored; a retry sends the same — intake-files/BRIEF.md:81
- Each version is checked as its kind; a 4th version or another kind is refused — intake-files/BRIEF.md:85

## Work items
- `data.message-versions`, `data.run-version-draw`, `operations.message-versions`, `operations.go-live-checks`, `background.version-draw-once`, `files.version-uploads`, `quality.no-double-draw`, `quality.backward-compatibility`
