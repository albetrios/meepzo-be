# Route changes — feat-automation-health-2026-12-01-wegr

Mode initial · Intake hash `dab4192df8d7` · 2026-12-01 · Proposals: kickoff confirms each route; the built truth is
`docs/routes.txt`. All reads (GET); no route changes how anything is sent.

Route-review numbers ([`routes-final.md`](routes-final.md)): RC-1 = 4 · RC-2 = 5 · RC-3 = 6 · RC-4 = 7 · RC-5 = 1 · RC-6 = 2 · RC-7 = 3.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Automation health | 1 | 2 | 0 |
| Account health | 1 | 0 | 0 |
| Lookup | 2 | 0 | 0 |
| Problems | 1 | 0 | 0 |
| **Total** | **5** | **2** | **0** |

## Automation health

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | NEW | GET | `/api/v1/app/automations/{automation_id}/health` | automation · read | the funnel for today / last 7 days / last 30 days with reasons (HP9), the health status, its open problems | `BRIEF.md:5,10,61,63` |
| RC-2 | CHANGED | GET | `/api/v1/app/automations` | automation · read | adds each automation's health status, reason and since | `BRIEF.md:10,44` |
| RC-3 | CHANGED | GET | `/api/v1/app/automations/{automation_id}` | automation · read | the same health fields | `BRIEF.md:10,44` |

## Account health

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-4 | NEW | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/health` | instagram-account · read | connection and token (expiry), permissions vs what live features need, webhook subscription and last event, message access, sending stops, Meta usage, Meta's own state, open problems | `BRIEF.md:15,67` |

## Lookup — "why didn't she get it?"

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-5 | NEW | GET | `/api/v1/app/contacts/{contact_id}/automation-outcomes` | contact · read | every automation that considered her in the kept period: started, skipped (why), sent, failed (why), retry possible | `BRIEF.md:13,66` |
| RC-6 | NEW | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/automation-outcomes` | instagram-account · read | the same for one comment | `BRIEF.md:13` |

## Problems

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-7 | NEW | GET | `/api/v1/app/health/problems` | automation · read ([H-D11](decisions.md), [routes-final § 2](routes-final.md) HP10) | the organization's open (and recently resolved) problems, filterable by subject, kind, state, automation and account, with live automations by status | `BRIEF.md:21–26,69` |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-2 | `GET /api/v1/app/automations` | output | status, stopped reason, runs, taps, last triggered | + health status, health reason, health since | `BRIEF.md:10` |
| RC-3 | `GET /api/v1/app/automations/{automation_id}` | output | as above | + the same health fields | `BRIEF.md:10` |
