# Feature 1 — month-limit copy (U1)

Status: ready
Kind: screen
Depends on: none

## Stories

- As a team member whose organization used up its monthly messages, I want the refusal to tell me the day sending
  resumes so that I know whether to upgrade or wait.
- As an organization on billing-period counting, I want that day to be my billing period's end so that the message is
  not wrong by weeks.

## Rules

- The day is the refusal's own reset date — the calendar month's next 1st, or the billing period's end with
  billing-period counting on; the copy never works a date out (`operations.month-limit-reset-date`).
- The broadcast send's refusal and the go-live refusal's month-limit problem both name it; the go-live refusal also
  carries it as a field (`operations.month-limit-reset-date`).
- Both messages are translation keys, English then Spanish (`quality.i18n-messages`).
- The refusals' other fields stay as built; the change only adds (`quality.additive-api`).

## Acceptance criteria

- AC-1.1 — With billing-period counting on, the broadcast send's month-limit refusal and its message show the billing
  period's end date; with it off, the calendar month's next 1st — intake-files/BRIEF.md:62
- AC-1.2 — Go-live at the limit lists the month-limit problem whose message names the same date, and the refusal carries
  the date as a field — intake-files/BRIEF.md:62
- AC-1.3 — The Spanish copy of both messages renders the date — intake-files/BRIEF.md:48

## Work items

- `operations.month-limit-reset-date`, `quality.i18n-messages`, `quality.additive-api`
