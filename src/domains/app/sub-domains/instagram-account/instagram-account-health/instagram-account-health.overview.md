`src/domains/app/sub-domains/instagram-account/instagram-account-health/`

# Instagram account health

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

One Instagram account's health in one read (feat-automation-health routes-final § 3, AH1–AH6, route 7): the
connection, the permissions its live automations need, its webhooks, message access, route 63's sending status, Meta's
usage and Meta's own state, and its open problems — composed from what the checks and services already record. No
table of its own; ROUTE row R3 built it with the account's two webhook facts.

## Layout

- `instagram-account-health.service.ts` — the composing read
- `instagram-account-health.controller.ts` / `.routes.ts` — route 7
- `instagram-account-health.serializer.ts` — the usage band, the check error's code, the days left
- `instagram-account-health.types.ts` — the Instagram account health object
- `__tests__/integration/` — route 7 over HTTP

## Key invariants

- **Never calls Meta** (§ 3.10): every value is what a check last recorded, with its time.
- **A disconnected or revoked account still answers**; only another organization's account is `404`.
- **The last check error is a code** (`token_expires_soon`, Meta's number) — never Meta's message (AH6).
- **Meta's state is shown beside, never as, the account's problems** (AH5).
- **The webhook facts:** intake stamps `last_event_received_at` at most every 5 minutes and empties
  `webhooks_silent_since`; the missed-comment look sets the silence mark to its oldest found comment.
- **Conversation routing (feat-never-silent RG4):** `conversation_routing` shows the open problem's start, the
  last hand-off notice's reason (`last_handoff_reason`) and the fix `check_conversation_routing` — `null` while no
  such problem is open.
