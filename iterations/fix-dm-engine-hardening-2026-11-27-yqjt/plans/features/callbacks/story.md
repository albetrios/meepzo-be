# Step 6: Meta callbacks handled correctly

Status: ready
Kind: flow
Depends on: fairness

## Stories
- As a business I want a callback to revoke only what Meta confirms is gone so that an ex-employee never cuts me off.
- As a person I want my deletion request to erase my data.

## Rules
- `integrations.meta-verify-before-revoke`
- `integrations.meta-person-erasure`
- `data.connection-checks`
- `data.connection-meta-id`
- `notifications.connection-still-active`
- `access.unchanged`
- `quality.findings-mapped`

## Acceptance criteria
- see `BRIEF.md:113` (plans/acceptance.md)

## Work items
- `integrations.meta-verify-before-revoke`
- `integrations.meta-person-erasure`
- `data.connection-checks`
- `data.connection-meta-id`
- `notifications.connection-still-active`
- `access.unchanged`
- `quality.findings-mapped`
