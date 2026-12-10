import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import type { AutomationService } from './automation.service.js';
import type { AutomationTestService } from './automation-test.service.js';
import { createAutomationController } from './automation.controller.js';
import {
  automationIdParamsDto,
  createAutomationDto,
  deleteAutomationQueryDto,
  duplicateAutomationBodyDto,
  emptyAutomationActionDto,
  draftKeywordTestDto,
  keywordTestAutomationDto,
  listAutomationsQueryDto,
  pauseAutomationDto,
  updateAutomationDto,
} from './automation.dto.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import type { PlanGate } from '@/domains/billing/sub-domains/entitlement/entitlement.types.js';

/**
 * The automation's PRO parts as plan gates (`listAutomationFeatureParts`, AU34): a save of a live or
 * paused automation and its go-live may not turn on a part the plan lacks.
 */
const AUTOMATION_PRO_FEATURE_GATES = [
  'feature:email_ask',
  'feature:phone_ask',
  'feature:reply_like_person',
  'feature:multiple_public_reply_lines',
  'feature:message_versions',
] as const satisfies readonly PlanGate[];

/**
 * Returns the Fastify plugin that registers the automation routes (feat-instagram-dm-sending
 * routes-final § 4.A.7 — routes 27–35), mounted under `/api/v1/app`: list and save a draft
 * (`/automations`), read, save content and delete (`/automations/{automation_id}`), and the actions
 * `go-live`, `pause`, `duplicate` and `keyword-test`, and its failed messages' summary and retry
 * (routes 36–37, over sub-domain 6's message service — M6, ROUTE row R19), and the draft keyword
 * test `POST /automations/keyword-test` (feat-automation-triggers AT11 — `automation:read`, no
 * idempotency, saves nothing).
 *
 * @remarks
 * Gates (4.A.4): `automation:read` on 27, 29, 35, 36; `automation:create` on 28, 34;
 * `automation:update` on 30, 32, 33, 37; `automation:delete` on 31. Route 32 declares `read_only`
 * (AU4 (1), P10), so the one plan guard (`src/routes.ts`) runs on it first — create, edit, pause,
 * duplicate and delete stay open; every write declares its `config.planGate` (change-plan-gates
 * RG1). `X-Idempotency-Key` is required on 28, 34 and 37 (AU5); 32, 33 (state no-ops) and 35
 * (saves nothing) take none. The writes and route 35 carry the organization-scoped
 * rate limit; the reads ride the global limiter.
 */
