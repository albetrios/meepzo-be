import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  NotFoundError,
  ValidationError,
  type ValidationErrorItem,
  fieldValidationError,
} from '@/shared/errors/index.js';
import { DEFAULT_INVALID_INPUT_ERROR_KEY } from '@/shared/utils/validation/parse-with-schema.util.js';
import { renderZodIssueMessages } from '@/shared/utils/validation/zod-issue-messages.util.js';
import type {
  ContactAudienceFilterPort,
  ContactFilter,
  ContactFilterSql,
  ContactInboxAssignee,
  ContactInboxConditionPort,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import type {
  ContactPropertyUsage,
  ContactPropertyUsageReader,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.types.js';
import { readContactPropertyValue } from '@/domains/app/sub-domains/contact/contact-property/contact-property.validator.js';
import {
  SEGMENT_PROPERTY_CONTAINS_MAX_LENGTH,
  SEGMENT_PROPERTY_OPERATORS_BY_TYPE,
  type SegmentPropertyOperator,
} from './broadcast-segment-condition.constants.js';
import {
  type SegmentConditionGroup,
  type SegmentConditions,
  type SegmentPropertyCondition,
  segmentConditionsSchema,
} from './broadcast-segment-condition.dto.js';
import {
  type AudienceWhere,
  BroadcastSegmentConditionRepository,
  type ConditionReferences,
  type SegmentPropertyReference,
  type SegmentPropertyReferences,
  buildContactFilterWhere,
  buildSegmentAudienceCondition,
  contactFilterTwinConditions,
  segmentAutomationPublicIds,
  segmentClickedLinkPublicIds,
  segmentPropertyPublicIds,
  selectNobodyWhere,
} from './broadcast-segment-condition.repository.js';

/**
 * What {@link BroadcastSegmentConditionService.resolveConditionReferences} answers: the references
 * the account holds, and the automation and custom property ids it does not (empty when every one
 * resolved).
 *
 * @remarks
 * Notes: a caller that named a request field never sees a missing id — it was refused with a `400`.
 * A stored tree with either list non-empty is invalid (feat-audience AU-D30): the send refuses it,
 * the audience build cancels the broadcast, the background count counts nothing.
 */
export interface ConditionReferenceResolution {
  references: ConditionReferences;
  /** The `aut_…` the tree names that the account does not hold (or, with `liveOnly`, deleted ones). */
  missingAutomationPublicIds: readonly string[];
  /**
   * The `cprop_…` the tree names that the account does not hold, or whose condition no longer fits
   * the property (feat-audience R7) — empty when every one resolved and fits.
   */
  missingPropertyPublicIds: readonly string[];
  /**
   * The `brc_…` a `clicked_link` condition names that the account does not hold
   * (feat-notifications-links-tags-and-inbox BT2) — empty when every one resolved.
   */
  missingBroadcastPublicIds: readonly string[];
}

/** `400` at `field` — an automation the conditions name is not this account's (BC12, BS6). */
function foreignAutomationError(field: string): ValidationError {
  return fieldValidationError({
    field,
    messageKey: 'errors:validation.segmentConditionsForeignId',
  });
}

/** The value keys a `property` condition may carry (feat-audience § 1.B.10). */
const PROPERTY_VALUE_KEYS = ['value', 'values', 'min', 'max', 'from', 'to', 'days'] as const;

/** One of {@link PROPERTY_VALUE_KEYS}. */
type PropertyValueKey = (typeof PROPERTY_VALUE_KEYS)[number];

/** The value keys one operator takes on one type (feat-audience § 1.B.10): exactly these. */
function propertyValueKeysOf({
  propertyType,
  operator,
}: {
  propertyType: SegmentPropertyReference['propertyType'];
  operator: SegmentPropertyOperator;
}): readonly PropertyValueKey[] {
  switch (operator) {
    case 'is_set':
    case 'is_not_set':
      return [];
    case 'between':
      return propertyType === 'number' ? ['min', 'max'] : ['from', 'to'];
    case 'within_last_days':
      return ['days'];
    case 'is_any_of':
    case 'is_none_of':
      return ['values'];
    default:
      return ['value'];
  }
}

/** One problem of one `property` condition: the property it names and the `errors[]` item. */
interface PropertyConditionIssue {
  propertyPublicId: string;
  item: ValidationErrorItem;
}

/** The checks of one value key — the item when the value does not fit, else `undefined`. */
function propertyValueIssue({
  property,
  condition,
  key,
  path,
}: {
  property: SegmentPropertyReference;
  condition: SegmentPropertyCondition;
  key: PropertyValueKey;
  path: string;
}): ValidationErrorItem | undefined {
  const field = `${path}.${key}`;
  if (key === 'days') return undefined;
  if (key === 'values') {
    const values = condition.values ?? [];
    const unknown = values.findIndex((value) => !property.optionValues.includes(value));
    if (unknown >= 0) {
      return {
        field: `${field}.${unknown}`,
        messageKey: 'errors:validation.contactPropertyValueOption',
      };
    }
    return new Set(values).size === values.length
      ? undefined
      : { field, messageKey: 'errors:validation.eachValueOnce' };
  }
  if (condition.operator === 'contains') {
    const text = typeof condition.value === 'string' ? condition.value.trim() : '';
    const characters = Array.from(text).length;
    return characters >= 1 && characters <= SEGMENT_PROPERTY_CONTAINS_MAX_LENGTH
      ? undefined
      : {
          field,
          messageKey: 'errors:validation.contactPropertyValueText',
          messageParams: { max: SEGMENT_PROPERTY_CONTAINS_MAX_LENGTH },
        };
  }
  const reading = readContactPropertyValue({
    propertyType: property.propertyType,
    // `one_of` reads `values` above, so no option list is needed here.
    options: null,
    value: condition[key],
  });
  if (reading.isValid) return undefined;
  return {
    field,
    messageKey: reading.messageKey,
    ...(reading.messageParams === undefined ? {} : { messageParams: reading.messageParams }),
  };
}

/** A `between`'s start above its end → the item at the start key, else `undefined`. */
function propertyRangeIssue({
  condition,
  path,
}: {
  condition: SegmentPropertyCondition;
  path: string;
}): ValidationErrorItem | undefined {
  const isNumberUnordered =
    condition.min !== undefined && condition.max !== undefined && condition.min > condition.max;
  const isDateUnordered =
    condition.from !== undefined && condition.to !== undefined && condition.from > condition.to;
  if (!(isNumberUnordered || isDateUnordered)) return undefined;
  return {
    field: `${path}.${isNumberUnordered ? 'min' : 'from'}`,
    messageKey: 'errors:validation.rangeStartBeforeEnd',
  };
}

/**
 * The problems of one `property` condition against the account's properties (feat-audience
 * § 1.B.10): a property the account does not hold (`conditionsForeignProperty`), an operator its
 * type does not take or a value key the operator does not (`conditionsPropertyOperator`), then each
 * value against the property's definition — the contact `PATCH`'s value check (CP6); `contains` 1–100
 * characters; an option value not among the options; a `between` whose start is past its end.
 */
function propertyConditionIssues({
  condition,
  properties,
  path,
}: {
  condition: SegmentPropertyCondition;
  properties: SegmentPropertyReferences;
  path: string;
}): ValidationErrorItem[] {
  const property = properties.get(condition.property_id);
  if (property === undefined) {
    return [
      { field: `${path}.property_id`, messageKey: 'errors:validation.conditionsForeignProperty' },
    ];
  }
  const operators: readonly SegmentPropertyOperator[] =
    SEGMENT_PROPERTY_OPERATORS_BY_TYPE[property.propertyType];
  if (!operators.includes(condition.operator)) {
    return [
      { field: `${path}.operator`, messageKey: 'errors:validation.conditionsPropertyOperator' },
    ];
  }
  const keys = propertyValueKeysOf({
    propertyType: property.propertyType,
    operator: condition.operator,
  });
  const keyIssues: ValidationErrorItem[] = PROPERTY_VALUE_KEYS.filter(
    (key) => keys.includes(key) !== (condition[key] !== undefined),
  ).map((key) => ({
    field: `${path}.${key}`,
    messageKey: 'errors:validation.conditionsPropertyOperator',
  }));
  if (keyIssues.length > 0) return keyIssues;
  const valueIssues = keys
    .map((key) => propertyValueIssue({ property, condition, key, path }))
    .filter((issue) => issue !== undefined);
  if (valueIssues.length > 0) return valueIssues;
  const rangeIssue = propertyRangeIssue({ condition, path });
  return rangeIssue === undefined ? [] : [rangeIssue];
}

/**
 * Every `property` condition's problems in a tree (feat-audience R7), each item at
 * `<field>.items.<i>[.items.<j>].<key>` — empty when every property resolves and every condition
 * fits its type.
 */
function treePropertyIssues({
  conditions,
  properties,
  field,
}: {
  conditions: SegmentConditions;
  properties: SegmentPropertyReferences;
  field: string;
}): PropertyConditionIssue[] {
  const issues: PropertyConditionIssue[] = [];
  const visit = ({
    group,
    path,
  }: {
    group: SegmentConditions | SegmentConditionGroup;
    path: string;
  }): void => {
    group.items.forEach((item, index) => {
      const itemPath = `${path}.items.${index}`;
      if (!('field' in item)) {
        visit({ group: item, path: itemPath });
        return;
      }
      if (item.field !== 'property') return;
      for (const issue of propertyConditionIssues({
        condition: item,
        properties,
        path: itemPath,
      })) {
        issues.push({ propertyPublicId: item.property_id, item: issue });
      }
    });
  };
  visit({ group: conditions, path: field });
  return issues;
}

/** `400` with every `property` problem of a request tree (feat-audience R7). */
function propertyIssuesError(issues: readonly PropertyConditionIssue[]): ValidationError {
  return new ValidationError(
    DEFAULT_INVALID_INPUT_ERROR_KEY,
    undefined,
    undefined,
    issues.map((issue) => issue.item),
  );
}

/**
 * The option values a stored tree's `property` conditions name for one property (CP9) — the raw
 * JSON walked as stored, so a tree that no longer parses is still read.
 */
function collectNamedOptionValues({
  node,
  contactPropertyPublicId,
  into,
}: {
  node: unknown;
  contactPropertyPublicId: string;
  into: Set<string>;
}): void {
  if (typeof node !== 'object' || node === null) return;
  const record = node as Record<string, unknown>;
  if (Array.isArray(record.items)) {
    for (const item of record.items)
      collectNamedOptionValues({ node: item, contactPropertyPublicId, into });
    return;
  }
  if (record.field !== 'property' || record.property_id !== contactPropertyPublicId) return;
  if (!Array.isArray(record.values)) return;
  for (const value of record.values) {
    if (typeof value === 'string') into.add(value);
  }
}

/**
 * The `assignee` filter resolved (feat-audience CT4, CB2): `undefined` = no filter; `none`; `me` →
 * the caller's membership, or `null` when the caller has none (an API key, a non-member) — the
 * selection is then nobody.
 */
function resolveAssignee({
  assignee,
  callerMembershipId,
}: {
  assignee: ContactFilter['assignee'];
  callerMembershipId: number | null;
}): ContactInboxAssignee | null | undefined {
  if (assignee === undefined || assignee === 'none') return assignee;
  return callerMembershipId === null ? null : { membershipId: callerMembershipId };
}

/**
 * The condition service's ports (feat-audience AU-A9): `inbox` — the inbox's join-only fragments
 * (`has_unread`, `assignee`), the app-level inbox reader, wired by the app container.
 *
 * @remarks
 * Notes: optional so a unit test that builds no inbox condition needs none; a tree or filter that
 * needs it throws without it (a wiring error), never reads as "no condition". `broadcast/` imports
 * no channel's inbox — the port is how it reaches one.
 */
export interface BroadcastSegmentConditionPorts {
  inbox?: ContactInboxConditionPort;
}

/** The text parsed as JSON, or `undefined` when it is not JSON. */
function parseJsonText(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return undefined;
  }
}

/**
 * The one condition language's parse, resolve and build (feat-audience routes-final § 2.B BS2,
 * BSC4): every caller that builds audience SQL — the segment count, the broadcast send, the
 * audience build, the "when her chat opens" match, the contact list and the bulk pieces — goes
 * through it, so a field means one thing everywhere.
 *
 * @remarks
 * - **Algorithm:** a tree is parsed strictly ({@link segmentConditionsSchema}: an unknown field or
 *   key, a third level, a 21st condition → `400`); a stored tree is re-read with the same schema
 *   (BS4); every reference it names (`aut_…`, `cprop_…`) is resolved for the account (BS6); the
 *   SQL comes from the condition repository's builders, whose field switch throws on an unknown
 *   field (AU-A2).
 * - **Failure modes:** `400` (`ValidationError`) on a request's malformed JSON
 *   (`errors:validation.conditionsNotJson`), a schema error at `<field>.<path>`, or a foreign
 *   automation (`errors:validation.segmentConditionsForeignId`); a stored tree that no longer reads
 *   answers `null` / not readable — the caller refuses, cancels or fails (2.B.10).
 * - **Side effects:** none but a write's share locks on the properties it names — reads
 *   `app.automations`, `app.contact_properties`, and for a property's usage `app.segments` and
 *   `app.broadcasts`.
 * - **Notes:** holds no state but its ports — the `inbox` port builds `has_unread` and the list's
 *   `assignee` (feat-audience AU-A9; a tree or filter that needs it throws without it, a wiring
 *   error); the app container builds one with it and hands it to the segment, broadcast and
 *   recipient services and, as {@link ContactAudienceFilterPort}, to the contact service (AU-A1).
 */
export class BroadcastSegmentConditionService
  implements ContactAudienceFilterPort, ContactPropertyUsageReader
{
  /** Takes the ports (the app container wires `inbox`); none in a unit test that needs no inbox. */
  constructor(private readonly ports: BroadcastSegmentConditionPorts = {}) {}

  /**
   * The request's `conditions` text as a tree (feat-audience CT1): JSON, then the strict schema.
   *
   * @remarks
   * Failure modes: not JSON → `400` at `field` (`errors:validation.conditionsNotJson`); a schema
   * issue → `400` at `<field>.<path>` (`querystring.conditions.items.0.field`). Side effects: none.
   */
  parseConditionsText({ text, field }: { text: string; field: string }): SegmentConditions {
    const json = parseJsonText(text);
    if (json === undefined) {
      throw fieldValidationError({ field, messageKey: 'errors:validation.conditionsNotJson' });
    }
    const result = segmentConditionsSchema.safeParse(json.value, { reportInput: true });
    if (result.success) return result.data;
    const items: ValidationErrorItem[] = result.error.issues.map((issue) => {
      const localizedMessages = renderZodIssueMessages(issue);
      return {
        field: issue.path.length === 0 ? field : `${field}.${issue.path.map(String).join('.')}`,
        message: localizedMessages.en,
        localizedMessages,
      };
    });
    throw new ValidationError(DEFAULT_INVALID_INPUT_ERROR_KEY, undefined, undefined, items);
  }

  /**
   * A stored tree (a segment's, a broadcast's copy) re-read strictly (feat-audience BS4), or `null`
   * when it no longer parses — an unknown field after a rollback never reaches SQL.
   *
   * @remarks
   * Failure modes: none — `null` is the answer. Side effects: none.
   */
  readStoredConditions(value: unknown): SegmentConditions | null {
    const result = segmentConditionsSchema.safeParse(value);
    return result.success ? result.data : null;
  }

  /**
   * The references a tree names, resolved for the account (BS6): its automations (deleted ones
   * too — their runs stay; with `liveOnly`, live ones only — the send's check) and its custom
   * properties (feat-audience R7).
   *
   * @remarks
   * Algorithm: one lookup of every `aut_…` the tree names, one of every `cprop_…` — with a `field`
   * (a tree a write saves) the property rows locked `FOR SHARE`, so the save serializes with the
   * property's delete and option change (CP8, CP9) — then each `property` condition checked against
   * its property's type (§ 1.B.10). Failure modes: with a `field`, an automation the account does
   * not hold → `400` at that field (`errors:validation.segmentConditionsForeignId`); a property it
   * does not hold, an operator or a value key its type does not take, or a value its definition
   * refuses → `400` at `<field>.items.<i>….<key>` (`conditionsForeignProperty`,
   * `conditionsPropertyOperator`, the value's message). Without one (a stored tree), they are
   * answered in `missingAutomationPublicIds` / `missingPropertyPublicIds`. Side effects: the share
   * locks, in the caller's unit. Notes: `databaseHandle` is a worker's open unit; omitted inside a
   * request-scoped context.
   */
  async resolveConditionReferences({
    databaseHandle,
    organizationId,
    channelAccountId,
    conditions,
    field,
    liveOnly = false,
    clickedLinkMissing = 'foreign',
  }: {
    databaseHandle?: RequestScopedPostgresDatabase | undefined;
    organizationId: number;
    channelAccountId: number;
    conditions: SegmentConditions;
    /** The request field a missing reference is refused at; `null` for a stored tree. */
    field: string | null;
    liveOnly?: boolean;
    /**
     * How a missing `clicked_link` id is refused on a write: `not_found` on the segment routes
     * (`404 automation_not_found` / `404 broadcast_not_found`), `foreign` elsewhere (`400`).
     */
    clickedLinkMissing?: 'not_found' | 'foreign';
  }): Promise<ConditionReferenceResolution> {
    const repository = new BroadcastSegmentConditionRepository(databaseHandle);
    const publicIds = segmentAutomationPublicIds(conditions);
    const automationIds = await repository.findAccountAutomationIds({
      organizationId,
      channelAccountId,
      automationPublicIds: publicIds,
      liveOnly,
    });
    const missingAutomationPublicIds = publicIds.filter((publicId) => !automationIds.has(publicId));
    const clickedLinkIds = segmentClickedLinkPublicIds(conditions);
    if (
      field !== null &&
      clickedLinkMissing === 'not_found' &&
      clickedLinkIds.automationPublicIds.some((publicId) => !automationIds.has(publicId))
    ) {
      throw new NotFoundError('Automation').withReason('automation_not_found');
    }
    if (field !== null && missingAutomationPublicIds.length > 0) {
      throw foreignAutomationError(field);
    }
    const broadcastIds = await repository.findAccountBroadcastIds({
      organizationId,
      channelAccountId,
      broadcastPublicIds: clickedLinkIds.broadcastPublicIds,
    });
    const missingBroadcastPublicIds = clickedLinkIds.broadcastPublicIds.filter(
      (publicId) => !broadcastIds.has(publicId),
    );
    if (field !== null && missingBroadcastPublicIds.length > 0) {
      if (clickedLinkMissing === 'not_found') {
        throw new NotFoundError('Broadcast').withReason('broadcast_not_found');
      }
      throw fieldValidationError({
        field,
        messageKey: 'errors:validation.segmentConditionsForeignBroadcastId',
      });
    }
    for (const [publicId, broadcastId] of broadcastIds) automationIds.set(publicId, broadcastId);
    const propertyPublicIds = segmentPropertyPublicIds(conditions);
    // A tree naming no property reads nothing more.
    const properties: SegmentPropertyReferences =
      propertyPublicIds.length === 0
        ? new Map()
        : await repository.findAccountProperties({
            organizationId,
            channelAccountId,
            propertyPublicIds,
            lockForShare: field !== null,
          });
    const propertyIssues =
      propertyPublicIds.length === 0
        ? []
        : treePropertyIssues({ conditions, properties, field: field ?? 'conditions' });
    if (field !== null && propertyIssues.length > 0) throw propertyIssuesError(propertyIssues);
    return {
      references: { automationIds, properties },
      missingAutomationPublicIds,
      missingPropertyPublicIds: [...new Set(propertyIssues.map((issue) => issue.propertyPublicId))],
      missingBroadcastPublicIds,
    };
  }

  /**
   * Where one custom property is named (the {@link ContactPropertyUsageReader}, feat-audience CP8,
   * CP9, AU-A16, AU-A17): whether a live saved segment or a broadcast that is not done or cancelled
   * names it in its conditions, and the option values those trees' `is_any_of` / `is_none_of` list.
   *
   * @remarks
   * Algorithm: the account's stored trees naming the property (`jsonb_path_exists` on its id), then
   * each walked as stored for the option values. Failure modes: database errors propagate to the
   * caller's unit. Side effects: none — reads `app.segments` and `app.broadcasts`. Notes: the
   * property's delete and option change call it after locking the property `FOR UPDATE`; a tree
   * saved meanwhile took `FOR SHARE` on it ({@link resolveConditionReferences}), so it is seen.
   */
  async findPropertyUsage({
    databaseHandle,
    organizationId,
    channelAccountId,
    contactPropertyPublicId,
  }: {
    databaseHandle?: RequestScopedPostgresDatabase | undefined;
    organizationId: number;
    channelAccountId: number;
    contactPropertyPublicId: string;
  }): Promise<ContactPropertyUsage> {
    const trees = await new BroadcastSegmentConditionRepository(
      databaseHandle,
    ).findConditionsNamingProperty({ organizationId, channelAccountId, contactPropertyPublicId });
    const namedOptionValues = new Set<string>();
    for (const tree of trees) {
      collectNamedOptionValues({ node: tree, contactPropertyPublicId, into: namedOptionValues });
    }
    return { isNamed: trees.length > 0, namedOptionValues: [...namedOptionValues] };
  }

  /**
   * The audience SQL of one account's tree (BC13): {@link buildSegmentAudienceCondition} — the
   * exclusions and the tree — for the segment count, the audience build and the chat-opened match.
   *
   * @remarks
   * Failure modes: an unknown field or an unresolved reference throws (callers re-read and resolve
   * first). Side effects: none.
   */
  buildAudienceSql({
    organizationId,
    channelAccountId,
    conditions,
    references,
  }: {
    organizationId: number;
    channelAccountId: number;
    conditions: SegmentConditions;
    references: ConditionReferences;
  }): AudienceWhere {
    return buildSegmentAudienceCondition({
      organizationId,
      channelAccountId,
      conditions,
      references,
      inbox: this.ports.inbox,
    });
  }

  /**
   * The contact filter's SQL (the {@link ContactAudienceFilterPort}, feat-audience CT1–CT4, CB1,
   * CB2): the flat filters built by their twins AND `assignee` AND the `conditions` tree, no
   * audience exclusions.
   *
   * @remarks
   * - **Algorithm:** `conditions` parsed (request) or re-read (stored); the tree's and the twins'
   *   automations resolved in one lookup, the tree's custom properties in another (feat-audience
   *   R7, no lock — the list only reads) and each `property` condition checked against its type;
   *   `assignee` resolved — `me` is `callerMembershipId` (the contact service resolved it), `null`
   *   selects nobody (CT4); the twins AND `assignee` AND the tree built by
   *   {@link buildContactFilterWhere} with the `inbox` port.
   * - **Failure modes:** with a `field` (a request): not JSON or a schema error → `400` at
   *   `<field>.conditions…`; a tree automation the account does not hold → `400` at
   *   `<field>.conditions`; a property it does not hold, or an operator or value that does not fit
   *   its type → `400` at `<field>.conditions.items.<i>….<key>`; a flat `automation_id` /
   *   `first_automation_id` it does not hold → an empty selection (today's rule). With `field`
   *   `null` (a stored bulk filter): any of these → not readable — the caller fails the action,
   *   never widens it (CB1).
   * - **Side effects:** none.
   */
  async buildContactFilterSql({
    organizationId,
    channelAccountId,
    filter,
    field,
    callerMembershipId = null,
  }: {
    organizationId: number;
    channelAccountId: number;
    filter: ContactFilter;
    field: string | null;
    /** The caller's active membership for `assignee=me`; `null` = none (an API key, no member). */
    callerMembershipId?: number | null;
  }): Promise<ContactFilterSql> {
    const conditionsField = field === null ? null : `${field}.conditions`;
    const tree = this.readFilterTree({ conditionsText: filter.conditionsText, conditionsField });
    // A stored tree that does not read fails the action, never widens it (CB1).
    if (tree === undefined) return { isReadable: false };
    const { automationIds, isTreeResolved, isTwinResolved } = await this.resolveFilterAutomations({
      organizationId,
      channelAccountId,
      filter,
      tree,
    });
    if (conditionsField === null && !(isTreeResolved && isTwinResolved)) {
      return { isReadable: false };
    }
    if (!isTreeResolved && conditionsField !== null) throw foreignAutomationError(conditionsField);
    const properties = await this.resolveFilterProperties({
      organizationId,
      channelAccountId,
      tree,
      conditionsField,
    });
    // A stored filter whose property is gone or no longer fits fails, never widens (CB1).
    if (properties === null) return { isReadable: false };
    // A flat automation filter the account does not hold selects nobody (today's empty page).
    if (!isTwinResolved) return { isReadable: true, where: selectNobodyWhere() };
    const assignee = resolveAssignee({ assignee: filter.assignee, callerMembershipId });
    // `assignee=me` for a caller without a membership (an API key) selects nobody (CT4).
    if (assignee === null) return { isReadable: true, where: selectNobodyWhere() };
    return {
      isReadable: true,
      where: buildContactFilterWhere({
        filter,
        conditions: tree,
        references: { automationIds, properties },
        inbox: this.ports.inbox,
        assignee,
      }),
    };
  }

  /**
   * The contact filter's condition tree: none (`null`) without `conditions`; a request's parsed
   * (a schema error → `400` at `conditionsField…`); a stored bulk filter's re-read (`undefined`
   * when it does not read).
   */
  private readFilterTree({
    conditionsText,
    conditionsField,
  }: {
    conditionsText: string | undefined;
    conditionsField: string | null;
  }): SegmentConditions | null | undefined {
    if (conditionsText === undefined) return null;
    if (conditionsField !== null) {
      return this.parseConditionsText({ text: conditionsText, field: conditionsField });
    }
    const json = parseJsonText(conditionsText);
    return (json === undefined ? null : this.readStoredConditions(json.value)) ?? undefined;
  }

  /**
   * The automations the contact filter names — the tree's and the flat twins' (`automation_id`,
   * `first_automation_id`) — resolved in one lookup, and whether each side's all belong to the
   * account.
   */
  private async resolveFilterAutomations({
    organizationId,
    channelAccountId,
    filter,
    tree,
  }: {
    organizationId: number;
    channelAccountId: number;
    filter: ContactFilter;
    tree: SegmentConditions | null;
  }): Promise<{
    automationIds: Map<string, number>;
    isTreeResolved: boolean;
    isTwinResolved: boolean;
  }> {
    const twins = contactFilterTwinConditions(filter);
    const treeIds = tree === null ? [] : segmentAutomationPublicIds(tree);
    const twinIds =
      twins.length === 0 ? [] : segmentAutomationPublicIds({ op: 'and', items: twins });
    const automationIds = await new BroadcastSegmentConditionRepository().findAccountAutomationIds({
      organizationId,
      channelAccountId,
      automationPublicIds: [...new Set([...treeIds, ...twinIds])],
    });
    const broadcastPublicIds =
      tree === null ? [] : segmentClickedLinkPublicIds(tree).broadcastPublicIds;
    const broadcastIds = await new BroadcastSegmentConditionRepository().findAccountBroadcastIds({
      organizationId,
      channelAccountId,
      broadcastPublicIds,
    });
    for (const [publicId, broadcastId] of broadcastIds) automationIds.set(publicId, broadcastId);
    return {
      automationIds,
      isTreeResolved:
        treeIds.every((publicId) => automationIds.has(publicId)) &&
        broadcastPublicIds.every((publicId) => broadcastIds.has(publicId)),
      isTwinResolved: twinIds.every((publicId) => automationIds.has(publicId)),
    };
  }

  /**
   * The contact filter tree's custom properties (feat-audience R7), read without a lock (the list
   * only reads), each `property` condition checked against its type: the references, `null` for a
   * stored filter with a gone or unfitting property, or a `400` for a request's.
   */
  private async resolveFilterProperties({
    organizationId,
    channelAccountId,
    tree,
    conditionsField,
  }: {
    organizationId: number;
    channelAccountId: number;
    tree: SegmentConditions | null;
    /** `<field>.conditions` of a request; `null` for a stored filter. */
    conditionsField: string | null;
  }): Promise<SegmentPropertyReferences | null> {
    const propertyPublicIds = tree === null ? [] : segmentPropertyPublicIds(tree);
    // A tree naming no property (or no tree) reads nothing more.
    if (tree === null || propertyPublicIds.length === 0) return new Map();
    const properties = await new BroadcastSegmentConditionRepository().findAccountProperties({
      organizationId,
      channelAccountId,
      propertyPublicIds,
    });
    const issues = treePropertyIssues({
      conditions: tree,
      properties,
      field: conditionsField ?? 'conditions',
    });
    if (issues.length === 0) return properties;
    if (conditionsField === null) return null;
    throw propertyIssuesError(issues);
  }
}
