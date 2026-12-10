import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/**
 * Policy: the verified-principal minters (`resolveVerifiedPrincipalScope` /
 * `resolveVerifiedPrincipalScope`) create a principal scope from an
 * id the CALLER has already authenticated or resolved — a port/pre-token
 * authority, not a request token. Every importer is therefore enumerated here:
 * a new import is a new claim of "I verified this identity myself" and must be
 * added to this ledger deliberately, with the verification path understood.
 */
const VERIFIED_MINTER_MODULE = 'PRINCIPAL_SCOPE.VERIFIED';

/** Importers of the shared verified-minter module (ledger — additions are deliberate). */
const ALLOWED_IMPORTERS = [
  // Auth pre-token flows: login/MFA/WebAuthn/session rebinds verify the user id
  // themselves before any token exists.
  'src/domains/auth/auth.service.ts',
  'src/domains/auth/sub-domains/auth-method/auth-method.service.ts',
  'src/domains/auth/sub-domains/auth-mfa/auth-mfa.service.ts',
  'src/domains/auth/sub-domains/auth-session/auth-session.service.ts',
  // Trusted devices (R32, AT17): read and written for a person the first factor, the 2FA step or the
  // signed-in session already proved.
  'src/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.service.ts',
  'src/domains/auth/sub-domains/auth-webauthn/webauthn.service.ts',
  // Admin/system flows resolving actors outside a token scope.
  'src/domains/audit/audit.service.ts',
  // Meta's Instagram deauthorize / data-deletion callbacks (launch IA18–IA20): each organization is
  // named by the SECURITY DEFINER resolver for the app-scoped id in Meta's verified signed request.
  'src/domains/app/sub-domains/channel-connection/channel-connection-meta-callback.service.ts',
  // The global admin's per-organization plan overrides (plan-gating close, P270): the route's
  // requireRole(SUPER_ADMIN) proves the caller; the organization is named in the request (and
  // proved to exist) or resolved by the SECURITY DEFINER resolver from the override's id.
  'src/domains/billing/sub-domains/entitlement/entitlement.service.ts',
  // Stripe-webhook–driven billing mutations (organization resolved from the Stripe event).
  'src/domains/billing/sub-domains/subscription/subscription.service.ts',
  // Instagram webhook ingress (routes-final WH3): the organization resolved from the signed Meta
  // delivery's Instagram account by sub-domain 1's SECURITY DEFINER resolver
  // (`app.resolve_organization_public_id_for_instagram_user`); the events are stored in its scope.
  'src/domains/app/sub-domains/instagram-webhook/instagram-webhook.service.ts',
  // The public tracked-link redirect (feat-notifications-links-tags-and-inbox TL1): the organization
  // resolved from the link's random code by the SECURITY DEFINER resolver
  // (`app.resolve_organization_public_id_for_tracked_link`); the link is read and its click stored in its scope.
  'src/domains/app/sub-domains/tracked-link/tracked-link.service.ts',
  // Billing's accounts port (feat-instagram-dm-sending § 8.10, R24): billing passes the organization
  // it already proved (the caller's signed `org` claim on routes 102, 103, 108) and the channel
  // account service reads that organization's accounts in its scope. Tenancy's chooser counts port
  // (feat-instagram-dm-sending UN1, R34) passes the signed-in caller's own user id.
  'src/domains/app/sub-domains/channel-account/channel-account.service.ts',
  // Notification inbox reads keyed on resolved ids. (The dispatch worker left this ledger: the
  // recipient's public id now travels in its job, so it mints PRINCIPAL_SCOPE.JOB.)
  'src/domains/notify/sub-domains/notification/notification.service.ts',
  // Post-commit dispatch clean-up: deletes a never-dispatched notification under its recipient.
  'src/domains/notify/sub-domains/notification/queues/notification.queue.ts',
  // Webhook fan-out of an organization resource event: the organization is the one the producing
  // service already resolved and wrote under (the event is emitted inside that write).
  'src/domains/notify/sub-domains/webhook/webhook.service.ts',
  // Invite flow: inviter's request acts on the invited user / target organization.
  'src/domains/tenancy/sub-domains/membership/membership-invitation/membership-invitation.service.ts',
  'src/domains/tenancy/sub-domains/membership/membership.service.ts',
  // API-key authentication resolves the organization from the verified key itself.
  'src/domains/tenancy/sub-domains/organization/organization-api-key/organization-api-key.service.ts',
  // Provisioning / pre-token organization bootstrap and active-organization resolution at login.
  'src/domains/tenancy/sub-domains/organization/organization-provisioning.ts',
  'src/domains/tenancy/sub-domains/organization/organization-settings/organization-settings.service.ts',
  'src/domains/tenancy/sub-domains/organization/organization.service.ts',
  'src/domains/tenancy/sub-domains/organization/resolve-active-organization.ts',
  // Permission resolution for an organization the middleware already validated.
  'src/domains/tenancy/sub-domains/permission/authorization.service.ts',
  // Post-verification uploads + user lifecycle flows keyed on resolved ids.
  'src/domains/upload/upload.service.ts',
  'src/domains/user/sub-domains/user-data-export/user-data-export.service.ts',
  'src/domains/user/sub-domains/user-settings/user-settings.service.ts',
  'src/domains/user/user.service.ts',
  // The namespace's own definition module.
  'src/infrastructure/database/contexts/database-context.ts',
] as const;

function productionImportersOf(moduleFragment: string): string[] {
  let output = '';
  try {
    output = execFileSync('grep', ['-rl', moduleFragment, 'src', '--include=*.ts'], {
      encoding: 'utf8',
    });
  } catch {
    // no matches
  }
  return (
    output
      .split('\n')
      .filter(Boolean)
      .filter((filePath) => !/\.test\.ts$/.test(filePath))
      // Production code only. This ledger exists because importing a verified minter is a claim
      // of "I authenticated this identity myself" — an authority claim, and authority is a
      // property of the deployed application. Test fixtures mint verified scopes for the opposite
      // reason: to seed rows through the SAME context production uses instead of out-privileging
      // the policy that guards them (see `user.factory.ts`, `organization.factory.ts`,
      // `test-auth.ts`, which is what makes `pnpm test:rls-role` possible). Ledgering those would
      // record harness setup as a security decision and make the real list harder to read.
      .filter((filePath) => !filePath.startsWith('src/tests/'))
      .filter((filePath) => !filePath.includes('/__tests__/'))
      .sort()
  );
}

describe('verified-principal-scope usage ledger', () => {
  it('PRINCIPAL_SCOPE.VERIFIED is referenced only by ledgered files', () => {
    const actual = productionImportersOf(VERIFIED_MINTER_MODULE);
    expect(actual).toEqual([...ALLOWED_IMPORTERS].sort());
  });
});
