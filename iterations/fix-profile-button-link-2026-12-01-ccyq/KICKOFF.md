# KICKOFF — fix-profile-button-link-2026-12-01-ccyq

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | fix-profile-button-link-2026-12-01-ccyq |
| Process | lite (one plan step, one go) |
| Baseline | none |
| Intake | brief · 1 received (BRIEF.md) · from scratch · placed 2026-12-01 · Intake hash `deda34af66cd` · Schema-routes — |
| Branch | feat/instagram-automation (local only — F-D4) |
| Date | 2026-12-01 |

## 2. Goal and scope

**Goal:** every follow ask's profile button opens `https://www.instagram.com/<username>` of the
professional account that sends it, for every recipient, account and automation, and a follow ask
never goes out with a link that is not that profile.

**Today:** the button is `https://www.instagram.com/` + the channel account's display name, which
is stored as `@<username>` — so every button links to `instagram.com/@<username>`, an account
connected without a known username links to `instagram.com/@<numeric id>`, and a missing account
links to the Instagram home page. Cases C1–C5 with their evidence: [plans/decisions.md](plans/decisions.md).

**In scope:** the follow ask from an automation and from the compose path shared with broadcasts;
the one profile-link helper; the new skip reason (F-D2); the tests that keep the bug from coming back.

**Out of scope:** the editor screens and button copy; the display name itself (F-D9); fresher
usernames than the daily refresh (F-D3); the `ig.me` chat link and other message types (checked —
not this bug); pushing, committing or a PR (F-D4).

**No change to:** routes, responses, background work, env flags, tables — one allowed value added
to an existing column check (F-D2), so `plans/db-changes.md` holds that one change and there is no
`route-changes.md` or `worker-changes.md`.

## 3. Locked decisions

- F-D1 the stored username of the sending account, never the display name — RED
- F-D2 no valid username → skip with a new reason (one check-value migration) — RED
- F-D3 the stored username, refreshed daily and at reconnect — RED
- F-D4 nothing in git: no add, commit or push — RED
- F-D5 lite · F-D6 current branch — RED

All in [plans/decisions.md](plans/decisions.md), with the Meta doc pages (M1–M6).

## 4. Features and order

One feature: the follow ask's profile button. R1 (the helper and its guard) first; R2 feeds it the
right value and adds the skip; R3 locks it in with the contract test; R4 closes.

## 5. ROUTE

| Row | What | Kind | Depends on | Build with | Proves | Status |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | One helper builds an Instagram profile address from a username: it accepts only a valid handle (F-D8) and returns no address otherwise; its input is named and typed as an Instagram username, so a display name cannot be passed by mistake. The follow ask builds its first button only through it. Test first: unit tests for C1 (`@handle`), C2 (a numeric id is valid as characters — see R2), C3 (empty / null), C4 (a space, `/`, `?`, emoji, 31 characters) | util + unit tests | — | `/be-build-requirement` | AC-1, AC-3, AC-7, AC-8 | done |
| R2 | The compose service passes the **sending account's** Instagram `username` (the Instagram extension of the message's own channel account, read in the same read unit) for both the automation and broadcast paths, never `display_name`. No valid address → the follow ask is skipped with the new reason (F-D2): the reason value, its check migration, and the run path a skipped follow ask takes today (F-D10). Test first: a database test that seeds a channel account whose display name differs from its username and fails today | service + repository read + migration | R1 | `/be-build-requirement` (+ `be-db-migration-maintainer` for the check value) | AC-2, AC-3, AC-4, AC-5 | done |
| R3 | The Meta contract test sends a follow ask's button template (text + one `web_url` + one `postback`) and checks the payload against Meta's documented shape (M1) | contract test | R1 | `be-contract-test-maintainer` | AC-6 | done |
| R5 | Simplify to the brief of 2026-12-02 (F-D11–F-D13). **Remove:** `instagram-account-profile-link.util.ts` and its unit test; `INSTAGRAM_USERNAME_PATTERN` / `_MAX_LENGTH` (`user.constants.ts` and the three seed fakers back to their HEAD values); `no_profile_link` in `INSTAGRAM_MESSAGE_REASONS` and `migrations/20261201120000_…no_profile_link_reason.sql`; the skip in the compose util; the F-D10 run-path test in `automation-run.service.db.unit.test.ts`; the overview and `src-structure-tree.txt` lines about them. **Keep:** the compose service reads the sending account's `username` (`findByChannelAccountIds`) for the automation and broadcast paths and passes it as a plain `string \| null` `accountUsername`; the compose util builds `https://www.instagram.com/${accountUsername ?? ''}` (F-D12); the follow-ask database test trimmed to the `@` case, the rename and several accounts; the Meta contract test with a plain username. Display name untouched (F-D9); the numeric-id connect fallback left and recorded (F-D13) | service + util + revert + tests | R1–R3 | `/be-build-requirement` (+ `be-db-migration-maintainer` for removing the migration) | AC-11–AC-18 | done |
| R4 | Close: TSDoc on the changed exports, the instagram-sending overview / FLOWS line if they name the link, `AS-BUILT.md`, the gates, `plans/acceptance.md`, the test report; status `done`, then `frozen` — no commit or push (F-D4) | docs + verify | R1–R3, R5 | the Close gates | AC-9, AC-18 | done |

## 6. Requirements index

- `integrations.profile-button-sending-account` — R1, R2
- `quality.no-broken-profile-link` — R1, R2
- `quality.profile-link-one-helper` — R1
- `integrations.button-template-contract` — R3

## 7. Open AMBER items

F-D7 (no trailing slash), F-D8 (the handle rule), F-D10 (the run path of a skipped follow ask) —
see [plans/decisions.md](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline none. Related frozen work: `feat-instagram-dm-sending-2026-11-23-oxak` (the compose
engine and the follow ask), `fix-meta-unified-login-2026-11-26-ceuy` (the profile refresh that
writes the display name). This fix leaves both as they are, except where the follow ask reads its
username.

## 9. Definition of done

Every ROUTE row `done`; [plans/acceptance.md](plans/acceptance.md) filled (AC-10, the live check on
the real account, may stay `open` with the user's OK); `AS-BUILT.md` with its summary; the Close
gates green; `plans/test-report.md` and its log row; `pnpm iteration:status … done`, then `frozen`.
Nothing staged, committed or pushed (F-D4).

## 10. Verification

`pnpm validate`, the tests the change can reach (the compose util unit tests, the send-compose
database tests, the Meta contract test, the outgoing-message schema / migration checks),
`pnpm test:rls-role:changed`, `pnpm tsdoc:check`, `pnpm routes:catalog:check` (no change expected).
A migration is touched, so the Close follows be-kickoff-iteration › How tests are chosen for
`migrations/` (escalates to the full suite once if that path is on the escalation list). Acceptance:
the BRIEF's criteria as AC-1…AC-10; the existing follow-ask end-to-end tests still pass.

## 11. Revision — the brief of 2026-12-02

The brief was replaced on 2026-12-02 (`implementing → planning`, Intake hash `109aaaa79766`): the same bug, a simpler fix. Recorded add-only — the rows above stay as built; R5 removes what F-D11 drops, and R4 (Close) runs again after it. F-D11 replaces F-D2, F-D7, F-D8 and F-D10; F-D12 (null username → as on HEAD) and F-D13 (the numeric-id connect fallback stays, a follow-up) are the user's answers of 2026-12-02. After R5 there is no database change, so `plans/db-changes.md` reads "no database change". AC-3 and AC-8 are superseded by F-D11; the new brief's criteria are AC-11–AC-18 in [plans/acceptance.md](plans/acceptance.md).
