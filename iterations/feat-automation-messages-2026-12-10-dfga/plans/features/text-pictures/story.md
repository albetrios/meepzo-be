Status: ready
Kind: flow
Depends on: message-versions

## Stories
- As a creator I want a text message's picture to actually arrive so that what I built is what she gets.

## Rules
- The picture goes as its own message just before the text, from the same version; only the text moves the run (`background.text-picture-row`, M-D20)

## Acceptance criteria
- A text version with a picture sends its picture and its text from the same version — intake-files/BRIEF.md:48

## Work items
- `background.text-picture-row`
