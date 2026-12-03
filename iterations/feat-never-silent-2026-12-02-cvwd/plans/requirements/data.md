# Data — feat-never-silent-2026-12-02-cvwd

The diagrams and per-table sections live in [db-changes.md](../db-changes.md).

- `data.trace-from-records` — NEW: the trace and the test are built only from stored rows (comments, comment logs, runs, messages); nothing is guessed (routes-final 1.1 TR2–TR4).
- `data.no-match-log` — NEW: a comment no automation matched, on an account with a live comment automation, is logged as `nothing_matched` (N-D7, routes-final 1.3).
- `data.routing-reason` — NEW: subcode 2534037 settles as skipped · `conversation_owned_elsewhere`, its own result group and reason (routes-final 3.1 RG1–RG2).
- `data.handoff-facts` — NEW: the account keeps when Instagram last refused a send with 2534037 or sent a hand-off notice, and the last hand-off reason (N-D8, RG3).
- `data.one-reason-vocabulary` — NEW: every "stopped here" reason is an existing reason or the one routing reason (K3).
- `data.meta-names-only` — NEW: F1–F3 change only the names asked for or documented; stored rows keep theirs (routes-final 5).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.no-match-log` | a comment no automation matched leaves no row | it leaves one `nothing_matched` comment log | N-D7 |
| `data.routing-reason` | 2534037 settles skipped · `person_error` | skipped · `conversation_owned_elsewhere` | RG1 |
| `data.handoff-facts` | hand-off notices dropped | recorded on the account | RG3, N-D8 |
