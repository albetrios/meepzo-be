import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import {
  getPostgresConstraintName,
  getPostgresErrorCode,
} from '@/shared/utils/infrastructure/postgres-error.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import {
  type AutomationFixtureOverrides,
  createTestAutomationService,
  completeAutomationSteps,
  insertAutomation,
  readAutomationRow,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The shared automations' own SQL against the database (feat-instagram-dm-sending routes-final
 * § 4.A.3 — AU9, AU19, AU20): the table's go-live CHECKs on a live row only, the per-account unique
 * `ref_code`, the 16 count slots summed and kept after a run is gone, "next post" linking with no end
 * date, and the two contact keys this migration adds (`ON DELETE SET NULL (<column>)`). Every
 * statement runs in the organization's own context, so the suite also holds under
 * `pnpm test:rls-role`.
 */
describe('AutomationRepository and AutomationCountRepository (database)', () => {
  let organization: { id: number; public_id: string; type: string };
  let account: { id: number; public_id: string; channel_account_id: number };

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
  });

  const scope = () => PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id });

  function insertOwn(overrides: AutomationFixtureOverrides = {}) {
    return insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      ...overrides,
    });
  }

  /** The constraint a failing insert broke. */
  async function brokenConstraint(insert: Promise<unknown>): Promise<string | undefined> {
    try {
      await insert;
    } catch (error) {
      expect(getPostgresErrorCode(error)).toMatch(/^23/);
      return getPostgresConstraintName(error);
    }
    return undefined;
  }

  it('lets a draft hold anything and refuses a live row that breaks a go-live rule (AU9, P2)', async () => {
    const helloWithoutNext = {
      hello: {
        on: true,
        versions: [
          {
            text: 'Hi',
            buttons: [{ title: 'Shop', action: 'link' as const, url: 'https://x.example' }],
          },
        ],
      },
      messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Here' }],
    };
    expect(
      await brokenConstraint(insertOwn({ status: 'draft', steps: helloWithoutNext })),
    ).toBeUndefined();
    expect(await brokenConstraint(insertOwn({ status: 'live', steps: helloWithoutNext }))).toBe(
      'chk_automations_live_hello_next_button',
    );
    expect(await brokenConstraint(insertOwn({ status: 'live', steps: { messages: [] } }))).toBe(
      'chk_automations_live_messages',
    );
    expect(
      await brokenConstraint(
        insertOwn({ status: 'live', trigger_type: 'ref_link', steps: completeAutomationSteps() }),
      ),
    ).toBe('chk_automations_live_trigger_fields');
  });

  it('keeps any_live and next_live to Live comments, with the next rules (feat-automation-messages AM9, M-D24)', async () => {
    const live = { status: 'live', steps: completeAutomationSteps() } as const;
    const liveComment = { ...live, trigger_type: 'live_comment' } as const;
    expect(
      await brokenConstraint(insertOwn({ ...liveComment, target_scope: 'any_live' })),
    ).toBeUndefined();
    // The previous release's any stays accepted for one release (expand / contract).
    expect(
      await brokenConstraint(insertOwn({ ...liveComment, target_scope: 'any' })),
    ).toBeUndefined();
    expect(await brokenConstraint(insertOwn({ ...live, target_scope: 'any_live' }))).toBe(
      'chk_automations_live_target',
    );
    expect(
      await brokenConstraint(
        insertOwn({
          ...liveComment,
          target_scope: 'any_live',
          target_instagram_media_id: '17900000000000001',
        }),
      ),
    ).toBe('chk_automations_live_target');
    expect(await brokenConstraint(insertOwn({ ...liveComment, target_scope: 'specific' }))).toBe(
      'chk_automations_live_target',
    );
    // next_live: waiting from go-live with no end; linked holds the locked Live's media id.
    expect(await brokenConstraint(insertOwn({ ...liveComment, target_scope: 'next_live' }))).toBe(
      'chk_automations_live_next_post',
    );
    expect(
      await brokenConstraint(
        insertOwn({
          ...liveComment,
          target_scope: 'next_live',
          next_post_status: 'waiting',
          target_starts_at: new Date(),
        }),
      ),
    ).toBeUndefined();
    expect(
      await brokenConstraint(
        insertOwn({
          ...liveComment,
          target_scope: 'next_live',
          next_post_status: 'linked',
          next_post_linked_at: new Date(),
          target_starts_at: new Date(),
        }),
      ),
    ).toBe('chk_automations_live_next_post');
  });

  it('keeps a ref code unique per account, drafts included (D43, AC-6.12)', async () => {
    await insertOwn({ trigger_type: 'ref_link', ref_code: 'spring' });
    expect(
      await brokenConstraint(insertOwn({ trigger_type: 'ref_link', ref_code: 'spring' })),
    ).toBe('idx_automations_account_ref_code');
    const other = await insertInstagramAccount({ organizationId: organization.id });
    await insertAutomation({
      organizationId: organization.id,
      channelAccountId: other.channel_account_id,
      trigger_type: 'ref_link',
      ref_code: 'spring',
    });
  });

  it('offers the run engine only the live automations whose active window holds the event time (feat-automation-triggers AT5, T-D30)', async () => {
    const at = new Date('2026-12-10T12:00:00.000Z');
    const hour = 60 * 60 * 1000;
    const always = await insertOwn({ status: 'live', name: 'Always' });
    const active = await insertOwn({
      status: 'live',
      name: 'Active',
      active_starts_at: at,
      active_ends_at: new Date(at.getTime() + hour),
    });
    await insertOwn({
      status: 'live',
      name: 'Upcoming',
      active_starts_at: new Date(at.getTime() + 1),
    });
    await insertOwn({ status: 'live', name: 'Ended', active_ends_at: at });
    const names = await withAppDatabaseContext({
      scope: scope(),
      callback: async () =>
        (
          await new AutomationRepository().listRunCandidates({
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            at,
          })
        ).map((row) => row.name),
    });
    expect(names.sort()).toEqual([active.name, always.name].sort());
  });

  it('sums the 16 count slots and keeps them after the run is gone (AU19, AC-6.22 groundwork)', async () => {
    const automation = await insertOwn({ status: 'live', steps: completeAutomationSteps() });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const counts = new AutomationCountService(new AutomationCountRepository());
    const runIds: number[] = [];
    for (let index = 0; index < 20; index += 1) {
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
        status: 'completed',
        completed_at: new Date(),
        waiting_for: null,
        waiting_since_at: null,
      });
      runIds.push(run.id);
      await counts.increment({
        scope: scope(),
        increment: {
          organizationId: organization.id,
          automationId: automation.id,
          automationRunId: run.id,
          counter: 'runs_started',
          versionKey: 'hello.1',
        },
      });
    }
    await counts.increment({
      scope: scope(),
      increment: {
        organizationId: organization.id,
        automationId: automation.id,
        automationRunId: runIds[0] ?? 0,
        counter: 'taps',
        versionKey: 'hello.1',
      },
    });
    const slotRows = await operatorQuery<Array<{ total: string }>>`
      SELECT count(*)::text AS total FROM app.automation_counts WHERE automation_id = ${automation.id}`;
    expect(Number(slotRows[0]?.total)).toBeLessThanOrEqual(16);
    await operatorQuery`DELETE FROM app.automation_runs WHERE automation_id = ${automation.id}`;
    const summed = await counts.readCounts({
      scope: scope(),
      organizationId: organization.id,
      automationIds: [automation.id],
    });
    expect(summed.get(automation.id)).toEqual({
      runs_started: 20,
      taps: 1,
      typed_answers: 0,
      tapped_percent: 5,
      by_version: { 'hello.1': { runs_started: 20, taps: 1, typed_answers: 0 } },
    });
  });

  it('links the first post after go-live with no end date; a repeat changes nothing (AU20, P12)', async () => {
    const waiting = await insertOwn({
      status: 'live',
      target_scope: 'next',
      target_starts_at: new Date(Date.now() - MILLISECONDS_PER_DAY),
      next_post_status: 'waiting',
      steps: completeAutomationSteps(),
    });
    const service = createTestAutomationService({
      organizationService: {
        requireOrganizationByPublicId: async () => organization,
      } as unknown as OrganizationService,
    });
    const before = await service.linkNextPostAutomations({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      instagramMediaId: '18000000000000001',
      publishedAt: new Date(Date.now() - 2 * MILLISECONDS_PER_DAY),
    });
    expect(before).toEqual([]);
    const linked = await service.linkNextPostAutomations({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      instagramMediaId: '18000000000000002',
      publishedAt: new Date(Date.now() + 30 * MILLISECONDS_PER_DAY),
    });
    expect(linked).toEqual([waiting.public_id]);
    expect(await readAutomationRow(waiting.public_id)).toMatchObject({
      next_post_status: 'linked',
      target_instagram_media_id: '18000000000000002',
    });
    const again = await service.linkNextPostAutomations({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      instagramMediaId: '18000000000000003',
      publishedAt: new Date(),
    });
    expect(again).toEqual([]);
  });

  it('locks a waiting next_live to the first Live commented at or after its go-live, never a post (feat-automation-messages AM9)', async () => {
    const goLiveAt = new Date(Date.now() - MILLISECONDS_PER_DAY);
    const nextLive = await insertOwn({
      status: 'live',
      trigger_type: 'live_comment',
      target_scope: 'next_live',
      target_starts_at: goLiveAt,
      next_post_status: 'waiting',
      steps: completeAutomationSteps(),
    });
    const nextPost = await insertOwn({
      status: 'live',
      target_scope: 'next',
      target_starts_at: goLiveAt,
      next_post_status: 'waiting',
      steps: completeAutomationSteps(),
    });
    const link = (input: {
      instagramMediaId: string;
      publishedAt: Date;
      targetScope?: 'next' | 'next_live';
    }) =>
      withAppDatabaseContext({
        scope: scope(),
        callback: () =>
          new AutomationRepository().linkNextPost({
            organizationId: organization.id,
            channelAccountPublicId: account.public_id,
            ...input,
          }),
      });
    // A Live comment before the go-live takes nothing.
    expect(
      await link({
        instagramMediaId: '18000000000000010',
        publishedAt: new Date(goLiveAt.getTime() - 1),
        targetScope: 'next_live',
      }),
    ).toEqual([]);
    // A new post links only the post's `next`, never the Live's `next_live`.
    expect(await link({ instagramMediaId: '18000000000000011', publishedAt: new Date() })).toEqual([
      nextPost.public_id,
    ]);
    expect((await readAutomationRow(nextLive.public_id))?.next_post_status).toBe('waiting');
    // Live X commented after go-live locks it; Live Y never does.
    expect(
      await link({
        instagramMediaId: '18000000000000012',
        publishedAt: new Date(),
        targetScope: 'next_live',
      }),
    ).toEqual([nextLive.public_id]);
    expect(await readAutomationRow(nextLive.public_id)).toMatchObject({
      next_post_status: 'linked',
      target_instagram_media_id: '18000000000000012',
    });
    expect(
      await link({
        instagramMediaId: '18000000000000013',
        publishedAt: new Date(),
        targetScope: 'next_live',
      }),
    ).toEqual([]);
    expect((await readAutomationRow(nextLive.public_id))?.target_instagram_media_id).toBe(
      '18000000000000012',
    );
  });

  it('locks every waiting next_live of the account to the same Live in one statement (feat-automation-messages AM9)', async () => {
    const goLiveAt = new Date(Date.now() - MILLISECONDS_PER_DAY);
    const waitingOf = (name: string) =>
      insertOwn({
        name,
        status: 'live',
        trigger_type: 'live_comment',
        target_scope: 'next_live',
        target_starts_at: goLiveAt,
        next_post_status: 'waiting',
        steps: completeAutomationSteps(),
      });
    const first = await waitingOf('First');
    const second = await waitingOf('Second');
    const linked = await withAppDatabaseContext({
      scope: scope(),
      callback: () =>
        new AutomationRepository().linkNextPost({
          organizationId: organization.id,
          channelAccountPublicId: account.public_id,
          instagramMediaId: '18000000000000020',
          publishedAt: new Date(),
          targetScope: 'next_live',
        }),
    });
    expect(linked.sort()).toEqual([first.public_id, second.public_id].sort());
  });

  it('sets the two contact keys null when an automation is purged (§ 4.3, R10, R11)', async () => {
    const automation = await insertOwn({ deleted_at: new Date(), delete_reason: 'mistake' });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      first_automation_id: automation.id,
    });
    await operatorQuery`
      INSERT INTO app.contact_tag_events (organization_id, channel_account_id, contact_id, tag, kind, source, source_automation_id)
      VALUES (${organization.id}, ${account.channel_account_id}, ${contact.id}, 'vip', 'added', 'automation', ${automation.id})`;
    await operatorQuery`DELETE FROM app.automations WHERE id = ${automation.id}`;
    const rows = await operatorQuery<
      Array<{ first_automation_id: string | null; organization_id: string }>
    >`
      SELECT first_automation_id, organization_id FROM app.contacts WHERE id = ${contact.id}`;
    expect(rows[0]).toMatchObject({
      first_automation_id: null,
      organization_id: String(organization.id),
    });
    const events = await operatorQuery<Array<{ source_automation_id: string | null }>>`
      SELECT source_automation_id FROM app.contact_tag_events WHERE contact_id = ${contact.id}`;
    expect(events[0]?.source_automation_id).toBeNull();
  });
});
