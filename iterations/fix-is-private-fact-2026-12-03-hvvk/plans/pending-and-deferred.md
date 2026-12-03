# Pending and deferred — fix-is-private-fact

What this iteration does not build ([H-D1](decisions.md)), with what closes it. The wider backlog stays in
[fix-loose-ends' list](../../fix-loose-ends-2026-12-03-acof/plans/pending-and-deferred.md).

## 1. Owner test (needs the live Meta app — only the owner can run it)

| # | What to do | What it unlocks |
| --- | --- | --- |
| PT-1 | On a connected test account: switch it from professional to a personal account (and then private), then note what our app sees — the profile read's error (code / subcode), the token check's answer, whether webhooks stop; switch it back and reconnect | B: the exact error to map; whether Meta sends anything when the account stops being professional |

## 2. Deferred

| # | What | Why deferred | Revisit when |
| --- | --- | --- | --- |
| B | A health problem "no longer a professional account" on the Instagram account (from the error PT-1 shows), replacing the editor's `account_private` warning, which reads `is_private` and never fires | the error Meta returns after the switch is unknown — mapping a guessed code could hide real login problems | PT-1 is run |
| Help-page check | The professional-account-cannot-be-private rule rests on third-party guides; Instagram's own help page was not reachable on 2026-12-03 | unverified by Meta | the next Meta docs pass |
