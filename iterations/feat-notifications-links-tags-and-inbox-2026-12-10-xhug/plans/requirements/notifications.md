# Notifications requirements — feat-notifications-links-tags-and-inbox

Iteration `feat-notifications-links-tags-and-inbox-2026-12-10-xhug` · MODE initial · brief · 2026-12-10. Design: [`routes-final.md`](../routes-final.md).

| Id | Status | Requirement | Source | Design |
| --- | --- | --- | --- | --- |
| `notifications.no-in-app-rows` | CHANGED | The nine kinds of the settings grid write no in-app rows; types in no kind keep them | `BRIEF.md:37` | NT1, L-D24 |
| `notifications.email-only-preferences` | CHANGED | Only EMAIL is offered for the nine kinds; others read false with `is_offered: false`; turning them on → 422 | `BRIEF.md:39`, `:94` | NT1–NT3 |
| `notifications.email-defaults` | CHANGED | Email on by default for all nine kinds (stored choices kept) | `BRIEF.md:92` | NT4 |
| `notifications.inbox-email-throttle` | CHANGED | At most one new-message email per conversation per 15-minute slot | `BRIEF.md:92` | NT5 |
| `notifications.email-copy` | CHANGED | Every type of the nine kinds has en + es copy; none for `direct_message_limit`, `billing.trial_ending` | `BRIEF.md:41`, `:96` | NT7 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.no-in-app-rows` | in-app row + email by preference | email only for the nine kinds | L-D15, L-D24 |
| `notifications.email-only-preferences` | EMAIL / IN_APP / WEB_PUSH per kind | EMAIL only offered; `is_offered` | L-D18, L-D28, L-D36 |
| `notifications.email-defaults` | 3 kinds email-off by default | all nine on | L-D16 |
| `notifications.inbox-email-throttle` | one email per DM (when on) | ≤ 1 per conversation per 15-minute slot | L-D16 |
| `notifications.email-copy` | `es` lacks `contactDetailsLeft` | complete en + es | NT7 |
