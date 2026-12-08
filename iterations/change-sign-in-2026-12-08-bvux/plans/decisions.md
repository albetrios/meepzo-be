# Decisions — change-sign-in-2026-12-08-bvux

Add-only: a changed mind is a new row that supersedes an old one. Kind `RED` = answered by the user;
`AMBER` = a safe default, still open; `SCOPE` = a scope decision during implementation. The owner
answered every question on 2026-12-08 as clickable choices, each one the recommended option. The
`[D-…]` tags in `intake-files/BRIEF.md` point at the Ids below.

| Id | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| D-A1 | Summary, type, topic, Baseline | as proposed · change the Summary | `change` / `sign-in`, Baseline `none`, the Summary in `README.md` | 2026-12-08 | owner | RED |
| D-A2 | Repositories | backend only · backend and frontend (`--both`) | Backend only; the frontend builds from `plans/frontend-route-map.md` written at Close | 2026-12-08 | owner | RED |
| D-A3 | Branch | `change/sign-in` from `main` · stay on the session branch | `change/sign-in`, cut from `origin/main` 5a3cd47; the plan's `feat/instagram-automation` reference is dropped (work starts from `main`) | 2026-12-08 | owner | RED |
| D-A4 | Intake mode | `brief` · full · overlay | `brief` — `BRIEF.md` written from plan v5 Developer B § 6 (B2) and the code read | 2026-12-08 | owner | RED |
| D-A5 | Push policy | push once after the freeze · push after each green row | Commit locally after every green ROUTE row; push once after the freeze, and only when the owner says | 2026-12-08 | owner | RED |
| D-A6 | Planning stops | one stop at the end · stop after each route-review sub-domain | Planning Steps 0–7 run with one stop at `ready-for-approval`; the owner's approval confirms every sub-domain of `routes-final.md` | 2026-12-08 | owner | RED |
| D-B1 | Passkey re-sign-in for people with 2FA too? | everyone · only people without 2FA | Everyone with a passkey, 2FA or not | 2026-12-08 | owner | RED |
| D-B2 | How strong is a passkey re-sign-in? | strong with the 72-hour rule · always weak · always strong | Strong, except a passkey not settled yet (added during a re-sign-in that is not settled 2FA: for 72 hours, and always on the session that added it) → weak | 2026-12-08 | owner | RED |
| D-B3 | API key create / rotate re-sign-in level | strong · normal | Strong | 2026-12-08 | owner | RED |
| D-B4 | Change email: who confirms | code to new + notice to old · also a link from the old · new only, no notice | Strong re-sign-in → 6-digit code to the new address → security notice to the old address | 2026-12-08 | owner | RED |
| D-B5 | New address already has an account | same answer, no reveal · a conflict `email_taken` | Same answer either way; that address gets an "already has an account" email instead of a code | 2026-12-08 | owner | RED |
| D-B6 | End other sessions and trusted devices after the change? | yes, keep this one · no | Yes; the current session stays | 2026-12-08 | owner | RED |
| D-B7 | New recovery codes: protection | strong re-sign-in + email · normal, no email | Strong re-sign-in and a "recovery codes changed" security email | 2026-12-08 | owner | RED |
| D-B8 | When the password columns go | follow-up after this is live · in this iteration | Follow-up: this iteration removes every reader and writer; the columns, and what belongs to them are dropped in a later change once this is live (rolling-deploy safety) | 2026-12-08 | owner | RED |
| D-B9 | Remove `argon2` now? | now · later, separately | Now, with its line in the CI worker-image check | 2026-12-08 | owner | RED |
| D-B10 | Default scopes when none are sent | all the creator can grant · minus admin codes · read-only only | Everything the creator may grant at that moment; the create answer returns `scopes` | 2026-12-08 | owner | RED |
| D-C1 | Trusted-device list contents | — | Browser, device, dates, `is_current`; live devices only, newest first; no IP or place | 2026-12-08 | owner | RED |
| D-C2 | Revoking one trusted device | — | Strong re-sign-in; revoking the current device is allowed and clears its cookie | 2026-12-08 | owner | RED |
| D-C3 | Revoke-all-trusted-devices route | — | None — "sign out everywhere else" already does it | 2026-12-08 | owner | RED |
| D-C4 | Passkey re-sign-in route shape | — | Two steps (ask for a challenge, answer it) beside the other passkey routes, the person's own passkeys only; the answer says the re-sign-in succeeded and with which factor | 2026-12-08 | owner | RED |
| D-C5 | Does a passkey re-sign-in count as 2FA? | — | No — it does not mark the session 2FA-verified and does not satisfy an organization's "2FA required" rule | 2026-12-08 | owner | RED |
| D-C6 | API-key callers on create / rotate | — | Still refused, as today | 2026-12-08 | owner | RED |
| D-C7 | Email-change code and admin addresses | — | 6-digit code, 15 minutes, 5 tries, 60-second resend wait; a move to or from a global-admin address is refused | 2026-12-08 | owner | RED |
| D-C8 | Unverified placeholder account on the new address | — | Blocks the change (treated like a taken address — it may be a pending invite) | 2026-12-08 | owner | RED |
| D-C9 | Passkey names | — | Optional at add; default from the browser text ("Chrome on Mac", else "Passkey"); 1–100 characters; duplicates allowed; renaming needs no re-sign-in; list newest first; existing passkeys get a default | 2026-12-08 | owner | RED |
| D-C10 | Recovery codes without an authenticator app; a "codes left" count | — | A conflict without an authenticator app; no count | 2026-12-08 | owner | RED |
| D-C11 | Old password data | — | Keep the `PASSWORD` auth-method type value for the old revoked rows; old reset tokens are left to the retention job | 2026-12-08 | owner | RED |
| D-C12 | Empty or missing scopes | — | Only a missing `scopes` gets the default; an empty list stays refused; at most 50 | 2026-12-08 | owner | RED |
| D-C13 | Audit and translations | — | Every new action audited; every new message in English and Spanish | 2026-12-08 | owner | RED |
| D-C14 | Planning inputs | — | Plan v5 Developer B and the code read; the common file and v18 were not attached and are not needed for B2 | 2026-12-08 | owner | RED |
| D-F1 | Finding: an authenticator app added during a **weak** (`provisional_mfa`) re-sign-in is settled at once — today only an email-code window marks a new factor "not settled" (code read; `routes-final.md` § 4) | generalize the rule to every factor added under a window that is not settled 2FA · leave the authenticator rule as it is | Generalize (recommended): any second factor — authenticator app or passkey — added during an `email_code`, `provisional_mfa` or `provisional_passkey` window is not settled for 72 hours, and always on the session that added it. Needed anyway for passkeys (D-B2); without it a mailbox-only attacker could chain a weak passkey window into a settled authenticator app. When no window can be read at all, the new factor is not settled either (fail closed; today it is settled) | 2026-12-08 | owner (proposed by Claude, confirmed at approval) | RED |
| D-F2 | Finding: the email-change routes cannot sit under the person's account routes — this browser's trusted-device mark only reaches the sign-in routes (code read; `routes-final.md` § 5, EM1), so a confirm there would also end this browser's trusted device, against D-B6 | move the three email-change routes beside the other sign-in and re-sign-in routes · keep them beside the person's account routes and accept that this browser's trusted device ends too | Move them (recommended): D-B6 holds exactly; the rate limit and plan gate become the sign-in routes' ones | 2026-12-08 | owner (proposed by Claude, confirmed at approval) | RED |
| D-F3 | Finding: refusing a move **to** a global-admin address out loud would let anyone with an account test addresses against the admin list | refuse a move from an admin address out loud, and a move to one silently (handled like a taken address) · refuse both out loud | Refuse to silently (recommended): the move still never happens and the answer never reveals the admin list (D-B5, K6); a move from an admin address is refused out loud, as D-C7 says (`routes-final.md` § 5, EM4) | 2026-12-08 | owner (proposed by Claude, confirmed at approval) | RED |
| D-R1 | Route review § 1: Password code removal | confirm rev 1 · change it | Confirmed — `routes-final.md` § 1 final (rev 1) | 2026-12-08 | owner | RED |
| D-R2 | Route review § 2: Passkeys | confirm rev 1 · change it | Confirmed — `routes-final.md` § 2 final (rev 1) | 2026-12-08 | owner | RED |
| D-R3 | Route review § 3: Trusted devices | confirm rev 1 · change it | Confirmed — `routes-final.md` § 3 final (rev 1) | 2026-12-08 | owner | RED |
| D-R4 | Route review § 4: Two-factor recovery codes | confirm rev 1 · change it | Confirmed — `routes-final.md` § 4 final (rev 1) | 2026-12-08 | owner | RED |
| D-R5 | Route review § 5: Email change | confirm rev 1 · change it | Confirmed — `routes-final.md` § 5 final (rev 1) | 2026-12-08 | owner | RED |
| D-R6 | Route review § 6: Organization API keys | confirm rev 1 · change it | Confirmed — `routes-final.md` § 6 final (rev 1) | 2026-12-08 | owner | RED |
| D-AP | Plan approval | approve · change first | Approved: `KICKOFF.md` and `plans/` frozen; Status `approved`; the build starts on the owner's kickoff | 2026-12-08 | owner | RED |
