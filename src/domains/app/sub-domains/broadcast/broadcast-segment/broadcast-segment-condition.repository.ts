import {
  and,
  arrayContains,
  arrayOverlaps,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { buildContainsLikePattern } from '@/shared/utils/http/list-query.util.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import type {
  ContactFilter,
  ContactInboxAssignee,
  ContactInboxConditionPort,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import { contactHoldsOpenRunSql } from '@/domains/app/sub-domains/contact/contact-open-run.repository.js';
import { contactChatWindowOpenSql } from '@/domains/app/sub-domains/contact/contact-chat-window.repository.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import {
  automation_runs,
  contactHadRunOfAutomation,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run.schema.js';
import { automation_comment_logs } from '@/domains/app/sub-domains/automation/automation-run/automation-comment-log.schema.js';
import { AUTOMATION_RUN_OPEN_STATUSES } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import {
  contact_properties,
  contact_property_values,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.schema.js';
import type { ContactPropertyType } from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { tracked_links } from '@/domains/app/sub-domains/tracked-link/tracked-link.schema.js';
import { BROADCAST_CANCELLABLE_STATUSES } from '@/domains/app/sub-domains/broadcast/broadcast.constants.js';
import {
  SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS,
  SEGMENT_BROADCAST_COOLDOWN_HOURS,
} from './broadcast-segment-condition.constants.js';
import type {
  SegmentCondition,
  SegmentConditionGroup,
  SegmentConditions,
  SegmentPropertyCondition,
} from './broadcast-segment-condition.dto.js';
import { segments } from './broadcast-segment.schema.js';

/**
 * The automations a tree names, as internal ids by public id (`aut_…`) — the builder reads runs by
 * internal id. The caller resolves every id the tree names first ({@link segmentAutomationPublicIds});
 * building SQL from a map that misses one throws (fix-broadcast-missing-automation B-08). The
 * broadcasts a `clicked_link` condition names (`brc_…`, {@link segmentClickedLinkPublicIds}) ride
 * in the same map (feat-notifications-links-tags-and-inbox BT2): the two prefixes never collide, so
 * every caller that passes the map through stays as it was.
 */
export type SegmentAutomationIds = ReadonlyMap<string, number>;

/** One custom property a tree names, as the `property` builder reads it (feat-audience R7). */
export interface SegmentPropertyReference {
  /** The internal id — the values are read by it. */
  id: number;
  propertyType: ContactPropertyType;
  /** A `one_of` property's option values; empty for every other type. */
  optionValues: readonly string[];
}

/**
 * The custom properties a tree names, by public id (`cprop_…`). The caller resolves every id the
 * tree names first; building SQL from a map that misses one throws, as for automations.
 */
export type SegmentPropertyReferences = ReadonlyMap<string, SegmentPropertyReference>;

/**
 * Everything a tree names, resolved for the account (feat-audience BS6): its automations and its
 * custom properties (R7 — absent when the tree names none).
 */
export interface ConditionReferences {
  automationIds: SegmentAutomationIds;
  /** The account's properties the tree names (`property`, R7); absent = none named. */
  properties?: SegmentPropertyReferences | undefined;
}

/** `now()` less `days` days. */
function daysAgo(days: number): SQL {
  return sql`now() - make_interval(days => ${days}::int)`;
}

/** `now()` less `hours` hours. */
function hoursAgo(hours: number): SQL {
  return sql`now() - make_interval(hours => ${hours}::int)`;
}

/**
 * The internal id of an `aut_…` the tree names. Every caller resolves the tree's ids first and
 * refuses (or stops the broadcast) when one is missing, so a miss here is a caller's bug — it
 * throws rather than read a missing automation as id `0` ("never ran it" would match everyone,
 * fix-broadcast-missing-automation B-08).
 */
function automationIdOf(automationIds: SegmentAutomationIds, publicId: string): number {
  const automationId = automationIds.get(publicId);
  if (automationId === undefined) {
    throw new Error(`segment condition names automation ${publicId}, which did not resolve`);
  }
  return automationId;
}

/**
 * The internal id of a `brc_…` a `clicked_link` condition names (BT2) — as
 * {@link automationIdOf}, a miss is a caller's bug and throws rather than match nobody (or, under
 * `not_clicked`, everybody).
 */
function broadcastIdOf(automationIds: SegmentAutomationIds, publicId: string): number {
  const broadcastId = automationIds.get(publicId);
  if (broadcastId === undefined) {
    throw new Error(`segment condition names broadcast ${publicId}, which did not resolve`);
  }
  return broadcastId;
}

/**
 * The `clicked_link` condition (feat-notifications-links-tags-and-inbox BT1, L-D10) over her tracked
 * links (`app.tracked_links`, one per sent button — repeat taps and crawlers never set
 * `first_clicked_at`): `clicked` — one of them, of the named automation or broadcast (any when
 * neither), was first opened within the window; `not_clicked` — one was made for her within the
 * window and none was opened within it. The window is `within_days`, else the `automation` lookback.
 */
function clickedLinkCondition({
  condition,
  automationIds,
}: {
  condition: Extract<SegmentCondition, { field: 'clicked_link' }>;
  automationIds: SegmentAutomationIds;
}): SQL {
  const since = daysAgo(condition.within_days ?? SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS);
  let source: SQL | undefined;
  if (condition.automation_id !== undefined) {
    source = eq(
      tracked_links.automation_id,
      automationIdOf(automationIds, condition.automation_id),
    );
  } else if (condition.broadcast_id !== undefined) {
    source = eq(tracked_links.broadcast_id, broadcastIdOf(automationIds, condition.broadcast_id));
  }
  const sourceFilter = source === undefined ? sql`` : sql`AND ${source}`;
  const linkOfHers = (extra: SQL): SQL => sql`EXISTS (
    SELECT 1 FROM ${tracked_links}
    WHERE ${tracked_links.organization_id} = ${contacts.organization_id}
      AND ${tracked_links.contact_id} = ${contacts.id}
      ${sourceFilter}
      AND ${extra}
  )`;
  const clicked = linkOfHers(sql`${tracked_links.first_clicked_at} >= ${since}`);
  if (condition.state === 'clicked') return clicked;
  const sent = linkOfHers(sql`${tracked_links.created_at} >= ${since}`);
  return sql`(${sent} AND NOT ${clicked})`;
}

/** One of her runs of this automation started in the last 90 days, with `extra` (BC12). */
function runOfAutomation({
  automationId,
  extra,
}: {
  automationId: number;
  extra?: SQL | undefined;
}): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${automation_runs}
    WHERE ${automation_runs.organization_id} = ${contacts.organization_id}
      AND ${automation_runs.contact_id} = ${contacts.id}
      AND ${automation_runs.automation_id} = ${automationId}
      AND ${automation_runs.started_at} >= ${daysAgo(SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS)}
      ${extra === undefined ? sql`` : sql`AND ${extra}`}
  )`;
}

/**
 * The `automation` condition (BC12, BC13): the six states over her runs of the last 90 days; `ran`
 * over every stored run, no lookback — the list's `automation_id` rule (feat-audience § 1.A.10).
 */
function automationCondition({
  condition,
  automationIds,
}: {
  condition: Extract<SegmentCondition, { field: 'automation' }>;
  automationIds: SegmentAutomationIds;
}): SQL {
  const automationId = automationIdOf(automationIds, condition.automation_id);
  switch (condition.state) {
    case 'started':
      return runOfAutomation({ automationId });
    case 'finished':
      return runOfAutomation({ automationId, extra: sql`${automation_runs.status} = 'completed'` });
    case 'in_progress':
      return runOfAutomation({
        automationId,
        extra: inArray(automation_runs.status, [...AUTOMATION_RUN_OPEN_STATUSES]),
      });
    case 'never':
      return sql`NOT ${runOfAutomation({ automationId })}`;
    case 'tapped_hello':
      // The opening message's button, recorded on the comment log of the run (launch AU24).
      return sql`EXISTS (
        SELECT 1 FROM ${automation_comment_logs}
        WHERE ${automation_comment_logs.organization_id} = ${contacts.organization_id}
          AND ${automation_comment_logs.contact_id} = ${contacts.id}
          AND ${automation_comment_logs.automation_id} = ${automationId}
          AND ${automation_comment_logs.button_clicked_at} IS NOT NULL
          AND ${automation_comment_logs.created_at} >= ${daysAgo(SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS)}
      )`;
    case 'got_message':
      // The run records the highest list message it sent (`last_message_number`, R14), so message
      // N reached her when a run of the last 90 days got at least that far (P310, revised at R14).
      return runOfAutomation({
        automationId,
        extra: sql`${automation_runs.last_message_number} >= ${condition.message_number}`,
      });
    case 'ran':
      return contactHadRunOfAutomation(automationId);
  }
}

/** The `came_in` condition over her first run's columns (BC12, CT3). */
function cameInCondition({
  condition,
  automationIds,
}: {
  condition: Extract<SegmentCondition, { field: 'came_in' }>;
  automationIds: SegmentAutomationIds;
}): SQL | undefined {
  switch (condition.via) {
    case 'first_automation':
      return eq(contacts.first_automation_id, automationIdOf(automationIds, condition.value ?? ''));
    case 'ref':
      return and(
        eq(contacts.came_in_via, 'ref_link'),
        condition.value === undefined ? undefined : eq(contacts.came_in_ref, condition.value),
      );
    case 'starter_question':
      return eq(contacts.came_in_via, 'starter_question');
    case 'ad':
      return inArray(contacts.came_in_via, ['ad_comment', 'ad_message']);
    case 'story_mention':
      return eq(contacts.came_in_via, 'story_mention');
    case 'first_message':
      return eq(contacts.came_in_via, 'first_message');
  }
}

/**
 * The `commented` condition (BC12, BC13): any post and no keyword reads her activity row (the last
 * comment time, or her comment count when no window is named); a post, a keyword, or more than
 * one comment in a window counts her distinct comments in the comment logs.
 */
function commentedCondition(
  condition: Extract<SegmentCondition, { field: 'commented' }>,
): SQL | undefined {
  const atLeast = condition.at_least ?? 1;
  if (condition.post === 'any' && condition.keyword === undefined) {
    if (condition.days === undefined) return gte(contact_activities.comment_count, atLeast);
    if (atLeast === 1) return gte(contact_activities.last_comment_at, daysAgo(condition.days));
  }
  const filters = and(
    condition.post === 'any'
      ? undefined
      : eq(automation_comment_logs.instagram_media_id, condition.post),
    condition.days === undefined
      ? undefined
      : gte(automation_comment_logs.created_at, daysAgo(condition.days)),
    condition.keyword === undefined
      ? undefined
      : ilike(automation_comment_logs.comment_text, buildContainsLikePattern(condition.keyword)),
  );
  return sql`(
    SELECT count(DISTINCT ${automation_comment_logs.instagram_comment_id})
    FROM ${automation_comment_logs}
    WHERE ${automation_comment_logs.organization_id} = ${contacts.organization_id}
      AND ${automation_comment_logs.contact_id} = ${contacts.id}
      -- A comment no automation matched is not counted, as before it was logged (feat-never-silent TR3).
      AND ${automation_comment_logs.overall_status} <> 'nothing_matched'
      ${filters === undefined ? sql`` : sql`AND ${filters}`}
  ) >= ${atLeast}`;
}

/** The `active` condition: her last message, or her first seen, within the window (BC12). */
function activeCondition(
  condition: Extract<SegmentCondition, { field: 'active' }>,
): SQL | undefined {
  if (condition.last_message_within_hours !== undefined) {
    return gte(
      contact_activities.last_message_received_at,
      hoursAgo(condition.last_message_within_hours),
    );
  }
  if (condition.last_message_within_days !== undefined) {
    return gte(
      contact_activities.last_message_received_at,
      daysAgo(condition.last_message_within_days),
    );
  }
  return gte(contacts.first_seen_at, daysAgo(condition.first_seen_within_days ?? 0));
}

/** The `tags` condition: all of the tags, any of them, or none of them (BC12). */
function tagsCondition(condition: Extract<SegmentCondition, { field: 'tags' }>): SQL {
  if (condition.match === 'all') return arrayContains(contacts.tags, condition.values);
  if (condition.match === 'any') return arrayOverlaps(contacts.tags, condition.values);
  return not(arrayOverlaps(contacts.tags, condition.values));
}

/**
 * She follows the account (`true`) or was checked and does not (`false`) — `follows_account`, and
 * `details` `follows_account`; a never-checked contact (null) matches neither value.
 */
function followsAccountCondition(value: boolean): SQL {
  return eq(contacts.is_following_account, value);
}

/**
 * The account follows her (`true`) or was read and does not (`false`) — `followed_by_account`
 * (feat-audience R8, CT11); a contact whose profile was never read (null) matches neither value.
 */
function followedByAccountCondition(value: boolean): SQL {
  return eq(contacts.is_followed_by_account, value);
}

/** The `details` condition (BC12), on the builders of `has_email`, `has_phone`, `follows_account`. */
function detailsCondition(
  condition: Extract<SegmentCondition, { field: 'details' }>,
): SQL | undefined {
  switch (condition.has) {
    case 'email':
      return isNotNull(contacts.email);
    case 'phone':
      return isNotNull(contacts.phone);
    case 'neither':
      return and(isNull(contacts.email), isNull(contacts.phone));
    case 'follows_account':
      return followsAccountCondition(true);
  }
}

/** The `first_seen` condition: `from` inclusive, `to` exclusive, on her first-seen time (R1). */
function firstSeenCondition(
  condition: Extract<SegmentCondition, { field: 'first_seen' }>,
): SQL | undefined {
  return and(
    condition.from === undefined
      ? undefined
      : gte(contacts.first_seen_at, new Date(condition.from)),
    condition.to === undefined ? undefined : lt(contacts.first_seen_at, new Date(condition.to)),
  );
}

/**
 * Her follower count within `min` / `max`, both inclusive — `followers` (feat-audience R5, CT6). An
 * unknown count (`NULL`) compares as NULL, read as no match in the tree and in a `WHERE`, so it never
 * matches either bound.
 */
function followersCondition(
  condition: Extract<SegmentCondition, { field: 'followers' }>,
): SQL | undefined {
  return and(
    condition.min === undefined ? undefined : gte(contacts.followers_count, condition.min),
    condition.max === undefined ? undefined : lte(contacts.followers_count, condition.max),
  );
}

/**
 * She holds an open run of any automation (`true`) or none (`false`) — `in_automation` (feat-audience
 * R2), on the contact folder's one open-run fragment, the definition the broadcast skip reuses.
 */
function inAutomationCondition(value: boolean): SQL {
  const holdsOpenRun = contactHoldsOpenRunSql({
    organizationId: contacts.organization_id,
    contactId: contacts.id,
  });
  return value ? holdsOpenRun : not(holdsOpenRun);
}

/**
 * Her chat window is open now (`true`) or not (`false`) — `window_open` (feat-audience R3, CT9), on
 * the activity row's two times through the one window rule. The rule is `NULL` when both times are
 * empty, so the open test is `coalesce(<open>, false)` and the negative `NOT coalesce(<open>,
 * false)`: `false` includes a contact who never wrote.
 */
function windowOpenCondition(value: boolean): SQL {
  const isOpen = sql`coalesce(${contactChatWindowOpenSql({
    lastDirectMessageReceivedAt: sql`${contact_activities.last_direct_message_received_at}`,
    adConversationStartedAt: sql`${contact_activities.ad_conversation_started_at}`,
  })}, false)`;
  return value ? isOpen : not(isOpen);
}

/**
 * The property a `property` condition names. Every caller resolves the tree's properties first and
 * refuses (or reads the tree as not readable) when one is missing, so a miss here is a caller's
 * bug — it throws rather than read a gone property as "no value" (its negatives would match
 * everyone).
 */
function propertyOf({
  properties,
  publicId,
}: {
  properties: SegmentPropertyReferences | undefined;
  publicId: string;
}): SegmentPropertyReference {
  const property = properties?.get(publicId);
  if (property === undefined) {
    throw new Error(`segment condition names property ${publicId}, which did not resolve`);
  }
  return property;
}

/** A value key the condition service checked is missing or of the wrong type — a caller's bug. */
function unfitPropertyCondition(condition: SegmentPropertyCondition): Error {
  return new Error(
    `segment condition property ${condition.property_id} · ${condition.operator} has no fitting value`,
  );
}

/** The condition's `value` as a trimmed text (`text` · `is`, `is_not`, `contains`). */
function textValueOf(condition: SegmentPropertyCondition): string {
  if (typeof condition.value !== 'string') throw unfitPropertyCondition(condition);
  return condition.value.trim();
}

/** The condition's `value` as a number (`number`'s comparisons). */
function numberValueOf(condition: SegmentPropertyCondition): number {
  if (typeof condition.value !== 'number') throw unfitPropertyCondition(condition);
  return condition.value;
}

/** A required number or date key of a `between` (`min` / `max`, `from` / `to`). */
function requiredKey<Value>({
  condition,
  value,
}: {
  condition: SegmentPropertyCondition;
  value: Value | undefined;
}): Value {
  if (value === undefined) throw unfitPropertyCondition(condition);
  return value;
}

/**
 * Her value of one property exists, with `predicate` — the primary-key probe of
 * `app.contact_property_values` `(organization_id, contact_id, contact_property_id)` (feat-audience
 * § 2.B.3 row 21).
 */
function propertyValueExists({
  propertyId,
  predicate,
}: {
  propertyId: number;
  predicate?: SQL | undefined;
}): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${contact_property_values}
    WHERE ${contact_property_values.organization_id} = ${contacts.organization_id}
      AND ${contact_property_values.contact_id} = ${contacts.id}
      AND ${contact_property_values.contact_property_id} = ${propertyId}
      ${predicate === undefined ? sql`` : sql`AND ${predicate}`}
  )`;
}

