`src/domains/app/sub-domains/automation-outcome/`

# Automation outcomes

Parent: [App](../../app.overview.md) · related: [Automation](../automation/automation.overview.md)

## Purpose

Every automation outcome, by reason, per account and day (feat-automation-health routes-final § 1, AO1–AO8):
`app.automation_outcome_day_counts` — a run started (`triggered`) or not (`ignored`), its message `sent`, `unknown`,
`skipped`, `failed` or `expired`, and she answered after the automation's DM (`replied`) — the health funnel's numbers,
kept 13 months. Plus the "why did — or didn't — she get it?" lookup for one contact (route 1) or one comment (route 2).
A sibling of `automation/`, not nested in it: it reads the Instagram reason lists and messages, and
`automation/` stays channel-neutral (AUC13). No controller of its own: the contact and the instagram-comment routes serve the two routes and call its service.
ROUTE row R1 built it.

## Layout

- `automation-outcome.constants.ts` — the eight outcomes, the reasons each takes (from the run-ignored reasons, the
  message reasons and the send result groups), the 8 slots, the lookup's cap of 100, the entry sources
- `automation-outcome.schema.ts` — the table, split by month of `day_date`, kept 13 months; one row per account ×
  automation × day × outcome × reason × slot (the primary key); the reason CHECK built from the constants
- `automation-outcome.repository.ts` — the add (`addToToday`), the funnel's sums (`sumByAutomation`), the lookup's
  merged read (`listLookupRows`) and the one-time fill's rebuild (`rebuildAccountDays`)
- `automation-outcome.service.ts` — `addAutomationOutcomeCounts` (the seam's outcome half) and the lookup
- `automation-trace.service.ts` / `.util.ts` / `.types.ts` — the trace (feat-never-silent routes 1–2, TR1–TR6): "why did — or
  didn't — this comment get a DM", step by step (received → matched → allowed → started → public reply → opening DM →
  replied), each passed, stopped, not reached or unknown with a reason and a fix code; one contact's recent traces (no
  comment text). Built only from stored rows (`listTraceLogs`, `listTraceMessages` in the repository); never writes,
  never calls Meta. Routes in `contact/` and `instagram-account/instagram-comment/`
- `automation-outcome.serializer.ts` / `.types.ts` — the Automation outcomes object (§ 1.6)
- `__tests__/unit/` — the table's database suite and the reason-CHECK policy
- `__tests__/integration/` — routes 1–2 over HTTP

## Key invariants

- **One seam (AO3, K1):** the outcomes ride `AnalyticsDayCountAdd.outcomes` through the analytics day-count port, in
  the commit that records the event — the run engine (a start, an ignored start), the result save
  (`recordSettledMessage`: every settled automation message) and the conversation intake (her message right after an
  automation's DM). A rolled-back commit counts nothing.
- **Only automation events count (AO4):** an add without an automation adds no outcome; a broadcast's or a team
  reply's message adds nothing here.
- **A reason its outcome does not take is never counted** — it is logged and left out, so a count never rolls a send
  back; the migration's CHECK takes exactly `AUTOMATION_OUTCOME_REASONS` (a policy test pins it).
- **The lookup reads what is kept (AO6):** runs and comment logs about 90 days, messages about 30, webhook events 8 —
  the answer's `windows` says so; newest first, at most 100 entries with `is_truncated`; a failed message carries
  Meta's error and the failed-messages summary's verdict as its retry hint (AO7). It changes nothing (K3).
- **The fill (AO8)** rebuilds an account's month in the analytics fill's unit; a rerun writes the same rows. Its
  sources are kept 30–90 days, so it is the deploy's one-time step.
- **Keys:** the account and the automation CASCADE — the deleted-automation purge removes its counts with it.
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only (K4).
