# Data — feat-instagram-collabs-and-media-2026-12-11-cvzp

Diagrams and per-table sections: [`db-changes.md`](../db-changes.md). Design: [`routes-final.md`](../routes-final.md) § 1.3, § 3.3.

| Id | Kind | Requirement |
| --- | --- | --- |
| `data.media-collaborators` | NEW | A stored post keeps its collab partners (at most 5: Instagram user id, username, invite status), empty by default, written at every store of the post (C-D8, IM9). |
| `data.media-unavailable` | NEW | A stored post keeps the time Meta last said it no longer exists; set once per episode, cleared by a good read (IM8). |
| `data.health-kind` | CHANGED | A health problem may be `post_unavailable`, subject automation; an automation's health reason may be it too (HL1, HL5). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.health-kind` | 9 kinds; automation kinds `delivery_failing`, `delivery_stopped` | 10 kinds; + `post_unavailable` (automation) | C-D12 |
