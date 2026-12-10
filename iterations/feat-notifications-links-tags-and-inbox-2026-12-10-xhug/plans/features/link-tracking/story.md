Status: ready
Kind: screen
Depends on: none

## Stories
- As an owner I want to know who opened the links my automations and broadcasts send so that I can follow up.
- As an owner I want a segment of people who clicked (or didn't) so that I can send them the next message.

## Rules
- see `data.tracked-link`
- see `data.link-click`
- see `data.link-code-resolver`
- see `data.contact-link-clicks`
- see `access.link-redirect-public`
- see `operations.link-redirect`
- see `operations.clicked-link-condition`
- see `integrations.link-rewrite`
- see `integrations.meta-no-url-webhook`
- see `background.click-retention`
- see `quality.link-env-flag`
- see `quality.no-open-redirect`
- see `quality.redirect-fail-open`
- see `quality.redirect-rate-limit`
- see `quality.unique-clicks`

## Acceptance criteria
- URLs are sent as /l/<code> when configured, untouched otherwise — BRIEF.md:106 (A-1)
- /l/<code> redirects to the stored URL and records the click — BRIEF.md:108 (A-2)
- Unique clicks; clicked_link and link_clicks work — BRIEF.md:110 (A-3)

## Work items
- `data.tracked-link`
- `data.link-click`
- `data.link-code-resolver`
- `data.contact-link-clicks`
- `access.link-redirect-public`
- `operations.link-redirect`
- `operations.clicked-link-condition`
- `integrations.link-rewrite`
- `integrations.meta-no-url-webhook`
- `background.click-retention`
- `quality.link-env-flag`
- `quality.no-open-redirect`
- `quality.redirect-fail-open`
- `quality.redirect-rate-limit`
- `quality.unique-clicks`
- `access.tenant-isolation`
- `quality.backward-compatibility`
