# Acceptance — change-automation-lifecycle-2026-12-08-qvyl

Brief mode: the criteria are `intake-files/BRIEF.md` › Acceptance criteria. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 Delete then restore → 200; live → paused, draft → draft | BRIEF.md:66 | | |
| AC-2 Restore of a not-deleted, purged or other organization's automation → 404 | BRIEF.md:67 | | |
| AC-3 A taken ref code → a free one + `ref_code_changed` | BRIEF.md:68 | | |
| AC-4 A restored automation cannot skip the go-live checks | BRIEF.md:69 | | |
| AC-5 The 10 s lock → 409 with `retry_after_seconds`; after 10 s OK; no-op → 200 | BRIEF.md:70 | | |
| AC-6 The newest published live automation wins a clash | BRIEF.md:72 | | |
| AC-7 `keyword_shared` by trigger type, "any" clashes | BRIEF.md:73 | | |
| AC-8 Hour limit `0` saves; no per-automation box; 20 s gap kept | BRIEF.md:74 | | |
| AC-9 Tags cleaned, first spelling kept | BRIEF.md:75 | | |
| AC-10 `steps.tags.when` = `sent`, default `sent` | BRIEF.md:76 | | |
| AC-11 Duplicate with `public_reply_texts` | BRIEF.md:77 | | |
| AC-12 DELETE text; the 20 % skip documented | BRIEF.md:78 | | |
| AC-13 Tests, routes catalog, OpenAPI, locales en + es | BRIEF.md:79 | | |
