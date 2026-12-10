Status: ready
Kind: flow
Depends on: message-versions

## Stories
- As a creator I want my cards to show their pictures so that a carousel looks like what I built.

## Rules
- The picture goes as a short-lived signed link (`integrations.card-picture-link`, M-D22); a deleted picture is left out (`files.card-picture`)
- Card pictures stay untested until the owner's real send (`integrations.untested-lists`, M-D11)

## Acceptance criteria
- A card with a picture is sent with an `image_url`; card pictures stay untested until the owner's send — intake-files/BRIEF.md:89

## Work items
- `integrations.card-picture-link`, `files.card-picture`, `integrations.untested-lists`
