# Background — feat-never-silent-2026-12-02-cvwd

The background work itself is listed in [worker-changes.md](../worker-changes.md).

- `background.routing-problem` — NEW: the health evaluation opens `conversation_routing` when the routing fact is newer than the account's last sent message and resolves it after a later send; one alert per episode (RG4).
- `background.rules` — unchanged: pull-based workers, per-organization jobs, safe to repeat.

## Before → after

none — every requirement here is NEW.
