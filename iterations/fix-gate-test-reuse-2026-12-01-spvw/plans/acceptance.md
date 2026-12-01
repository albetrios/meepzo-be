# Acceptance — fix-gate-test-reuse-2026-12-01-spvw

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — a one-domain migration selects that domain's tests + the database policy tests, not everything; a shared function, a `DO` block, two domains behave as the rules say | `intake-files/BRIEF.md` (item 1) | | |
| AC-2 — `pnpm test:select --run --lane db-bound` runs only db-bound when the selection is everything | `intake-files/BRIEF.md` (item 2) | | |
| AC-3 — a green run writes a stamp; the same tree or a docs / records-only change reuses it; a code change reruns; Close by selection uses it | `intake-files/BRIEF.md` (item 3) | | |
| AC-4 — `pnpm iteration:test-report` writes the six-section report and the log row; `freeze-check` refuses an iteration without them; pipeline-tuning is the log's first row | `intake-files/BRIEF.md` (item 4) | | |
| AC-5 — the flow docs and skills name the selection rules; `pnpm agent-os:check` green | `intake-files/BRIEF.md` (item 5) | | |
| AC-6 — this iteration closes by its own rules, with its own report | `intake-files/BRIEF.md` (item 6) | | |
