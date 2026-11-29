# Rollback deploy (previous image)

One-click rollback of a bad release: redeploy the `:previous` GHCR images — the
release that was live **before** the current one — without building anything.
Incident time drops from "hotfix + full CI" (~30 min) to a dispatch + approval
(~3 min).

Every successful production deploy rotates two tags
([`tooling/ci/rotate-live-image-tags.sh`](../../../tooling/ci/rotate-live-image-tags.sh)):
`:previous` ← the image that was live until then (the old `:current`), `:current` ←
the image just deployed. Redeploying the live image leaves `:previous` alone.

## When to use

- The current production release misbehaves (errors, latency, broken flow) and
  the previous version was healthy.
- You need traffic off the bad version **now**, before a code-level fix or
  revert can ride the normal pipeline.

## How

1. Actions → **Rollback deploy (previous image)** → *Run workflow* →
   `target: production` → Run.
2. Approve the `production` environment gate when prompted (same required
   reviewer as a deploy).
3. The run reuses the full deploy pipeline (`reusable-railway-deploy.yml` with
   `image_override`): env validation → migrations and seed from `main`'s tip
   (already applied, so normally a no-op — but a migration merged after the bad
   release runs here) → Railway API + worker → `/readyz` + API-surface probes.

## What it does and does not roll back

| | Rolled back? |
| --- | --- |
| Application code (API + worker images) | ✅ yes — `:previous` GHCR tags |
| Database schema / migrations | ❌ no — migrations are forward-only |
| GitHub Environment config / secrets | ❌ no |
| The git branch / release tag | ❌ no — `main` and the tag are untouched |

Migrations lint enforces additive/compatible changes, which is what makes image
rollback safe in the common case. If the bad release shipped a **destructive**
migration, rollback alone is not sufficient — treat it as a restore scenario
and follow the [Postgres restore steps](../../process/dr-runbook.md#1-postgres-neon--rpo--15-minutes)
in the DR runbook (they include advancing the id sequences after the restore).

## Rolling back across the send fence (sending pauses)

The fenced send (fix-dm-engine-hardening § 6 SN12, D9, flag `SEND_FENCE_ENABLED`) is an
**incompatible settings release**. With the flag on, every deploy's database step
(`pnpm db:seed` → `pnpm ops:sending-state`) writes settings version **2** to `app.sending_states`
as both `settings_version` and `minimum_compatible_settings_version`
(`SEND_FENCE_SETTINGS_VERSION` in
`src/domains/app/sub-domains/instagram-sending/instagram-sending.constants.ts`). A server whose
own version is below the stored minimum takes no sending tickets. Version 1 is every release
before the fence **and** this release with `SEND_FENCE_ENABLED=false`, so an unfenced server never
sends beside a fenced one (its save and its repair would undo the fence).

### What a rollback across it does

- **Rolling the image back** to a release before the fence, or **turning `SEND_FENCE_ENABLED`
  off**: the servers that come up have version 1, below the stored minimum 2. **Sending pauses.**
  Nothing is lost: messages stay `waiting`, the send and task tickets go back a minute at a time,
  and webhooks are still saved. A message whose 24-hour window closes during the pause follows its
  normal rule (the window repair settles it).
- The pause lasts until you either roll forward to a fenced release (flag on), or lower the
  minimum (below). The database step **never lowers it**: each release only raises the versions.
- During Railway's replica swap an old fenced replica keeps sending until it is replaced, so
  fenced and unfenced servers never send at the same time.

### How to detect it

- `/readyz` (API) answers a `sending` part with `may_send: false`, `reason:
  "settings_version_too_old"`, `server_settings_version: "1"`,
  `minimum_compatible_settings_version: "2"`.
- The worker logs `app.sending_state.sending_refused` (same fields) and
  `app.instagram_send.ticket_refused` once a minute per ticket.
- The synthetic DM canary stops passing — `instagram_canary_last_pass_timestamp_seconds` ages
  and pages ([observability › Synthetic DM canary](observability.md#synthetic-dm-canary)) — and
  the send backlog gauges rise.

### Steps — rolling back to a release before the fence

1. Turn the flag off for the target environment: set `SEND_FENCE_ENABLED=false` in
   `.env.production` and push it with `pnpm github:sync production`. Otherwise the rollback's
   database step — it runs from `main`'s tip — writes version 2 again after you lower it.
2. Run **Rollback deploy (previous image)** as above (or redeploy the pre-fence tag) and wait for
   it to finish green: every fenced replica is gone. Sending is paused from here.
3. Lower the minimum with that environment's database logins:
   `pnpm ops:sending-state --minimum 1` (it prints the new minimum).
4. Check: within a minute `/readyz` shows `may_send: true` and the worker logs stop showing
   `settings_version_too_old`; the next canary pass lands.

### Steps — turning the fence off without a code rollback

1. `SEND_FENCE_ENABLED=false` in `.env.production`, `pnpm github:sync production`, and redeploy the
   current tag (`release-deploy.yml -f tag=vCURRENT`) so the services pick it up. Sending pauses
   once the new replicas run.
2. When the deploy is green, `pnpm ops:sending-state --minimum 1`, then check as in step 4 above.

Rolling forward again (the flag back on) needs no manual step: the deploy's database step raises
both versions to 2, and the unfenced replicas stop taking tickets within a minute while Railway
replaces them.

## After rolling back

1. Land the real fix or a `revert:` commit through the normal path (a `fix:` PR to
   `main`, then merge the Release PR). Versions only move forward — the fix ships as
   the **next** patch version, never by re-tagging.
2. Note: the rollback is itself a successful deploy, so it rotates the tags —
   `:previous` now names the version you just rolled back **from**. Do not roll
   back twice expecting to go two versions back: a second rollback returns to
   the bad release.
3. Close the auto-opened `ci-failure` issue if one was created for the incident.

## Preconditions

- `:previous` names the prior release only after two successful deploys under the
  rotation (the first one creates `:current`). Until then it keeps whatever the
  last deploy before the rotation tagged — the release live before that deploy.
- The dispatch runs from `main` (the single trunk); the environment's deployment
  branch policy accepts `main` and `v*` release tags.
