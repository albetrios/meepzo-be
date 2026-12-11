import type { AutomationHealthStatus } from '@/domains/app/sub-domains/health-problem/health-problem.constants.js';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ValidationError, type ValidationErrorItem } from '@/shared/errors/index.js';
import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import type { ChannelFeature } from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';
import {
  AUTOMATION_HELLO_WAIT_DEFAULT,
  AUTOMATION_ALSO_START_FROM_BY_TRIGGER_TYPE,
  AUTOMATION_DEFAULT_KEYWORD_MATCH,
  AUTOMATION_BUTTON_TEXT_MAX_LENGTH,
  AUTOMATION_BUTTON_TITLE_MAX_LENGTH,
  AUTOMATION_CARD_TEXT_MAX_LENGTH,
  AUTOMATION_CARDS_MAX_COUNT,
  AUTOMATION_COMMENT_TRIGGER_TYPES,
  AUTOMATION_HELLO_BUTTONS_MAX_COUNT,
  AUTOMATION_KEYWORD_MATCH_TRIGGER_TYPES,
  AUTOMATION_LINK_BUTTONS_MAX_COUNT,
  AUTOMATION_LINK_URL_MAX_LENGTH,
  AUTOMATION_MESSAGE_TEXT_MAX_BYTES,
  AUTOMATION_MESSAGE_VERSIONS_MAX_COUNT,
  AUTOMATION_MESSAGE_WAIT_MAX_MINUTES,
  AUTOMATION_MESSAGES_MAX_COUNT,
  AUTOMATION_NAME_MAX_LENGTH,
  AUTOMATION_PUBLIC_REPLY_LINES_WITH_REPLY_LIKE_PERSON_MIN_COUNT,
  AUTOMATION_QUESTION_WORDINGS_MAX_COUNT,
  AUTOMATION_QUICK_REPLIES_MAX_COUNT,
  AUTOMATION_QUICK_REPLY_MAX_LENGTH,
  AUTOMATION_REF_CODE_MAX_LENGTH,
  AUTOMATION_REF_CODE_SUFFIX_LENGTH,
  AUTOMATION_SHE_MESSAGED_FIRST_TRIGGER_TYPES,
  AUTOMATION_STARTER_QUESTIONS_MAX_COUNT,
  AUTOMATION_MENTION_SOURCES,
  AUTOMATION_TAG_MAX_LENGTH,
  AUTOMATION_TAGS_MAX_COUNT,
  AUTOMATION_TARGET_SCOPES_BY_TRIGGER_TYPE,
  effectiveAutomationTargetScope,
  AUTOMATION_TRIGGER_TYPE_GROUPS,
  AUTOMATION_WINDOW_MIN_MILLISECONDS,
  type AutomationPauseMode,
  type AutomationStatus,
  type AutomationTriggerType,
} from './automation.constants.js';
import {
  createAutomationDto,
  deleteAutomationQueryDto,
  duplicateAutomationBodyDto,
  emptyAutomationActionDto,
  draftKeywordTestDto,
  keywordTestAutomationDto,
  listAutomationsQueryDto,
  pauseAutomationDto,
  updateAutomationDto,
  type UpdateAutomationInput,
} from './automation.dto.js';
import { effectiveAutomationKeywordMatch } from './automation-run/automation-run-matching.util.js';
import type {
  AutomationMessage,
  AutomationMessageVersion,
  AutomationSteps,
} from './automation-steps.dto.js';
import {
  hasMessageBody,
  messageVersionCount,
  messageVersionOf,
  uploadPublicIdsOf,
} from './automation-message-version.util.js';
import { cleanAutomationTags, withAutomationTagsWhen } from './automation-tags.util.js';
import type {
  AutomationCreateChanges,
  AutomationDeleteReason,
  AutomationDraftKeywordTestInput,
  AutomationListQuery,
  AutomationProblem,
  AutomationUpdateChanges,
  AutomationWritableFields,
} from './automation.types.js';

/** The writable fields of either body, as the DTOs parse them (every one optional here). */
type ParsedWritableFields = Omit<UpdateAutomationInput, 'expected_updated_at'>;

