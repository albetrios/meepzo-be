# Integrations requirements — feat-notifications-links-tags-and-inbox

Iteration `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` · MODE initial · brief · 2026-12-10. Design: [`routes-final.md`](../routes-final.md).

| Id | Status | Requirement | Source | Design |
| --- | --- | --- | --- | --- |
| `integrations.link-rewrite` | NEW | Owner-typed http(s) URLs in text buttons, button templates, card buttons and card links — every version — are sent as `/l/<code>`; the follow-profile button and non-http URLs untouched; untracked when `LINK_REDIRECT_BASE_URL` is unset | `BRIEF.md:18` | TL4, TL5 |
| `integrations.meta-no-url-webhook` | NEW | Meta sends no webhook for a `web_url` tap (only `postback`) — the reason the redirect exists | Meta generic / button template docs (2026-12-10) | § 1 |

## Before → after

none — every requirement here is NEW
