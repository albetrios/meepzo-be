# Background requirements — fix-dm-engine-hardening-2026-11-27-yqjt

The list of background work is [worker-changes.md](../worker-changes.md). These rules hold for all of it.

| Requirement | Kind | Rule |
| --- | --- | --- |
| `background.send-fence` | CHANGED | the claim is the fence: compose reads and uploads before it, compose's writes and the last-moment checks inside it, the call right after (SNM1) |
| `background.facts-unfenced` | NEW | Meta's id is recorded first, never fenced, and may move `unknown` → `sent` (SNM2) |
| `background.duplicate-nets` | NEW | duplicates are caught at save, at the echo, and before a resend (SNM3–SNM5, D1) |
| `background.settle-by-facts` | CHANGED | the repair decides from the attempt's facts (SNM6) |
| `background.drain` | CHANGED | on shutdown: no new tickets, started calls finish, the rest go back to waiting (SNM8, K6) |
| `background.admission` | CHANGED | a refused fast ticket parks and is woken by its lane turn; no polling (SN6) |
| `background.gate-one-atomic` | CHANGED | gate 1 is atomic, given back on refusal; Postgres decides when it refuses (SN7) |
| `background.jittered-deadline-backoff` | CHANGED | retries back off with full jitter, capped by the 24 h window; connection failures counted apart from tries (SN8, K4) |
| `background.owned-account-test` | CHANGED | one test per account, ended only by its holder, never extending a stop; held lanes woken (SN10, D18, D19) |
| `background.end-run` | NEW | one `endRun()` ends every run, in the standard lock order, with its hooks (AU1) |
| `background.expiry-keeps-up` | CHANGED | the 7-day expiry loops within its budget, by the database clock, honouring late answers, also checked on read (AU2–AU4) |
| `background.due-date-sweep` | CHANGED | missed-comment checks by each account's due time, sooner after a gap, with a usage share (IA1–IA3) |
| `background.resume-duties` | NEW | broadcasts and bulk actions resume from their row's cursor within 2 min (BC1, CT2) |
| `background.fold-duty` | NEW | deltas fold every minute exactly once, with a drift recount (CT3–CT5, AU5) |
| `background.per-conversation-intake` | CHANGED | DM intake ordered per (account, contact), built last (WH2) |
| `background.fair-store` | CHANGED | the webhook store: at most 2 connections per organization, capped at a quarter of the API pool (WH3, D20) |
| `background.flood-window` | CHANGED | the flood count ends at the event's own time (WH1) |
| `background.unsend` | NEW | an unsend ends what its message started, in either order (WH5) |
| `background.erased-skip` | NEW | events from before an erasure are skipped (WH6) |
| `background.dedupe-lock` | CHANGED | the cross-day dedupe runs under an advisory lock (WH7) |
| `background.repair-budget` | CHANGED | every repeating duty runs on the shared repair-duty helper (a time budget, backlog reported) (K3) |
| `background.organization-first` | NEW | every duty drops work of deleted, suspended or erased organizations (K12) |
| `background.database-clock` | CHANGED | cutoffs come from the database's `now()` (K13) |
| `background.partition-safety` | CHANGED | one part per transaction; an alert on any default-part row (AW1, AW2) |
| `background.cleanup-new-tables` | NEW | the hourly clean-up removes the new tables' expired rows (AW3) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.send-fence` | lease never re-checked; save guarded by status only | the claim is the fence | F1, F16 |
| `background.settle-by-facts` | lease expired → `unknown` | decided by the facts | F1, F8 |
| `background.drain` | in-flight sends cut after 15 s | drained | F8 |
| `background.admission` | re-queued every 500 ms | parked and woken | F2 |
| `background.gate-one-atomic` | check-then-add, never given back | atomic, given back | F17 |
| `background.jittered-deadline-backoff` | every 5 s, no jitter | exponential + jitter, deadline-capped | F9 |
| `background.owned-account-test` | any lane ends it; +60 s on take | holder only; no extension | F29, F33, D19 |
| `background.expiry-keeps-up` | 500 an hour, host clock | budgeted loop, DB clock, event time | F4 |
| `background.due-date-sweep` | 5,000-account cap | every account by its due time | F13 |
| `background.per-conversation-intake` | per account | per conversation | F12 |
| `background.fair-store` | first come | per-organization share | F23 |
| `background.flood-window` | no end | ends at the event | F11 |
| `background.dedupe-lock` | SELECT then INSERT | under an advisory lock | F35 |
| `background.repair-budget` | wait expiry and sweep on fixed caps | the shared repair duty | F4, F13 |
| `background.database-clock` | host clock in places | database clock | F37 |
| `background.partition-safety` | all parts in one transaction; 14 days | one part each; 60 days + alert | F26, F32 |
