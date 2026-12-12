# Realtime requirements — feat-notifications-links-tags-and-inbox

Iteration `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` · MODE initial · brief · 2026-12-10. Design: [`routes-final.md`](../routes-final.md).

| Id | Status | Requirement | Source | Design |
| --- | --- | --- | --- | --- |
| `realtime.inbox-message-fields` | CHANGED | Any realtime / inbox event that carries a message object carries `sent_content` and `tap` too (same serializer) | `BRIEF.md:31` | § 3.6 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `realtime.inbox-message-fields` | message object without them | + `sent_content`, `tap` | IX2, IX5 |
