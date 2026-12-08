# Feature — audit-log-studio (job 6)

Status: ready
Kind: module (backend only; no screen)
Depends on: plan-switches
ROUTE: R1 (the switch); release 2 (Studio's value and the gate, D26)

## Stories

- As the owner of FlowDM I want a team organization's audit log to be a Studio feature so that Studio has a clear
  reason to exist beyond Creator.
- As support I want to grant the audit log to one organization so that a special case needs no code.
- As an organization owner who upgrades I want to see the history recorded before the upgrade.

## Rules

- Release 1 registers an `audit_log` switch, off by default for every plan and organization, grantable by override,
  kept apart from the plan rows' own switches so no stored plan changes; plan and override reads work in the old and
  the new code during the rollout (`data.audit-log-switch`).
- Release 2 turns it on for Studio and gates the team audit-log list: refused with `plan_lacks_feature` naming
  `audit_log` for Free and Creator; a personal workspace keeps its own log; every plan keeps recording; grace keeps
  access, read-only loses it (`access.audit-log-studio-only`).
- D26 (switch now, gate in release 2) is AMBER and is confirmed at approval.

## Acceptance criteria

- AC-7 — Release 1: the `audit_log` switch exists, off everywhere, grantable by override, shown off in the
  entitlements read — intake-files/BRIEF.md:25
- AC-8 — Release 1: the audit-log list behaves as today on every plan; reads succeed in old and new code during the
  rollout — plans/decisions.md D26
- AC-9 — (release 2) Refused for Free and Creator, allowed for Studio, personal workspaces keep their log —
  intake-files/BRIEF.md:84

## Work items

- `data.audit-log-switch`
- `access.audit-log-studio-only`
