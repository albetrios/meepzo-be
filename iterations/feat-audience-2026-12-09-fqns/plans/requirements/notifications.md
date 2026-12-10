# Notifications — feat-audience-2026-12-09-fqns

n/a — no notification is added (AU-D18): nobody is told when a contact export is ready, because
telling them would touch the other developer's notification code; the Audience screen polls the export's
status instead ([`operations.contact-export`](operations.md)). The broadcast notices that exist today are
unchanged — a broadcast cancelled with the new reason `audience_invalid` shows its reason on the broadcast
as every cancel reason does.

The decision is recorded as `notifications.contact-export` — decided none: no work item and no ROUTE row
reach it.

## Before → after

none — nothing here changes who is told what.
