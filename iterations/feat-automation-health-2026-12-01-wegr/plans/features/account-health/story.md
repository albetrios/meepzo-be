# account-health

Status: ready
Kind: screen
Depends on: health-problems

## Stories

- As an owner I want one view of my Instagram account's connection, token, permissions, webhooks and sending, so that I can fix it myself.

## Rules

- No call to Meta from the read (integrations.no-new-meta-calls).
- Meta's outage shown as Meta's.

## Acceptance criteria

- One read returns every part — BRIEF.md:67 (AC-4).
- Silent webhooks are detected and flagged — BRIEF.md:19, BRIEF.md:63 (AC-2).

## Work items

- data.account-signals, operations.account-health, background.webhook-silence, integrations.no-new-meta-calls
