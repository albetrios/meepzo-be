import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT,
  ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT,
} from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import type { ContactService } from './contact.service.js';
import { createContactController } from './contact.controller.js';
import {
  contactActivityQueryDto,
  contactAutomationOutcomesQueryDto,
  contactBulkActionBodyDto,
  contactBulkDeletionBodyDto,
  contactIdParamsDto,
  emptyContactActionBodyDto,
  listContactTagsQueryDto,
  listContactsQueryDto,
  updateContactBodyDto,
} from './contact.dto.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import { CONDITIONS_DESCRIPTION } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.constants.js';

/**
 * Returns the Fastify plugin that registers the contact routes (routes-final § 3.7, routes 18–26),
 * mounted under `/api/v1/app`: the list (18), open one (19), the owner's change (20), the bulk
 * action (21), the bulk erase (feat-audience RC-6), the tag list (22), the erase (23), "what
 * happened" (24) and her failed messages' summary and retry (25–26, over sub-domain 6's message
 * service — M6).
 *
 * @remarks
 * Gates (3.4): `contact:read` on 18, 19, 22, 24, 25; `contact:update` on 20, 21, 26 (Owner, Admin,
 * Editor — P20); `contact:delete` on 23 and the bulk erase (Owner, Admin — feat-audience AU-D15).
 * Routes 21, 26 and the bulk erase start work, so they need `X-Idempotency-Key`
 * (`idempotencyRequired`); route 20 takes an optional `expected_updated_at`. The writes carry the
 * organization-scoped rate limit — the bulk erase its expensive budget, 5 per 5 minutes per
 * organization + actor (`EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT`); the reads ride the
 * global limiter.
 */