/** Her number value compared with `value` (`numeric(18,4)`, the value sent as numeric text). */
function numberCompare({
  operator,
  value,
}: {
  operator: '=' | '>' | '>=' | '<' | '<=';
  value: number;
}): SQL {
  return sql`${contact_property_values.value_number} ${sql.raw(operator)} ${String(value)}::numeric`;
}

/** Her date value compared with `value` (`YYYY-MM-DD`). */
function dateCompare({
  operator,
  value,
}: {
  operator: '=' | '>' | '>=' | '<' | '<=';
  value: string;
}): SQL {
  return sql`${contact_property_values.value_date} ${sql.raw(operator)} ${value}::date`;
}

/**
 * The `property` condition (feat-audience § 1.B.10, § 2.B.3 row 21, AU-D20): each operator a probe
 * of her value of the property — `is_set` her value exists; `text` `is` exact (the value trimmed, as
 * values are stored), `contains` any case; `number` and `date` comparisons, `between` inclusive;
 * `within_last_days` from `current_date` less `days` up to today; `one_of` among the option values.
 * Every negative — `is_not`, `not_equals`, `is_none_of`, `is_not_set` — is `NOT` its positive's
 * probe, so it includes contacts with no value. An operator that does not fit the type, or a missing
 * value key, throws: the condition service checks both first.
 */