export function automationRoutes({
  automationService,
  automationTestService,
}: {
  automationService: AutomationService;
  automationTestService: AutomationTestService;
}): FastifyPluginAsync {
  const controller = createAutomationController({
    service: automationService,
    testService: automationTestService,
  });

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/automations',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_READ)],
        schema: {
          summary: 'List automations',
          description:
            "Lists one channel account's automations (channel_account_id required — an unknown one gives an empty page) — draft, live and paused — each with its status, way to start, automatic stop, all-time runs started and % tapped (taps and typed answers over runs), last trigger time and when it was last edited. Filter by status and trigger_type (each comma-separated) and q (the name, any case); sort by created_at (default, newest first), name (A to Z) or last_triggered_at (never-triggered last either way), order asc or desc. meta.totals carries the account's live count and all-time runs started. A deleted automation is never listed. Each row's steps return the message versions, conditions and hello wait as saved, and target_scope may read any_live or next_live. Team organizations only. Requires AUTOMATION_READ permission.",
          tags: ['Automation'],
          querystring: listAutomationsQueryDto,
        },
      },
      controller.listAutomations,
    );
    zodApplication.post(
      '/automations',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_CREATE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.DRAFT },
        },
        schema: {
          summary: 'Save an automation draft',
          description:
            "Saves a draft automation on one of the organization's channel accounts: name, channel_account_id and trigger_type (one of 16 ways to start — mention starts on an @mention of the account, from mention_sources: caption, comment or both, the default) are required; every other field — the start fields, target, keywords, public reply and its pacing, and the steps object (hello, follow, email, phone, the message list, tags) — is optional and checked for shape only. Nothing is sent and nothing else is checked until go-live. 400 channel_account_id when the account is not the organization's; 409 instagram_not_connected when it is disconnected; 409 automation_ref_code_exists when another automation of the account holds the link name. A link automation without a link name gets a free one. Reply like a person starts on when the plan allows it: with at least 3 public reply lines at go-live it skips 20% of public replies at random and paces the rest per public_reply_hour_limit (10, 20, 30, 60 or 100 an hour; null = 60; 0 = no cap, only the account's 20-second gap). steps.tags.list is cleaned on every save (trimmed, inner spaces collapsed, a case-only repeat dropped — the first spelling kept) and steps.tags.when is written as sent (the only value; an older automation is answered sent). A list message may hold versions (1–3 bodies of its own kind, in place of its body — one is drawn per run; with the plan's message_versions off version 1 always goes) and a condition: always (the default) or no_reply (it goes only when she has not replied — a DM, story reply or tap — since the previous message; else it is skipped as replied and the run moves on). steps.hello.wait is now (the default), human (a random 30–90 seconds) or slow (5 minutes) before the hello. A live_comment automation's target_scope is any_live (every Live, the default — a stored any reads as any_live) or next_live (the first Live after go-live, then locked to it); a Live scope on another way to start answers 400. Team organizations only; a read-only plan may save drafts. Requires X-Idempotency-Key and AUTOMATION_CREATE permission.",
          tags: ['Automation'],
          body: createAutomationDto,
        },
      },
      controller.createAutomation,
    );
    zodApplication.get(
      '/automations/:automation_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_READ)],
        schema: {
          summary: 'Get an automation',
          description:
            "Returns one automation in full — its account, status, way to start and target, keywords, public reply, steps, automatic stop, counts (runs started, taps, typed answers, % tapped, and the same per step version), the PRO parts the plan ignores now, its chat link for a link automation, and who created and last changed it. steps return the message versions, conditions and hello wait as saved; a next_live automation's next_post_status (waiting, linked), next_post_linked_at and target_instagram_media_id say which Live it locked to. 404 automation_not_found when it is missing, deleted or another organization's. Team organizations only. Requires AUTOMATION_READ permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
        },
      },
      controller.getAutomation,
    );
    zodApplication.patch<{ Params: { automation_id: string } }>(
      '/automations/:automation_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { gates: AUTOMATION_PRO_FEATURE_GATES },
        },
        schema: {
          summary: 'Save automation content',
          description:
            "Saves any writable field (never status or channel_account_id; null clears a nullable field). A draft saves anything of the right shape. A live or paused automation must also pass the go-live content checks on the merged result — each problem is one errors[] item of a 400 whose field is the step path — and may not turn on a PRO part the plan lacks (403 plan_lacks_feature). A live one must also keep go-live's account checks for what the save changes — one live first-message and default-reply automation per account, the starter questions' live total at most 4 and none repeated, and every part it adds through the account's feature check — each problem one errors[] item of 409 automation_not_ready, as go-live answers; nothing is saved. The way to start changes only within its group (400 trigger_type); a linked next-post automation's target is fixed (409 next_post_already_linked); 409 automation_ref_code_exists when another automation of the account holds the link name. An optional expected_updated_at refuses a stale save with 409 record_changed. Waiting messages read the new text when they go. public_reply_hour_limit 0 means no cap; steps.tags.list is cleaned and steps.tags.when written as on create; message versions, condition, steps.hello.wait and the Live scopes (any_live, next_live) as on create, and a live save runs their content checks too (each version's own problems, count and versions_and_body on a message's versions, no_reply_first, live_wait_not_allowed). A message version a live save removes skips its waiting message (cancelled_by_owner). meta.warnings lists, for a live automation, the other live automations of the account with the same way to start that share a keyword — or that can answer the same messages because one of the two has no keywords (a comment kind, story reply or shared post) — each naming the one that answers: the newest go-live. Team organizations only. Requires AUTOMATION_UPDATE permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
          body: updateAutomationDto,
        },
      },
      controller.updateAutomation,
    );
    zodApplication.delete<{ Params: { automation_id: string } }>(
      '/automations/:automation_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_DELETE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.REMOVING },
        },
        schema: {
          summary: 'Delete an automation',
          description:
            "Deletes an automation from any status, at once: an optional reason (mistake, duplicate, not_needed, other — other needs a note); its open runs are cancelled (automation_deleted) in the same step; the contacts it collected stay. It is no longer listed or read; POST …/restore brings it back (a draft as a draft, else paused) until the purge removes it for good 180 days after the delete. 404 automation_not_found when it is missing, already deleted or another organization's. Team organizations only. Requires AUTOMATION_DELETE permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
          querystring: deleteAutomationQueryDto,
        },
      },
      controller.deleteAutomation,
    );
    zodApplication.post<{ Params: { automation_id: string } }>(
      '/automations/:automation_id/go-live',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: {
            gates: [
              'read_only',
              ...AUTOMATION_PRO_FEATURE_GATES,
              'feature:starter_questions',
              'limit:message_month_limit',
            ],
          },
        },
        schema: {
          summary: 'Go live',
          description:
            "Turns a draft or paused automation live after the full check: the account connected, the month limit not reached, the name, the way to start complete, keywords, starter questions (the account's live total at most 4), a free link name, one live first-message and default-reply automation per account, the hello (a 'sends your next step' button in every version), a comment start without a hello sending one plain text, the follow, email and phone asks, the message list (1–10, each complete — every version of it, 1–3 versions (count) and never versions beside a body (versions_and_body) —, the first never no_reply (no_reply_first), waits up to 23 hours, files uploaded and checked), on a live_comment automation a first DM that does not wait (live_wait_not_allowed: the hello's wait now, or with no hello or ask a first message without a wait), public reply lines (3 or more with Reply like a person), tags, and every part through the account's feature check (message_versions for a second version; card_images, a card picture, answers feature_not_offered until Meta's test passes). Every problem is listed at once as 409 automation_not_ready with errors[] (field, reason, message); when the month limit is reached its month_limit_reached item names the day sending resumes and the body carries it as resets_on. 403 organization_read_only while the plan has ended. A live automation answers as it is. Every go-live, a resume included, sets published_at: when live automations match the same event, the newest go-live answers. meta.warnings lists the other live automations with the same way to start that share a keyword or have none (each naming the one that now answers) and a private account on a comment kind — never a refusal. 409 automation_recently_changed (with retry_after_seconds and a Retry-After header) when its status changed under 10 seconds ago; already live answers 200 unchanged. A next_live automation starts waiting for the account's next Live. Strictly empty body. Team organizations only. Requires AUTOMATION_UPDATE permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
          body: emptyAutomationActionDto,
        },
      },
      controller.goLiveAutomation,
    );
    zodApplication.post<{ Params: { automation_id: string } }>(
      '/automations/:automation_id/pause',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.REMOVING },
        },
        schema: {
          summary: 'Pause an automation',
          description:
            'Pauses a live automation: mode keep (its waiting messages go on and people in the middle finish) or cancel (its waiting messages made until now are cancelled). A paused one with keep then cancel sets the cancel cut-off; the same mode again changes nothing. 409 transition_not_allowed for a draft; 409 automation_recently_changed (with retry_after_seconds and a Retry-After header) when a live one went live under 10 seconds ago. Allowed while the plan is read-only. Team organizations only. Requires AUTOMATION_UPDATE permission.',
          tags: ['Automation'],
          params: automationIdParamsDto,
          body: pauseAutomationDto,
        },
      },
      controller.pauseAutomation,
    );
    zodApplication.post<{ Params: { automation_id: string } }>(
      '/automations/:automation_id/duplicate',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_CREATE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.DRAFT },
        },
        schema: {
          summary: 'Duplicate an automation',
          description:
            "Copies an automation of any status as a draft named '<name> (copy)' on the same account: its settings and steps (files by the same uploads); counters, reply pacing, past-comment reads, the automatic stop and the next-post link are not copied, and a link automation gets a new free link name. An optional public_reply_texts (the save's rules: at most the line count, each 1 to the line length) replaces the copied public reply lines; without it they are copied as they are. 400 on any other field or a line breaking those rules. Team organizations only. Requires X-Idempotency-Key and AUTOMATION_CREATE permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
          body: duplicateAutomationBodyDto,
        },
      },
      controller.duplicateAutomation,
    );
    zodApplication.post<{ Params: { automation_id: string } }>(
      '/automations/:automation_id/restore',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_DELETE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: {
            open: 'brings a deleted automation back as a draft or paused — the plan is checked when it goes live',
          },
        },
        schema: {
          summary: 'Restore a deleted automation',
          description:
            "Brings a deleted automation back until the purge removes it for good (180 days after the delete): a draft stays a draft, a live or paused one comes back paused — go live again to start it. The delete reason and note are cleared; the runs the delete cancelled stay cancelled. When another automation of the account took its link name meanwhile, it gets a free one and meta.warnings carries ref_code_changed. 404 automation_not_found when it is missing, not deleted, already purged or another organization's; 409 automation_ref_code_exists in the rare race where another save takes the free link name in the same moment (retry). Strictly empty body. Team organizations only. Requires X-Idempotency-Key and AUTOMATION_DELETE permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
          body: emptyAutomationActionDto,
        },
      },
      controller.restoreAutomation,
    );
    zodApplication.get<{ Params: { automation_id: string } }>(
      '/automations/:automation_id/failed-messages/summary',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_READ)],
        schema: {
          summary: "Count an automation's failed messages",
          description:
            "Counts the automation's messages that failed in about the last 30 days (never the not-sure, skipped, expired or cancelled ones): how many can go again now, and how many cannot and why — too_old (an opening private reply past its comment's 7 days less 30 minutes, or a public reply or hide past 7 days), chat_closed (any other message while her 24-hour chat is closed), final_for_person (she blocked the account, cannot be found, gave no consent, another app answers her chat, or she opted out or her automations are paused), text_refused (the automation is still stopped for a refused text: fix the text first), broadcast and already_retried (each message goes again at most once). Changes nothing. 404 automation_not_found when it is not this organization's or was deleted. Team organizations only. Requires AUTOMATION_READ permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
        },
      },
      controller.summarizeAutomationFailedMessages,
    );
    zodApplication.post<{ Params: { automation_id: string } }>(
      '/automations/:automation_id/failed-messages/retry',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_UPDATE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { gates: ['limit:message_month_limit'] },
        },
        schema: {
          summary: "Retry an automation's failed messages",
          description:
            "Puts the automation's failed messages that can go again now (as the summary counts them) back in line, each at most once; they go through the normal sending limits and count in the month's messages when sent. A message that fails again stays failed; while the automation is stopped for a refused text nothing goes. Answers expected_retry_count and is_queued (false while the retry runs in the request). Strictly empty body. Needs X-Idempotency-Key. 404 automation_not_found when it is not this organization's or was deleted. Team organizations only. Requires AUTOMATION_UPDATE permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
          body: emptyAutomationActionDto,
        },
      },
      controller.retryAutomationFailedMessages,
    );
    zodApplication.post<{ Params: { automation_id: string } }>(
      '/automations/:automation_id/keyword-test',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_READ)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: 'a dry run — writes and sends nothing' },
        },
        schema: {
          summary: 'Test an automation',
          description:
            "Would this automation start? Runs a text (1–1,000 characters), or the stored comment instagram_comment_id (its text, post and commenter), through the same matching intake uses, under each automation's keyword_match (contains: the keyword inside the text; exact: the whole text, ignoring case, spaces and punctuation at the ends; similar: contains plus one wrong letter in words of 5 or more letters; any: every text on its own way) — for this automation and the account's live ones inside their active window now: whether it would start this automation, the keyword and exact or close, and which automation would answer first. source (comment, dm, story_reply) defaults from its way to start (comment for a stored comment). steps[] walks live → matched → allowed → started, each passed, stopped (with its reason) or not_checked: the post is checked with instagram_media_id (or the stored comment's), her paused, opted-out, waiting-for-email and once-per-post limits with contact_id (or the commenter); without them those steps are not_checked, never guessed. A draft or paused automation stops at live and still shows the rest; a live one outside its active window stops at live with outside_window. would_start is true when no step stopped — sending still depends on Meta, her chat window and pacing. Exactly one of text or instagram_comment_id. 404 automation_not_found, instagram_comment_not_found, contact_not_found. Saves and sends nothing. Team organizations only. Requires AUTOMATION_READ permission.",
          tags: ['Automation'],
          params: automationIdParamsDto,
          body: keywordTestAutomationDto,
        },
      },
      controller.testAutomationKeyword,
    );
    zodApplication.post(
      '/automations/keyword-test',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_READ)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: 'a dry run — writes and sends nothing' },
        },
        schema: {
          summary: 'Test a draft automation',
          description:
            "Would an unsaved draft start? Runs a text (1–1,000 characters) through the same matching intake uses for the draft's trigger_type, keywords (up to 50) and keyword_match (contains, exact, similar or any; default contains — no keywords on a comment, story-reply or shared-post way reads as any) on the channel account channel_account_id, and checks the account's live automations inside their active window now: a saved draft would be the newest, so a live keyword-matched automation answers first only when the draft matches without a keyword. source (comment, dm, story_reply) defaults from the trigger_type. The answer has the saved test's shape: is_match, the keyword and exact or close, first_answering_automation, reason (no_keyword, other_answers_first), steps[] with live, allowed and started not_checked (draft_not_saved) and would_start. 400 validation_failed when channel_account_id is not one of the organization's accounts. Saves and sends nothing. Team organizations only. Requires AUTOMATION_READ permission.",
          tags: ['Automation'],
          body: draftKeywordTestDto,
        },
      },
      controller.testDraftKeyword,
    );
  };
}
