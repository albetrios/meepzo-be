/**
 * App domain seed module — composes the sub-domains' seed contributions into the single
 * {@link DomainSeedModule} the bulk orchestrator registers: the channel connection (one Meta
 * connection with its encrypted token per demo team organization), the channel account (a connected
 * Instagram account through it), the Instagram account sub-domain (its Instagram extension, default settings and a few stored posts), its sending lanes, a stop and the minute and month counts (§ 6.A SNC12), then the contact sub-domain (contacts of each live account), then the automations
 * (every trigger and scope per live account), then the segments (three per live account), then the broadcasts (a draft, a done one with its recipients and a cancelled one per live account), then the saved replies (three per team organization), then the Instagram webhook events (every kind and
 * status per seeded account — after the accounts they name), then — only with
 * `BULK_SWEEP_LOAD_ACCOUNTS` — the sweep load proof's set. It depends on `tenancy` (the
 * organizations every app row belongs to) and has no reference data of its own.
 */
import { channelConnectionSeedContribution } from '@/domains/app/sub-domains/channel-connection/seed/index.js';
import {
  channelAccountSeedContribution,
  channelAccountSweepLoadSeedContribution,
} from '@/domains/app/sub-domains/channel-account/seed/index.js';
import {
  automationSeedContribution,
  automationSweepLoadSeedContribution,
} from '@/domains/app/sub-domains/automation/seed/index.js';
import {
  contactSeedContribution,
  contactSweepLoadSeedContribution,
} from '@/domains/app/sub-domains/contact/seed/index.js';
import { broadcastSeedContribution } from '@/domains/app/sub-domains/broadcast/seed/index.js';
import { broadcastSegmentSeedContribution } from '@/domains/app/sub-domains/broadcast/broadcast-segment/seed/index.js';
import { savedReplySeedContribution } from '@/domains/app/sub-domains/saved-reply/seed/index.js';
import {
  instagramAccountSeedContribution,
  instagramAccountSweepLoadSeedContribution,
} from '@/domains/app/sub-domains/instagram-account/seed/index.js';
import { instagramWebhookEventSeedContribution } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/seed/index.js';
import { instagramSendingSeedContribution } from '@/domains/app/sub-domains/instagram-sending/seed/index.js';
import { composeContributions, type DomainSeedModule } from '@/scripts/seed/seed-contract.js';

/**
 * The connections first, then the accounts, then the contacts, the automations and the webhook events that belong to
 * them (CT13, AU27).
 */
const bulkContribution = composeContributions(
  channelConnectionSeedContribution,
  channelAccountSeedContribution,
  instagramAccountSeedContribution,
  instagramSendingSeedContribution,
  contactSeedContribution,
  automationSeedContribution,
  broadcastSegmentSeedContribution,
  broadcastSeedContribution,
  savedReplySeedContribution,
  instagramWebhookEventSeedContribution,
);

/**
 * The sweep load proof's set (fix-dm-engine-hardening D13, `BULK_SWEEP_LOAD_ACCOUNTS`), after every
 * demo row so no demo seeder's "first account" ever picks one: the extra accounts, their Instagram
 * extensions and watched posts, contacts, then the automations and their waiting runs. Each step
 * is a no-op at 0.
 */
const sweepLoadContribution = composeContributions(
  channelAccountSweepLoadSeedContribution,
  instagramAccountSweepLoadSeedContribution,
  contactSweepLoadSeedContribution,
  automationSweepLoadSeedContribution,
);

const appContribution = composeContributions(bulkContribution, sweepLoadContribution);

/** The app domain's seed module (registered by the bulk orchestrator). */
export const appSeedModule: DomainSeedModule = {
  name: 'app',
  dependsOn: ['tenancy'],
  seedBulk: appContribution.seedBulk,
};
