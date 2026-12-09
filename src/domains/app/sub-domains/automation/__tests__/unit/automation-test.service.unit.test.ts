import { describe, expect, it, vi } from 'vitest';
import type {
  AutomationRepository,
  AutomationWithAccountRow,
} from '@/domains/app/sub-domains/automation/automation.repository.js';
import type { AutomationKeywordTestInput } from '@/domains/app/sub-domains/automation/automation.types.js';
import {
  type AutomationTestComment,
  type AutomationTestContact,
  AutomationTestService,
} from '@/domains/app/sub-domains/automation/automation-test.service.js';
import type { AutomationRunRepository } from '@/domains/app/sub-domains/automation/automation-run/automation-run.repository.js';
import type { AutomationRunOpenKeyRepository } from '@/domains/app/sub-domains/automation/automation-run/automation-run-open-key.repository.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
} from '@/infrastructure/database/contexts/database-context.js';
import { NotFoundError } from '@/shared/errors/index.js';

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: the unit of work runs the callback directly.
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({}),
    ),
  };
});

/**
 * Route 35 — "would this automation start?" (AU17; feat-never-silent routes-final § 2, AT1–AT5,
 * N-D19) with its repositories and ports faked: the keyword answer (match, first answering automation,
 * not live), then each step's state — the post, the comment gate, her once rule — `not_checked`
 * without the context, the stored comment's text and commenter, and the 404s. It writes nothing: the
 * fakes offer no write.
 */

const ORGANIZATION_ID = 7;
const AUTOMATION_PUBLIC_ID = 'aut_a1b2c3d4e5f6g7h8i9j0k';
const CONTACT_PUBLIC_ID = 'con_a1b2c3d4e5f6g7h8i9j0k';
const COMMENT_PUBLIC_ID = 'igco_a1b2c3d4e5f6g7h8i9j0k';
const CREATED_AT = new Date('2026-11-20T09:00:00.000Z');
const scope: OrganizationPrincipalDatabaseScope = PRINCIPAL_SCOPE.VERIFIED({
  organizationPublicId: 'org_a1b2c3d4e5f6g7h8i9j0k',
});

function automationRow(
  overrides: Partial<AutomationWithAccountRow> = {},
): AutomationWithAccountRow {
  return {
    id: 11,
    public_id: AUTOMATION_PUBLIC_ID,
    organization_id: ORGANIZATION_ID,
    channel_account_id: 5,
    channel_account_public_id: 'cha_k7x9m2pqr4w8n1v3a1b2c',
    name: 'Guide',
    status: 'live',
    trigger_type: 'comment',
    also_start_from: [],
    target_scope: 'any',
    target_instagram_media_id: null,
    target_starts_at: null,
    target_ends_at: null,
    keywords: ['guide'],
    default_reply_mode: null,
    published_at: CREATED_AT,
    deleted_at: null,
    created_at: CREATED_AT,
    ...overrides,
  } as AutomationWithAccountRow;
}

const ACCOUNT = {
  is_comment_reply_trigger_enabled: false,
  is_once_per_person_per_post_enabled: true,
  time_zone: 'Asia/Calcutta',
} as AutomationRunChannelAccount;

const FREE_CONTACT: AutomationTestContact = { id: 21, isPaused: false, isOptedOut: false };

