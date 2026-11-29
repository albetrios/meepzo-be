# Access requirements — fix-dm-engine-hardening-2026-11-27-yqjt

| Requirement | Kind | Rule |
| --- | --- | --- |
| `access.unchanged` | — | every route keeps its gate (RC-1 `instagram-account:read`, RC-2 as built, RC-5 `automation:read`, RC-3/RC-4 public + Meta-signed) |
| `access.replay-operator-only` | NEW | replaying webhook events is an operator script in the maintenance scope, audited; no route (WH4) |

## Before → after

none — every requirement here is NEW or unchanged.