function propertyCondition({
  condition,
  properties,
}: {
  condition: SegmentPropertyCondition;
  properties: SegmentPropertyReferences | undefined;
}): SQL {
  const property = propertyOf({ properties, publicId: condition.property_id });
  const exists = (predicate?: SQL): SQL =>
    propertyValueExists({ propertyId: property.id, predicate });
  const type = property.propertyType;
  switch (condition.operator) {
    case 'is_set':
      return exists();
    case 'is_not_set':
      return not(exists());
    case 'is':
      if (type === 'yes_no') {
        if (typeof condition.value !== 'boolean') throw unfitPropertyCondition(condition);
        return exists(eq(contact_property_values.is_yes, condition.value));
      }
      return exists(eq(contact_property_values.value_text, textValueOf(condition)));
    case 'is_not':
      return not(exists(eq(contact_property_values.value_text, textValueOf(condition))));
    case 'contains':
      return exists(
        ilike(contact_property_values.value_text, buildContainsLikePattern(textValueOf(condition))),
      );
    case 'equals':
      return exists(numberCompare({ operator: '=', value: numberValueOf(condition) }));
    case 'not_equals':
      return not(exists(numberCompare({ operator: '=', value: numberValueOf(condition) })));
    case 'greater_than':
      return exists(numberCompare({ operator: '>', value: numberValueOf(condition) }));
    case 'at_least':
      return exists(numberCompare({ operator: '>=', value: numberValueOf(condition) }));
    case 'less_than':
      return exists(numberCompare({ operator: '<', value: numberValueOf(condition) }));
    case 'at_most':
      return exists(numberCompare({ operator: '<=', value: numberValueOf(condition) }));
    case 'between':
      if (type === 'number') {
        return exists(
          and(
            numberCompare({
              operator: '>=',
              value: requiredKey({ condition, value: condition.min }),
            }),
            numberCompare({
              operator: '<=',
              value: requiredKey({ condition, value: condition.max }),
            }),
          ),
        );
      }
      return exists(
        and(
          dateCompare({ operator: '>=', value: requiredKey({ condition, value: condition.from }) }),
          dateCompare({ operator: '<=', value: requiredKey({ condition, value: condition.to }) }),
        ),
      );
    case 'on':
    case 'before':
    case 'after': {
      if (typeof condition.value !== 'string') throw unfitPropertyCondition(condition);
      const operator = { on: '=', before: '<', after: '>' } as const;
      return exists(
        dateCompare({ operator: operator[condition.operator], value: condition.value }),
      );
    }
    case 'within_last_days': {
      const days = requiredKey({ condition, value: condition.days });
      return exists(
        sql`${contact_property_values.value_date} BETWEEN current_date - ${days}::int AND current_date`,
      );
    }
    case 'is_any_of':
      return exists(
        inArray(contact_property_values.value_option, [
          ...requiredKey({ condition, value: condition.values }),
        ]),
      );
    case 'is_none_of':
      return not(
        exists(
          inArray(contact_property_values.value_option, [
            ...requiredKey({ condition, value: condition.values }),
          ]),
        ),
      );
    default: {
      const unknownOperator: never = condition.operator;
      throw new Error(
        `segment condition property operator ${String(unknownOperator)} has no builder`,
      );
    }
  }
}

