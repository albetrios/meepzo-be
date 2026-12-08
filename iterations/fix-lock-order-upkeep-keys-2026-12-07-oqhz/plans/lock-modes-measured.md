# Lock modes measured — P-D13

2026-12-07 · PostgreSQL 17.10 (the local Compose server) · throwaway schema `probe_lock` in the `postgres` maintenance
database: the tables committed first, each statement then run in its own transaction, `pg_locks` read for the
session's relation locks, rolled back; the schema dropped after. Never the app or test databases.

Shape: `org` (plain); `runs` (partitioned, `runs_default`, `runs_p1`) references `org`; `events` (partitioned,
`events_p1`) and `keys` (plain) reference `runs`.

| Statement | Locks taken (relation · mode) |
| --- | --- |
| Make a part of `runs` (`CREATE TABLE runs_p2 PARTITION OF runs`) | `runs` AccessExclusive · `runs_default` AccessExclusive · `org` ShareRowExclusive · `events` ShareRowExclusive (the parent only, none on `events_p1`) · `keys` ShareRowExclusive |
| Drop a part of `runs` (`DETACH PARTITION runs_p1`, `DROP TABLE runs_p1`) | `runs` AccessExclusive · `runs_default` AccessExclusive · `org` AccessExclusive · `events` AccessExclusive · `events_p1` AccessShare · `keys` AccessExclusive |
| Drop a part of `events` (it references partitioned `runs`) | `events` AccessExclusive · `runs`, `runs_default`, `runs_p1` AccessExclusive |
| Make a part of `events` | `events` AccessExclusive · `runs`, `runs_default`, `runs_p1` ShareRowExclusive |

What the function takes from this (step 3): the referenced tables and every part of them, in the mode of the change;
the referencing parents in the mode of the change and, to drop, their parts in AccessShare; the parts to drop, the
DEFAULT part and the parent in AccessExclusive. Plus EXCLUSIVE (not ShareRowExclusive) on the referenced tables when a
make may move DEFAULT rows (R3-F1 finding 6, narrowed in R3-F2).
