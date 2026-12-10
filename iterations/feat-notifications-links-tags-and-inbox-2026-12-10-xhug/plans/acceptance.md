# Acceptance — feat-notifications-links-tags-and-inbox-2026-12-10-xhug

Result and Evidence stay empty until built.

| Item | Criterion | Source | Result | Evidence |
| --- | --- | --- | --- | --- |
| A-1 | URL buttons, button-template and card URLs (automation and broadcast, incl. versions) go out as /l/<code> when LINK_REDIRECT_BASE_URL is set, unchanged when not | `BRIEF.md:106` | | |
| A-2 | GET /l/{code} redirects to the stored URL, records the click, needs no sign-in, never redirects to a URL from the request, redirects even when recording fails | `BRIEF.md:108` | | |
| A-3 | Repeat taps and crawler hits don't raise link_clicks; clicked_link finds contacts who clicked (or didn't) in the window | `BRIEF.md:110` | | |
| A-4 | Tags renamed, coloured, merged, deleted by id; contacts and counts right; in-use tags warn; rename/merge start no automation | `BRIEF.md:112` | | |
| A-5 | The inbox returns sent_content (buttons, quick replies, cards) and a typed tap for button / starter / quick-reply taps | `BRIEF.md:113` | | |
| A-6 | A failed team reply can be retried (same message, window open, maybe-delivered needs confirm) | `BRIEF.md:113` | | |
| A-7 | App kinds write no in-app rows; no email twice; every kind email-on by default; inbox email ≤ 1 per conversation per 15-min slot; preferences email only | `BRIEF.md:115` | | |
| A-8 | Every type of the nine kinds has en + es copy; none for direct_message_limit / billing.trial_ending | `BRIEF.md:117` | | |
| A-9 | New organization tables FORCE RLS; migrations, tests, docs/routes.txt, OpenAPI, locales updated; gates green | `BRIEF.md:118` | | |
