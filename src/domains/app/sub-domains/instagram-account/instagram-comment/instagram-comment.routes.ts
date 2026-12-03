import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import { createInstagramCommentController } from './instagram-comment.controller.js';
import {
  emptyInstagramCommentActionBodyDto,
  instagramCommentAccountParamsDto,
  instagramCommentParamsDto,
  listInstagramCommentsQueryDto,
  replyToInstagramCommentBodyDto,
} from './instagram-comment.dto.js';
import type { InstagramCommentService } from './instagram-comment.service.js';

/** The organization-scoped rate limit and the plan-gate reason every comment write carries. */
const COMMENT_WRITE_RATE_LIMIT_CONFIG = {
  ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
  planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
};

/**
 * Returns the Fastify plugin that registers the comment inbox routes (feat-instagram-engage
 * routes-final § 1 — ROUTE row R3), mounted under `/api/v1/app`: the list (175), reply (176), hide
 * (177), unhide (178) and delete (179) — and the comment's automation outcomes (feat-automation-health
 * route 2, `instagram-account:read`).
 *
 * @remarks
 * Gates (§ 1.4): `instagram-account:read` on 175; `instagram-comment:manage` on 176–179. Route 176
 * needs `X-Idempotency-Key` (`idempotencyRequired`); 177–179 are safe to repeat (a repeat changes
 * nothing). The writes carry the organization-scoped rate limit and the open plan gate (the team's
 * answers never count against the plan, as the inbox's); the read rides the global limiter.
 */