function setup({
  stored = automationRow() as AutomationWithAccountRow | null,
  liveOfAccount = [] as AutomationWithAccountRow[],
  comment = null as AutomationTestComment | null,
  contact = null as AutomationTestContact | null,
  hasSent = false,
  hasEmailWait = false,
  openRunOnceKey = null as string | null,
}: {
  stored?: AutomationWithAccountRow | null;
  liveOfAccount?: AutomationWithAccountRow[];
  comment?: AutomationTestComment | null;
  contact?: AutomationTestContact | null;
  hasSent?: boolean;
  hasEmailWait?: boolean;
  openRunOnceKey?: string | null;
} = {}) {
  const runRepository = {
    hasDirectMessageForOnceKey: vi.fn(async (_input: { onceKey: string }) => hasSent),
    hasEmailWaitOfOtherAutomation: vi.fn(async () => hasEmailWait),
    findByKey: vi.fn(async () => (openRunOnceKey === null ? null : { once_key: openRunOnceKey })),
  };
  const service = new AutomationTestService({
    organizationService: {
      requireOrganizationByPublicId: vi.fn(async () => ({ id: ORGANIZATION_ID, type: 'TEAM' })),
    } as unknown as Pick<OrganizationService, 'requireOrganizationByPublicId'>,
    channelAccountService: { readAutomationRunAccount: vi.fn(async () => ACCOUNT) },
    readComment: vi.fn(async () => comment),
    readContact: vi.fn(async () => contact),
    automationRepository: {
      findLiveByPublicId: vi.fn(async () => stored),
      listLiveOfAccount: vi.fn(async () => liveOfAccount),
    } as unknown as AutomationRepository,
    runRepository: runRepository as unknown as AutomationRunRepository,
    openKeyRepository: {
      findForAutomationAndContact: vi.fn(async () =>
        openRunOnceKey === null
          ? null
          : { automation_run_id: 1, automation_run_started_at: CREATED_AT },
      ),
    } as unknown as AutomationRunOpenKeyRepository,
  });
  return { service, runRepository };
}

function input(overrides: Partial<AutomationKeywordTestInput> = {}): AutomationKeywordTestInput {
  return {
    scope,
    automationPublicId: AUTOMATION_PUBLIC_ID,
    text: 'send me the guide',
    source: undefined,
    commentPublicId: undefined,
    mediaId: undefined,
    contactPublicId: undefined,
    ...overrides,
  };
}

/** The steps as `[step, state, reason]`. */
function shapeOf(steps: Array<{ step: string; state: string; reason: string | null }>) {
  return steps.map((each) => [each.step, each.state, each.reason]);
}

