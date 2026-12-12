Status: ready
Kind: screen
Depends on: collab-partners, other-collabs, picker-filters

## Stories
- As a team member I want the pickers to open fast so that building an automation doesn't wait on Instagram.

## Rules
- 60 s; access check first; one generation per connection; errors never cached; fail-open (`quality.picker-cache`).

## Acceptance criteria
- The post, story, ad and collaborative-media lists are cached 60 s, scoped, invalidated, fail-open — intake-files/BRIEF.md:74

## Work items
- `quality.picker-cache`, `quality.backward-compatibility`
