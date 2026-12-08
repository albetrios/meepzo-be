Status: ready
Kind: screen
Depends on: comment-trace

## Stories
- As a team member I want to test an automation with a sample comment so that I know it will start before I go live.

## Rules
- No write, no send, no Meta call (`quality.read-only-explanations`); steps it cannot check without a post or contact say "not checked".

## Acceptance criteria
- AC-4 — intake-files/BRIEF.md:39

## Work items
- `operations.automation-test`, `quality.read-only-explanations`, `access.trace-scope`
