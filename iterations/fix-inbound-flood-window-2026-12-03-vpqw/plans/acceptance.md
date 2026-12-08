# Acceptance — fix-inbound-flood-window-2026-12-03-vpqw

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — flag off: 26 of her DMs saved one after another before intake — 1–20 `processed`, 21–26 `flood`. Red today, green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | "flag off (the local default): 26 DMs saved one after another — 1–20 processed, 21–26 flood": red on the old code (events 1–20 all `skipped` · `flood`), green with the fix ([AS-BUILT](../AS-BUILT.md) › Verification 1–2) |
| AC-2 — flag on: 26 DMs saved in one instant (one delivery) — the same split. Red today, green with the fix | `intake-files/BRIEF.md` (item 2) | pass | "flag on: 26 DMs of one delivery saved in the same instant …": red on the old code (all `flood` — the `+ 1 ms` end alone), green with the fix; the repository case counts 1 up to the first event's id (Verification 1–3) |
| AC-3 — the existing flood case (AC-16.17) and WH1's late event stay green | `intake-files/BRIEF.md` (item 3) | pass | "more than 20 of her message events in a minute: the next is skipped `flood` … (AC-16.17)" and "WH1: a late event is not a flood …" green in the full runs (Verification 2–3) |
| AC-4 — the nearby instagram-webhook tests green; lint and typecheck pass | `intake-files/BRIEF.md` (item 4) | pass | instagram-webhook unit 30 files 468 passed / 2 skipped (skips already in the suite); integration 3 files 83 / 83; `pnpm lint`, `pnpm typecheck` clean (Verification 3–5) |
