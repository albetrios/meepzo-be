# Integrations requirements — fix-dm-engine-hardening-2026-11-27-yqjt

| Requirement | Kind | Rule |
| --- | --- | --- |
| `integrations.meta-verify-before-revoke` | CHANGED | a Meta callback queues paced `debug_token` checks; only a confirmed-invalid token is revoked (CC1, CC4) |
| `integrations.meta-person-erasure` | CHANGED | a data-deletion request erases what is held under the signed Meta id, never contacts (CC2, D3) |
| `integrations.meta-usage-meter` | CHANGED | Meta usage in memory per process, edge-flushed at 80 / 95 %, never awaited on the call path (CC5) |
| `integrations.meta-top-caller-brake` | NEW | at high app usage the top Meta callers slow first, in proportion (CC6) |
| `integrations.meta-app-limit-per-organization` | CHANGED | Meta's app limit stops only the organization that caused it (SN9) |
| `integrations.meta-circuit-per-class` | CHANGED | a circuit per call class: send, read, token (CC7, K8) |
| `integrations.meta-private-reply-unknown` | CHANGED | a 5xx on an opening private reply is `unknown`, not retried (SNM7) |
| `integrations.stripe-period-roll-forward` | NEW | the quota period never waits for a Stripe webhook; a trial → paid anchor reset carries the count (BP2, BP3) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.meta-verify-before-revoke` | id-matched revoke, else an email | verified revoke | F7 |
| `integrations.meta-person-erasure` | erases the business account's data | the person's data only | D3 |
| `integrations.meta-usage-meter` | a DB write + cache clear per call, awaited | in memory, edge-flushed | F3, F20, F21 |
| `integrations.meta-app-limit-per-organization` | two accounts stop every tenant | that organization only | F6 |
| `integrations.meta-circuit-per-class` | one global circuit | per class | F27 |
| `integrations.meta-private-reply-unknown` | retried on 5xx | `unknown` + echo net | F18 |
