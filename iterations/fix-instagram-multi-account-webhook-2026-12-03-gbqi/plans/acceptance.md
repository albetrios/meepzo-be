# Acceptance — fix-instagram-multi-account-webhook-2026-12-03-gbqi

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled as the rows are built and at
Close; every test named here ran only because the user picked it (P-D5).

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — one organization with three live accounts (connected oldest → newest): one signed delivery with an entry per account stores events for all three, no `unknown_account` entry; the test fails on today's code and passes after the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | | |
| AC-2 — the webhook account read with the newer account's Instagram id answers that account's state, not `null` | `intake-files/BRIEF.md` (item 2) | | |
| AC-3 — a revoked account's id, an unknown id and another organization's id still answer `null` (unknown account) | `intake-files/BRIEF.md` (item 3) | | |
| AC-4 — step 8 replay through the running stack (API + worker): the entries for the second and third account of one organization are stored and processed; database values recorded | `intake-files/BRIEF.md` (item 4) | | |
| AC-5 — no oldest-first single-account read is left (the read and the two unused methods removed); the gates the user picks are green | `intake-files/BRIEF.md` (What changes, item 2; Rules) | | |