export function instagramCommentRoutes(service: InstagramCommentService): FastifyPluginAsync {
  const controller = createInstagramCommentController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get<{ Params: { channel_account_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/comments',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List an Instagram account’s comments',
          description:
            "The comment inbox: every comment on the account's posts and reels, matched by an automation or not, newest first — its text, commenter, post, whether it is hidden, and who answered it (reply_state none, automation, team or unconfirmed; the automation's latest public reply beside it). unconfirmed: the team's last reply was sent but Instagram did not answer — unconfirmed_reply carries its text and time (null otherwise) while it is checked with Instagram (about 15 minutes, at most an hour), then it shows team once found, or its earlier state. Hidden comments stay listed; deleted ones are gone. Filters: media_id (Meta's id of one post or reel, as the media routes show it), answered (none, automation, team, unconfirmed or any — default any; none, automation and team leave unconfirmed comments out). Cursor paging (limit 1–50, after). Never calls Instagram. 404 channel_account_not_found when it is not this organization's Instagram account or was removed. Team organizations only (a personal one: 404 team_organization_required). Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram comment'],
          params: instagramCommentAccountParamsDto,
          querystring: listInstagramCommentsQueryDto,
        },
      },
      controller.listInstagramComments,
    );
    zodApplication.get<{ Params: { channel_account_id: string; instagram_comment_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/automation-outcomes',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: "Show why automations did or didn't answer a comment",
          description:
            "Why each automation did — or didn't — answer one comment: the runs it started (triggered), their messages that ended (sent, unknown — Instagram did not answer and it may have arrived, skipped, failed or expired, with the reason), the automations that ignored it (comment logs) and its webhook event ignored, newest first, at most 100 entries (is_truncated when more were found; no paging). Each entry: at, automation (id and name, or null), outcome, reason, source (run, message, event or comment_log), run_id, message_type, and for a failed message meta_error (Instagram's code and subcode) and retry (is_possible, and why_not: too_old, chat_closed, final_for_person, text_refused, broadcast or already_retried — retrying stays on the failed-messages retry routes). windows gives the oldest moment each source still covers (runs and comment logs about 90 days, messages about 30, webhook events 8). Changes nothing and never calls Instagram. 404 channel_account_not_found when it is not this organization's Instagram account or was removed; 404 instagram_comment_not_found when it is not this account's comment or was deleted. Team organizations only (a personal one: 404 team_organization_required). Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram comment'],
          params: instagramCommentParamsDto,
        },
      },
      controller.listInstagramCommentAutomationOutcomes,
    );
    zodApplication.get<{ Params: { channel_account_id: string; instagram_comment_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/trace',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: "Trace why a comment did or didn't get a DM",
          description:
            "Why one comment did — or didn't — get the automation's DM, step by step from what was stored (never guessed, never calls Instagram): received, matched (an automation, or nothing_matched), allowed (the comment gate: own comment, thread replies off, a paused or opted-out contact, waiting for another email), started (or held by a once rule), public_reply, opening_dm (sent, skipped, failed with Instagram's reason, expired, or unknown) and replied (she wrote back after the DM). Each step: state (passed, stopped, not_reached or unknown), reason, fix (a stable code such as check_keywords or reconnect, or null) and at. outcome is the first stopped or unknown step's state, else passed. matched is unknown with reason no_record when nothing was recorded for the comment (no live comment automation then, or before 2026-12-02). window.kept_from is how far back runs and comment logs are kept (about 90 days); is_older_than_kept is true for an older comment. 404 channel_account_not_found when it is not this organization's Instagram account or was removed; 404 instagram_comment_not_found when it is not this account's comment or was deleted. Team organizations only (a personal one: 404 team_organization_required). Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram comment'],
          params: instagramCommentParamsDto,
        },
      },
      controller.getInstagramCommentTrace,
    );
    zodApplication.post<{ Params: { channel_account_id: string; instagram_comment_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_COMMENT_MANAGE)],
        config: { idempotencyRequired: true, ...COMMENT_WRITE_RATE_LIMIT_CONFIG },
        schema: {
          summary: 'Reply to an Instagram comment',
          description:
            'Replies publicly under the comment on Instagram, then marks it answered by the team (reply_state team). Body: text (1–2,200 characters once trimmed). Requires X-Idempotency-Key. 400 on a blank or too-long text, or a text Instagram refuses. Answers the comment. When Instagram may have taken the reply but did not answer, answers 200 with the comment reply_state unconfirmed (unconfirmed_reply: its text and time) — the key replays it and the reply is never sent twice; the comment’s replies are then read up to 3 times over about 15 minutes: found → team, not found → its earlier state; nothing is ever re-sent. 409 instagram_comment_reply_unconfirmed for a new reply (a new key) while the last one is unconfirmed — before any Instagram call. 409 instagram_comment_reply_in_progress for a reply (a new key) while another reply to the same comment is in progress at that moment (with Instagram, or its answer being saved) — before any Instagram call; the same key replays its first answer. 404 instagram_comment_not_found when it is not this account’s comment or was deleted; 409 instagram_not_connected when the account or its connection is not connected; 503 instagram_unavailable when Instagram is down or busy — nothing changed. Team organizations only (a personal one: 422). Requires INSTAGRAM_COMMENT_MANAGE permission.',
          tags: ['Instagram comment'],
          params: instagramCommentParamsDto,
          body: replyToInstagramCommentBodyDto,
        },
      },
      controller.replyToInstagramComment,
    );
    zodApplication.post<{ Params: { channel_account_id: string; instagram_comment_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/hide',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_COMMENT_MANAGE)],
        config: COMMENT_WRITE_RATE_LIMIT_CONFIG,
        schema: {
          summary: 'Hide an Instagram comment',
          description:
            'Hides the comment on Instagram (only its writer and their followers still see it), then marks it hidden. No body. A hidden comment answers 200 unchanged, with no Instagram call. Answers the comment. 404 instagram_comment_not_found when it is not this account’s comment, was deleted, or Instagram no longer has it (then it is marked deleted); 409 instagram_not_connected; 503 instagram_unavailable — nothing changed. Team organizations only (a personal one: 422). Requires INSTAGRAM_COMMENT_MANAGE permission.',
          tags: ['Instagram comment'],
          params: instagramCommentParamsDto,
          body: emptyInstagramCommentActionBodyDto,
        },
      },
      controller.hideInstagramComment,
    );
    zodApplication.post<{ Params: { channel_account_id: string; instagram_comment_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/unhide',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_COMMENT_MANAGE)],
        config: COMMENT_WRITE_RATE_LIMIT_CONFIG,
        schema: {
          summary: 'Unhide an Instagram comment',
          description:
            'Shows the hidden comment on Instagram again, then marks it shown. No body. A shown comment answers 200 unchanged, with no Instagram call. Answers the comment. 404 instagram_comment_not_found when it is not this account’s comment, was deleted, or Instagram no longer has it (then it is marked deleted); 409 instagram_not_connected; 503 instagram_unavailable — nothing changed. Team organizations only (a personal one: 422). Requires INSTAGRAM_COMMENT_MANAGE permission.',
          tags: ['Instagram comment'],
          params: instagramCommentParamsDto,
          body: emptyInstagramCommentActionBodyDto,
        },
      },
      controller.unhideInstagramComment,
    );
    zodApplication.delete<{ Params: { channel_account_id: string; instagram_comment_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_COMMENT_MANAGE)],
        config: COMMENT_WRITE_RATE_LIMIT_CONFIG,
        schema: {
          summary: 'Delete an Instagram comment',
          description:
            'Deletes the comment on Instagram, then removes it from the comment inbox (kept 90 days, never listed). A comment Instagram already deleted is removed too. Answers 204. 404 instagram_comment_not_found when it is not this account’s comment or was already deleted; 409 instagram_not_connected when the account or its connection is not connected; 503 instagram_unavailable when Instagram is down or busy — nothing changed. Team organizations only (a personal one: 422). Requires INSTAGRAM_COMMENT_MANAGE permission.',
          tags: ['Instagram comment'],
          params: instagramCommentParamsDto,
        },
      },
      controller.deleteInstagramComment,
    );
  };
}
