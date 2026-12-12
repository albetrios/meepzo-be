# Data requirements — feat-notifications-links-tags-and-inbox

Iteration `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` · MODE initial · brief · 2026-12-10. Design: [`routes-final.md`](../routes-final.md).

| Id | Status | Requirement | Source | Design |
| --- | --- | --- | --- | --- |
| `data.tracked-link` | NEW | One tracked link per (sent message × owner URL slot): the original URL, the contact, the run or broadcast; first counted click and counted clicks; kept forever | `BRIEF.md:12`, `:72` | § 1.A.3, [db-changes](../db-changes.md#tracked_link--new) |
| `data.link-click` | NEW | Every raw click, split by month, kept 13 months; crawler hits stored but not counted | `BRIEF.md:12`, `:78` | § 1.B.3 |
| `data.link-code-resolver` | NEW | The public route finds the organization by a narrow definer function over the unique link code (supersedes the global code table) | `BRIEF.md:75`, L-D33 | TL1 |
| `data.contact-link-clicks` | NEW | A contact's `link_clicks` = links of ours they opened (unique per sent button) | `BRIEF.md:21` | BT3 |
| `data.contact-tag` | NEW | One tag row per (channel account, name): public id, colour (10 names, default gray); backfilled, then made on demand by the list; hard-deleted | `BRIEF.md:26`, `:83` | § 2.A.3, CG2 |
| `data.bulk-rename-tag` | CHANGED | The bulk action row carries a `target_tag` for the new internal `rename_tag` action | `BRIEF.md:87`, L-D25 | CG6 |
| `data.sent-content` | NEW | What we sent (buttons, quick replies, cards, version; original URLs) on the inbox message, ≤ 16 KB, a year like its text | `BRIEF.md:31`, `:99`, L-D35 | IX1, IX2 |
| `data.tap-payload` | NEW | The raw payload of a button / starter / quick-reply tap on the inbox message | `BRIEF.md:35`, L-D23 | IX5 |

The per-table diagrams: [`db-changes.md`](../db-changes.md).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.bulk-rename-tag` | bulk actions: add / remove tag, pause / resume | + `rename_tag` (internal) with `target_tag` | L-D25 |
