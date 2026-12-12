# Background — feat-instagram-collabs-and-media-2026-12-11-cvzp

The list of background work: [`worker-changes.md`](../worker-changes.md). Rules every piece follows:

| Id | Kind | Requirement |
| --- | --- | --- |
| `background.post-unavailable-fact` | NEW | Only the missed-comment check marks a post gone (Meta code 100 / subcode 33) and any good read clears it; the health evaluation turns the fact into `post_unavailable` for live automations targeting the post (`specific`, linked `next`) and resolves it when the fact goes (C-D12, C-D16, C-D17, WK1, HL2, HL3). |
| `background.gone-post-backoff` | NEW | A gone post is re-read every 6 hours, not every 30 minutes (WK2). |
| `background.fail-open` | NEW | No new failure stops a worker's job: a refused collaborators read stores `[]`, a comment is always matched (WK3, K3). |

## Before → after

none — every requirement here is NEW.
