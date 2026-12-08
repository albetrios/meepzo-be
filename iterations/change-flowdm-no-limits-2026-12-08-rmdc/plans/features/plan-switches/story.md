# Feature — plan-switches (jobs 4, 5)

Status: ready
Kind: module (backend only; no screen)
Depends on: none
ROUTE: R1 (plan data, override check), R5 (Free reply lines rotate)

## Stories

- As a creator on Free I want reply lines, message versions, past comments and extra delay so that my automations
  feel personal without paying.
- As the owner of FlowDM I want Creator to unlock only collecting an email or a phone and replying like a person, so
  that plans are sold on a few clear features.
- As operations I want to know, before the deploy, which organizations have an override on the four switches so that
  nobody silently keeps a feature off.

## Rules

- Every plan, Free included, has `multiple_public_reply_lines`, `message_versions`, `past_comments`, `extra_delay` on;
  only `email_ask`, `phone_ask`, `reply_like_person` stay behind Creator; the retired plans follow Free; a fresh
  database and an existing one hold the same values (`data.plan-switch-values`).
- Switches change in plan settings only, so a switched-off feature is still refused with `plan_lacks_feature`,
  unchanged (`data.plan-switch-values`, `access.plan-gates-open`).
- Turning a switch on emits nothing (`data.plan-switch-values`).
- Public replies rotate whenever `multiple_public_reply_lines` is on, not when "reply like a person" is on; the
  "at least 3 reply lines" rule and the automation validator stay as they are (`operations.free-reply-lines-rotate`,
  `quality.developer-a-minimal-edits`).
- Live overrides on the four switches are checked by operations before the deploy (`quality.override-check-before-deploy`).

## Acceptance criteria

- AC-1 — Every plan, Free included, has the four switches on, in a fresh database and an existing one alike —
  intake-files/BRIEF.md:81
- AC-2 — Only `email_ask`, `phone_ask`, `reply_like_person` stay behind Creator; a Free organization using one is
  refused with `plan_lacks_feature`, as today — intake-files/BRIEF.md:82, intake-files/BRIEF.md:61
- AC-3 — The retired plans carry exactly Free's switches — plans/decisions.md D18
- AC-4 — Turning the four switches on for Free sends no notice — plans/decisions.md D19
- AC-5 — A Free organization's public replies rotate through its reply lines; the 3-lines rule and the validator are
  unchanged — intake-files/BRIEF.md:24, intake-files/BRIEF.md:62
- AC-6 — The override check is done and recorded before the deploy — plans/decisions.md D23

## Work items

- `data.plan-switch-values`
- `operations.free-reply-lines-rotate`
- `quality.override-check-before-deploy`
