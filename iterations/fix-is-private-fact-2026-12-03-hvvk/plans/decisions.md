# Decisions — fix-is-private-fact-2026-12-03-hvvk

Add-only. Kind: `RED` (answered by the user), `AMBER` (safe default, still open), `SCOPE`.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| H-D1 | Is there another source for `is_private`, and what to do | A treat `false` as a fact (docs) · B detect a switch to a personal account (health problem, after an owner test) · C scrape instagram.com | **A now, B deferred with its owner test**; C refused (Meta Platform Terms, fragile) | 2026-12-03 | user | RED |
| H-D2 | Type, process and repositories | as the last iterations | **fix, lite, backend only** | 2026-12-03 | user | RED |
| H-D3 | Branch, push and tests | as the last iterations | **same branch, commit after each green row, one push after the freeze, only the tests the change reaches** | 2026-12-03 | user | RED |
