# Pending and deferred — fix-broadcast-quick-reply-taps-2026-12-01-ucob

| Item | Kind | Owner | Next step |
| --- | --- | --- | --- |
| AC-6 — re-test Test 13 on the real account (Pass A off, Pass A on, Pass B): `taps 1, replies 0` per quick-reply tap | re-test (bug-fix process step 8) | team / owner | after the push and deploy; a failure goes back to step 2 with the new proof |
| A broadcast quick-reply payload inside a referral's message counts as a reply | deferred ([Q-D9](decisions.md)) | — | revisit only if Meta ever sends one |
| Chaos (8 files) and smoke (9 files) not run on this tree | skipped by the user ([AS-BUILT › Test selection](../AS-BUILT.md)) | — | they run in PR CI |
| The turn-end hook (`agent-os/hooks/be-turn-end-tests.mjs`) reported an empty failure while another test run held the machine | agent-os follow-up | — | look at it in a tooling iteration |
| Deploy steps | none — no migration, env var, route or worker change | — | — |
| meepzo-fe sibling work | none — backend only; the broadcast numbers the screens read become right | — | — |
