# Acceptance — fix-late-proof-public-reply-2026-12-06-voby

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — a comment run with public reply and hide on, its hello `unknown` (waiting `any`), then proved `sent`: one public reply and one hide saved, the comment log `public_reply_status` and `hide_status` `waiting`. Red today, green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | "AC-1" case in `automation-run.service.db.unit.test.ts`: red on the old code (`expected { publicReplies: +0, hides: +0 } to deeply equal { publicReplies: 1, hides: 1 }`), green with the fix ([AS-BUILT](../AS-BUILT.md) › Verification 1, 2) |
| AC-2 — the same run, its hello `sent` at once: the reply and hide as today (unchanged) | `intake-files/BRIEF.md` (item 2) | pass | "AC-2" case green before and after (Verification 1, 2) |
| AC-3 — the hello `unknown`, then a late `failed`: no reply, no hide, the run still waits for `any` | `intake-files/BRIEF.md` (item 3) | pass | "AC-3" case green before and after — the late `failed` is still dropped (Verification 1, 2) |
| AC-4 — the hello `unknown`, proved `sent`, then a second `sent` for it: still one reply and one hide | `intake-files/BRIEF.md` (item 4) | pass | "AC-4" case red on the old code (no reply at all), green with the fix — one reply, one hide after two proofs (Verification 1, 2) |
| AC-5 — a hello `sent` at once, message 1 `unknown` then proved `sent`: no second reply or hide | `intake-files/BRIEF.md` (item 5) | pass | "AC-5" case green before and after — message 1's late proof completes the run, still one reply and one hide (Verification 1, 2) |
| AC-6 — lint, typecheck, the one-options-object rule and the automation-run / instagram-sending / outgoing-message unit and unit-db suites pass | `intake-files/BRIEF.md` (item 6) | pass | lint, typecheck, `tsdoc:check` clean; object-params 2 / 2; global + unit 240 / 240; unit-db 389 / 390 — the 1 failure the known same-millisecond lane-stop flake, 8 / 8 when re-run alone (Verification 3–5) |
