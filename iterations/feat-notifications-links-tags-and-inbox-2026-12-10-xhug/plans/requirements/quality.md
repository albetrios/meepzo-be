# Quality requirements — feat-notifications-links-tags-and-inbox

Iteration `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` · MODE initial · brief · 2026-12-10. Design: [`routes-final.md`](../routes-final.md).

| Id | Status | Requirement | Source | Design |
| --- | --- | --- | --- | --- |
| `quality.link-env-flag` | NEW | `LINK_REDIRECT_BASE_URL` optional; https only in production; runtime reads only whether it is set | `BRIEF.md:69` | TL11 |
| `quality.no-open-redirect` | NEW | The destination is only the stored URL; a malformed code never reaches the database | `BRIEF.md:73` | § 1.10 |
| `quality.redirect-fail-open` | NEW | A failed click write never stops the redirect; an unreadable link answers 503 | `BRIEF.md:75` | TL8 |
| `quality.redirect-rate-limit` | NEW | Over 300 / min per IP: redirect without recording; 429 only past 3,000 / min | `BRIEF.md:75`, L-D33 | TL7 |
| `quality.unique-clicks` | NEW | Unique per sent button; HEAD and known preview agents not counted | `BRIEF.md:78` | TL6 |
| `quality.tag-counts-right` | NEW | Tag counts move in each piece's commit; a contact holds a tag once; the 50-tag maximum never blocks a swap | `BRIEF.md:87` | CG4 |
| `quality.no-double-email` | NEW | One email per notice key even without in-app rows | `BRIEF.md:90` | NT6 |
| `quality.retry-idempotent` | NEW | Retry needs `X-Idempotency-Key`; a concurrent second retry → 409 | `BRIEF.md:97` | IX3 |
| `quality.backward-compatibility` | NEW | Responses only gain fields; the tag list keeps `tag`; unset env → sends as today | `BRIEF.md:106` | K2 |

## Before → after

none — every requirement here is NEW
