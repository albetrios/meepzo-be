import { buildPlanRefusal } from '@/domains/billing/sub-domains/entitlement/entitlement-refusal.util.js';
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
  fieldValidationError,
  type AppError,
  type ValidationError,
} from '@/shared/errors/index.js';
import {
  CHANNEL_FEATURES,
  type ChannelFeature,
  type ChannelFeatureRefusalReason,
} from './channel-account-capabilities.constants.js';

/**
 * The channel account's route errors (routes-final § 1B.9) and the one feature check's refusals
 * (CA11, P61) — built here once so every route answers alike.
 */

/** `404 channel_account_not_found` — not this organization's, or revoked (CA6). */
export function channelAccountNotFoundError(): NotFoundError {
  return new NotFoundError('Channel account').withReason('channel_account_not_found');
}

/** `409 channel_account_already_active` — route 11 on an account that is not "not in your plan" (CA9). */
export function channelAccountAlreadyActiveError(): ConflictError {
  return new ConflictError('errors:channelAccountAlreadyActive').withReason(
    'channel_account_already_active',
  );
}

/** `400` on `stop_channel_account_id` — malformed, the same account, not active, or another organization's (CA9). */
export function stopChannelAccountInvalidError(): ValidationError {
  return fieldValidationError({
    field: 'stop_channel_account_id',
    messageKey: 'errors:stopChannelAccountInvalid',
  });
}

/**
 * The one feature check's refusal as a route error, with the statuses of P61 (CAQ2):
 * `422 channel_lacks_feature`, `409 permission_not_granted`, `403 plan_lacks_feature`,
 * `422 feature_not_offered`.
 *
 * @remarks
 * Every refusal carries `error.feature` — the plan feature key the feature reads (its
 * `CHANNEL_FEATURES` plan switch) — and `plan_lacks_feature` also `error.upgrade_required: true`
 * (the plan refusal contract, P269), so a client shows the upgrade without parsing `detail`;
 * `permission_not_granted` also names Meta's `permission` (feat-meta-connect-flow AC4) — a feature
 * refused for a permission always needs one, so it is never empty. The plan refusal is the
 * entitlement module's (`buildPlanRefusal`, change-plan-gates AP2); the three channel reasons are
 * channel facts and stay here.
 */
export function channelFeatureRefusalError({
  reason,
  feature,
}: {
  reason: ChannelFeatureRefusalReason;
  feature: ChannelFeature;
}): AppError {
  const { planSwitch } = CHANNEL_FEATURES[feature];
  const fields = { feature: planSwitch ?? feature };
  // A feature open on every plan (`insights`) is never refused by the plan step (N-D1).
  if (reason === 'plan_lacks_feature' && planSwitch !== null) {
    return buildPlanRefusal({ reason, feature: planSwitch });
  }
  switch (reason) {
    case 'channel_lacks_feature':
      return new UnprocessableEntityError('errors:channelLacksFeature')
        .withReason(reason)
        .withFields(fields);
    case 'permission_not_granted':
      return new ConflictError('errors:permissionNotGranted')
        .withReason(reason)
        .withFields({ ...fields, permission: CHANNEL_FEATURES[feature].permission ?? '' });
    case 'plan_lacks_feature':
    case 'feature_not_offered':
      return new UnprocessableEntityError('errors:featureNotOffered')
        .withReason(reason)
        .withFields(fields);
  }
}
