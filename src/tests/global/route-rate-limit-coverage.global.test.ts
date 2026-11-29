/**
 * Policy: every route registration in every domain must make a DELIBERATE
 * rate-limit decision.
 *
 * The per-domain `*routes-rate-limit.policy.unit.test.ts` suites pin the exact
 * preset chosen for specific high-risk routes; this global net closes the gap
 * they leave for FUTURE routes: a brand-new endpoint added without any
 * `..._RATE_LIMIT` preset spread previously sailed through CI on the global
 * limiter alone (that is exactly how `GET /permissions` shipped preset-less).
 *
 * A route may legitimately rely on the global limiter only, but that choice
 * must be visible in the reviewed allowlist below rather than silent.
 *
 * Enforced textually against the route files (like the per-domain suites)
 * because Fastify's per-route `config` is buried behind plugin encapsulation.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = process.cwd();
const DOMAINS_ROOT = join(PROJECT_ROOT, 'src/domains');

/**
 * Reviewed registrations that intentionally ride the GLOBAL rate limiter only.
 * Adding an entry here must be a deliberate, reviewed decision — say why.
 */
const GLOBAL_LIMITER_ONLY_ALLOWLIST = new Set<string>([
  // ── Authenticated cheap reads (repo convention: only mutating/expensive
  //    routes carry presets; plain authed GET reads ride the global limiter).
  'src/domains/billing/sub-domains/subscription/subscription.routes.ts → GET /subscriptions',
  'src/domains/billing/sub-domains/subscription/subscription.routes.ts → GET /invoices',
  'src/domains/billing/sub-domains/subscription/subscription.routes.ts → GET /payment-methods',
  'src/domains/notify/sub-domains/notification/notification.routes.ts → GET /notifications',
  'src/domains/notify/sub-domains/notification/notification.routes.ts → GET /notifications/unread-count',
  'src/domains/notify/sub-domains/webhook/webhook.routes.ts → GET /webhook-events',
  'src/domains/notify/sub-domains/webhook/webhook.routes.ts → GET /webhooks',
  'src/domains/user/user.routes.ts → GET /me/organizations',
  'src/domains/user/user.routes.ts → GET /me/membership-invitations',
  'src/domains/tenancy/sub-domains/member-roles/member-role.routes.ts → GET /organization/roles',
  'src/domains/tenancy/sub-domains/membership/membership.routes.ts → GET /organization/memberships',
  'src/domains/tenancy/sub-domains/organization/organization.routes.ts → GET /organization',
  'src/domains/tenancy/sub-domains/organization/organization.routes.ts → GET /organizations/by-slug/:slug',
  'src/domains/tenancy/sub-domains/organization/organization.routes.ts → GET /organization/audit-logs',
  'src/domains/tenancy/sub-domains/organization/organization.routes.ts → GET /organization/settings',
  'src/domains/tenancy/sub-domains/organization/organization.routes.ts → GET /organization/api-keys',
  'src/domains/tenancy/sub-domains/organization/organization.routes.ts → GET /organization/notification-policies',
  'src/domains/tenancy/sub-domains/permission/permission.routes.ts → GET /permissions',
  'src/domains/user/user.routes.ts → GET /',
  'src/domains/user/user.routes.ts → GET /:user_id',
  'src/domains/user/user.routes.ts → GET /me',
  'src/domains/user/user.routes.ts → GET /me/settings',
  'src/domains/user/user.routes.ts → GET /me/notification-preferences',
  // The channel account reads (feat-instagram-dm-sending R5, routes 6, 7): plain authenticated reads.
  'src/domains/app/sub-domains/channel-account/channel-account.routes.ts → GET /social/channel-accounts',
  // The DM meter (feat-instagram-dm-sending R18, route 64): a plain authenticated read behind a
  // 10-second Redis copy.
  'src/domains/app/sub-domains/instagram-sending/instagram-sending.routes.ts → GET /usage',
  // The post and story pickers (launch R5): plain authenticated reads, one Instagram call each.
  'src/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.routes.ts → GET /social/instagram/accounts/:channel_account_id/media',
  'src/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.routes.ts → GET /social/instagram/accounts/:channel_account_id/stories',
  // The mention list and the tagged media (feat-instagram-engage routes 180–181): plain reads.
  'src/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.routes.ts → GET /social/instagram/accounts/:channel_account_id/mentions',
  'src/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.routes.ts → GET /social/instagram/accounts/:channel_account_id/tagged-media',
  // Our own analytics (feat-instagram-insights routes 182–184): plain reads of the day counts.
  'src/domains/app/sub-domains/instagram-analytics/instagram-analytics.routes.ts → GET /analytics/channel-accounts/:channel_account_id',
  'src/domains/app/sub-domains/instagram-analytics/instagram-analytics.routes.ts → GET /analytics/automations/:automation_id',
  'src/domains/app/sub-domains/instagram-analytics/instagram-analytics.routes.ts → GET /analytics/broadcasts/:broadcast_id',
  // Meta's numbers from the stored snapshots and stories (feat-instagram-insights routes 185–188): plain reads.
  'src/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.routes.ts → GET /social/instagram/accounts/:channel_account_id/insights',
  'src/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.routes.ts → GET /social/instagram/accounts/:channel_account_id/insights/media',
  'src/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.routes.ts → GET /social/instagram/accounts/:channel_account_id/insights/media/:instagram_media_id',
  'src/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.routes.ts → GET /social/instagram/accounts/:channel_account_id/insights/stories',
  'src/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.routes.ts → GET /social/instagram/webhook-events',
  'src/domains/app/sub-domains/contact/contact.routes.ts → GET /contacts',
  // The tag list (feat-instagram-dm-sending R10, route 22): a plain authenticated read.
  'src/domains/app/sub-domains/contact/contact.routes.ts → GET /contact-tags',
  // The automation reads (launch R9): plain authenticated reads of the organization's automations.
  'src/domains/app/sub-domains/automation/automation.routes.ts → GET /automations',
  'src/domains/app/sub-domains/automation/automation.routes.ts → GET /automations/:automation_id',
  // The segment list (feat-instagram-dm-sending R21, route 77): a plain authenticated read.
  'src/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.routes.ts → GET /segments',
  // The team inbox reads (feat-instagram-inbox R7, routes 155–157): plain authenticated reads.
  'src/domains/app/sub-domains/instagram-conversation/instagram-conversation.routes.ts → GET /social/instagram/conversations',
  'src/domains/app/sub-domains/instagram-conversation/instagram-conversation.routes.ts → GET /social/instagram/conversations/counts',
  'src/domains/app/sub-domains/instagram-conversation/instagram-conversation.routes.ts → GET /social/instagram/conversations/changes',
  // The saved-reply list (feat-instagram-inbox R10, route 170): a plain authenticated read.
  'src/domains/app/sub-domains/saved-reply/saved-reply.routes.ts → GET /saved-replies',
  // The broadcast list (feat-instagram-dm-sending R22, route 70): a plain authenticated read.
  'src/domains/app/sub-domains/broadcast/broadcast.routes.ts → GET /broadcasts',
  // The channel connections list (feat-instagram-dm-sending R3): a plain authenticated read.
  'src/domains/app/sub-domains/channel-connection/channel-connection.routes.ts → GET /social/channel-connections',
  // (The organization-switch POSTs previously lived here as a flagged follow-up; they now carry
  //  MODERATE_AUTHED_RATE_LIMIT, so they are enforced by the preset check below, not allowlisted.)
]);

