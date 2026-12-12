# Operations requirements — feat-notifications-links-tags-and-inbox

Iteration `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` · MODE initial · brief · 2026-12-10. Design: [`routes-final.md`](../routes-final.md).

| Id | Status | Requirement | Source | Design |
| --- | --- | --- | --- | --- |
| `operations.link-redirect` | NEW | Opening `/l/<code>` redirects (302) to the stored URL and records the click | `BRIEF.md:12` | § 1.7 |
| `operations.clicked-link-condition` | NEW | Segments can filter `clicked_link` (clicked / not_clicked, automation / broadcast / any, 1–90 days) | `BRIEF.md:21` | BT1 |
| `operations.tag-manage` | NEW | Rename (into an existing name merges), recolour, merge 2+ tags, delete a tag; one job per tag at a time | `BRIEF.md:26` | CG3–CG7 |
| `operations.tag-in-use-warning` | NEW | Rename / merge answer `meta.warnings` naming the automations and segments that use the tag; the list shows `used_by` counts for the delete dialog | `BRIEF.md:85` | CG8, 2.10 |
| `operations.inbox-sent-content` | NEW | The inbox returns `sent_content` for our sent messages | `BRIEF.md:31` | § 3.6 |
| `operations.inbox-tap-payload` | NEW | The inbox returns a typed `tap` (source, title, automation / broadcast) | `BRIEF.md:35` | IX5 |
| `operations.team-reply-retry` | NEW | Re-send the same failed team reply while the window is open; a maybe-delivered one needs `confirm_resend` | `BRIEF.md:34`, `:97` | IX3, IX4 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.tag-manage` | tags can only be listed | rename, recolour, merge, delete | L-D12 |
| `operations.inbox-tap-payload` | a tap shows only its title | a typed `tap` | L-D23 |