describe('AutomationTestService.testAutomationKeyword (route 35) — the keyword answer', () => {
  it('matches when this live automation answers first', async () => {
    const stored = automationRow();
    const { service } = setup({ stored, liveOfAccount: [stored] });

    await expect(service.testAutomationKeyword(input())).resolves.toMatchObject({
      is_match: true,
      matched_keyword: 'guide',
      match_kind: 'exact',
      first_answering_automation: { id: AUTOMATION_PUBLIC_ID, name: 'Guide' },
      reason: null,
    });
  });

  it('names the automation that would answer first — the first in the newest-go-live order — and stops matched there', async () => {
    const stored = automationRow();
    const newer = automationRow({
      id: 3,
      public_id: 'aut_newer000000000000000',
      name: 'Newer',
      published_at: new Date(CREATED_AT.getTime() + 60_000),
    });
    // listLiveOfAccount reads newest go-live first (change-automation-lifecycle AL5).
    const { service } = setup({ stored, liveOfAccount: [newer, stored] });

    const result = await service.testAutomationKeyword(input({ text: 'guide please' }));
    expect(result).toMatchObject({
      is_match: false,
      matched_keyword: 'guide',
      first_answering_automation: { id: 'aut_newer000000000000000', name: 'Newer' },
      reason: 'other_answers_first',
      would_start: false,
    });
    expect(result.steps[1]).toEqual({
      step: 'matched',
      state: 'stopped',
      reason: 'other_answers_first',
    });
  });

  it('reports not_live for a paused automation whose keyword matches, and still shows the rest (AT5)', async () => {
    const { service } = setup({ stored: automationRow({ status: 'paused' }) });

    const result = await service.testAutomationKeyword(input({ text: 'guide' }));
    expect(result).toMatchObject({
      is_match: false,
      matched_keyword: 'guide',
      first_answering_automation: null,
      reason: 'not_live',
      would_start: false,
    });
    expect(shapeOf(result.steps)).toEqual([
      ['live', 'stopped', 'automation_not_live'],
      ['matched', 'passed', null],
      ['allowed', 'not_checked', 'contact_not_given'],
      ['started', 'not_checked', 'contact_not_given'],
    ]);
  });

  it('reports no_keyword when nothing matches', async () => {
    const stored = automationRow();
    const { service } = setup({ stored, liveOfAccount: [stored] });

    const result = await service.testAutomationKeyword(input({ text: 'hello there' }));
    expect(result).toMatchObject({
      is_match: false,
      matched_keyword: null,
      match_kind: null,
      reason: 'no_keyword',
    });
    expect(result.steps[1]).toMatchObject({ state: 'stopped', reason: 'no_keyword' });
  });

  it('never matches a DM source against a comment automation', async () => {
    const stored = automationRow();
    const { service } = setup({ stored, liveOfAccount: [stored] });

    await expect(
      service.testAutomationKeyword(input({ text: 'guide', source: 'dm' })),
    ).resolves.toMatchObject({ is_match: false, reason: 'no_keyword' });
  });

  it('answers 404 automation_not_found for a missing or another organization’s automation', async () => {
    const { service } = setup({ stored: null });

    await expect(service.testAutomationKeyword(input())).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('AutomationTestService.testAutomationKeyword (route 35) — the steps (AT1–AT3)', () => {
  it('passes every step for a free contact, would_start true', async () => {
    const stored = automationRow();
    const { service } = setup({ stored, liveOfAccount: [stored], contact: FREE_CONTACT });

    const result = await service.testAutomationKeyword(
      input({ contactPublicId: CONTACT_PUBLIC_ID }),
    );
    expect(shapeOf(result.steps)).toEqual([
      ['live', 'passed', null],
      ['matched', 'passed', null],
      ['allowed', 'passed', null],
      ['started', 'passed', null],
    ]);
    expect(result.would_start).toBe(true);
    expect(result.checked_with).toEqual({
      text: 'send me the guide',
      instagram_comment_id: null,
      instagram_media_id: null,
      contact_id: CONTACT_PUBLIC_ID,
    });
  });

  it('checks a post-scoped automation against the post: other_post, or not_checked without it', async () => {
    const stored = automationRow({ target_scope: 'specific', target_instagram_media_id: '179001' });
    const withoutPost = await setup({
      stored,
      liveOfAccount: [stored],
    }).service.testAutomationKeyword(input());
    expect(withoutPost.steps[1]).toEqual({
      step: 'matched',
      state: 'not_checked',
      reason: 'post_not_given',
    });
    expect(withoutPost.would_start).toBe(true);
    const otherPost = await setup({
      stored,
      liveOfAccount: [stored],
    }).service.testAutomationKeyword(input({ mediaId: '179002' }));
    expect(otherPost.steps[1]).toEqual({ step: 'matched', state: 'stopped', reason: 'other_post' });
    const samePost = await setup({ stored, liveOfAccount: [stored] }).service.testAutomationKeyword(
      input({ mediaId: '179001' }),
    );
    expect(samePost.steps[1]).toMatchObject({ state: 'passed' });
  });

  it('stops at allowed for her limits: paused, opted out without keywords, waiting for another email', async () => {
    const stored = automationRow();
    const paused = await setup({
      stored,
      liveOfAccount: [stored],
      contact: { ...FREE_CONTACT, isPaused: true },
    }).service.testAutomationKeyword(input({ contactPublicId: CONTACT_PUBLIC_ID }));
    expect(paused.steps[2]).toMatchObject({ state: 'stopped', reason: 'contact_excluded' });

    const noKeywords = automationRow({ keywords: [] });
    const optedOut = await setup({
      stored: noKeywords,
      liveOfAccount: [noKeywords],
      contact: { ...FREE_CONTACT, isOptedOut: true },
    }).service.testAutomationKeyword(input({ contactPublicId: CONTACT_PUBLIC_ID }));
    expect(optedOut.steps[2]).toMatchObject({ state: 'stopped', reason: 'opted_out' });

    // A keyword comment restarts an opted-out person (D49).
    const restarted = await setup({
      stored,
      liveOfAccount: [stored],
      contact: { ...FREE_CONTACT, isOptedOut: true },
    }).service.testAutomationKeyword(input({ contactPublicId: CONTACT_PUBLIC_ID }));
    expect(restarted.steps[2]).toMatchObject({ state: 'passed' });

    const waiting = await setup({
      stored,
      liveOfAccount: [stored],
      contact: FREE_CONTACT,
      hasEmailWait: true,
    }).service.testAutomationKeyword(input({ contactPublicId: CONTACT_PUBLIC_ID }));
    expect(waiting.steps[2]).toMatchObject({ state: 'stopped', reason: 'waiting_for_other_email' });
  });

  it("stops at started for her once rule: a sent run under the post's key", async () => {
    const stored = automationRow();
    const { service, runRepository } = setup({
      stored,
      liveOfAccount: [stored],
      contact: FREE_CONTACT,
      hasSent: true,
    });

    const result = await service.testAutomationKeyword(
      input({ contactPublicId: CONTACT_PUBLIC_ID, mediaId: '179001' }),
    );
    expect(result.steps[3]).toEqual({ step: 'started', state: 'stopped', reason: 'once_per_post' });
    // Once per person per post: the key is the post, the engine's own `buildOnceKey`.
    expect(runRepository.hasDirectMessageForOnceKey.mock.calls[0]?.[0].onceKey).toBe('179001');
  });

  it('holds a keyword DM while her other run is open (run_in_progress); a comment replaces it', async () => {
    const dm = automationRow({ trigger_type: 'dm_keyword' });
    const held = await setup({
      stored: dm,
      liveOfAccount: [dm],
      contact: FREE_CONTACT,
      openRunOnceKey: 'other-key',
    }).service.testAutomationKeyword(input({ contactPublicId: CONTACT_PUBLIC_ID }));
    expect(held.steps[3]).toMatchObject({ state: 'stopped', reason: 'run_in_progress' });

    const comment = automationRow();
    const replaced = await setup({
      stored: comment,
      liveOfAccount: [comment],
      contact: FREE_CONTACT,
      openRunOnceKey: 'other-key',
    }).service.testAutomationKeyword(input({ contactPublicId: CONTACT_PUBLIC_ID }));
    expect(replaced.steps[3]).toMatchObject({ state: 'passed' });
  });

  it('marks allowed and started not_checked for a kind outside the gate check', async () => {
    const story = automationRow({ trigger_type: 'story_reply', keywords: [] });
    const result = await setup({
      stored: story,
      liveOfAccount: [story],
      contact: FREE_CONTACT,
    }).service.testAutomationKeyword(input({ contactPublicId: CONTACT_PUBLIC_ID }));
    expect(shapeOf(result.steps).slice(2)).toEqual([
      ['allowed', 'not_checked', 'kind_not_checked'],
      ['started', 'not_checked', 'kind_not_checked'],
    ]);
  });
});

describe('AutomationTestService.testAutomationKeyword (route 35) — a stored comment (AT3)', () => {
  const STORED_COMMENT: AutomationTestComment = {
    instagramCommentId: '17800000000000001',
    mediaId: '179001',
    mediaPublishedAt: CREATED_AT,
    text: 'guide please',
    isThreadReply: true,
    contactPublicId: CONTACT_PUBLIC_ID,
  };

  it("uses the comment's text, post and commenter; a thread reply stops while thread replies are off", async () => {
    const stored = automationRow();
    const result = await setup({
      stored,
      liveOfAccount: [stored],
      comment: STORED_COMMENT,
      contact: FREE_CONTACT,
    }).service.testAutomationKeyword(
      input({ text: undefined, commentPublicId: COMMENT_PUBLIC_ID }),
    );
    expect(result.checked_with).toEqual({
      text: 'guide please',
      instagram_comment_id: COMMENT_PUBLIC_ID,
      instagram_media_id: '179001',
      contact_id: CONTACT_PUBLIC_ID,
    });
    expect(result.matched_keyword).toBe('guide');
    expect(result.steps[2]).toEqual({
      step: 'allowed',
      state: 'stopped',
      reason: 'thread_reply_off',
    });
  });

  it('answers 404 for a comment or contact that does not resolve', async () => {
    await expect(
      setup().service.testAutomationKeyword(
        input({ text: undefined, commentPublicId: COMMENT_PUBLIC_ID }),
      ),
    ).rejects.toMatchObject({ reason: 'instagram_comment_not_found' });
    await expect(
      setup().service.testAutomationKeyword(input({ contactPublicId: CONTACT_PUBLIC_ID })),
    ).rejects.toMatchObject({ reason: 'contact_not_found' });
  });
});

describe('AutomationTestService — the active window and the draft test (feat-automation-triggers AT5, AT11)', () => {
  const NOW = new Date('2026-12-09T12:00:00.000Z');

  it('stops a live automation outside its window at live (outside_window), and skips such live ones as first', async () => {
    const upcoming = automationRow({
      active_starts_at: new Date('2026-12-10T00:00:00.000Z'),
      active_ends_at: null,
    } as Partial<AutomationWithAccountRow>);
    const ended = automationRow({
      id: 3,
      public_id: 'aut_ended000000000000000',
      active_starts_at: null,
      active_ends_at: new Date('2026-12-09T11:00:00.000Z'),
    } as Partial<AutomationWithAccountRow>);
    const { service } = setup({ stored: upcoming, liveOfAccount: [ended, upcoming] });

    const result = await service.testAutomationKeyword({ ...input(), now: NOW });
    expect(result).toMatchObject({
      is_match: false,
      reason: 'outside_window',
      // The ended one is outside its window too, so nothing answers first.
      first_answering_automation: null,
      would_start: false,
    });
    expect(result.steps[0]).toEqual({ step: 'live', state: 'stopped', reason: 'outside_window' });
  });

  function draftInput(overrides: Record<string, unknown> = {}) {
    return {
      scope,
      channelAccountPublicId: 'cha_k7x9m2pqr4w8n1v3a1b2c',
      triggerType: 'comment' as const,
      keywords: ['guide'],
      keywordMatch: 'contains' as const,
      text: 'send me the guide',
      source: undefined,
      now: NOW,
      ...overrides,
    };
  }

  it('matches a keyword draft first: a saved draft would be the newest', async () => {
    const { service } = setup({ liveOfAccount: [automationRow()] });

    const result = await service.testDraftKeyword(draftInput());
    expect(result).toMatchObject({
      is_match: true,
      matched_keyword: 'guide',
      first_answering_automation: null,
      reason: null,
      would_start: true,
    });
    expect(shapeOf(result.steps)).toEqual([
      ['live', 'not_checked', 'draft_not_saved'],
      ['matched', 'passed', null],
      ['allowed', 'not_checked', 'draft_not_saved'],
      ['started', 'not_checked', 'draft_not_saved'],
    ]);
  });

  it('lets a live keyword automation answer before an `any` draft (T-D9)', async () => {
    const { service } = setup({ liveOfAccount: [automationRow()] });

    const result = await service.testDraftKeyword(
      draftInput({ keywords: [], keywordMatch: 'any' }),
    );
    expect(result).toMatchObject({
      is_match: false,
      matched_keyword: null,
      first_answering_automation: { id: AUTOMATION_PUBLIC_ID, name: 'Guide' },
      reason: 'other_answers_first',
    });
  });

  it('reads the mode: `exact` needs the whole text', async () => {
    const { service } = setup();

    await expect(
      service.testDraftKeyword(draftInput({ keywordMatch: 'exact', text: 'the guide' })),
    ).resolves.toMatchObject({ is_match: false, reason: 'no_keyword' });
    await expect(
      service.testDraftKeyword(draftInput({ keywordMatch: 'exact', text: ' Guide! ' })),
    ).resolves.toMatchObject({ is_match: true, match_kind: 'exact' });
  });

  it("answers a field error for an account that is not the organization's", async () => {
    const { service } = setup();
    (
      service as unknown as {
        dependencies: { channelAccountService: { readAutomationRunAccount: () => unknown } };
      }
    ).dependencies.channelAccountService.readAutomationRunAccount = vi.fn(async () => null);

    await expect(service.testDraftKeyword(draftInput())).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});
