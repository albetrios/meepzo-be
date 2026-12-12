# Integrations — feat-instagram-collabs-and-media-2026-12-11-cvzp

Meta Graph API v27.0, docs read 2026-12-11.

| Id | Kind | Requirement |
| --- | --- | --- |
| `integrations.collaborators-read` | NEW | Partners read by expanding `collaborators{id,username,invite_status}` only when the permission is held; on its refusal, read again without it, then (picker only) one call per eligible post; never a failure (IM1, IM2, WK3, F7). |
| `integrations.collaborative-media-read` | NEW | `GET /{ig_user_id}/collaborative_media`, paced, live, nothing stored (IM6). |
| `integrations.meta-not-found` | NEW | One helper decides "media does not exist": code 100 / subcode 33 (C-D17). |
| `integrations.owner-meta-test` | NEW | Before the freeze the owner runs one real collaborators read on a collab post and one read of a deleted media id; a failure removes the collab rows or changes the helper (C-D6). |

## Before → after

none — every requirement here is NEW.
