# Decisions — feat-never-silent-2026-12-02-cvwd

Add-only. Kind: `RED` (answered by the user), `AMBER` (safe default, still open), `SCOPE`.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| N-D1 | Scope | core (rank 1 comment trace + test, rank 2 Conversation Routing guard, catalog v6 F1–F3, the carried-over TSDoc fix) · + rule clarity (rank 11) · + diagnostics in "Get help" (rank 9) | **core + diagnostics (rank 9)**; rule clarity not taken | 2026-12-02 | user | RED |
| N-D2 | Process | feat full, backend only · feat full, both repositories · fix lite | **feat, full process, backend only** — meepzo-fe screens later from the frontend route map | 2026-12-02 | user | RED |
| N-D3 | Branch | stay on `feat/instagram-automation` · new `feat/never-silent` | **stay on `feat/instagram-automation`** | 2026-12-02 | user | RED |
| N-D4 | Push policy | push during the build · commit locally after every green row and push once after the freeze | **commit locally after every green row, push once after the freeze** | 2026-12-02 | user | RED |
| N-D5 | Baseline | none · a named iteration | **none** (from scratch; the brief carries the change) | 2026-12-02 | user | RED |
| N-D6 | Tests | the full suite · only the tests the change can reach | **only the reachable tests** (standing preference, as H-D21 / L-D13) | 2026-12-02 | user | RED |
| N-D7 | A comment no automation matched (RC-b) | record it · re-check against today's automations | **record it** — log "nothing matched" for a comment on an account with a live comment automation, kept like the other comment logs (90 days); the trace shows what really happened | 2026-12-02 | user | RED |
| N-D8 | Where the routing facts live (RC-c, RC-d) | on the account · per conversation | **only what Instagram itself sends, nothing speculative** (the user: "if it's coming in Instagram we will take it"): the 2534037 send refusal (its own reason, counted once, the account problem), Meta's hand-off fields when they arrive in a message, and standby / handover events only if Instagram delivers them to our login type — recorded on the account; no per-conversation marking, nothing for other channels | 2026-12-02 | user | RED |
| N-D9 | Who may run "Test this automation" | automation · read · automation · update | **automation · read** — it never sends and never writes | 2026-12-02 | user | RED |
| N-D10 | Steps 1–3 review | continue · change | **continue to Step 5** | 2026-12-02 | user | RED |
| N-D11 | Route review — sub-domain 1 Automation trace (TR1–TR6) | confirm · change | **confirmed** ("Ok") — final rev 1 | 2026-12-02 | user | RED |
| N-D12 | Route review — sub-domain 2 Automation test (AT1–AT5) | confirm · change | **confirmed** ("Okay") — final rev 1 | 2026-12-02 | user | RED |
| N-D13 | Route review — sub-domain 3 Routing guard (RG1–RG6) | confirm · change | **confirmed** ("Ok") — final rev 1 | 2026-12-02 | user | RED |
| N-D14 | Route review — sub-domain 4 Support diagnostics (SD1–SD4) | confirm · change | **confirmed** ("Ok") — final rev 1 | 2026-12-02 | user | RED |
| N-D15 | Route review — sub-domain 5 Meta fixes: F1's retired account metrics | replace with `profile_links_taps`, `follows_and_unfollows` · drop with no replacement | **drop them, no replacement** ("if retired let's leave it totally") — the snapshot asks for reach, views, accounts engaged, total interactions; sub-domain 5 final rev 2, the rest of it as written | 2026-12-02 | user | RED |
| N-D16 | F3 story metrics | replace with Meta's current names · remove the retired ones, no replacement | **remove them, no replacement** ("that metrics retired call remove it" — the F1 rule for every retired name): the story list keeps `reach`, `replies`; sub-domain 5 final rev 3 | 2026-12-02 | user | RED |
| N-D17 | Plan approval | approve and build all rows in one run · stop after each row · approve only · change | **approved; build R1–R7 in one run** (reachable tests only, commit after each green row, one push after the freeze; a scope change or a conflict with the route review still stops) | 2026-12-02 | user | RED |
| N-D18 | R1 build: two route-review mismatches | public id + drop `found_by` · public id + store `found_by` | **public id + drop `found_by`** — the comment trace, the test body and the diagnostics query take the comment's public id (as route 2); the trace has no `found_by` (nothing stored tells the two apart); sub-domain 1 final rev 2 | 2026-12-02 | user | RED |
