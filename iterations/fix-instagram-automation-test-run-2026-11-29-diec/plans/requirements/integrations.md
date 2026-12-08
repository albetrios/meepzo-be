# Integrations requirements — fix-instagram-automation-test-run-2026-11-29-diec

Meta's Instagram Graph API is the only outside system touched.

| Requirement | Kind | Rule | Route review |
| --- | --- | --- | --- |
| `integrations.subscribed-apps-shape` | CHANGED | the subscription answer is read by `app_id` (Meta's shape), `id` as a fallback | § 4 IA4 |
| `integrations.mention-readers` | CHANGED | a mention reader answers nothing when Meta's field is absent | § 4 IA5 |
| `integrations.meta-fixtures` | NEW | every Meta reader the code relies on has a contract fixture copied from Meta's documentation (page and date); an undocumented field is marked unverified | § 4 IA6 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.subscribed-apps-shape` | `entry.id` | `entry.app_id` | T4 |
| `integrations.mention-readers` | an all-null object | nothing | N5 |
