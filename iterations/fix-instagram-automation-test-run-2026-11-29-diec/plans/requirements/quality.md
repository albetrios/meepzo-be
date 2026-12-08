# Quality requirements — fix-instagram-automation-test-run-2026-11-29-diec

Cross-cutting rules (routes-final K1–K4).

| Requirement | Kind | Rule | Route review |
| --- | --- | --- | --- |
| `quality.flag-off` | NEW | no bug fix depends on a default-off flag; each of the 7 hardening flags has a flag-off test of its user-visible path; every fix here is tested flag-off and flag-on | K1, K2 · D2, D8 |
| `quality.reuse` | — | the existing helpers are reused; a new one only where none fits | K3 |
| `quality.no-double-count` | NEW | a late proof, a duplicate ticket or a read racing a fold never counts twice | § 1.10, § 5.10 |
| `quality.real-account-retest` | NEW | the test run's cases are re-run on the real account at production defaults and at `.env.example` | K4 |
| `quality.copy-invalid-email` | CHANGED | the wrong-email copy names no button (en, then es) | § 1 SN6 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.flag-off` | tests ran with every flag on | flag-off tests too | D8 |
| `quality.copy-invalid-email` | names a button that is gone | asks her to type it | T3 |