/**
 * The inbox port a field needs (feat-audience AU-A9): the app container always wires it into the
 * condition service, so a missing one is a wiring error — thrown, never read as "no condition".
 */
function requireInbox({
  inbox,
  field,
}: {
  inbox: ContactInboxConditionPort | undefined;
  field: string;
}): ContactInboxConditionPort {
  if (inbox === undefined) {
    throw new Error(`segment condition ${field} needs the inbox port, which is not wired`);
  }
  return inbox;
}

/**
 * One condition as SQL over the contact and her activity row (BC13), unwrapped: a comparison on a
 * NULL may answer NULL. The switch is exhaustive and its `default` throws, so an unknown field never
 * builds SQL that matches everyone (feat-audience BS4, AU-A2).
 */
function conditionBodySql({
  condition,
  references,
  inbox,
}: {
  condition: SegmentCondition;
  references: ConditionReferences;
  inbox: ContactInboxConditionPort | undefined;
}): SQL | undefined {
  const { automationIds } = references;
  switch (condition.field) {
    case 'tags':
      return tagsCondition(condition);
    case 'automation':
      return automationCondition({ condition, automationIds });
    case 'came_in':
      return cameInCondition({ condition, automationIds });
    case 'commented':
      return commentedCondition(condition);
    case 'active':
      return activeCondition(condition);
    case 'details':
      return detailsCondition(condition);
    case 'story_activity':
      return gte(contact_activities.last_story_activity_at, daysAgo(condition.days));
    case 'no_broadcast':
      return or(
        isNull(contact_activities.last_broadcast_at),
        lt(contact_activities.last_broadcast_at, daysAgo(condition.days)),
      );
    // Her email or phone shared (`true`) or not (`false`) — feat-audience R1.
    case 'has_email':
      return condition.value ? isNotNull(contacts.email) : isNull(contacts.email);
    case 'has_phone':
      return condition.value ? isNotNull(contacts.phone) : isNull(contacts.phone);
    case 'follows_account':
      return followsAccountCondition(condition.value);
    case 'opted_out':
      return condition.value ? isNotNull(contacts.opted_out_at) : isNull(contacts.opted_out_at);
    case 'automations_paused':
      return condition.value
        ? isNotNull(contacts.automations_off_at)
        : isNull(contacts.automations_off_at);
    case 'first_seen':
      return firstSeenCondition(condition);
    case 'came_in_via':
      return inArray(contacts.came_in_via, [...condition.values]);
    case 'in_automation':
      return inAutomationCondition(condition.value);
    case 'has_unread':
      return requireInbox({ inbox, field: condition.field }).hasUnreadSql(condition.value);
    case 'window_open':
      return windowOpenCondition(condition.value);
    case 'followers':
      return followersCondition(condition);
    case 'followed_by_account':
      return followedByAccountCondition(condition.value);
    case 'property':
      return propertyCondition({ condition, properties: references.properties });
    case 'clicked_link':
      return clickedLinkCondition({ condition, automationIds });
    default: {
      const unknownCondition: never = condition;
      throw new Error(
        `segment condition field ${String((unknownCondition as { field?: unknown }).field)} has no builder`,
      );
    }
  }
}

