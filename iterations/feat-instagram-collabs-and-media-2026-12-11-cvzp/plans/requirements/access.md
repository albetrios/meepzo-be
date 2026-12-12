# Access — feat-instagram-collabs-and-media-2026-12-11-cvzp

| Id | Kind | Requirement |
| --- | --- | --- |
| `access.collaborators-permission` | NEW | `pages_read_engagement` is optional: a connection without it logs in, works and shows no partners; the connection says whether it holds it (`has_collaborators_access`). The owner adds it to Meta's login configuration (C-D7, C-D18, CC1, CC2). |
| `access.unchanged-gates` | NEW | Every changed or new route keeps today's gate: `instagram-account:read` (pickers, collab media, account health), `channel-account:read` (connections, ads), `automation:read` (health), signed in (uploads); team organizations only where it was. |

## Before → after

none — every requirement here is NEW.
