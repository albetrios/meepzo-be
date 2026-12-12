# Quality — feat-instagram-collabs-and-media-2026-12-11-cvzp

| Id | Kind | Requirement |
| --- | --- | --- |
| `quality.picker-cache` | CHANGED | Post, story, collab-media and ads lists cached 60 s; access check first; key from verified data; one generation per connection invalidates after commit; errors never cached; fail-open (IM7, CC3–CC5). |
| `quality.filter-call-cap` | NEW | At most 3 Meta calls for one filtered page, each paced; no matched item dropped; never more than `limit` (IM4). |
| `quality.backward-compatibility` | NEW | Every new query field optional; responses only gain fields; a connection without the permission behaves as today (K4). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.picker-cache` | "No read cache (IA16)" — every picker read live | 60 s cache on four lists | C-D11 |
