# Operations — feat-never-silent-2026-12-02-cvwd

- `operations.comment-trace` — NEW: why one comment did or did not get a DM, step by step (route 1).
- `operations.contact-trace` — NEW: her recent comments' and messages' traces, at most 20 (route 2).
- `operations.automation-test` — NEW: would this automation start for this text or stored comment — no write, no send (route 3).
- `operations.support-diagnostics` — NEW: one bundle for support without personal data (route 4).
- `operations.routing-visible` — CHANGED: account health, the outcome lookups and the problems list show the routing state, reason and kind (routes 5–7).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.routing-visible` | a 2534037 refusal looks like a person error; account health says nothing | its own reason in the lookups; a routing part in account health; a problem kind | RG1, RG4 |
