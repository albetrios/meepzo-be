# Acceptance — fix-private-reply-person-gap-2026-12-03-bmqz

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — a no-hello first DM (`message`, slow, private reply) sent sets her `last_opening_message_at`; her second waiting private reply is held 24 h after it. Red today, green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | slow-lane db case "an automation with no hello … (fix-private-reply-person-gap AC-1, TS-24)": red on the old code (`last_opening_message_at` `null` after the send), green with the fix — her other comment's private reply `waiting` with `not_before` = the send + 24 h, never sent; the result-save unit case: `sent` and `unknown` call the opening port ([AS-BUILT](../AS-BUILT.md) › Verification 1–2) |
| AC-2 — "try later" on a `message` private reply → put back 1 minute; a `message` direct → `unknown`. Red today, green with the fix | `intake-files/BRIEF.md` (item 2) | pass | the error-class red case (old signature) gave `unknown` for a `message` private reply; with the fix every private reply gets 1 / 5 / 15 minutes then `tries_used_up`, a direct DM `unknown` — "tries a private reply (her opening DM) later 3 times …" (Verification 1–2) |
| AC-3 — a hello keeps today's bookkeeping in every channel; a plain direct `message` never moves the time | `intake-files/BRIEF.md` (item 3) | pass | the result-save unit case: a `message` direct DM and a failed private reply never call the port; a hello sent direct still does; the existing hello cases green (Verification 2–3) |
| AC-4 — nearby instagram-sending and instagram-outgoing-message tests green; lint and typecheck pass | `intake-files/BRIEF.md` (item 4) | pass | instagram-sending + outgoing-message unit 52 files 460 / 460; instagram-sending integration 4 files 29 / 29; `pnpm lint`, `pnpm typecheck` clean (Verification 3–5) |
