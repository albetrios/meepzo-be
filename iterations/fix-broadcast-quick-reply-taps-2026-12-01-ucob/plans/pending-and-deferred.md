# Pending and deferred — fix-broadcast-quick-reply-taps-2026-12-01-ucob

| Item | Kind | Owner | Next step |
| --- | --- | --- | --- |
| AC-6 — webhook replay through the stack: `taps 1, replies 0` per quick-reply tap ([Q-D11](decisions.md); the real-account re-test is dropped under process v4) | automated re-test (bug-fix process step 8) | Claude, tests picked by the user | **done 2026-12-02** — passed; see fix-broadcast-quick-reply-replay-2026-12-02-mpds |
| A broadcast quick-reply payload inside a referral's message counts as a reply | deferred ([Q-D9](decisions.md)) | — | revisit only if Meta ever sends one |
| Chaos (8 files) and smoke (9 files) not run on this tree | skipped by the user ([AS-BUILT › Test selection](../AS-BUILT.md)) | — | they run in PR CI |
| The turn-end hook (`agent-os/hooks/be-turn-end-tests.mjs`) reported an empty failure while another test run held the machine | agent-os follow-up | — | look at it in a tooling iteration |
| Deploy steps | none — no migration, env var, route or worker change | — | — |
| meepzo-fe sibling work | none — backend only; the broadcast numbers the screens read become right | — | — |
