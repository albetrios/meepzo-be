# health-end-to-end

Status: ready
Kind: flow
Depends on: automation-outcomes, health-problems, account-health, ad-window

## Stories

- As an owner I want a broken account to show up as stopped automations, an alert and a fix path, and to clear itself once fixed.

## Rules

- The flow crosses every sub-domain; no new rule.

## Acceptance criteria

- A token break → problem → stopped status → one alert → reconnect → resolved → healthy — BRIEF.md:63, BRIEF.md:69 (AC-2, AC-5).

## Work items

- all requirements above, end to end