/** One condition of the tree as SQL, read as "no match" when it answers NULL (BC13). */
function conditionSql({
  condition,
  references,
  inbox,
}: {
  condition: SegmentCondition;
  references: ConditionReferences;
  inbox: ContactInboxConditionPort | undefined;
}): SQL {
  // A comparison on a NULL time is NULL; inside NOT or OR that must read as "no match".
  const built = conditionBodySql({ condition, references, inbox }) ?? sql`true`;
  return sql`coalesce(${built}, false)`;
}

/**
 * The condition tree as one boolean over `app.contacts` and its activity row (feat-audience BSC3) —
 * no audience exclusions: the contact list shows everyone who matches (AU-D7).
 *
 * @remarks
 * Algorithm: each condition built by its field's builder and wrapped `coalesce(…, false)`; a group's
 * items joined by its operator. Failure modes: an unknown field, or an automation `references` does
 * not hold, throws — callers resolve first; `has_unread` without the `inbox` port throws (a wiring
 * error). Side effects: none. Notes: `has_unread` is the inbox port's fragment — the app-level
 * inbox reader's join-only read of the conversations (feat-audience AU-A9), so this folder imports
 * no channel's inbox.
 */
export function buildConditionTreeSql({
  conditions,
  references,
  inbox,
}: {
  conditions: SegmentConditions | SegmentConditionGroup;
  references: ConditionReferences;
  /** The inbox's fragments (`has_unread`) — the condition service's port. */
  inbox?: ContactInboxConditionPort | undefined;
}): SQL {
  const parts = conditions.items.map((item) =>
    'field' in item
      ? conditionSql({ condition: item, references, inbox })
      : buildConditionTreeSql({ conditions: item, references, inbox }),
  );
  return sql`(${sql.join(parts, sql.raw(conditions.op === 'and' ? ' AND ' : ' OR '))})`;
}

