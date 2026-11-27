# Quality requirements — fix-dm-engine-hardening-2026-11-27-yqjt

| Requirement | Kind | Rule |
| --- | --- | --- |
| `quality.layers` | NEW | each fix in the lowest correct layer; L1 imports no `app` code (a global test); the existing utils are reused or improved, never duplicated (K1, D15) |
| `quality.flags-per-step` | NEW | seven env flags, one per step, static off by default, on in `.env.example` and tests (K2, D22) |
| `quality.incompatible-release` | NEW | the fence raises the minimum compatible settings version; a rollback runbook (SN12) |
| `quality.duplicate-detected` | NEW | a rare duplicate is detected and alerted, not prevented (D1) |
| `quality.chaos-proof` | NEW | three chaos tests pass: a deploy mid-send, a Postgres failover, Redis loss (D13) |
| `quality.load-proof` | NEW | k6 at 10k accounts: expiry and the sweep keep up under the D14 thresholds; EXPLAIN on the hot queries (D13, A6) |
| `quality.findings-mapped` | NEW | each of the 37 findings maps to a ROUTE row (`BRIEF.md:114`) |
| `quality.enqueue-backed` | NEW | a global test: every enqueue site is backed by a row and a sweep (the row is the outbox) |
| `quality.observability` | NEW | backlog-age gauges per duty, the duplicate metric, a canary account (WC-1, WC-2) |

## Before → after

none — every requirement here is NEW.
