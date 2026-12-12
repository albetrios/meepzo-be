# Access requirements — feat-notifications-links-tags-and-inbox

Iteration `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` · MODE initial · brief · 2026-12-10. Design: [`routes-final.md`](../routes-final.md).

| Id | Status | Requirement | Source | Design |
| --- | --- | --- | --- | --- |
| `access.link-redirect-public` | NEW | The redirect needs no sign-in; the 12-character random code is the capability; nothing tenant-owned is read outside the resolved organization's scope | `BRIEF.md:73`, `:75` | § 1.4 |
| `access.tenant-isolation` | NEW | New organization tables are FORCE RLS with USING + WITH CHECK | `BRIEF.md:81` | K4 |
| `access.tag-manage` | NEW | Rename, recolour, merge, delete a tag: `contact:update`; list: `contact:read`; team organizations only | `BRIEF.md:26` | CG10 |
| `access.team-reply-retry` | NEW | Retry a failed team reply: `contact:update` (as replying) | `BRIEF.md:34` | § 3.4 |

## Before → after

none — every requirement here is NEW