/**
 * The audience of one account's conditions (BC13): its live contacts that match the tree, the
 * always-left-out ones excluded — opted out, paused (`automations_off_at`), deleted, and anyone who
 * got a broadcast in the last 24 hours (7.10).
 *
 * @remarks
 * Algorithm: one boolean expression over `app.contacts` inner-joined to its activity row (the
 * activity row exists exactly while the contact is live, S5) — the exclusions AND
 * {@link buildConditionTreeSql}; the `automation` and `commented` fields read `app.automation_runs`
 * and `app.automation_comment_logs` through `EXISTS` / a counted sub-select keyed by the contact,
 * `in_automation` probes `app.automation_run_open_keys` the same way (feat-audience R2), and
 * `has_unread` the conversation through the `inbox` port (R3). Side effects: none. Notes: the
 * segment count, the broadcast audience build and the "when her chat opens" match read the same
 * expression (through `BroadcastSegmentConditionService.buildAudienceSql`).
 */
export function buildSegmentAudienceCondition({
  organizationId,
  channelAccountId,
  conditions,
  references,
  inbox,
}: {
  organizationId: number;
  channelAccountId: number;
  conditions: SegmentConditions;
  references: ConditionReferences;
  /** The inbox's fragments (`has_unread`) — the condition service's port. */
  inbox?: ContactInboxConditionPort | undefined;
}): SQL | undefined {
  return and(
    eq(contacts.organization_id, organizationId),
    eq(contacts.channel_account_id, channelAccountId),
    isNull(contacts.deleted_at),
    isNull(contacts.opted_out_at),
    isNull(contacts.automations_off_at),
    or(
      isNull(contact_activities.last_broadcast_at),
      lt(contact_activities.last_broadcast_at, hoursAgo(SEGMENT_BROADCAST_COOLDOWN_HOURS)),
    ),
    buildConditionTreeSql({ conditions, references, inbox }),
  );
}

/**
 * The contact list's flat filters as their twin conditions (feat-audience CT3, § 1.A.10): `tags` +
 * `tags_match` (`tags`; `all` when no mode is sent — today's rule, R5), `has_email`, `has_phone`,
 * `is_following_account`, `is_opted_out`, `is_automations_paused`, `came_in_via`,
 * `first_automation_id` (`came_in` · `first_automation`), `first_seen_from` / `first_seen_to`,
 * `automation_id` (`automation` · `ran`), `is_in_automation` (`in_automation`, R2), `is_unread`
 * (`has_unread`), `is_window_open` (`window_open`, R3), `followers_min` / `followers_max`
 * (`followers`, R5) and `is_followed_by_account` (`followed_by_account`, R8). `q` and `assignee`
 * stay the list's own (AU-D8 — `assignee` is never a condition); `conditions` is the tree beside
 * them. These internal twins never count toward the 20-condition cap.
 */
export function contactFilterTwinConditions(filter: ContactFilter): SegmentCondition[] {
  const twins: SegmentCondition[] = [];
  if (filter.tags.length > 0) {
    twins.push({ field: 'tags', match: filter.tagsMatch ?? 'all', values: [...filter.tags] });
  }
  if (filter.hasEmail !== undefined) twins.push({ field: 'has_email', value: filter.hasEmail });
  if (filter.hasPhone !== undefined) twins.push({ field: 'has_phone', value: filter.hasPhone });
  if (filter.isFollowingAccount !== undefined) {
    twins.push({ field: 'follows_account', value: filter.isFollowingAccount });
  }
  if (filter.isOptedOut !== undefined) twins.push({ field: 'opted_out', value: filter.isOptedOut });
  if (filter.isAutomationsPaused !== undefined) {
    twins.push({ field: 'automations_paused', value: filter.isAutomationsPaused });
  }
  if (filter.cameInVia.length > 0) {
    twins.push({ field: 'came_in_via', values: [...filter.cameInVia] });
  }
  if (filter.firstAutomationPublicId !== undefined) {
    twins.push({
      field: 'came_in',
      via: 'first_automation',
      value: filter.firstAutomationPublicId,
    });
  }
  if (filter.firstSeenFrom !== undefined || filter.firstSeenTo !== undefined) {
    twins.push({
      field: 'first_seen',
      from: filter.firstSeenFrom?.toISOString(),
      to: filter.firstSeenTo?.toISOString(),
    });
  }
  if (filter.automationPublicId !== undefined) {
    twins.push({ field: 'automation', automation_id: filter.automationPublicId, state: 'ran' });
  }
  if (filter.isInAutomation !== undefined) {
    twins.push({ field: 'in_automation', value: filter.isInAutomation });
  }
  if (filter.isUnread !== undefined) twins.push({ field: 'has_unread', value: filter.isUnread });
  if (filter.isWindowOpen !== undefined) {
    twins.push({ field: 'window_open', value: filter.isWindowOpen });
  }
  if (filter.followersMin !== undefined || filter.followersMax !== undefined) {
    twins.push({ field: 'followers', min: filter.followersMin, max: filter.followersMax });
  }
  if (filter.isFollowedByAccount !== undefined) {
    twins.push({ field: 'followed_by_account', value: filter.isFollowedByAccount });
  }
  return twins;
}

