# Brief — every automation and Instagram account shows its health, and the team hears about problems before customers do

## What changes

- **Delivery funnel per automation.** For each automation, over the last 24 hours, 7 days and 30 days: triggered,
  sent, skipped, failed, replied — with the skipped and failed counts broken down by reason in plain words (outside the
  messaging window, the person opted out, Meta refused the recipient, rate-limited, token or permission problem, the
  Live broadcast ended, the monthly DM limit reached, and the existing run-ignored reasons). Counts last as long as
  analytics (13 months), not only as long as the raw message rows (about 30 days).
- **A health status per automation:** healthy, degraded or stopped, with the one reason that decides it and since when
  (for example "stopped — the account's token expired 3 h ago"; "degraded — 40 % of DMs failed in the last 24 h, mostly
  rate-limited"; "stopped — no comment events received for 6 h while the post still gets comments").
- **"Why didn't she get it?"** Look up one contact (or one comment) and see every automation that considered her and
  what happened: started, skipped (why), sent, failed (why), and whether a retry is possible.
- **Account health in one view.** Per Instagram account: connection and token (valid, expiring in N days, broken),
  granted permissions versus what the features need, webhook subscription, the last event received, message access,
  sending stops and their reason, Meta usage, and whether Meta itself is degraded (kept apart from "your account is
  broken").
- **Webhook-silence detection.** When an account that normally receives comment or message events stops receiving any
  for a set time while its recent posts still get comments, the account is flagged and the team is told.
- **Alerts that reach the right people.**
  - **When:** an automation goes from healthy to degraded or stopped; a token will expire within 7 days, or has expired;
    a permission a live automation needs is missing; the insights permission was refused; webhooks have gone silent; the
    monthly DM limit is near or reached (reuse the existing 80 % / 100 % notices).
  - **Who:** every owner and admin of the organization, by their notification preferences — in-app now, and email.
  - **How often:** once per problem; again if a problem that was fixed comes back; never a flood.
- **Meta's 7-day window for DMs that start from an ad.** A conversation that starts from a Click-to-Direct ad may get
  automation follow-ups for up to 7 days from the person's first message after the ad, instead of 24 hours; every other
  entry point keeps 24 hours.

## Why

Users of every DM-automation tool complain most about automations that stop without warning — they learn from their
customers, days later. Competitors show at most a reconnect banner, a failed-DM list or a per-post sent count. We
already record the reasons (skip reasons, failure groups, sending stops, token and subscription checks, Meta usage),
so the value is in turning them into a status, a lookup and timely alerts. Meta extended the standard window for
ad-started conversations to up to 7 days (changelog, 28 Sep 2026), and our automations still stop at 24 hours.

## Affected screens, entities and routes

- Screens: none in this repository — backend only; meepzo-fe adds the screens from the frontend route map
- Entities: automations, automation runs, contacts, Instagram accounts, channel connections, notifications — plus new
  durable per-automation delivery counts and a stored health state
- Routes: new read routes for automation health, account health and the contact lookup; existing routes kept and
  extended only additively (automations list / get, contact activity, sending status, usage)

## Rules

- Additive API only; no change to how a message is sent, except the 7-day window for ad-started conversations.
- A health status is derived from recorded facts, never guessed; each status names its reason and since when.
- Alerts are deduplicated per problem, sent again only when a fixed problem returns, and respect each user's
  notification preferences; a mandatory organization policy cannot be muted.
- No personal data in alerts or logs beyond what the notification system already allows (ids, counts, reasons).
- Meta's own outages are reported as Meta's, not as the account's fault.
- The 7-day window applies only when Meta's referral marks the conversation as started from an ad, and only for the
  standard window — private-reply and comment rules are unchanged. Confirm on Meta's policy page before building.
- Row-level security as everywhere: every new table organization-scoped; workers carry the organization.

## Acceptance criteria

- [ ] An automation shows triggered, sent, skipped (by reason), failed (by reason) and replied for 24 h, 7 d and 30 d,
      and the counts survive after the raw message rows are dropped.
- [ ] An automation's status changes to degraded or stopped with a reason when its account's token expires, its account
      is disconnected, a needed permission is missing, its failures pass the threshold, or its account's webhooks go
      silent — and back to healthy when the cause is gone.
- [ ] A contact lookup lists every automation that considered her in the kept period with the outcome and reason.
- [ ] One account-health read returns connection, token expiry, permissions, webhook subscription and last event,
      message access, sending stops, Meta usage and Meta's own state.
- [ ] Owners and admins get one alert per new problem (in-app and email, by preference), a repeat only when a fixed
      problem returns, and none while it continues.
- [ ] A conversation started from a Click-to-Direct ad keeps automation follow-ups open for up to 7 days; others still
      close at 24 hours.

## Out of scope

The frontend screens (meepzo-fe); outbound customer webhooks and a Zapier / Make app (the next iteration); an agency
view across organizations; a public status page; AI; changing how DMs are sent or retried beyond the window rule.