export function contactRoutes(service: ContactService): FastifyPluginAsync {
  const controller = createContactController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/contacts',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'List contacts',
          description: `Lists one channel account's contacts — the people who commented on, messaged, replied to a story of or tapped a button of it — each with its profile, the email and phone they shared, tags, whether they opted out or their automations are paused, how they came in, their message, comment, story and broadcast times, current_automation — the automation of their newest open run ({ id, name }), null when they are in none — and is_followed_by_account — whether the account follows them (true or false; null when their profile was never read: it is read once, when the contact is new, and Instagram shows it only for someone who messaged the account; contacts from before this field stay null) — and properties, her custom property values by key ({ <key>: value }, only the set ones: text, number, true/false, YYYY-MM-DD date or one-of option value; {} when none is set). Each contact carries counts.link_clicks — how many of our tracked links she opened (one per sent button; repeat taps and link previews never count). channel_account_id is required (an unknown one gives an empty page). Search q (username, full name, email or phone, at least 3 characters, every word anywhere); filter by tags (up to 10) with tags_match — all (the default: holds every one), any (at least one) or none (none of them; tags_match without tags answers 400) — followers_min / followers_max (the follower count, both inclusive, 0–2,147,483,647; a contact whose follower count is unknown never matches; a minimum above the maximum answers 400), has_email, has_phone, is_following_account (a never-checked contact matches neither value), is_opted_out, is_automations_paused, came_in_via (one or more ways to start), first_automation_id, first_seen_from / first_seen_to (to exclusive), automation_id (the contacts that had a run of that automation, a deleted one included; an unknown one gives an empty page), is_in_automation (true: in an automation run still open — running or waiting; false: in none), is_unread (true: their conversation has unread messages; false: none unread, or no conversation), assignee (me: their conversation is taken by you — an API key, or a user without a membership, gets an empty page; none: nobody took it, or they have no conversation), is_window_open (true: their chat window is open — they wrote in the last 24 hours, or started from an ad in the last 7 days; false: closed, or they never wrote) and is_followed_by_account (true: the account follows them; false: it does not; a contact whose profile was never read matches neither), and by conditions — the segments' condition tree as URL-encoded JSON (2–4,000 characters), AND-ed with every other filter and leaving nobody out (opted-out and paused contacts match like any other): ${CONDITIONS_DESCRIPTION} Text that is not JSON answers 400 at querystring.conditions; a tree error answers 400 at querystring.conditions.<path>. Sort by last_message_received_at (default, newest first), first_seen_at or username (A to Z, contacts without a username last), order asc or desc; a cursor reused under other filters or conditions starts again at the first page. The first page carries an estimated total. A search or a condition tree past 2 seconds answers 504 gateway_timeout. A deleted contact is never listed. Team organizations only. Requires CONTACT_READ permission.`,
          tags: ['Contact'],
          querystring: listContactsQueryDto,
        },
      },
      controller.listContacts,
    );
    zodApplication.get<{ Params: { contact_id: string } }>(
      '/contacts/:contact_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'Get a contact',
          description:
            "Opens one contact: the list's contact plus the team's private note, who paused her automations, her last opening message time, the automation she came in through (a deleted one keeps its name until purged) how many of her automation runs are open, her Instagram conversation's summary (id, state, taken_by, unread_count, last_message_at; null before her first message), and counts: messages_sent (automation, broadcast and team replies sent to her, what the team typed in the Instagram app included, never her own), comments (the same number as comment_count), automations_triggered (every stored run, whatever its status) and link_clicks (how many of our tracked links she opened) — integers read from the stored rows, so they shrink as rows age out (messages after 12 months, runs after about 3–6 months). 404 contact_not_found when it is not this organization's or was deleted. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Contact'],
          params: contactIdParamsDto,
        },
      },
      controller.getContact,
    );
    zodApplication.patch<{ Params: { contact_id: string } }>(
      '/contacts/:contact_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Update a contact',
          description:
            "Changes the team's side of one contact: note (1–2,000 characters; null clears it; nothing is sent to her), add_tags / remove_tags (1–20 tags each, 1–50 characters, a comma becomes a space; a tag may not be in both lists; at most 50 held — past it 422 contact_tag_limit) is_automations_paused (true stops every automation for her: her open runs are cancelled and her waiting messages skipped in the same commit; false clears it and restarts nothing) and properties (1–20 { <key>: value | null } — her account's custom properties by key: a text of 1–500 characters, a number with at most 4 decimals below 10^14, true or false, a YYYY-MM-DD date or one of a one-of property's option values; null deletes the value; a key her account does not have answers 422 contact_property_not_found, a value its property refuses 422 contact_property_value_invalid, each at body.properties.<key>). Each tag change is recorded for tag-started automations. Send at least one field; optional expected_updated_at answers 409 record_changed when the contact changed since it was read. Her opt-out cannot be changed here. Answers the contact detail. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Contact'],
          params: contactIdParamsDto,
          body: updateContactBodyDto,
        },
      },
      controller.updateContact,
    );
    zodApplication.post(
      '/contacts/bulk-actions',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Run a bulk action on contacts',
          description:
            "Adds or removes one tag, or pauses or resumes automations, for many contacts of one channel account: name them by contact_ids (1–500, no repeats) or select every match of filter (the list's filters, conditions included, without sort and paging; a tree error answers 400 at body.filter.conditions.<path>) — exactly one. The filter is kept as sent and read again for every piece: one that no longer reads, or names an automation that is gone, ends the action without touching anyone; assignee me is read for the user who started the action every time (an API key selects nobody). tag is required for add_tag and remove_tag and absent for the pause actions; delete is not an action here (erase contacts with the bulk deletions route). The matches are counted (more than 100,000 answer 422 contact_bulk_too_many) and the work is queued; it runs in pieces of 500, each change as on a single contact, and a contact that would pass 50 tags is skipped. Answers the action, matched_count and is_queued. 404 channel_account_not_found when the account is not this organization's. Needs X-Idempotency-Key. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Contact'],
          body: contactBulkActionBodyDto,
        },
      },
      controller.startContactBulkAction,
    );
    zodApplication.post(
      '/contacts/bulk-deletions',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_DELETE)],
        config: {
          idempotencyRequired: true,
          // Up to 100,000 erasures: the expensive budget, as the export (feat-audience AU-D36),
          // keyed per organization + actor so an API key never shares an IP bucket (audit #14).
          ...EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Delete contacts in bulk',
          description:
            "Erases many contacts of one channel account, each exactly as deleting one contact erases it: their personal data and the copies other features hold are cleared, their open automation runs, waiting messages and waiting broadcast places are cancelled, and the tag counts go down. It cannot be undone. Name them by contact_ids (1–500, no repeats) or select every match of filter (the list's filters, conditions included, without sort and paging; a tree error answers 400 at body.filter.conditions.<path>) — exactly one. The matching contacts are fixed when you ask: exactly those are erased, and the filter is never read again — a contact who arrives later, or who starts matching while the deletion runs, is kept, and one who stops matching meanwhile is still erased; assignee me is the user who asked (an API key selects nobody). The matches are counted (more than 100,000 answer 422 contact_bulk_too_many) and the work is queued; it runs in pieces of 100 and skips a contact erased meanwhile. Answers action delete, matched_count and is_queued. The bulk actions route does not take delete. 404 channel_account_not_found when the account is not this organization's. Needs X-Idempotency-Key. Team organizations only. Requires CONTACT_DELETE permission.",
          tags: ['Contact'],
          body: contactBulkDeletionBodyDto,
        },
      },
      controller.startContactBulkDeletion,
    );
    zodApplication.get(
      '/contact-tags',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'List contact tags',
          description:
            "Lists one channel account's tags with how many live contacts hold each, most first, then A to Z — up to limit (1–1,000, default 1,000). The counts move in the same commit as every tag change. channel_account_id is required; 404 channel_account_not_found when it is not this organization's. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Contact'],
          querystring: listContactTagsQueryDto,
        },
      },
      controller.listContactTags,
    );
    zodApplication.get<{ Params: { contact_id: string } }>(
      '/contacts/:contact_id/activity',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: "List a contact's activity",
          description:
            "What happened with one contact, newest first: the messages the automations sent or planned for her in about the last 30 days (each with its type, list number, status, reason and how it was delivered) and her automation runs' history (started, step changes, her email or phone received, her taps, ended), each with its automation and run. Her own words and the email or phone values never appear (they are on the contact). Pages by limit (1–100, default 50) and after; meta.message_horizon_days (30) says why older entries show only run history. 404 contact_not_found when it is not this organization's or was deleted. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Contact'],
          params: contactIdParamsDto,
          querystring: contactActivityQueryDto,
        },
      },
      controller.listContactActivity,
    );
    zodApplication.get<{ Params: { contact_id: string } }>(
      '/contacts/:contact_id/automation-outcomes',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: "Show why a contact did or didn't get each automation's DM",
          description:
            "Why one contact did — or didn't — get each automation's message: her runs (triggered), the automation messages that ended (sent, unknown — Instagram did not answer and it may have arrived, skipped, failed or expired, with the reason), her messages ignored (the run did not start, with the reason) and her comments an automation ignored, newest first, at most 100 entries (is_truncated when more were found; no paging). Each entry: at, automation (id and name, or null when no automation matched), outcome, reason, source (run, message, event or comment_log), run_id, message_type, and for a failed message meta_error (Instagram's code and subcode) and retry (is_possible, and why_not: too_old, chat_closed, final_for_person, text_refused, broadcast or already_retried — retrying stays on the failed-messages retry route). windows gives the oldest moment each source still covers (runs and comment logs about 90 days, messages about 30, ignored messages 8). Filter: automation_id (one automation's only; then ignored messages, which name no automation, are left out). Changes nothing and never calls Instagram. 400 when automation_id is not an automation id. 404 contact_not_found when it is not this organization's or was deleted. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Contact'],
          params: contactIdParamsDto,
          querystring: contactAutomationOutcomesQueryDto,
        },
      },
      controller.listContactAutomationOutcomes,
    );
    zodApplication.get<{ Params: { contact_id: string } }>(
      '/contacts/:contact_id/trace',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: "Trace why a contact's comments and messages did or didn't get through",
          description:
            "One contact's recent traces, newest first, at most 20 entries (is_truncated when more were found; no paging), from what was stored — never guessed, never calls Instagram. A comment entry (kind comment) is that comment's step-by-step trace without its text: received, matched, allowed, started, public_reply, opening_dm and replied, each with state (passed, stopped, not_reached or unknown), reason, fix (a stable code such as check_keywords, or null) and at, plus outcome. A message entry (kind message) is one of her automation messages outside a comment run: message_type, state, reason, fix and meta_error (Instagram's code and subcode, or null). window.kept_from is how far back runs and comment logs are kept (about 90 days). Filter: automation_id (one automation's only). 400 when automation_id is not an automation id. 404 contact_not_found when it is not this organization's or was deleted. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Contact'],
          params: contactIdParamsDto,
          querystring: contactAutomationOutcomesQueryDto,
        },
      },
      controller.getContactTrace,
    );
    zodApplication.get<{ Params: { contact_id: string } }>(
      '/contacts/:contact_id/failed-messages/summary',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: "Count a contact's failed messages",
          description:
            "Counts the messages to one contact that failed in about the last 30 days: how many can go again now, and how many cannot and why — too_old (an opening private reply past its comment's 7 days less 30 minutes, or a public reply or hide past 7 days), chat_closed (any other message while her 24-hour chat is closed), final_for_person (she blocked the account, cannot be found, gave no consent, another app answers her chat, or she opted out or her automations are paused), text_refused (the automation is still stopped for a refused text), broadcast (never retried) and already_retried (each message goes again at most once). Changes nothing. 404 contact_not_found when it is not this organization's or was deleted. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Contact'],
          params: contactIdParamsDto,
        },
      },
      controller.summarizeContactFailedMessages,
    );
    zodApplication.post<{ Params: { contact_id: string } }>(
      '/contacts/:contact_id/failed-messages/retry',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.SENDING },
        },
        schema: {
          summary: "Retry a contact's failed messages",
          description:
            "Puts the failed messages to one contact that can go again now (as the summary counts them) back in line, each at most once; they go through the normal sending limits and count in the month's messages when sent. A message that fails again stays failed. An opted-out or paused contact has none to retry. Answers expected_retry_count and is_queued (false while the retry runs in the request). The body is empty. Needs X-Idempotency-Key. 404 contact_not_found when it is not this organization's or was deleted. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Contact'],
          params: contactIdParamsDto,
          body: emptyContactActionBodyDto,
        },
      },
      controller.retryContactFailedMessages,
    );
    zodApplication.delete<{ Params: { contact_id: string } }>(
      '/contacts/:contact_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_DELETE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Delete a contact',
          description:
            "Erases one contact's personal data at the person's request: their provider id, username, name, picture, followers, follow status, email, phone, tags, the team's note, their opt-out and pause, how they came in and their activity times are cleared in one transaction, together with the copies other features hold; their open automation runs are cancelled. The record stays without personal data so its automation runs stay, is never listed again and cannot be restored; a later comment or message from the same person starts a fresh contact. A repeat answers 404 contact_not_found. Team organizations only. Requires CONTACT_DELETE permission.",
          tags: ['Contact'],
          params: contactIdParamsDto,
        },
      },
      controller.deleteContact,
    );
  };
}
