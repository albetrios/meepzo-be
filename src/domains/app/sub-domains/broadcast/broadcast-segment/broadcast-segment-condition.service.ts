import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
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
import {
  type SegmentConditions,
  segmentConditionsSchema,
} from './broadcast-segment-condition.dto.js';
import {
  type AudienceWhere,
  BroadcastSegmentConditionRepository,
  type ConditionReferences,
  buildContactFilterWhere,
  buildSegmentAudienceCondition,
  contactFilterTwinConditions,
  segmentAutomationPublicIds,
  selectNobodyWhere,
} from './broadcast-segment-condition.repository.js';

/**
 * What {@link BroadcastSegmentConditionService.resolveConditionReferences} answers: the references
 * the account holds, and the automation ids it does not (empty when every one resolved).
 *
 * @remarks
 * Notes: a caller that named a request field never sees a missing id — it was refused with a `400`.
 */
export interface ConditionReferenceResolution {
  references: ConditionReferences;
  /** The `aut_…` the tree names that the account does not hold (or, with `liveOnly`, deleted ones). */
  missingAutomationPublicIds: readonly string[];
}

/** `400` at `field` — an automation the conditions name is not this account's (BC12, BS6). */
function foreignAutomationError(field: string): ValidationError {
  return fieldValidationError({
    field,
    messageKey: 'errors:validation.segmentConditionsForeignId',
  });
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
 *   (BS4); every reference it names (`aut_…`) is resolved for the account in one lookup (BS6); the
 *   SQL comes from the condition repository's builders, whose field switch throws on an unknown
 *   field (AU-A2).
 * - **Failure modes:** `400` (`ValidationError`) on a request's malformed JSON
 *   (`errors:validation.conditionsNotJson`), a schema error at `<field>.<path>`, or a foreign
 *   automation (`errors:validation.segmentConditionsForeignId`); a stored tree that no longer reads
 *   answers `null` / not readable — the caller refuses, cancels or fails (2.B.10).
 * - **Side effects:** none — reads `app.automations` only.
 * - **Notes:** holds no state but its ports — the `inbox` port builds `has_unread` and the list's
 *   `assignee` (feat-audience AU-A9; a tree or filter that needs it throws without it, a wiring
 *   error); the app container builds one with it and hands it to the segment, broadcast and
 *   recipient services and, as {@link ContactAudienceFilterPort}, to the contact service (AU-A1).
 */
export class BroadcastSegmentConditionService implements ContactAudienceFilterPort {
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
   * too — their runs stay; with `liveOnly`, live ones only — the send's check).
   *
   * @remarks
   * Algorithm: one lookup of every `aut_…` the tree names. Failure modes: with a `field`, one the
   * account does not hold → `400` at that field (`errors:validation.segmentConditionsForeignId`);
   * without one (a stored tree), it is answered in `missingAutomationPublicIds`. Side effects: none.
   * Notes: `databaseHandle` is a worker's open unit; omitted inside a request-scoped context.
   */
  async resolveConditionReferences({
    databaseHandle,
    organizationId,
    channelAccountId,
    conditions,
    field,
    liveOnly = false,
  }: {
    databaseHandle?: RequestScopedPostgresDatabase | undefined;
    organizationId: number;
    channelAccountId: number;
    conditions: SegmentConditions;
    /** The request field a missing reference is refused at; `null` for a stored tree. */
    field: string | null;
    liveOnly?: boolean;
  }): Promise<ConditionReferenceResolution> {
    const publicIds = segmentAutomationPublicIds(conditions);
    const automationIds = await new BroadcastSegmentConditionRepository(
      databaseHandle,
    ).findAccountAutomationIds({
      organizationId,
      channelAccountId,
      automationPublicIds: publicIds,
      liveOnly,
    });
    const missingAutomationPublicIds = publicIds.filter((publicId) => !automationIds.has(publicId));
    if (field !== null && missingAutomationPublicIds.length > 0) {
      throw foreignAutomationError(field);
    }
    return { references: { automationIds }, missingAutomationPublicIds };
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
   *   automations resolved in one lookup; `assignee` resolved — `me` is `callerMembershipId` (the
   *   contact service resolved it), `null` selects nobody (CT4); the twins AND `assignee` AND the
   *   tree built by {@link buildContactFilterWhere} with the `inbox` port.
   * - **Failure modes:** with a `field` (a request): not JSON or a schema error → `400` at
   *   `<field>.conditions…`; a tree automation the account does not hold → `400` at
   *   `<field>.conditions`; a flat `automation_id` / `first_automation_id` it does not hold → an
   *   empty selection (today's rule). With `field` `null` (a stored bulk filter): any of these →
   *   not readable — the caller fails the action, never widens it (CB1).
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
    let tree: SegmentConditions | null = null;
    if (filter.conditionsText !== undefined) {
      if (conditionsField === null) {
        const json = parseJsonText(filter.conditionsText);
        tree = json === undefined ? null : this.readStoredConditions(json.value);
        if (tree === null) return { isReadable: false };
      } else {
        tree = this.parseConditionsText({ text: filter.conditionsText, field: conditionsField });
      }
    }
    const twins = contactFilterTwinConditions(filter);
    const twinTree: SegmentConditions | null =
      twins.length === 0 ? null : { op: 'and', items: twins };
    const treeIds = tree === null ? [] : segmentAutomationPublicIds(tree);
    const twinIds = twinTree === null ? [] : segmentAutomationPublicIds(twinTree);
    const automationIds = await new BroadcastSegmentConditionRepository().findAccountAutomationIds({
      organizationId,
      channelAccountId,
      automationPublicIds: [...new Set([...treeIds, ...twinIds])],
    });
    const isTreeResolved = treeIds.every((publicId) => automationIds.has(publicId));
    const isTwinResolved = twinIds.every((publicId) => automationIds.has(publicId));
    if (conditionsField === null && !(isTreeResolved && isTwinResolved)) {
      return { isReadable: false };
    }
    if (!isTreeResolved && conditionsField !== null) throw foreignAutomationError(conditionsField);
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
        references: { automationIds },
        inbox: this.ports.inbox,
        assignee,
      }),
    };
  }
}
