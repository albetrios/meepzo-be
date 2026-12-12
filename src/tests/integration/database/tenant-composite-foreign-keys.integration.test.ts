import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import {
  createMembership,
  createRoleWithPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

/**
 * B2-5: an organization record cannot point at another organization's record.
 *
 * Each foreign key below was a single column (`<child>.<column>` -> `<parent>.id`), so a row of one
 * organization could name the row of another. It is now the composite key
 * `(organization_id, <column>) -> <parent> (organization_id, id)` — see
 * `20261101101100_tenant_composite_foreign_keys.sql`. The catalog test pins each constraint; the
 * behaviour test points a row of one organization at the matching record of a second organization and expects that
 * exact constraint to refuse it, for every converted link. Under the old single-column keys the same
 * update succeeds, since the record it names exists.
 */
type DeleteAction = 'cascade' | 'restrict' | 'set null';

type Conversion = {
  /** Schema-qualified child table. */
  table: string;
  column: string;
  /** Schema-qualified parent table. */
  parent: string;
  constraint: string;
  onDelete: DeleteAction;
};

function link(
  table: string,
  column: string,
  parent: string,
  onDelete: DeleteAction,
  constraint: string,
): Conversion {
  return { table, column, parent, constraint, onDelete };
}

const CONVERSIONS: readonly Conversion[] = [
  link('tenancy.memberships', 'role_id', 'tenancy.roles', 'restrict', 'memberships_role_fk'),
  link(
    'tenancy.membership_additional_roles',
    'membership_id',
    'tenancy.memberships',
    'cascade',
    'membership_additional_roles_membership_fk',
  ),
  link(
    'tenancy.membership_additional_roles',
    'role_id',
    'tenancy.roles',
    'cascade',
    'membership_additional_roles_role_fk',
  ),
  // feat-instagram-dm-sending R5 (CA1, P116): a channel account names the connection it came
  // through, and its Instagram extension names it (1:1), RESTRICT — neither is ever deleted.
  link(
    'app.channel_accounts',
    'channel_connection_id',
    'app.channel_connections',
    'restrict',
    'channel_accounts_channel_connection_fk',
  ),
  link(
    'app.instagram_accounts',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'instagram_accounts_channel_account_fk',
  ),
  // feat-instagram-dm-sending R10 (CT2, S5, S7): a contact names its channel account, RESTRICT; its
  // activity row names the contact (CASCADE) and the account; a tag count names the account.
  link(
    'app.contacts',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'contacts_channel_account_fk',
  ),
  link(
    'app.contact_activities',
    'contact_id',
    'app.contacts',
    'cascade',
    'contact_activities_contact_fk',
  ),
  link(
    'app.contact_activities',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'contact_activities_channel_account_fk',
  ),
  link(
    'app.contact_tag_counts',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'contact_tag_counts_channel_account_fk',
  ),
  // A4 R4 (routes-final § 2.A.3): a tag's row names its account, CASCADE.
  link(
    'app.contact_tags',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'contact_tags_channel_account_fk',
  ),
  // feat-instagram-dm-sending R21 (7.3): a segment names its account, CASCADE.
  link(
    'app.segments',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'segments_channel_account_fk',
  ),
  // feat-instagram-dm-sending R22 (7.3, 7.A.3): a broadcast names its account (CASCADE), its saved
  // segment and its button's automation (SET NULL); a message names its broadcast (CASCADE, SN17).
  link(
    'app.broadcasts',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'broadcasts_channel_account_fk',
  ),
  link('app.broadcasts', 'segment_id', 'app.segments', 'set null', 'broadcasts_segment_fk'),
  link(
    'app.broadcasts',
    'start_automation_id',
    'app.automations',
    'set null',
    'broadcasts_start_automation_fk',
  ),
  link(
    'app.instagram_outgoing_messages',
    'broadcast_id',
    'app.broadcasts',
    'cascade',
    'instagram_outgoing_messages_broadcast_fk',
  ),
  // feat-instagram-dm-sending R23 (7.C.3): a recipient names its broadcast (CASCADE) and its
  // contact (RESTRICT — contacts are erased in place).
  link(
    'app.broadcast_recipients',
    'broadcast_id',
    'app.broadcasts',
    'cascade',
    'broadcast_recipients_broadcast_fk',
  ),
  link(
    'app.broadcast_recipients',
    'contact_id',
    'app.contacts',
    'restrict',
    'broadcast_recipients_contact_fk',
  ),
  // feat-instagram-dm-sending R11 (CT16): a tag event names its contact (CASCADE) and, as a copy of
  // the contact's, its account (RESTRICT).
  link(
    'app.contact_tag_events',
    'contact_id',
    'app.contacts',
    'cascade',
    'contact_tag_events_contact_fk',
  ),
  link(
    'app.contact_tag_events',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'contact_tag_events_channel_account_fk',
  ),
  // launch R12 (WH16): an Instagram webhook event names its account through the composite key —
  // the channel account since feat-instagram-dm-sending R16 (§ 5.B.3), as does its event key.
  link(
    'app.instagram_webhook_events',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'instagram_webhook_events_channel_account_fk',
  ),
  link(
    'app.instagram_webhook_event_keys',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'instagram_webhook_event_keys_channel_account_fk',
  ),
  // feat-instagram-dm-sending R13 (AU34, P48): an automation names its channel account through the
  // composite key, RESTRICT — an account is revoked, never deleted; its counts and reply state name
  // it (CASCADE), the reply state its account too (RESTRICT); the two contact keys this migration
  // adds clear only their own column when it is purged (R10, R11).
  link(
    'app.automations',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'automations_channel_account_fk',
  ),
  link(
    'app.automation_counts',
    'automation_id',
    'app.automations',
    'cascade',
    'automation_counts_automation_fk',
  ),
  link(
    'app.automation_reply_states',
    'automation_id',
    'app.automations',
    'cascade',
    'automation_reply_states_automation_fk',
  ),
  link(
    'app.automation_reply_states',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'automation_reply_states_channel_account_fk',
  ),
  link(
    'app.automation_backfills',
    'automation_id',
    'app.automations',
    'cascade',
    'automation_backfills_automation_fk',
  ),
  link(
    'app.automation_backfills',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'automation_backfills_channel_account_fk',
  ),
  link(
    'app.contacts',
    'first_automation_id',
    'app.automations',
    'set null',
    'contacts_first_automation_fk',
  ),
  link(
    'app.contact_tag_events',
    'source_automation_id',
    'app.automations',
    'set null',
    'contact_tag_events_source_automation_fk',
  ),
  // launch R10 (3.B.3): a run names its automation and contact, a run event its run, a comment log
  // its automation, run and contact — each through the composite key.
  link(
    'app.automation_runs',
    'automation_id',
    'app.automations',
    'restrict',
    'automation_runs_automation_fk',
  ),
  link(
    'app.automation_runs',
    'contact_id',
    'app.contacts',
    'restrict',
    'automation_runs_contact_fk',
  ),
  link(
    'app.automation_comment_logs',
    'automation_id',
    'app.automations',
    'restrict',
    'automation_comment_logs_automation_fk',
  ),
  // feat-instagram-dm-sending R14 (4.B.3, AU37): the open-run key names its automation and contact
  // through the composite key; its run (and a run event's) through (organization_id, id, started_at)
  // — checked below. A comment log's run is a copy with no key since the split (AU36).
  link(
    'app.automation_run_open_keys',
    'automation_id',
    'app.automations',
    'cascade',
    'automation_run_open_keys_automation_fk',
  ),
  link(
    'app.automation_run_open_keys',
    'contact_id',
    'app.contacts',
    'restrict',
    'automation_run_open_keys_contact_fk',
  ),
  link(
    'app.automation_comment_logs',
    'contact_id',
    'app.contacts',
    'restrict',
    'automation_comment_logs_contact_fk',
  ),
  // feat-instagram-dm-sending R20 (6.C.3, SN20): a message file's Meta id names its channel account
  // through the composite key, CASCADE.
  link(
    'app.instagram_attachments',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'instagram_attachments_channel_account_fk',
  ),
  // feat-instagram-engage R1, R2: a comment and a mention name their account and contact through the
  // composite key; the account RESTRICT (revoked, never deleted), the contact RESTRICT (CT7).
  link(
    'app.instagram_comments',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'instagram_comments_channel_account_fk',
  ),
  link(
    'app.instagram_comments',
    'contact_id',
    'app.contacts',
    'restrict',
    'instagram_comments_contact_fk',
  ),
  link(
    'app.instagram_mentions',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'instagram_mentions_channel_account_fk',
  ),
  link(
    'app.instagram_mentions',
    'contact_id',
    'app.contacts',
    'restrict',
    'instagram_mentions_contact_fk',
  ),
  // feat-notifications-links-tags-and-inbox R1 (§ 1.A.3): a tracked link names its account and contact.
  link(
    'app.tracked_links',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'tracked_links_channel_account_fk',
  ),
  link('app.tracked_links', 'contact_id', 'app.contacts', 'restrict', 'tracked_links_contact_fk'),
  link(
    'app.instagram_analytics_day_counts',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'instagram_analytics_day_counts_channel_account_fk',
  ),
  // The automation outcome counts (feat-automation-health R1, AOC1): the account and the automation
  // both CASCADE — the deleted-automation purge removes its counts with it.
  link(
    'app.automation_outcome_day_counts',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'automation_outcome_day_counts_channel_account_fk',
  ),
  link(
    'app.automation_outcome_day_counts',
    'automation_id',
    'app.automations',
    'cascade',
    'automation_outcome_day_counts_automation_fk',
  ),
  // Health problems (feat-automation-health R2, HPC1): the automation, the account and the
  // connection all CASCADE — a deleted subject takes its episodes with it (HP11).
  link(
    'app.health_problems',
    'automation_id',
    'app.automations',
    'cascade',
    'health_problems_automation_fk',
  ),
  link(
    'app.health_problems',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'health_problems_channel_account_fk',
  ),
  link(
    'app.health_problems',
    'channel_connection_id',
    'app.channel_connections',
    'cascade',
    'health_problems_channel_connection_fk',
  ),
  // Deliberately not keyed: the day counts' `automation_id`, `broadcast_id` and Meta media id are
  // copied ids, so a day's history outlives a deleted automation or broadcast (feat-instagram-insights
  // AS-BUILT R1, the RLS review). Every write takes them from the same organization's unit and every
  // read filters `organization_id`.
  link(
    'app.instagram_insight_snapshots',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'instagram_insight_snapshots_channel_account_fk',
  ),
  link(
    'app.instagram_story_insights',
    'channel_account_id',
    'app.channel_accounts',
    'restrict',
    'instagram_story_insights_channel_account_fk',
  ),
  // feat-audience R7, R11 (CPC1, CEC1, AU-D36): a custom property and a contact export name their
  // account, a property value its contact — each CASCADE. The value's property key is three columns
  // (organization_id, id, property_type), checked below.
  link(
    'app.contact_properties',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'contact_properties_channel_account_fk',
  ),
  link(
    'app.contact_exports',
    'channel_account_id',
    'app.channel_accounts',
    'cascade',
    'contact_exports_channel_account_fk',
  ),
  link(
    'app.contact_property_values',
    'contact_id',
    'app.contacts',
    'cascade',
    'contact_property_values_contact_fk',
  ),
];

/** `pg_constraint.confdeltype` → the `ON DELETE` clause the migration writes. */
const DELETE_ACTION_BY_CODE: Readonly<Record<string, DeleteAction | 'no action'>> = {
  a: 'no action',
  c: 'cascade',
  n: 'set null',
  r: 'restrict',
};

/** Rows of a `database.execute()` / operator query result. */
function rowsOf<T>(result: unknown): T[] {
  return Array.isArray(result) ? (result as T[]) : ((result as { rows?: T[] }).rows ?? []);
}

/**
 * An organization with every converted link set: a member with a role and an additional role (the
 * parent rows the other organization's children are re-pointed at).
 */
async function seedOrganizationWithLinks(): Promise<{ id: number }> {
  const owner = await createTestUser();
  const organization = await createTestOrganization({ ownerUserId: owner.id });
  const role = await createRoleWithPermissions({
    organizationId: organization.id,
    permissionCodes: [],
  });
  const additionalRole = await createRoleWithPermissions({
    organizationId: organization.id,
    permissionCodes: [],
  });
  const member = await createTestUser();
  const membership = await createMembership({
    userId: member.id,
    organizationId: organization.id,
    roleId: role.id,
  });
  await operatorQuery.unsafe(
    `INSERT INTO tenancy.membership_additional_roles (membership_id, role_id, organization_id, position)
     VALUES ($1, $2, $3, 1)`,
    [membership.id, additionalRole.id, organization.id],
  );
  // A connected Instagram account (ids derived from the organization, so two never clash) and one
  // received event of it.
  const instagramUserId = `9${String(organization.id).padStart(15, '0')}`;
  const [connection] = rowsOf<{ id: string }>(
    await operatorQuery.unsafe(
      `INSERT INTO app.channel_connections (public_id, organization_id, client_business_id, config_id)
       VALUES ($1, $2, $3, '1234567890') RETURNING id`,
      [`chc_${String(organization.id).padStart(21, '0')}`, organization.id, instagramUserId],
    ),
  );
  const [channelAccount] = rowsOf<{ id: string }>(
    await operatorQuery.unsafe(
      `INSERT INTO app.channel_accounts (public_id, organization_id, channel_connection_id, provider_account_id, display_name)
       VALUES ($1, $2, $3, $4, '@acme_shop') RETURNING id`,
      [
        `cha_${String(organization.id).padStart(21, '0')}`,
        organization.id,
        connection?.id,
        instagramUserId,
      ],
    ),
  );
  const [_account] = rowsOf<{ id: string }>(
    await operatorQuery.unsafe(
      `INSERT INTO app.instagram_accounts (organization_id, channel_account_id, instagram_user_id, username)
       VALUES ($1, $2, $3, 'acme_shop') RETURNING id`,
      [organization.id, channelAccount?.id, instagramUserId],
    ),
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_webhook_events (public_id, organization_id, channel_account_id, instagram_user_id, event_kind, event_key, payload)
     VALUES ($1, $2, $3, $4, 'comment', 'comment:composite-key', '{"field":"comments"}'::jsonb)`,
    [
      `iwe_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(channelAccount?.id),
      instagramUserId,
    ],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_webhook_event_keys (organization_id, channel_account_id, event_key, event_day)
     VALUES ($1, $2, 'comment:composite-key', (now() AT TIME ZONE 'UTC')::date)`,
    [organization.id, Number(channelAccount?.id)],
  );
  // One message file's Meta id of the channel account (feat-instagram-dm-sending R20, § 6.C.3).
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_attachments (organization_id, channel_account_id, upload_public_id, attachment_id)
     VALUES ($1, $2, $3, '1857777774821032')`,
    [
      organization.id,
      Number(channelAccount?.id),
      `upl_${String(organization.id).padStart(21, '0')}`,
    ],
  );
  // One draft automation of the channel account (R13), its count slot and its reply state.
  const [automation] = rowsOf<{ id: string }>(
    await operatorQuery.unsafe(
      `INSERT INTO app.automations (public_id, organization_id, channel_account_id, name, trigger_type, keywords)
     VALUES ($1, $2, $3, 'Price reply', 'dm_keyword', ARRAY['price'])
     RETURNING id`,
      [
        `aut_${String(organization.id).padStart(21, '0')}`,
        organization.id,
        Number(channelAccount?.id),
      ],
    ),
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.automation_counts (organization_id, automation_id, slot) VALUES ($1, $2, 0)`,
    [organization.id, Number(automation?.id)],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.automation_reply_states (organization_id, automation_id, channel_account_id) VALUES ($1, $2, $3)`,
    [organization.id, Number(automation?.id), Number(channelAccount?.id)],
  );
  // One done past-comments read of the automation (R15).
  await operatorQuery.unsafe(
    `INSERT INTO app.automation_backfills (public_id, organization_id, channel_account_id, automation_id, days, status)
     VALUES ($1, $2, $3, $4, 3, 'done')`,
    [
      `abf_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(channelAccount?.id),
      Number(automation?.id),
    ],
  );
  // A contact of the account, a completed run of the automation for it, the run's event and a
  // comment log (launch R10).
  const [contact] = rowsOf<{ id: string }>(
    await operatorQuery.unsafe(
      `INSERT INTO app.contacts (public_id, organization_id, channel_account_id, instagram_user_id, first_seen_at, first_automation_id)
       VALUES ($1, $2, $3, $4, now(), $5) RETURNING id`,
      [
        `con_${String(organization.id).padStart(21, '0')}`,
        organization.id,
        Number(channelAccount?.id),
        `7${String(organization.id).padStart(15, '0')}`,
        Number(automation?.id),
      ],
    ),
  );
  // The contact's activity row and one tag count of the account (R10, S5, S7).
  await operatorQuery.unsafe(
    `INSERT INTO app.contact_activities (contact_id, organization_id, channel_account_id, last_message_received_at)
     VALUES ($1, $2, $3, now())`,
    [Number(contact?.id), organization.id, Number(channelAccount?.id)],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.contact_tag_counts (organization_id, channel_account_id, tag, contact_count)
     VALUES ($1, $2, 'vip', 1)`,
    [organization.id, Number(channelAccount?.id)],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.contact_tags (public_id, organization_id, channel_account_id, name)
     VALUES ($1, $2, $3, 'vip')`,
    [generatePublicId('contactTag'), organization.id, Number(channelAccount?.id)],
  );
  // One custom property of the account, the contact's value of it, and one pending contact export of
  // the account (feat-audience R7, R11).
  const [contactProperty] = rowsOf<{ id: string }>(
    await operatorQuery.unsafe(
      `INSERT INTO app.contact_properties (public_id, organization_id, channel_account_id, property_key, label, property_type)
       VALUES ($1, $2, $3, 'shoe_size', 'Shoe size', 'number') RETURNING id`,
      [
        `cprop_${String(organization.id).padStart(21, '0')}`,
        organization.id,
        Number(channelAccount?.id),
      ],
    ),
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.contact_property_values (organization_id, contact_id, contact_property_id, property_type, value_number)
     VALUES ($1, $2, $3, 'number', 42)`,
    [organization.id, Number(contact?.id), Number(contactProperty?.id)],
  );
  const contactExportPublicId = `cexp_${String(organization.id).padStart(21, '0')}`;
  await operatorQuery.unsafe(
    `INSERT INTO app.contact_exports (public_id, organization_id, channel_account_id, selection, s3_key, expires_at)
     VALUES ($1, $2, $3, '{}'::jsonb, $4, now() + interval '24 hours')`,
    [
      contactExportPublicId,
      organization.id,
      Number(channelAccount?.id),
      `contact-export/org_${String(organization.id).padStart(21, '0')}/${contactExportPublicId}.csv`,
    ],
  );
  // One segment of the account (R21).
  await operatorQuery.unsafe(
    `INSERT INTO app.segments (public_id, organization_id, channel_account_id, name, conditions)
     VALUES ($1, $2, $3, 'VIP', '{"op":"and","items":[{"field":"details","has":"email"}]}'::jsonb)`,
    [
      `seg_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(channelAccount?.id),
    ],
  );
  // One sending broadcast of the account with its saved segment and its button's automation, and
  // one of its messages to the contact (R22, SN17).
  const [broadcast] = rowsOf<{ id: string }>(
    await operatorQuery.unsafe(
      `INSERT INTO app.broadcasts (public_id, organization_id, channel_account_id, name, status, segment_id, conditions, messages, start_automation_id, started_at)
       VALUES ($1, $2, $3, 'Drop', 'sending',
               (SELECT id FROM app.segments WHERE organization_id = $2 LIMIT 1),
               '{"op":"and","items":[{"field":"details","has":"email"}]}'::jsonb,
               '[{"kind":"text","wait_minutes":0,"text":"Hi"}]'::jsonb, $4, now())
       RETURNING id`,
      [
        `brc_${String(organization.id).padStart(21, '0')}`,
        organization.id,
        Number(channelAccount?.id),
        Number(automation?.id),
      ],
    ),
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_outgoing_messages (public_id, organization_id, channel_account_id, broadcast_id, automation_run_started_at, contact_id, message_type, message_number, message_kind, lane, channel, is_counted_as_direct_message)
     VALUES ($1, $2, $3, $4, now(), $5, 'broadcast', 1, 'text', 'broadcast', 'direct', true)`,
    [
      `igm_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(channelAccount?.id),
      Number(broadcast?.id),
      Number(contact?.id),
    ],
  );
  // The contact as the broadcast's recipient (R23).
  await operatorQuery.unsafe(
    `INSERT INTO app.broadcast_recipients (organization_id, channel_account_id, broadcast_id, contact_id, broadcast_started_at)
     VALUES ($1, $2, $3, $4, (SELECT COALESCE(started_at, created_at) FROM app.broadcasts WHERE id = $3))`,
    [organization.id, Number(channelAccount?.id), Number(broadcast?.id), Number(contact?.id)],
  );
  // One tag event of the contact (R11, CT16).
  await operatorQuery.unsafe(
    `INSERT INTO app.contact_tag_events (organization_id, channel_account_id, contact_id, tag, kind, source, source_automation_id)
     VALUES ($1, $2, $3, 'vip', 'added', 'automation', $4)`,
    [organization.id, Number(channelAccount?.id), Number(contact?.id), Number(automation?.id)],
  );
  const [run] = rowsOf<{ id: string; started_at: Date }>(
    await operatorQuery.unsafe(
      `INSERT INTO app.automation_runs (public_id, organization_id, automation_id, contact_id, trigger_type, trigger_occurred_at, once_key, status, current_step, waiting_for, waiting_since_at, last_instagram_event_key)
       VALUES ($1, $2, $3, $4, 'dm_keyword', now(), 'dm:2026-11-24', 'waiting', 'email_collect', 'email', now(), 'message:composite-key') RETURNING id, started_at`,
      [
        `run_${String(organization.id).padStart(21, '0')}`,
        organization.id,
        Number(automation?.id),
        Number(contact?.id),
      ],
    ),
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.automation_run_events (organization_id, automation_run_id, automation_run_started_at, event_type, status)
     VALUES ($1, $2, $3, 'status_changed', 'running')`,
    [organization.id, Number(run?.id), run?.started_at],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.automation_run_open_keys (organization_id, automation_id, contact_id, automation_run_id, automation_run_started_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      organization.id,
      Number(automation?.id),
      Number(contact?.id),
      Number(run?.id),
      run?.started_at,
    ],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.automation_comment_logs (public_id, organization_id, automation_id, automation_name, automation_run_id, automation_run_started_at, contact_id, instagram_media_id, instagram_comment_id, overall_status)
     VALUES ($1, $2, $3, 'Price reply', $4, $5, $6, '18030000000000001', '17950000000000001', 'waiting')`,
    [
      `acl_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(automation?.id),
      Number(run?.id),
      run?.started_at,
      Number(contact?.id),
    ],
  );
  // One comment and one mention of the account by the contact (feat-instagram-engage R1, R2).
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_comments (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id, contact_id, commented_at)
     VALUES ($1, $2, $3, '18030000000000001', '17950000000000002', $4, now())`,
    [
      `igco_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(channelAccount?.id),
      Number(contact?.id),
    ],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_mentions (public_id, organization_id, channel_account_id, source, instagram_media_id, contact_id, mentioned_at)
     VALUES ($1, $2, $3, 'caption', '18030000000000009', $4, now())`,
    [
      `igmn_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(channelAccount?.id),
      Number(contact?.id),
    ],
  );
  // One tracked link of the automation, sent to the contact (feat-notifications-links-tags-and-inbox R1).
  await operatorQuery.unsafe(
    `INSERT INTO app.tracked_links (organization_id, channel_account_id, code, instagram_outgoing_message_public_id, slot, contact_id, automation_id, automation_run_public_id, target_url)
     VALUES ($1, $2, $3, $4, 'button_1', $5, $6, $7, 'https://example.com/composite')`,
    [
      organization.id,
      Number(channelAccount?.id),
      `ck${String(organization.id).padStart(10, '0')}`,
      `igm_${String(organization.id).padStart(21, '0')}`,
      Number(contact?.id),
      Number(automation?.id),
      `run_${String(organization.id).padStart(21, '0')}`,
    ],
  );
  // One day-count row of the account (feat-instagram-insights R1).
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_analytics_day_counts (organization_id, channel_account_id, day_date, slot, dms_sent)
     VALUES ($1, $2, current_date, 0, 1)`,
    [organization.id, Number(channelAccount?.id)],
  );
  // One outcome count of the automation (feat-automation-health R1).
  await operatorQuery.unsafe(
    `INSERT INTO app.automation_outcome_day_counts (organization_id, channel_account_id, automation_id, day_date, outcome, reason, slot, count)
     VALUES ($1, $2, $3, current_date, 'triggered', '', 0, 1)`,
    [organization.id, Number(channelAccount?.id), Number(automation?.id)],
  );
  // One problem of the automation (feat-automation-health R2).
  await operatorQuery.unsafe(
    `INSERT INTO app.health_problems (public_id, organization_id, subject, kind, automation_id, channel_account_id)
     VALUES ($1, $2, 'automation', 'delivery_failing', $3, $4)`,
    [
      `hlpr_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(automation?.id),
      Number(channelAccount?.id),
    ],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.health_problems (public_id, organization_id, subject, kind, channel_connection_id)
     SELECT $1, $2, 'channel_connection', 'token_expiring', ca.channel_connection_id
     FROM app.channel_accounts ca WHERE ca.id = $3 AND ca.channel_connection_id IS NOT NULL`,
    [
      `hlpr_c${String(organization.id).padStart(20, '0')}`,
      organization.id,
      Number(channelAccount?.id),
    ],
  );
  // One account snapshot and one ended story of the account (feat-instagram-insights R2, R3).
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_insight_snapshots (public_id, organization_id, channel_account_id, subject, snapshot_date)
     VALUES ($1, $2, $3, 'account', current_date)`,
    [
      `igis_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(channelAccount?.id),
    ],
  );
  await operatorQuery.unsafe(
    `INSERT INTO app.instagram_story_insights (public_id, organization_id, channel_account_id, instagram_story_id, received_at)
     VALUES ($1, $2, $3, '18030000000000011', now())`,
    [
      `igsi_${String(organization.id).padStart(21, '0')}`,
      organization.id,
      Number(channelAccount?.id),
    ],
  );
  return { id: organization.id };
}

describe('Integration: tenant composite foreign keys (B2-5)', () => {
  let victim: { id: number };
  let other: { id: number };

  beforeAll(async () => {
    await cleanupDatabase();
    // Two organizations: the victim's rows are re-pointed at the other organization's records.
    victim = await seedOrganizationWithLinks();
    other = await seedOrganizationWithLinks();
  });

  it('keeps every converted constraint composite, on the organization column and the same delete action', async () => {
    const rows = rowsOf<{
      constraint_name: string;
      child_table: string;
      child_columns: string;
      parent_columns: string;
      parent_table: string;
      delete_action: string;
      delete_set_columns: string | null;
      is_validated: boolean;
    }>(
      await operatorQuery.unsafe(
        `
        SELECT c.conname AS constraint_name,
               c.conrelid::regclass::text AS child_table,
               (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                  FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS child_columns,
               (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                  FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS parent_columns,
               (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                  FROM unnest(c.confdelsetcols) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS delete_set_columns,
               c.confrelid::regclass::text AS parent_table,
               c.confdeltype::text AS delete_action,
               c.convalidated AS is_validated
          FROM pg_constraint c
         -- A partitioned table's parts carry a copy of its foreign key under the same name; the
         -- parent's (conparentid = 0) is the one declared.
         WHERE c.contype = 'f' AND c.conname = ANY($1) AND c.conparentid = 0
        `,
        [CONVERSIONS.map((conversion) => conversion.constraint)],
      ),
    );
    const byName = new Map(rows.map((row) => [row.constraint_name, row]));
    for (const conversion of CONVERSIONS) {
      const row = byName.get(conversion.constraint);
      expect(row, `${conversion.constraint} does not exist`).toBeDefined();
      expect(row?.child_table).toBe(conversion.table);
      expect(row?.child_columns).toBe(`organization_id,${conversion.column}`);
      expect(row?.parent_table).toBe(conversion.parent);
      expect(row?.parent_columns).toBe('organization_id,id');
      expect(row?.is_validated, `${conversion.constraint} was left NOT VALID`).toBe(true);
      expect(DELETE_ACTION_BY_CODE[row?.delete_action ?? '']).toBe(conversion.onDelete);
      // SET NULL names the link column alone: clearing organization_id would break its NOT NULL.
      expect(row?.delete_set_columns ?? null).toBe(
        conversion.onDelete === 'set null' ? conversion.column : null,
      );
    }

    // The single-column keys they replaced are gone: no converted column refers to its parent alone.
    const singleColumn = rowsOf<{ constraint_name: string }>(
      await operatorQuery.unsafe(
        `
        SELECT c.conname AS constraint_name
          FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         WHERE c.contype = 'f' AND cardinality(c.conkey) = 1
           AND c.conrelid::regclass::text || '.' || a.attname || '>' || c.confrelid::regclass::text = ANY($1)
        `,
        [
          CONVERSIONS.map(
            (conversion) => `${conversion.table}.${conversion.column}>${conversion.parent}`,
          ),
        ],
      ),
    );
    expect(singleColumn.map((row) => row.constraint_name)).toEqual([]);
  });

  it('names a run by (organization_id, id, started_at) from its run events, open keys and messages (AU36, AU37, SN17)', async () => {
    const rows = rowsOf<{ constraint_name: string; child_columns: string; parent_columns: string }>(
      await operatorQuery.unsafe(
        `
        SELECT c.conname AS constraint_name,
               (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                  FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS child_columns,
               (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                  FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS parent_columns
          FROM pg_constraint c
         WHERE c.contype = 'f' AND c.conparentid = 0 AND c.conname = ANY($1)
         ORDER BY c.conname
        `,
        [
          [
            'automation_run_events_automation_run_fk',
            'automation_run_open_keys_automation_run_fk',
            'instagram_outgoing_messages_automation_run_fk',
          ],
        ],
      ),
    );
    expect(rows).toEqual([
      {
        constraint_name: 'automation_run_events_automation_run_fk',
        child_columns: 'organization_id,automation_run_id,automation_run_started_at',
        parent_columns: 'organization_id,id,started_at',
      },
      {
        constraint_name: 'automation_run_open_keys_automation_run_fk',
        child_columns: 'organization_id,automation_run_id,automation_run_started_at',
        parent_columns: 'organization_id,id,started_at',
      },
      {
        constraint_name: 'instagram_outgoing_messages_automation_run_fk',
        child_columns: 'organization_id,automation_run_id,automation_run_started_at',
        parent_columns: 'organization_id,id,started_at',
      },
    ]);
  });

  it("names a property value's property by (organization_id, id, property_type), refusing another organization's property and another type (CPC1)", async () => {
    const rows = rowsOf<{
      constraint_name: string;
      child_table: string;
      child_columns: string;
      parent_table: string;
      parent_columns: string;
      delete_action: string;
      is_validated: boolean;
    }>(
      await operatorQuery.unsafe(
        `
        SELECT c.conname AS constraint_name,
               c.conrelid::regclass::text AS child_table,
               (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                  FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS child_columns,
               c.confrelid::regclass::text AS parent_table,
               (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                  FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS parent_columns,
               c.confdeltype::text AS delete_action,
               c.convalidated AS is_validated
          FROM pg_constraint c
         WHERE c.contype = 'f' AND c.conparentid = 0 AND c.conname = $1
        `,
        ['contact_property_values_contact_property_fk'],
      ),
    );
    expect(
      rows.map((row) => ({ ...row, delete_action: DELETE_ACTION_BY_CODE[row.delete_action] })),
    ).toEqual([
      {
        constraint_name: 'contact_property_values_contact_property_fk',
        child_table: 'app.contact_property_values',
        child_columns: 'organization_id,contact_property_id,property_type',
        parent_table: 'app.contact_properties',
        parent_columns: 'organization_id,id,property_type',
        delete_action: 'cascade',
        is_validated: true,
      },
    ]);

    const [foreignProperty] = rowsOf<{ id: number }>(
      await operatorQuery.unsafe(
        `SELECT id FROM app.contact_properties WHERE organization_id = $1 ORDER BY id LIMIT 1`,
        [other.id],
      ),
    );
    expect(foreignProperty, 'the seed creates no property in the other organization').toBeDefined();

    // Another organization's property of the same type.
    const crossOrganization = await operatorQuery
      .unsafe(
        `UPDATE app.contact_property_values SET contact_property_id = $1 WHERE organization_id = $2`,
        [foreignProperty?.id, victim.id],
      )
      .then(
        () => null,
        (error: unknown) => error as { code?: string; constraint?: string; message?: string },
      );
    expect(crossOrganization?.code, crossOrganization?.message).toBe('23503');
    expect(crossOrganization?.constraint).toBe('contact_property_values_contact_property_fk');

    // Its own property read as another type: the value fits the text CHECK, so only the key refuses.
    const otherType = await operatorQuery
      .unsafe(
        `UPDATE app.contact_property_values
            SET property_type = 'text', value_number = NULL, value_text = 'forty-two'
          WHERE organization_id = $1`,
        [victim.id],
      )
      .then(
        () => null,
        (error: unknown) => error as { code?: string; constraint?: string; message?: string },
      );
    expect(otherType?.code, otherType?.message).toBe('23503');
    expect(otherType?.constraint).toBe('contact_property_values_contact_property_fk');
  });

  it.each(
    CONVERSIONS.map((conversion) => [`${conversion.table}.${conversion.column}`, conversion]),
  )("refuses a %s that names another organization's record", async (_label, conversion) => {
    const { table, column, parent } = conversion;
    // A victim row, preferring one whose link is set.
    const [child] = rowsOf<{ location: string }>(
      await operatorQuery.unsafe(
        `SELECT ctid::text AS location FROM ${table}
            WHERE organization_id = $1
            ORDER BY (${column} IS NULL), ctid LIMIT 1`,
        [victim.id],
      ),
    );
    expect(child, `the seed creates no ${table} row`).toBeDefined();
    // A record of the other organization, preferring one no row links to yet (a link can be unique).
    const [foreignRecord] = rowsOf<{ id: number }>(
      await operatorQuery.unsafe(
        `SELECT p.id FROM ${parent} p
            WHERE p.organization_id = $1
            ORDER BY EXISTS (SELECT 1 FROM ${table} c WHERE c.${column} = p.id), p.id LIMIT 1`,
        [other.id],
      ),
    );
    expect(
      foreignRecord,
      `the seed creates no ${parent} row in the other organization`,
    ).toBeDefined();

    const failure = await operatorQuery
      .unsafe(`UPDATE ${table} SET ${column} = $1 WHERE ctid = $2::tid`, [
        foreignRecord?.id,
        child?.location,
      ])
      .then(
        () => null,
        (error: unknown) => error as { code?: string; constraint?: string; message?: string },
      );
    expect(
      failure,
      `${table}.${column} accepted another organization's ${parent} row`,
    ).not.toBeNull();
    expect(failure?.code, failure?.message).toBe('23503');
    expect(failure?.constraint).toBe(conversion.constraint);
  });
});
