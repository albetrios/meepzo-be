# Route changes — feat-never-silent-2026-12-02-cvwd

MODE initial · Intake hash `05090ad57aca` · 2026-12-02 · matched to the route review (final 2026-12-02): RC-1 = route 1, RC-2 = 2, RC-3 = 3, RC-4 = 4, RC-5 = 5, RC-6 = 6, RC-7 = 7

| Change | Count |
| --- | --- |
| NEW | 4 |
| CHANGED | 3 |
| REMOVED | 0 |

## Trace and test

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | NEW | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/trace` | instagram-account · read | the comment trace | BRIEF.md:7 |
| RC-2 | NEW | GET | `/api/v1/app/contacts/{contact_id}/trace` | contact · read | the contact trace | BRIEF.md:38 |
| RC-3 | CHANGED (N-D19 — was NEW `/test`) | POST | `/api/v1/app/automations/{automation_id}/keyword-test` (route 35) | automation · read (a dry run; no write) | test this automation: + `instagram_comment_id`, `instagram_media_id`, `contact_id`; + `would_start`, `steps[]`, `checked_with` | BRIEF.md:8 |

## Support

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-4 | NEW | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/diagnostics` | instagram-account · read | the support diagnostics bundle (optional `instagram_comment_id`) | BRIEF.md:11 |

## Health

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-5 | CHANGED | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/health` (route 7) | unchanged | adds the routing state | BRIEF.md:9 |
| RC-6 | CHANGED | GET | `/api/v1/app/contacts/{contact_id}/automation-outcomes` and the comment one (routes 1–2) | unchanged | a new reason value | BRIEF.md:9 |
| RC-7 | CHANGED | GET | `/api/v1/app/health/problems` (route 3) | unchanged | a new kind | BRIEF.md:9 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-5 | route 7 | output | connection, permissions, webhooks, message access, sending, usage, Meta state, problems | + whether another app owns conversations, since when, Meta's last hand-off reason | BRIEF.md:9 |
| RC-6 | routes 1–2 | output values | a 2534037 refusal shows as skipped · `person_error` | shown under its own reason | RC-a |
| RC-7 | route 3 | output values | eight kinds | + `conversation_routing` (proposed) | BRIEF.md:9 |
