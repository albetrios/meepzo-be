# Acceptance — change-billing-and-team-2026-12-09-uajd

One row per acceptance criterion of `intake-files/BRIEF.md`. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — A workspace in India sees INR prices (monthly and yearly) in the plan list; any other sees USD (the list carries both; the workspace `currency` picks) | `BRIEF.md` Acceptance 1 · D6 | | |
| AC-2 — Every paid plan has INR and USD prices for both intervals; Free has none; a price without a provider price cannot be bought (refused, as today) | `BRIEF.md` Rules · D1, D2 | | |
| AC-3 — A team workspace created from an Indian address gets `currency` INR; any other (or unknown) gets USD | `BRIEF.md` Rules · D3 | | |
| AC-4 — Subscribing charges the price for the workspace currency and the chosen interval; a paying workspace's currency never changes; existing paying workspaces stay USD | `BRIEF.md` Acceptance 2, 3 · D4, D5 | | |
| AC-5 — Change plan accepts the interval; monthly → yearly takes effect now and is invoiced now | `BRIEF.md` Acceptance 4 · D7 | | |
| AC-6 — Yearly → monthly is scheduled for the end of the paid year and shows in `scheduled_change` with its interval | `BRIEF.md` Acceptance 4 · D7, D10 | | |
| AC-7 — Choosing the current plan and interval again takes back a scheduled change, as today | `BRIEF.md` Acceptance 6 · D8 | | |
| AC-8 — The preview returns the amount due now, the new recurring amount, the currency and when the change takes effect, and changes nothing | `BRIEF.md` Acceptance 5 · D9 | | |
| AC-9 — A member changing their own role list is refused with the reason `own_role_fixed`; changing another member's role still works; the owner may still set their own extra roles | `BRIEF.md` Acceptance 7 · D11 | | |
| AC-10 — The member list shows each member's `user.last_active_at` (or null) | `BRIEF.md` Acceptance 8 · D12 | | |
| AC-11 — A sign-in refresh writes the activity time at most once per 5 minutes | `BRIEF.md` Acceptance 8 · D12 | | |
| AC-12 — The lapsed-plan read-only switch is set for production in the hosted environment (prepared; the owner's action) | `BRIEF.md` Acceptance 9 · D13 | | |