/** Each value once, in the order first sent. */
function uniqueValues(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** The steps as stored: the tag list cleaned and its `when` written (AL8, L-D19); other steps as sent. */
function normalizeSteps(steps: AutomationSteps): AutomationSteps {
  if (steps.tags === undefined) return steps;
  return withAutomationTagsWhen({
    ...steps,
    tags: { ...steps.tags, list: cleanAutomationTags(steps.tags.list) },
  });
}

/**
 * The fields a parsed body sets, normalised as the table stores them: keywords lowercased and
 * deduplicated, starter questions and public reply lines deduplicated, `also_start_from` once each,
 * the `between` and active-window dates as `Date`, the tags cleaned with their `when` (AL8). A field the body left out stays absent; `null` clears it.
 */
function normalizeWritableFields(parsed: ParsedWritableFields): AutomationUpdateChanges {
  const {
    keywords,
    target_starts_at,
    target_ends_at,
    active_starts_at,
    active_ends_at,
    also_start_from,
    steps,
    ...rest
  } = parsed;
  const changes: AutomationUpdateChanges = { ...(rest as AutomationUpdateChanges) };
  if (steps !== undefined) changes.steps = normalizeSteps(steps);
  if (keywords !== undefined) {
    changes.keywords = uniqueValues(keywords.map((keyword) => keyword.toLowerCase()));
  }
  if (also_start_from !== undefined) {
    changes.also_start_from = uniqueValues(
      also_start_from,
    ) as AutomationWritableFields['also_start_from'];
  }
  if (target_starts_at !== undefined) {
    changes.target_starts_at = target_starts_at === null ? null : new Date(target_starts_at);
  }
  if (target_ends_at !== undefined) {
    changes.target_ends_at = target_ends_at === null ? null : new Date(target_ends_at);
  }
  if (active_starts_at !== undefined) {
    changes.active_starts_at = active_starts_at === null ? null : new Date(active_starts_at);
  }
  if (active_ends_at !== undefined) {
    changes.active_ends_at = active_ends_at === null ? null : new Date(active_ends_at);
  }
  return changes;
}

/**
 * Parses route 28's body with the strict {@link createAutomationDto} and normalises it (AU11).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a bad shape, a value out of range, an unknown or
 * read-only field (`status` included — actions only, AU3), a missing `name`, `channel_account_id`
 * or `trigger_type` (AUQ3).
 */
export function validateCreateAutomation(data: unknown): AutomationCreateChanges {
  const { channel_account_id, ...parsed } = parseWithSchema({ schema: createAutomationDto, data });
  return {
    ...normalizeWritableFields(parsed),
    name: parsed.name,
    trigger_type: parsed.trigger_type,
    channel_account_id,
  };
}

/**
 * Parses route 30's body with the strict {@link updateAutomationDto}: the normalised changes and the
 * `expected_updated_at` the client opened.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) as {@link validateCreateAutomation}, plus an empty body.
 */
export function validateUpdateAutomation(data: unknown): {
  changes: AutomationUpdateChanges;
  expectedUpdatedAt: string | undefined;
} {
  const { expected_updated_at: expectedUpdatedAt, ...parsed } = parseWithSchema({
    schema: updateAutomationDto,
    data,
  });
  return { changes: normalizeWritableFields(parsed), expectedUpdatedAt };
}

/**
 * Parses route 27's query (AU10) into the service's {@link AutomationListQuery}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) — a missing or malformed `channel_account_id`, a bad list
 * value, an unknown parameter.
 */
export function validateListAutomationsQuery(data: unknown): AutomationListQuery {
  const parsed = parseWithSchema({ schema: listAutomationsQueryDto, data });
  return {
    limit: parsed.limit,
    after: parsed.after,
    q: parsed.q,
    sort: parsed.sort,
    order: parsed.order,
    channelAccountPublicId: parsed.channel_account_id,
    statuses: (parsed.status?.split(',') ?? []) as AutomationStatus[],
    healthStatuses: (parsed.health_status?.split(',') ?? []) as AutomationHealthStatus[],
    triggerTypes: (parsed.trigger_type?.split(',') ?? []) as AutomationTriggerType[],
  };
}

/**
 * Parses route 31's query (AU16, P11): the optional reason, and the note `other` requires.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on an unknown reason, `other` without a note, a long
 * note, an unknown parameter.
 */
export function validateDeleteAutomationQuery(data: unknown): AutomationDeleteReason {
  const parsed = parseWithSchema({ schema: deleteAutomationQueryDto, data });
  return { reason: parsed.reason ?? null, note: parsed.note ?? null };
}

/**
 * Parses route 34's body (AL9, L-D9): the optional `public_reply_texts` that replace the copied
 * lines — `undefined` when absent (copy them as they are).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on an unknown field or a line breaking the save's rules
 * (count, length). An absent body is an empty one.
 */
export function validateDuplicateAutomation(data: unknown): { publicReplyTexts?: string[] } {
  const parsed = parseWithSchema({ schema: duplicateAutomationBodyDto, data: data ?? {} });
  return parsed?.public_reply_texts === undefined
    ? {}
    : { publicReplyTexts: parsed.public_reply_texts };
}

/**
 * Checks the strictly empty body of route 32 and the failed messages' retry (4.A.8).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on any field. An absent body is an empty one.
 */
export function validateEmptyAutomationAction(data: unknown): void {
  parseWithSchema({ schema: emptyAutomationActionDto, data: data ?? {} });
}

/**
 * Parses route 33's body (AU14): the pause mode.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a missing or unknown `mode`.
 */
export function validatePauseAutomation(data: unknown): AutomationPauseMode {
  return parseWithSchema({ schema: pauseAutomationDto, data }).mode;
}

/**
 * Parses route 35's body (AU17; feat-never-silent N-D19): the text or a stored comment, its optional
 * source, and the optional post and contact.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on an empty or long text, both or neither of `text` /
 * `instagram_comment_id`, a malformed id, an unknown source or field.
 */
export function validateKeywordTestAutomation(data: unknown): {
  text: string | undefined;
  source: 'comment' | 'dm' | 'story_reply' | undefined;
  commentPublicId: string | undefined;
  mediaId: string | undefined;
  contactPublicId: string | undefined;
} {
  const parsed = parseWithSchema({ schema: keywordTestAutomationDto, data });
  return {
    text: parsed.text,
    source: parsed.source,
    commentPublicId: parsed.instagram_comment_id,
    mediaId: parsed.instagram_media_id,
    contactPublicId: parsed.contact_id,
  };
}

/**
 * Parses route 8's body (feat-automation-triggers AT11) with the strict {@link draftKeywordTestDto}:
 * the keywords lowercased and deduplicated as a save stores them, the mode as a create takes it
 * (`contains` by default; no keywords on a comment, story-reply or shared-post trigger is `any`).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a bad shape, a value outside its list or an unknown field.
 */
export function validateDraftKeywordTest(data: unknown): AutomationDraftKeywordTestInput {
  const parsed = parseWithSchema({ schema: draftKeywordTestDto, data });
  const keywords = uniqueValues((parsed.keywords ?? []).map((keyword) => keyword.toLowerCase()));
  return {
    channelAccountPublicId: parsed.channel_account_id,
    triggerType: parsed.trigger_type,
    keywords,
    keywordMatch: effectiveAutomationKeywordMatch({
      triggerType: parsed.trigger_type,
      keywords,
      keywordMatch: parsed.keyword_match ?? AUTOMATION_DEFAULT_KEYWORD_MATCH,
    }),
    text: parsed.text,
    source: parsed.source,
  };
}

/**
 * The automation a create saves (AU11): the defaults of 4.A.3 with the body over them — `any`
 * (`any_live` on a Live comment, AM9),
 * the mention on, every other part off or empty, `steps` `{}`. "Reply like a person" defaults to
 * the plan's switch (D59) — the caller passes it.
 */
export function mergeAutomationForCreate({
  changes,
  isReplyLikePersonDefault,
}: {
  changes: AutomationCreateChanges;
  /** Whether the plan's `reply_like_person` switch is on (D59, P83). */
  isReplyLikePersonDefault: boolean;
}): AutomationWritableFields {
  const { channel_account_id: _channelAccountId, ...fields } = changes;
  return {
    active_starts_at: null,
    active_ends_at: null,
    also_start_from: [],
    target_instagram_media_id: null,
    target_instagram_story_id: null,
    target_starts_at: null,
    target_ends_at: null,
    keywords: [],
    ref_code: null,
    starter_questions: [],
    ad_id: null,
    trigger_tag: null,
    mention_sources: [...AUTOMATION_MENTION_SOURCES],
    default_reply_mode: null,
    is_public_reply_enabled: false,
    public_reply_texts: [],
    is_public_reply_mention_enabled: true,
    is_reply_like_person_enabled: isReplyLikePersonDefault,
    public_reply_hour_limit: null,
    is_hide_comment_after_direct_message_enabled: false,
    steps: {},
    ...fields,
    // A Live comment created without a scope (or with `any`) gets `any_live` (AM9, M-D24).
    target_scope: effectiveAutomationTargetScope({
      triggerType: fields.trigger_type,
      targetScope: fields.target_scope ?? 'any',
    }),
    // After the body: no keywords on a comment, story-reply or shared-post trigger is `any` (T-D31).
    keyword_match: effectiveAutomationKeywordMatch({
      triggerType: fields.trigger_type,
      keywords: fields.keywords ?? [],
      keywordMatch: fields.keyword_match ?? AUTOMATION_DEFAULT_KEYWORD_MATCH,
    }),
  };
}

/**
 * The automation an edit saves: the stored fields with the body over them (AU12), its match mode
 * made effective (T-D28 — no keywords on a comment, story-reply or shared-post trigger is `any`;
 * keywords added to an `any` one by a body that leaves the mode out are `contains`).
 */
export function mergeAutomationForUpdate({
  stored,
  changes,
}: {
  stored: AutomationWritableFields;
  changes: AutomationUpdateChanges;
}): AutomationWritableFields {
  const merged = { ...stored, ...changes };
  // A Live comment's `any` reads as `any_live`; `any_live` off a Live comment reads as `any` (AM9).
  merged.target_scope = effectiveAutomationTargetScope({
    triggerType: merged.trigger_type,
    targetScope: merged.target_scope,
  });
  // Keywords added to an `any` one by a body that leaves the mode out match as written (T-D28).
  const isAnyGivenKeywords =
    changes.keyword_match === undefined &&
    changes.keywords !== undefined &&
    stored.keyword_match === 'any' &&
    merged.keywords.length > 0;
  merged.keyword_match = effectiveAutomationKeywordMatch({
    triggerType: merged.trigger_type,
    keywords: merged.keywords,
    keywordMatch: isAnyGivenKeywords ? AUTOMATION_DEFAULT_KEYWORD_MATCH : merged.keyword_match,
  });
  return merged;
}

/**
 * Whether a save changes what Instagram shows as the account's starter questions (ice-breakers,
 * IA6) — so a live save queues the starter-question sync (WC-31) and runs the account-wide question
 * checks (fix-starter-question-resync B-04).
 *
 * @remarks
 * True when the stored or the new way to start is `starter_question` and the way to start or the
 * questions (in order) changed: a move away drops the questions from Instagram, a move back — even
 * with the stored questions the merge keeps — shows them again, and a starter-question edit of its
 * questions rewrites them. Never true between two other ways to start: their questions are not on
 * Instagram. Side effects: none.
 */
export function isStarterQuestionSyncNeeded({
  stored,
  merged,
}: {
  stored: AutomationWritableFields;
  merged: AutomationWritableFields;
}): boolean {
  const wasStarter = stored.trigger_type === 'starter_question';
  const isStarter = merged.trigger_type === 'starter_question';
  if (!(wasStarter || isStarter)) return false;
  return (
    stored.trigger_type !== merged.trigger_type ||
    stored.starter_questions.join('\u0000') !== merged.starter_questions.join('\u0000')
  );
}

/**
 * Whether an edit changed the automation's `steps` (AU12) — by content, not by text: `jsonb`
 * stores object keys in its own order while the parsed body keeps the client's, so the same steps
 * re-sent with a rename are unchanged here; nor does the tag step's `when` a save fills in (AL8).
 *
 * @remarks
 * Algorithm: `isDeepStrictEqual` — key order is ignored, values and array order count. Both sides
 * are plain JSON (the `jsonb` read and the parsed body, which holds no `undefined`). Failure modes:
 * none. Side effects: none.
 */
export function isAutomationStepsChanged({
  stored,
  merged,
}: {
  stored: AutomationSteps;
  merged: AutomationSteps;
}): boolean {
  return !isDeepStrictEqual(withAutomationTagsWhen(stored), withAutomationTagsWhen(merged));
}

/**
 * Refuses a change of the way to start into another Flowdm group (AU12, plan §4.1):
 * `400` naming `trigger_type`.
 *
 * @remarks
 * Failure modes: `ValidationError` (`errors:validation.automationTriggerTypeGroup`). Side effects:
 * none.
 */
export function assertTriggerTypeGroupUnchanged({
  stored,
  next,
}: {
  stored: AutomationTriggerType;
  next: AutomationTriggerType;
}): void {
  if (AUTOMATION_TRIGGER_TYPE_GROUPS[stored] === AUTOMATION_TRIGGER_TYPE_GROUPS[next]) return;
  throw new ValidationError('errors:validation.automationTriggerTypeGroup', undefined, undefined, [
    { field: 'trigger_type', messageKey: 'errors:validation.automationTriggerTypeGroup' },
  ]);
}

/** One problem with its `errors:automationProblems.<reason>` key. */
function problem({
  field,
  reason,
  messageParams,
}: {
  field: string;
  reason: string;
  messageParams?: Record<string, string | number>;
}): AutomationProblem {
  return {
    field,
    reason,
    messageKey: `errors:automationProblems.${reason}`,
    ...(messageParams === undefined ? {} : { messageParams }),
  };
}

/** Whether a text is empty after trimming. */
function isBlank(text: string | undefined | null): boolean {
  return (text ?? '').trim().length === 0;
}

/** Whether a link is an `https://` address within the length limit. */
function isHttpsLink(url: string | undefined): boolean {
  if (url === undefined || url.length > AUTOMATION_LINK_URL_MAX_LENGTH) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** A text's UTF-8 bytes (an emoji or a Gujarati letter is 2 to 4, plan §18.5). */
function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * Go-live check 6's target part — the scope the way to start allows, the specific post or story,
 * and both ends of "posts between" (plan §18.5); `null` when the target is complete.
 */
function targetScopeProblem(fields: AutomationWritableFields): AutomationProblem | null {
  const type = fields.trigger_type;
  const allowedScopes = AUTOMATION_TARGET_SCOPES_BY_TRIGGER_TYPE[type] ?? ['any'];
  if (!allowedScopes.includes(fields.target_scope)) {
    return problem({ field: 'target_scope', reason: 'target_scope_not_allowed' });
  }
  if (fields.target_scope === 'specific') {
    const isStory = type === 'story_reply';
    const id = isStory ? fields.target_instagram_story_id : fields.target_instagram_media_id;
    if (id !== null) return null;
    return problem({
      field: isStory ? 'target_instagram_story_id' : 'target_instagram_media_id',
      reason: 'missing',
    });
  }
  if (
    fields.target_scope === 'between' &&
    (fields.target_starts_at === null || fields.target_ends_at === null)
  ) {
    return problem({ field: 'target_starts_at', reason: 'missing' });
  }
  if (fields.target_scope === 'from_post') {
    // The save stores the picked post's time; none means the post is not stored (AT7, T-D19).
    if (fields.target_instagram_media_id === null) {
      return problem({ field: 'target_instagram_media_id', reason: 'missing' });
    }
    if (fields.target_starts_at === null) {
      return problem({ field: 'target_instagram_media_id', reason: 'target_post_not_found' });
    }
  }
  return null;
}

/**
 * The first window problem of one date pair (feat-automation-triggers AT6): `window_order` — the end
 * not after the start; `window_too_short` — under 1 hour; `window_ended` — the end at or before now.
 * `null` when the pair is fine or holds a single date that has not passed.
 */
function windowProblem({
  startsAt,
  endsAt,
  endField,
  now,
}: {
  startsAt: Date | null | undefined;
  endsAt: Date | null | undefined;
  endField: string;
  now: Date;
}): AutomationProblem | null {
  if (endsAt == null) return null;
  if (startsAt != null) {
    const length = endsAt.getTime() - startsAt.getTime();
    if (length <= 0) return problem({ field: endField, reason: 'window_order' });
    if (length < AUTOMATION_WINDOW_MIN_MILLISECONDS) {
      return problem({ field: endField, reason: 'window_too_short' });
    }
  }
  return endsAt.getTime() <= now.getTime()
    ? problem({ field: endField, reason: 'window_ended' })
    : null;
}

/**
 * The window checks of go-live and every live save (feat-automation-triggers AT6, T-D17): the
 * `between` dates and the active window, each `window_order`, `window_too_short` or `window_ended`.
 * A draft may hold any dates (the database still refuses an end not after its start).
 *
 * @remarks
 * Pure — `now` is the save's time.
 */
export function listAutomationWindowProblems({
  fields,
  now,
}: {
  fields: Pick<
    AutomationWritableFields,
    'target_scope' | 'target_starts_at' | 'target_ends_at' | 'active_starts_at' | 'active_ends_at'
  >;
  now: Date;
}): AutomationProblem[] {
  const between =
    fields.target_scope === 'between'
      ? windowProblem({
          startsAt: fields.target_starts_at,
          endsAt: fields.target_ends_at,
          endField: 'target_ends_at',
          now,
        })
      : null;
  const active = windowProblem({
    startsAt: fields.active_starts_at,
    endsAt: fields.active_ends_at,
    endField: 'active_ends_at',
    now,
  });
  return [between, active].filter((item): item is AutomationProblem => item !== null);
}

/** Go-live check 6 — the way to start's own field, and where it listens (plan §18.5). */
function listTriggerProblems(fields: AutomationWritableFields): AutomationProblem[] {
  const problems: AutomationProblem[] = [];
  const type = fields.trigger_type;
  const targetProblem = targetScopeProblem(fields);
  if (targetProblem !== null) problems.push(targetProblem);
  if (type === 'ref_link' && fields.ref_code === null) {
    problems.push(problem({ field: 'ref_code', reason: 'missing' }));
  }
  // `ad_id` null = any ad (feat-automation-triggers AT8): no longer a go-live problem.
  if ((type === 'tag_added' || type === 'tag_removed') && fields.trigger_tag === null) {
    problems.push(problem({ field: 'trigger_tag', reason: 'missing' }));
  }
  if (type === 'default_reply' && fields.default_reply_mode === null) {
    problems.push(problem({ field: 'default_reply_mode', reason: 'missing' }));
  }
  const allowedAlso = AUTOMATION_ALSO_START_FROM_BY_TRIGGER_TYPE[type] ?? [];
  if (fields.also_start_from.some((value) => !allowedAlso.includes(value))) {
    problems.push(problem({ field: 'also_start_from', reason: 'not_allowed' }));
  }
  return problems;
}

/** Go-live checks 7 and 8 (the automation's own part) — words and starter questions. */
function listWordProblems(fields: AutomationWritableFields): AutomationProblem[] {
  const problems: AutomationProblem[] = [];
  // A keyword DM under a mode other than `any` needs a keyword (feat-automation-triggers AT4; on the
  // comment, story-reply and shared-post triggers no keywords is `any`, T-D28); "also start from"
  // always does (T-D14).
  const isOwnKeywordNeeded =
    AUTOMATION_KEYWORD_MATCH_TRIGGER_TYPES.includes(fields.trigger_type) &&
    effectiveAutomationKeywordMatch({
      triggerType: fields.trigger_type,
      keywords: fields.keywords,
      keywordMatch: fields.keyword_match,
    }) !== 'any';
  const needsKeywords = isOwnKeywordNeeded || fields.also_start_from.length > 0;
  if (needsKeywords && fields.keywords.length === 0) {
    problems.push(problem({ field: 'keywords', reason: 'missing' }));
  }
  if (fields.trigger_type === 'starter_question') {
    if (fields.starter_questions.length === 0) {
      problems.push(problem({ field: 'starter_questions', reason: 'missing' }));
    } else if (fields.starter_questions.length > AUTOMATION_STARTER_QUESTIONS_MAX_COUNT) {
      problems.push(problem({ field: 'starter_questions', reason: 'too_many' }));
    }
  }
  if (
    fields.trigger_tag !== null &&
    fields.steps.tags?.list.some((tag) => tag.trim() === fields.trigger_tag)
  ) {
    problems.push(problem({ field: 'steps.tags.list', reason: 'trigger_tag_in_tags' }));
  }
  return problems;
}

/** Go-live check 11 — the hello, each version (P2). */
function listHelloProblems(fields: AutomationWritableFields): AutomationProblem[] {
  const hello = fields.steps.hello;
  if (hello?.on !== true) return [];
  const problems: AutomationProblem[] = [];
  if (
    hello.nudge === true &&
    !AUTOMATION_SHE_MESSAGED_FIRST_TRIGGER_TYPES.includes(fields.trigger_type)
  ) {
    problems.push(problem({ field: 'steps.hello.nudge', reason: 'not_allowed' }));
  }
  if (
    hello.versions.length === 0 ||
    hello.versions.length > AUTOMATION_MESSAGE_VERSIONS_MAX_COUNT
  ) {
    problems.push(problem({ field: 'steps.hello.versions', reason: 'count' }));
  }
  hello.versions.forEach((version, index) => {
    const path = `steps.hello.versions.${index}`;
    if (isBlank(version.text) || version.text.length > AUTOMATION_BUTTON_TEXT_MAX_LENGTH) {
      problems.push(problem({ field: `${path}.text`, reason: 'text_invalid' }));
    }
    if (
      version.buttons.length === 0 ||
      version.buttons.length > AUTOMATION_HELLO_BUTTONS_MAX_COUNT
    ) {
      problems.push(problem({ field: `${path}.buttons`, reason: 'count' }));
    }
    version.buttons.forEach((button, buttonIndex) => {
      if (isBlank(button.title) || button.title.length > AUTOMATION_BUTTON_TITLE_MAX_LENGTH) {
        problems.push(
          problem({ field: `${path}.buttons.${buttonIndex}.title`, reason: 'text_invalid' }),
        );
      }
      if (button.action === 'link' && !isHttpsLink(button.url)) {
        problems.push(
          problem({ field: `${path}.buttons.${buttonIndex}.url`, reason: 'link_invalid' }),
        );
      }
    });
    if (!version.buttons.some((button) => button.action === 'next')) {
      problems.push(problem({ field: `${path}.buttons`, reason: 'next_button_missing' }));
    }
  });
  return problems;
}

/** Go-live checks 13 and 14 — the follow ask and the email / phone wordings. */
function listAskProblems(fields: AutomationWritableFields): AutomationProblem[] {
  const problems: AutomationProblem[] = [];
  const follow = fields.steps.follow;
  if (follow?.on === true) {
    if (
      follow.versions.length === 0 ||
      follow.versions.length > AUTOMATION_MESSAGE_VERSIONS_MAX_COUNT
    ) {
      problems.push(problem({ field: 'steps.follow.versions', reason: 'count' }));
    }
    follow.versions.forEach((version, index) => {
      const path = `steps.follow.versions.${index}`;
      if (isBlank(version.text) || version.text.length > AUTOMATION_BUTTON_TEXT_MAX_LENGTH) {
        problems.push(problem({ field: `${path}.text`, reason: 'text_invalid' }));
      }
      for (const key of ['profile_button_title', 'following_button_title'] as const) {
        if (isBlank(version[key]) || version[key].length > AUTOMATION_BUTTON_TITLE_MAX_LENGTH) {
          problems.push(problem({ field: `${path}.${key}`, reason: 'text_invalid' }));
        }
      }
    });
  }
  for (const part of ['email', 'phone'] as const) {
    const ask = fields.steps[part];
    if (ask?.on !== true) continue;
    if (ask.wordings.length === 0 || ask.wordings.length > AUTOMATION_QUESTION_WORDINGS_MAX_COUNT) {
      problems.push(problem({ field: `steps.${part}.wordings`, reason: 'count' }));
    }
    ask.wordings.forEach((wording, index) => {
      if (isBlank(wording) || byteLength(wording) > AUTOMATION_MESSAGE_TEXT_MAX_BYTES) {
        problems.push(
          problem({ field: `steps.${part}.wordings.${index}`, reason: 'text_invalid' }),
        );
      }
    });
  }
  return problems;
}

/**
 * Go-live check 15 — one message, broken for its kind (plan §5.9); files are the service's. Also
 * a broadcast message's own checks on every save (feat-instagram-dm-sending BC8 — one schema, one
 * set of checks), with `path` its body path (`messages.0`).
 */
export function listAutomationMessageProblems({
  message,
  path,
}: {
  message: AutomationMessage;
  path: string;
}): AutomationProblem[] {
  const problems: AutomationProblem[] = [];
  if (message.wait_minutes > AUTOMATION_MESSAGE_WAIT_MAX_MINUTES) {
    problems.push(problem({ field: `${path}.wait_minutes`, reason: 'wait_too_long' }));
  }
  if (message.versions === undefined) {
    const version = messageVersionOf({ message, versionNumber: 1 });
    if (version === null) {
      problems.push(
        problem({ field: `${path}.${MESSAGE_BODY_FIELD[message.kind]}`, reason: 'missing' }),
      );
    } else {
      problems.push(...listMessageBodyProblems({ version, path }));
    }
    return problems;
  }
  // feat-automation-messages AM8, M-D18: versions replace the body; each is checked as its kind.
  if (hasMessageBody(message)) {
    problems.push(problem({ field: path, reason: 'versions_and_body' }));
  }
  if (
    message.versions.length === 0 ||
    message.versions.length > AUTOMATION_MESSAGE_VERSIONS_MAX_COUNT
  ) {
    problems.push(problem({ field: `${path}.versions`, reason: 'count' }));
  }
  message.versions.forEach((_body, index) => {
    const version = messageVersionOf({ message, versionNumber: index + 1 });
    if (version !== null) {
      problems.push(...listMessageBodyProblems({ version, path: `${path}.versions.${index}` }));
    }
  });
  return problems;
}

/**
 * The `no_reply_first` problem (feat-automation-messages AM5, AMC6): the first message of a list
 * cannot wait for "no reply" — nothing came before it to reply to. `path` is the list's path
 * (`steps.messages`; a broadcast's `messages`), the problem names `<path>.0.condition`.
 */
export function listNoReplyFirstProblems({
  messages,
  path,
}: {
  messages: readonly AutomationMessage[];
  path: string;
}): AutomationProblem[] {
  return messages[0]?.condition === 'no_reply'
    ? [problem({ field: `${path}.0.condition`, reason: 'no_reply_first' })]
    : [];
}

/** The field a message without its body is missing, by kind (the go-live `missing` problem). */
const MESSAGE_BODY_FIELD: Readonly<Record<AutomationMessage['kind'], string>> = {
  text: 'text',
  quick_replies: 'text',
  cards: 'cards',
  image: 'upload_id',
  audio: 'upload_id',
  file: 'upload_id',
  post: 'media_id',
};

/** One body's own checks — lengths, counts, links — with `path` the body's path. */
function listMessageBodyProblems({
  version: message,
  path,
}: {
  version: AutomationMessageVersion;
  path: string;
}): AutomationProblem[] {
  const problems: AutomationProblem[] = [];
  switch (message.kind) {
    case 'text': {
      const buttons = message.buttons ?? [];
      const isTooLong =
        buttons.length > 0
          ? message.text.length > AUTOMATION_BUTTON_TEXT_MAX_LENGTH
          : byteLength(message.text) > AUTOMATION_MESSAGE_TEXT_MAX_BYTES;
      if (isBlank(message.text) || isTooLong) {
        problems.push(problem({ field: `${path}.text`, reason: 'text_invalid' }));
      }
      if (buttons.length > AUTOMATION_LINK_BUTTONS_MAX_COUNT) {
        problems.push(problem({ field: `${path}.buttons`, reason: 'count' }));
      }
      buttons.forEach((button, index) => {
        if (isBlank(button.title) || button.title.length > AUTOMATION_BUTTON_TITLE_MAX_LENGTH) {
          problems.push(
            problem({ field: `${path}.buttons.${index}.title`, reason: 'text_invalid' }),
          );
        }
        if (!isHttpsLink(button.url)) {
          problems.push(problem({ field: `${path}.buttons.${index}.url`, reason: 'link_invalid' }));
        }
      });
      break;
    }
    case 'cards': {
      if (message.cards.length === 0 || message.cards.length > AUTOMATION_CARDS_MAX_COUNT) {
        problems.push(problem({ field: `${path}.cards`, reason: 'count' }));
      }
      message.cards.forEach((card, index) => {
        const cardPath = `${path}.cards.${index}`;
        if (isBlank(card.title) || card.title.length > AUTOMATION_CARD_TEXT_MAX_LENGTH) {
          problems.push(problem({ field: `${cardPath}.title`, reason: 'text_invalid' }));
        }
        if ((card.subtitle ?? '').length > AUTOMATION_CARD_TEXT_MAX_LENGTH) {
          problems.push(problem({ field: `${cardPath}.subtitle`, reason: 'text_invalid' }));
        }
        if (card.url !== undefined && !isHttpsLink(card.url)) {
          problems.push(problem({ field: `${cardPath}.url`, reason: 'link_invalid' }));
        }
        const hasOtherField =
          card.image_upload_id !== undefined ||
          !isBlank(card.subtitle) ||
          card.url !== undefined ||
          !isBlank(card.button_title);
        if (!hasOtherField) {
          problems.push(problem({ field: cardPath, reason: 'card_needs_more' }));
        }
      });
      break;
    }
    case 'quick_replies': {
      if (isBlank(message.text) || byteLength(message.text) > AUTOMATION_MESSAGE_TEXT_MAX_BYTES) {
        problems.push(problem({ field: `${path}.text`, reason: 'text_invalid' }));
      }
      if (
        message.replies.length === 0 ||
        message.replies.length > AUTOMATION_QUICK_REPLIES_MAX_COUNT
      ) {
        problems.push(problem({ field: `${path}.replies`, reason: 'count' }));
      }
      message.replies.forEach((reply, index) => {
        if (isBlank(reply) || reply.length > AUTOMATION_QUICK_REPLY_MAX_LENGTH) {
          problems.push(problem({ field: `${path}.replies.${index}`, reason: 'text_invalid' }));
        }
      });
      break;
    }
    default:
      // image, audio, file (the upload id the shape requires — the file check is the service's)
      // and post (`newest` or a media id) carry nothing more to check here.
      break;
  }
  return problems;
}

/** Go-live checks 12 and 15 — the message list (its first message not `no_reply`), and a comment start without a hello. */
function listMessagesProblems(fields: AutomationWritableFields): AutomationProblem[] {
  const messages = fields.steps.messages ?? [];
  const problems: AutomationProblem[] = [];
  if (messages.length === 0 || messages.length > AUTOMATION_MESSAGES_MAX_COUNT) {
    problems.push(problem({ field: 'steps.messages', reason: 'count' }));
  }
  messages.forEach((message, index) => {
    problems.push(...listAutomationMessageProblems({ message, path: `steps.messages.${index}` }));
  });
  problems.push(...listNoReplyFirstProblems({ messages, path: 'steps.messages' }));
  const hasAsk =
    fields.steps.hello?.on === true ||
    fields.steps.follow?.on === true ||
    fields.steps.email?.on === true ||
    fields.steps.phone?.on === true;
  if (AUTOMATION_COMMENT_TRIGGER_TYPES.includes(fields.trigger_type) && !hasAsk) {
    const first = messages[0];
    const isOnePlainText =
      messages.length === 1 && first?.kind === 'text' && first.image_upload_id === undefined;
    if (!isOnePlainText) {
      problems.push(problem({ field: 'steps.hello.on', reason: 'comment_needs_hello' }));
    }
  }
  return problems;
}

/**
 * The Live timing rule (feat-automation-messages AM10, M-D12): a `live_comment` automation's first
 * DM may not wait — the hello on with a wait other than `now` (`steps.hello.wait`), or, with no
 * hello, follow, email or phone ask on, a first message that waits (`steps.messages.0.wait_minutes`).
 */
function listLiveWaitProblems(fields: AutomationWritableFields): AutomationProblem[] {
  if (fields.trigger_type !== 'live_comment') return [];
  const { hello, follow, email, phone, messages } = fields.steps;
  if (hello?.on === true) {
    // `steps.hello.wait` (AM4) — absent reads as `now`.
    return (hello.wait ?? AUTOMATION_HELLO_WAIT_DEFAULT) === 'now'
      ? []
      : [problem({ field: 'steps.hello.wait', reason: 'live_wait_not_allowed' })];
  }
  const hasAsk = follow?.on === true || email?.on === true || phone?.on === true;
  const firstWaitMinutes = messages?.[0]?.wait_minutes ?? 0;
  return !hasAsk && firstWaitMinutes > 0
    ? [problem({ field: 'steps.messages.0.wait_minutes', reason: 'live_wait_not_allowed' })]
    : [];
}

/** Go-live checks 16 and 17 — public reply lines, hide, tags. */
function listReplyAndTagProblems(fields: AutomationWritableFields): AutomationProblem[] {
  const problems: AutomationProblem[] = [];
  const isCommentStart = fields.trigger_type === 'comment' || fields.trigger_type === 'ad_comment';
  if (fields.is_public_reply_enabled) {
    if (!isCommentStart) {
      problems.push(problem({ field: 'is_public_reply_enabled', reason: 'not_allowed' }));
    } else if (fields.public_reply_texts.length === 0) {
      problems.push(problem({ field: 'public_reply_texts', reason: 'missing' }));
    } else if (
      fields.is_reply_like_person_enabled &&
      fields.public_reply_texts.length <
        AUTOMATION_PUBLIC_REPLY_LINES_WITH_REPLY_LIKE_PERSON_MIN_COUNT
    ) {
      problems.push(
        problem({
          field: 'public_reply_texts',
          reason: 'reply_lines_too_few',
          messageParams: { min: AUTOMATION_PUBLIC_REPLY_LINES_WITH_REPLY_LIKE_PERSON_MIN_COUNT },
        }),
      );
    }
  }
  if (fields.is_hide_comment_after_direct_message_enabled && !isCommentStart) {
    problems.push(
      problem({ field: 'is_hide_comment_after_direct_message_enabled', reason: 'not_allowed' }),
    );
  }
  const tags = fields.steps.tags;
  if (tags?.on === true) {
    if (tags.list.length === 0 || tags.list.length > AUTOMATION_TAGS_MAX_COUNT) {
      problems.push(problem({ field: 'steps.tags.list', reason: 'count' }));
    }
    tags.list.forEach((tag, index) => {
      if (isBlank(tag) || tag.length > AUTOMATION_TAG_MAX_LENGTH) {
        problems.push(problem({ field: `steps.tags.list.${index}`, reason: 'text_invalid' }));
      }
    });
  }
  return problems;
}

/**
 * The go-live **content** checks of an automation (AU13's 1 and 6–17 without the account-wide ones,
 * AUQ2): what a save of a live or paused automation runs on the merged result (AU12) and what
 * go-live lists with the account, plan, month, feature, file, starter-total, ref-code and catch-all
 * checks the service adds. Each problem names its step path so the editor jumps there.
 *
 * @remarks
 * Algorithm: pure but for the clock (the window checks compare with now, feat-automation-triggers
 * AT6) — name; the way to start's own field and where it listens; the windows; words; starter
 * questions; the tag start's tag; the hello (P2 — a "sends your next step" button in every
 * version); the follow ask; the email / phone wordings; the message list (1–10, the first not `no_reply`, each complete for
 * its kind, waits ≤ 23 h, text ≤ 1,000 bytes or ≤ 640 characters with buttons); a comment start
 * without a hello is one plain text; public reply lines (≥ 3 with "Reply like a person"); hide;
 * tags. Failure modes: none (it answers a list). Side effects: none.
 */
export function listAutomationContentProblems(
  fields: AutomationWritableFields,
): AutomationProblem[] {
  const problems: AutomationProblem[] = [];
  if (isBlank(fields.name) || fields.name.length > AUTOMATION_NAME_MAX_LENGTH) {
    problems.push(problem({ field: 'name', reason: 'missing' }));
  }
  if (fields.ref_code !== null && fields.ref_code.length > AUTOMATION_REF_CODE_MAX_LENGTH) {
    problems.push(problem({ field: 'ref_code', reason: 'text_invalid' }));
  }
  return [
    ...problems,
    ...listTriggerProblems(fields),
    ...listAutomationWindowProblems({ fields, now: new Date() }),
    ...listWordProblems(fields),
    ...listHelloProblems(fields),
    ...listAskProblems(fields),
    ...listMessagesProblems(fields),
    ...listLiveWaitProblems(fields),
    ...listReplyAndTagProblems(fields),
  ];
}

/**
 * Throws route 30's `400` for a live or paused automation's content problems (AU12): one
 * `errors[]` item per problem, its `field` the body path (`body.steps.hello.versions.0.buttons`).
 *
 * @remarks
 * Failure modes: `ValidationError` (`errors:automationContentInvalid`) when any. Side effects: none.
 */
export function assertNoContentProblems(problems: readonly AutomationProblem[]): void {
  if (problems.length === 0) return;
  const items: ValidationErrorItem[] = problems.map((item) => ({
    field: `body.${item.field}`,
    reason: item.reason,
    messageKey: item.messageKey,
    ...(item.messageParams === undefined ? {} : { messageParams: item.messageParams }),
  }));
  throw new ValidationError('errors:automationContentInvalid', undefined, undefined, items);
}

/**
 * The PRO features an automation uses (AU4 (2), P83): each part its own plan switch — the email and
 * phone asks, "Reply like a person" with the public reply on, more than one reply line, a second
 * hello or follow version; a `starter_question` start reads `starter_questions`.
 */
export function listAutomationProFeatures(fields: AutomationWritableFields): ChannelFeature[] {
  const features: ChannelFeature[] = [];
  if (fields.steps.email?.on === true) features.push('email_ask');
  if (fields.steps.phone?.on === true) features.push('phone_ask');
  if (fields.is_public_reply_enabled && fields.is_reply_like_person_enabled) {
    features.push('reply_like_person');
  }
  if (fields.is_public_reply_enabled && fields.public_reply_texts.length > 1) {
    features.push('multiple_public_reply_lines');
  }
  const hasSecondVersion =
    (fields.steps.hello?.on === true && fields.steps.hello.versions.length > 1) ||
    (fields.steps.follow?.on === true && fields.steps.follow.versions.length > 1) ||
    (fields.steps.messages ?? []).some((message) => messageVersionCount(message) > 1);
  if (hasSecondVersion) features.push('message_versions');
  return features;
}

/**
 * Every feature-check part of an automation (AU34, CA11): the way to start, each step it uses, each
 * message kind and each plan feature, and `card_images` when a card (any version) has a picture —
 * what go-live hands 1B's one feature check.
 */
export function listAutomationFeatureParts(fields: AutomationWritableFields): {
  triggerType: AutomationTriggerType;
  steps: string[];
  messageKinds: string[];
  features: ChannelFeature[];
} {
  const steps: string[] = ['messages'];
  for (const part of ['hello', 'follow', 'email', 'phone', 'tags'] as const) {
    if (fields.steps[part]?.on === true) steps.push(part);
  }
  if (fields.is_public_reply_enabled) steps.push('public_reply');
  if (fields.is_hide_comment_after_direct_message_enabled) steps.push('hide_comment');
  const features = listAutomationProFeatures(fields);
  if (fields.trigger_type === 'starter_question') features.push('starter_questions');
  // A card picture, top-level or in any version (feat-automation-messages AM11) — untested (M-D11).
  // A cards message's only files are its card pictures.
  const hasCardPicture = (fields.steps.messages ?? []).some(
    (message) =>
      message.kind === 'cards' &&
      Array.from({ length: messageVersionCount(message) }, (_unused, index) =>
        uploadPublicIdsOf({ message, versionNumber: index + 1 }),
      ).some((uploadPublicIds) => uploadPublicIds.length > 0),
  );
  if (hasCardPicture) features.push('card_images');
  return {
    triggerType: fields.trigger_type,
    steps,
    messageKinds: [...new Set((fields.steps.messages ?? []).map((message) => message.kind))],
    features,
  };
}

/** Every upload an automation sends, with its step path (go-live check 15, D58). */
export function listAutomationUploads(
  steps: AutomationSteps,
): { field: string; uploadPublicId: string }[] {
  const uploads: { field: string; uploadPublicId: string }[] = [];
  (steps.messages ?? []).forEach((message, index) => {
    const messagePath = `steps.messages.${index}`;
    // Every version's files (feat-automation-messages AM8), each at its own path.
    const bodies =
      message.versions === undefined
        ? [{ path: messagePath, versionNumber: 1 }]
        : message.versions.map((_body, versionIndex) => ({
            path: `${messagePath}.versions.${versionIndex}`,
            versionNumber: versionIndex + 1,
          }));
    for (const { path, versionNumber } of bodies) {
      const version = messageVersionOf({ message, versionNumber });
      if (version === null) continue;
      if (version.kind === 'text' && version.image_upload_id !== undefined) {
        uploads.push({ field: `${path}.image_upload_id`, uploadPublicId: version.image_upload_id });
      }
      if (version.kind === 'image' || version.kind === 'audio' || version.kind === 'file') {
        uploads.push({ field: `${path}.upload_id`, uploadPublicId: version.upload_id });
      }
      if (version.kind === 'cards') {
        version.cards.forEach((card, cardIndex) => {
          if (card.image_upload_id !== undefined) {
            uploads.push({
              field: `${path}.cards.${cardIndex}.image_upload_id`,
              uploadPublicId: card.image_upload_id,
            });
          }
        });
      }
    }
  });
  return uploads;
}

/**
 * A free `ref_code` (AU11, AU15): `base` (cut to leave room) plus `-` and 4 random characters — the
 * old one plus a tail for a duplicate, a random one for a `ref_link` draft without one.
 */
export function generateAutomationRefCode(base: string | null): string {
  const tail = randomBytes(8)
    .toString('base64url')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, AUTOMATION_REF_CODE_SUFFIX_LENGTH)
    .padEnd(AUTOMATION_REF_CODE_SUFFIX_LENGTH, 'x');
  if (base === null) return `link-${tail}`;
  const room = AUTOMATION_REF_CODE_MAX_LENGTH - AUTOMATION_REF_CODE_SUFFIX_LENGTH - 1;
  return `${base.slice(0, room)}-${tail}`;
}
