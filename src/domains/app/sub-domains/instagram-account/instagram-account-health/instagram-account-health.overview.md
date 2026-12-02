`src/domains/app/sub-domains/instagram-account/instagram-account-health/`

# Instagram account health

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

One Instagram account's health in one read (feat-automation-health routes-final § 3, AH1–AH6, route 7): the
connection, the permissions its live automations need, its webhooks, message access, route 63's sending status, Meta's
usage and Meta's own state, and its open problems — composed from what the checks and services already record. No
table of its own; ROUTE row R3 built it with the account's two webhook facts. Beside it, the support diagnostics
(feat-never-silent routes-final § 4, route 4): the health object, the open problems, the account's funnel for today and
the last 7 days, and an optional comment trace — with no personal data.

## Layout

- `instagram-account-health.service.ts` — the composing read
- `instagram-account-diagnostics.service.ts` — route 4: the health read, the account's summed outcomes
  (`sumByAutomation` by account) and route 1's trace with `comment.text` removed
- `instagram-account-health.controller.ts` / `.routes.ts` — routes 7 and 4; `.dto.ts` / `.validator.ts` — route 4's
  optional `instagram_comment_id`
- `instagram-account-health.serializer.ts` — the usage band, the check error's code, the days left
- `instagram-account-health.types.ts` — the Instagram account health object
- `__tests__/integration/` — routes 7 and 4 over HTTP (route 4's whole JSON scanned for personal data)

## Key invariants

- **Never calls Meta** (§ 3.10): every value is what a check last recorded, with its time.
- **The diagnostics carry no personal data** (feat-never-silent SD2): ids, counts, reason codes, Meta's numbers and
  times — no comment or message text, no username, name or picture; nothing is stored (SD3).
- **A disconnected or revoked account still answers**; only another organization's account is `404`.
- **The last check error is a code** (`token_expires_soon`, Meta's number) — never Meta's message (AH6).
- **Meta's state is shown beside, never as, the account's problems** (AH5).
- **The webhook facts:** intake stamps `last_event_received_at` at most every 5 minutes and empties
  `webhooks_silent_since`; the missed-comment look sets the silence mark to its oldest found comment.
- **Conversation routing (feat-never-silent RG4):** `conversation_routing` shows the open problem's start, the
  last hand-off notice's reason (`last_handoff_reason`) and the fix `check_conversation_routing` — `null` while no
  such problem is open.
