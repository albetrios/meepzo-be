import { INSTAGRAM_ID_REGEX } from '@/shared/constants/instagram.constants.js';
import {
  PARAM_NAME_TO_ENTITY,
  PUBLIC_ID_PREFIXES,
  type PublicIdEntity,
} from '@/shared/utils/identity/public-id.util.js';
import { PAYMENT_METHOD_ID_PATTERN } from '@/domains/billing/sub-domains/subscription/subscription.constants.js';
import { TRACKED_LINK_CODE_PATTERN } from '@/domains/app/sub-domains/tracked-link/tracked-link.constants.js';

const ENTITY_LABELS: Record<PublicIdEntity, string> = {
  user: 'user',
  organization: 'organization',
  membership: 'membership',
  membershipInvitation: 'invitation',
  memberRole: 'role',
  organizationApiKey: 'API key',
  organizationNotificationPolicy: 'notification policy',
  authSession: 'session',
  authMethod: 'auth method',
  webauthnCredential: 'passkey',
  trustedDevice: 'trusted device',
  notification: 'notification',
  webhook: 'webhook',
  plan: 'plan',
  planPrice: 'plan price',
  subscription: 'subscription',
  upload: 'upload',
  userDataExport: 'data export',
  userBugReport: 'bug report',
  webhookDeliveryAttempt: 'webhook delivery attempt',
  webhookEvent: 'webhook event',
  auditLog: 'audit log entry',
  channelConnection: 'channel connection',
  channelAccount: 'channel account',
  contact: 'contact',
  instagramWebhookEvent: 'Instagram webhook event',
  automation: 'automation',
  automationRun: 'automation run',
  automationCommentLog: 'automation comment log',
  instagramConversation: 'Instagram conversation',
  instagramConversationMessage: 'Instagram conversation message',
  instagramMention: 'Instagram mention',
  instagramInsightSnapshot: 'Instagram insight snapshot',
  instagramStoryInsight: 'Instagram story insight',
  instagramConversationNote: 'Instagram conversation note',
  instagramComment: 'Instagram comment',
  savedReply: 'saved reply',
  contactTag: 'contact tag',
  segment: 'segment',
  automationBackfill: 'past-comments read',
  trialAccount: 'trial account',
  instagramMessage: 'Instagram message',
  broadcast: 'broadcast',
  organizationEntitlementOverride: 'entitlement override',
  healthProblem: 'health problem',
  contactProperty: 'contact property',
  contactExport: 'contact export',
};

/** Stable, realistic 21-char example core (alphabet [a-z0-9]). */
const EXAMPLE_CORE = 'a1b2c3d4e5f6g7h8i9j0k';

/** A second core, so a list example names two different ids. */
const SECOND_EXAMPLE_CORE = 'k0j9i8h7g6f5e4d3c2b1a';

function entityFor(parameterName: string): PublicIdEntity | undefined {
  return PARAM_NAME_TO_ENTITY[parameterName as keyof typeof PARAM_NAME_TO_ENTITY];
}

/**
 * Example public id for a body field or query parameter named after its entity (`membership_id` →
 * `mem_a1b2c3d4e5f6g7h8i9j0k`); a comma-separated list (`membership_ids`, or `membership_id` taking
 * several) names two. Undefined when the name maps to no entity (`ids`).
 */
export function getPublicIdExample(options: { name: string; isList: boolean }): string | undefined {
  const entity = entityFor(options.name.replace(/_ids$/, '_id'));
  if (!entity) return undefined;
  const prefix = PUBLIC_ID_PREFIXES[entity];
  return options.isList
    ? `${prefix}_${EXAMPLE_CORE},${prefix}_${SECOND_EXAMPLE_CORE}`
    : `${prefix}_${EXAMPLE_CORE}`;
}

/**
 * Example value for a path parameter. Typed-id params get a valid prefixed
 * example (`org_a1b2c3d4e5f6g7h8i9j0k`).
 */
export function getPathParameterExample(parameterName: string): string {
  const entity = entityFor(parameterName);
  if (entity) {
    return `${PUBLIC_ID_PREFIXES[entity]}_${EXAMPLE_CORE}`;
  }
  const literals: Record<string, string> = {
    provider: 'google',
    slug: 'acme-corporation',
    circuit_name: 'stripe',
    payment_method_id: 'pm_1QExampleCardA1b2C3d4',
    instagram_media_id: '17900000000000001',
    tracked_link_code: 'k3x9m2p7q4w8',
  };
  return literals[parameterName] ?? `example-${parameterName}`;
}

/**
 * Paddle-style description for a path parameter: what it identifies, its
 * prefix, and the exact validation pattern.
 */
export function getPathParameterDescription(parameterName: string): string {
  const entity = entityFor(parameterName);
  if (entity) {
    const prefix = PUBLIC_ID_PREFIXES[entity];
    return `Unique ID for this ${ENTITY_LABELS[entity]}, prefixed with \`${prefix}_\`. Pattern: \`^${prefix}_[a-z0-9]{21}$\``;
  }
  const literals: Record<string, string> = {
    provider: 'OAuth provider name (`google` | `apple`)',
    slug: 'Organization URL-friendly slug',
    circuit_name: 'Managed circuit breaker name (`stripe` | `s3` | `resend` | `turnstile`)',
    payment_method_id:
      "Stripe's card id (`pm_` and 1–250 letters or digits) — one of the organization's cards",
    instagram_media_id: "Meta's media id of one of the account's posts or reels (digits)",
    tracked_link_code:
      'The short code of a link we sent (12 of `[a-z0-9]`) — the capability of the public redirect',
  };
  return literals[parameterName] ?? `The ${parameterName} parameter`;
}

/**
 * JSON-schema fragment for a path parameter — typed ids carry the strict
 * per-entity pattern so generated clients validate before calling.
 */
export function getPathParameterSchema(parameterName: string): Record<string, unknown> {
  const entity = entityFor(parameterName);
  if (entity) {
    const prefix = PUBLIC_ID_PREFIXES[entity];
    return { type: 'string', pattern: `^${prefix}_[a-z0-9]{21}$` };
  }
  if (parameterName === 'payment_method_id') {
    return { type: 'string', pattern: PAYMENT_METHOD_ID_PATTERN.source };
  }
  if (parameterName === 'instagram_media_id') {
    return { type: 'string', pattern: INSTAGRAM_ID_REGEX.source };
  }
  if (parameterName === 'tracked_link_code') {
    return { type: 'string', pattern: TRACKED_LINK_CODE_PATTERN };
  }
  return { type: 'string' };
}