/**
 * The contact list's flat filters as SQL (feat-audience CT3, BSC3): each twin of
 * {@link contactFilterTwinConditions} built by the same field builder as the tree, the twins
 * AND-ed at the top level and unwrapped (a NULL reads as no match in a `WHERE`), so the contact
 * indexes (`tags` GIN, `first_seen_at`) still serve them.
 *
 * @remarks
 * Failure modes: an automation `references` does not hold throws — the condition service answers an
 * empty page first; `is_unread` without the `inbox` port throws (a wiring error). Side effects:
 * none.
 */
export function contactFilterConditionsSql({
  filter,
  references,
  inbox,
}: {
  filter: ContactFilter;
  references: ConditionReferences;
  /** The inbox's fragments (`has_unread`) — the condition service's port. */
  inbox?: ContactInboxConditionPort | undefined;
}): SQL | undefined {
  return and(
    ...contactFilterTwinConditions(filter).map((condition) =>
      conditionBodySql({ condition, references, inbox }),
    ),
  );
}

/**
 * The `WHERE` part an audience builder answers (`undefined` = no filter) — the opaque SQL the
 * condition service hands its callers, so no service file imports the query builder.
 */
export type AudienceWhere = SQL | undefined;

/**
 * The contact filter as one `WHERE` part (feat-audience CT1–CT4): the flat filters' twins
 * ({@link contactFilterConditionsSql}) AND the list-only `assignee` (the inbox port's fragment,
 * CT4) AND the `conditions` tree ({@link buildConditionTreeSql}), no audience exclusions (AU-D7).
 *
 * @remarks
 * Failure modes: an automation `references` does not hold throws — the condition service resolves
 * first; `is_unread`, `assignee` or a `has_unread` condition without the `inbox` port throws (a
 * wiring error). Side effects: none.
 */
export function buildContactFilterWhere({
  filter,
  conditions,
  references,
  inbox,
  assignee,
}: {
  filter: ContactFilter;
  conditions: SegmentConditions | null;
  references: ConditionReferences;
  /** The inbox's fragments (`has_unread`, `assignee`) — the condition service's port. */
  inbox?: ContactInboxConditionPort | undefined;
  /** `assignee` resolved (`me` → the caller's membership); `undefined` = no assignee filter. */
  assignee?: ContactInboxAssignee | undefined;
}): AudienceWhere {
  return and(
    contactFilterConditionsSql({ filter, references, inbox }),
    assignee === undefined
      ? undefined
      : requireInbox({ inbox, field: 'assignee' }).assigneeSql(assignee),
    conditions === null ? undefined : buildConditionTreeSql({ conditions, references, inbox }),
  );
}

/** A `WHERE` part that selects nobody — a flat automation filter the account does not hold (CT5). */
export function selectNobodyWhere(): SQL {
  return sql`false`;
}

/** Every automation public id a tree names (the `automation` field and `came_in.first_automation`). */
export function segmentAutomationPublicIds(
  conditions: SegmentConditions | SegmentConditionGroup,
): string[] {
  const ids = new Set<string>();
  const visit = (item: SegmentConditions['items'][number]): void => {
    if (!('field' in item)) {
      for (const inner of item.items) visit(inner);
      return;
    }
    if (item.field === 'automation') ids.add(item.automation_id);
    if (item.field === 'came_in' && item.via === 'first_automation' && item.value !== undefined) {
      ids.add(item.value);
    }
    if (item.field === 'clicked_link' && item.automation_id !== undefined) {
      ids.add(item.automation_id);
    }
  };
  for (const item of conditions.items) visit(item);
  return [...ids];
}

/**
 * The automation and broadcast public ids the tree's `clicked_link` conditions name
 * (feat-notifications-links-tags-and-inbox BT2).
 *
 * @remarks
 * The automation ids are also in {@link segmentAutomationPublicIds} (one resolution for both); the
 * segment routes read them apart to answer `404 automation_not_found` for a `clicked_link` id (§ 5.9)
 * where the `automation` field answers `400`. The broadcast ids are resolved with
 * {@link BroadcastSegmentConditionRepository.findAccountBroadcastIds} into the same map.
 */
export function segmentClickedLinkPublicIds(conditions: SegmentConditions): {
  automationPublicIds: string[];
  broadcastPublicIds: string[];
} {
  const automationPublicIds = new Set<string>();
  const broadcastPublicIds = new Set<string>();
  const visit = (item: SegmentConditions['items'][number]): void => {
    if (!('field' in item)) {
      for (const inner of item.items) visit(inner);
      return;
    }
    if (item.field !== 'clicked_link') return;
    if (item.automation_id !== undefined) automationPublicIds.add(item.automation_id);
    if (item.broadcast_id !== undefined) broadcastPublicIds.add(item.broadcast_id);
  };
  for (const item of conditions.items) visit(item);
  return {
    automationPublicIds: [...automationPublicIds],
    broadcastPublicIds: [...broadcastPublicIds],
  };
}

/** Every custom property public id (`cprop_…`) a tree names — the `property` field (feat-audience R7). */
export function segmentPropertyPublicIds(
  conditions: SegmentConditions | SegmentConditionGroup,
): string[] {
  const ids = new Set<string>();
  const visit = (item: SegmentConditions['items'][number]): void => {
    if (!('field' in item)) {
      for (const inner of item.items) visit(inner);
      return;
    }
    if (item.field === 'property') ids.add(item.property_id);
  };
  for (const item of conditions.items) visit(item);
  return [...ids];
}