/** Marker every deliberate per-route rate-limit choice carries (preset spread). */
const RATE_LIMIT_PRESET_MARKER = /_RATE_LIMIT/;

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

interface RouteRegistration {
  file: string;
  method: string;
  url: string;
  /** Brace-balanced route-options object source, or null when the 2-arg form omitted options. */
  options: string | null;
}

function collectRouteFiles(directory: string, accumulator: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const fullPath = join(directory, entry);
    if (statSync(fullPath).isDirectory()) {
      if (entry === '__tests__' || entry === 'seed') continue;
      collectRouteFiles(fullPath, accumulator);
      continue;
    }
    if (entry.endsWith('.routes.ts')) accumulator.push(relative(PROJECT_ROOT, fullPath));
  }
  return accumulator;
}

/** Returns the brace-balanced object literal starting at `openingBraceIndex`. */
function extractBalancedObject(source: string, openingBraceIndex: number): string {
  let depth = 0;
  for (let index = openingBraceIndex; index < source.length; index += 1) {
    const character = source[index];
    if (character === '{') depth += 1;
    if (character === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openingBraceIndex, index + 1);
    }
  }
  throw new Error('unbalanced route options object');
}

function parseRegistrations(file: string, source: string): RouteRegistration[] {
  const registrations: RouteRegistration[] = [];
  const header = new RegExp(
    String.raw`zodApplication\.(${HTTP_METHODS.join('|')})\(\s*'([^']+)'\s*,\s*(\{)?`,
    'g',
  );
  for (const match of source.matchAll(header)) {
    const [, method, url, openingBrace] = match;
    if (method === undefined || url === undefined) continue;
    const options =
      openingBrace === undefined
        ? null
        : extractBalancedObject(source, match.index + match[0].length - 1);
    registrations.push({ file, method: method.toUpperCase(), url, options });
  }
  return registrations;
}

