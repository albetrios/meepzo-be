# Access — change-billing-and-team-2026-12-09-uajd

| Id | Requirement | Kind |
| --- | --- | --- |
| `access.own-role-fixed` | A member cannot change their own role list; the owner may still set their own extra roles; another member with the update permission can change it | NEW |
| `access.change-preview` | Only people who may change the plan (`subscription:manage`) see a change preview | NEW |
| `access.member-last-seen` | A member's last activity is visible only to members who can read the member list of the same workspace | NEW |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.own-role-fixed` | a member holding the codes could change their own roles | refused (owner's extra roles excepted) | D11 |
