# Data — change-billing-and-team-2026-12-09-uajd

Diagrams: [db-changes.md](../db-changes.md).

| Id | Requirement | Kind |
| --- | --- | --- |
| `data.plan-prices` | Each paid plan has one price per currency (INR, USD) × interval (monthly, yearly), each with its own provider price; the yearly amount is the whole year; Free has none | NEW |
| `data.workspace-currency` | A workspace's currency is INR or USD, set when it is created from the country it was created from (India → INR, else USD), and never changes after | CHANGED |
| `data.scheduled-interval` | A scheduled change records the interval it moves to | NEW |
| `data.user-last-active` | A user's last activity time is kept (at most five minutes old while they are active) | CHANGED |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.workspace-currency` | every workspace is INR | INR or USD by the creating country; existing paying workspaces USD | D3–D5 |
| `data.user-last-active` | stored, never written | written on sign-in refresh, throttled | D12 |