describe('Global: route rate-limit coverage', () => {
  const routeFiles = collectRouteFiles(DOMAINS_ROOT);
  const registrations = routeFiles.flatMap((file) =>
    parseRegistrations(file, readFileSync(join(PROJECT_ROOT, file), 'utf8')),
  );

  it('finds the route registrations it is meant to guard', () => {
    // Route-file count and a floor on registrations: if the registration idiom
    // ever changes (e.g. away from `zodApplication.<method>('url', {…}`), this
    // canary fails BEFORE the coverage assertions silently scan nothing.
    expect(routeFiles.length).toBeGreaterThanOrEqual(16);
    expect(registrations.length).toBeGreaterThanOrEqual(60);
  });

  it('every route registration carries a rate-limit preset or a reviewed allowlist entry', () => {
    const violations: string[] = [];
    for (const registration of registrations) {
      const key = `${registration.file} → ${registration.method} ${registration.url}`;
      const hasPreset =
        registration.options !== null && RATE_LIMIT_PRESET_MARKER.test(registration.options);
      if (hasPreset) continue;
      if (GLOBAL_LIMITER_ONLY_ALLOWLIST.has(key)) continue;
      violations.push(key);
    }
    expect(
      violations,
      'Route registered without a rate-limit preset. Spread a preset from ' +
        'src/shared/middlewares/rate-limit/rate-limit-presets.constants.ts into the route options, ' +
        'or (deliberate global-limiter-only routes) add the registration to ' +
        'GLOBAL_LIMITER_ONLY_ALLOWLIST with a reviewed justification.',
    ).toEqual([]);
  });

  it('every allowlist entry still matches a real preset-less registration (no stale entries)', () => {
    const presetlessKeys = new Set(
      registrations
        .filter(
          (registration) =>
            registration.options === null || !RATE_LIMIT_PRESET_MARKER.test(registration.options),
        )
        .map((registration) => `${registration.file} → ${registration.method} ${registration.url}`),
    );
    const stale = [...GLOBAL_LIMITER_ONLY_ALLOWLIST].filter((entry) => !presetlessKeys.has(entry));
    expect(
      stale,
      'Allowlist entry no longer matches a preset-less registration — remove it.',
    ).toEqual([]);
  });
});