/**
 * The reference lookups of the one condition language (feat-audience BS2, BSC3): the account's
 * automations and custom properties a tree names, and the saved trees that name a property (R7).
 *
 * @remarks
 * - **Algorithm:** every statement names the organization and the channel account, so tenant
 *   isolation does not rest on RLS alone.
 * - **Failure modes:** none of its own; database errors propagate to the caller's unit.
 * - **Side effects:** reads `app.automations` (keyed by `channel_account_id` since ROUTE row R13),
 *   `app.contact_properties` (a write's lookup takes `FOR SHARE`), `app.segments` and
 *   `app.broadcasts` — join-only uses inside the app domain.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext`; a worker passes its
 *   job's handle.
 */
export class BroadcastSegmentConditionRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * The account's automations among `automationPublicIds` (deleted ones too — their runs stay), as
   * internal ids by public id (BC12). An id of another account or organization is absent; with
   * `liveOnly`, a soft-deleted one is absent too (route 75's send — fix-broadcast-missing-automation
   * B-08).
   */
  async findAccountAutomationIds({
    organizationId,
    channelAccountId,
    automationPublicIds,
    liveOnly = false,
  }: {
    organizationId: number;
    channelAccountId: number;
    automationPublicIds: readonly string[];
    liveOnly?: boolean;
  }): Promise<Map<string, number>> {
    if (automationPublicIds.length === 0) return new Map();
    const rows = await this.db()
      .select({ id: automations.id, public_id: automations.public_id })
      .from(automations)
      .where(
        and(
          eq(automations.organization_id, organizationId),
          eq(automations.channel_account_id, channelAccountId),
          inArray(automations.public_id, [...automationPublicIds]),
          liveOnly ? isNull(automations.deleted_at) : undefined,
        ),
      );
    return new Map(rows.map((row) => [row.public_id, row.id]));
  }

  /**
   * The account's broadcasts among `broadcastPublicIds` (deleted ones too — their tracked links
   * stay), as internal ids by public id (feat-notifications-links-tags-and-inbox BT2). An id of
   * another account or organization, or of a purged broadcast, is absent.
   */
  async findAccountBroadcastIds({
    organizationId,
    channelAccountId,
    broadcastPublicIds,
  }: {
    organizationId: number;
    channelAccountId: number;
    broadcastPublicIds: readonly string[];
  }): Promise<Map<string, number>> {
    if (broadcastPublicIds.length === 0) return new Map();
    const rows = await this.db()
      .select({ id: broadcasts.id, public_id: broadcasts.public_id })
      .from(broadcasts)
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.channel_account_id, channelAccountId),
          inArray(broadcasts.public_id, [...broadcastPublicIds]),
        ),
      );
    return new Map(rows.map((row) => [row.public_id, row.id]));
  }

  /**
   * The account's custom properties among `propertyPublicIds`, by public id (feat-audience R7): the
   * internal id, the type and a `one_of`'s option values. An id of another account or organization
   * is absent. With `lockForShare`, the rows found are locked `FOR SHARE` in id order — a write
   * that saves a tree naming them then serializes with the property's delete and option change
   * (which take `FOR UPDATE` and read the saved trees after it, CP8, CP9).
   */
  async findAccountProperties({
    organizationId,
    channelAccountId,
    propertyPublicIds,
    lockForShare = false,
  }: {
    organizationId: number;
    channelAccountId: number;
    propertyPublicIds: readonly string[];
    lockForShare?: boolean;
  }): Promise<Map<string, SegmentPropertyReference>> {
    if (propertyPublicIds.length === 0) return new Map();
    const query = this.db()
      .select({
        id: contact_properties.id,
        public_id: contact_properties.public_id,
        property_type: contact_properties.property_type,
        options: contact_properties.options,
      })
      .from(contact_properties)
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.channel_account_id, channelAccountId),
          inArray(contact_properties.public_id, [...propertyPublicIds]),
        ),
      )
      .orderBy(contact_properties.id);
    const rows = lockForShare ? await query.for('share') : await query;
    return new Map(
      rows.map((row) => [
        row.public_id,
        {
          id: row.id,
          propertyType: row.property_type,
          optionValues: (row.options ?? []).map((option) => option.value),
        },
      ]),
    );
  }

  /**
   * The stored condition trees of the account that name one property (CP8, CP9, AU-A16): its live
   * saved segments' and its live broadcasts' — every status but `done` and `cancelled`, not deleted,
   * with conditions of their own. Answers the trees as stored (raw JSON); empty when none names it.
   */
  async findConditionsNamingProperty({
    organizationId,
    channelAccountId,
    contactPropertyPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    contactPropertyPublicId: string;
  }): Promise<unknown[]> {
    const namesProperty = (conditions: SQL): SQL =>
      sql`jsonb_path_exists(${conditions}, ${'$.** ? (@.property_id == $id)'}::jsonpath, jsonb_build_object('id', ${contactPropertyPublicId}::text))`;
    const segmentRows = await this.db()
      .select({ conditions: segments.conditions })
      .from(segments)
      .where(
        and(
          eq(segments.organization_id, organizationId),
          eq(segments.channel_account_id, channelAccountId),
          isNull(segments.deleted_at),
          namesProperty(sql`${segments.conditions}`),
        ),
      );
    const broadcastRows = await this.db()
      .select({ conditions: broadcasts.conditions })
      .from(broadcasts)
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.channel_account_id, channelAccountId),
          isNull(broadcasts.deleted_at),
          inArray(broadcasts.status, [...BROADCAST_CANCELLABLE_STATUSES]),
          isNotNull(broadcasts.conditions),
          namesProperty(sql`${broadcasts.conditions}`),
        ),
      );
    return [
      ...segmentRows.map((row) => row.conditions as unknown),
      ...broadcastRows.map((row) => row.conditions as unknown),
    ];
  }
}
