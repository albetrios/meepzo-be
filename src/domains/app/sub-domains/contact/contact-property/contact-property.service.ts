import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { channelAccountNotFoundError } from '@/domains/app/sub-domains/channel-account/channel-account-error.util.js';
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
  type ValidationErrorItem,
  fieldValidationError,
} from '@/shared/errors/index.js';
import {
  assertRecordNotChangedSince,
  toAmount,
} from '@/shared/utils/validation/record-fields.util.js';
import { CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT } from './contact-property.constants.js';
import {
  type ContactPropertyReadRow,
  type ContactPropertyRepository,
  type ContactPropertyRow,
  type ContactPropertyValueReadRow,
  type ContactPropertyValueWrite,
  contactPropertyUniqueConflict,
} from './contact-property.repository.js';
import { serializeContactProperty } from './contact-property.serializer.js';
import type {
  ContactPropertyCaller,
  ContactPropertyColumn,
  ContactPropertyCreateInput,
  ContactPropertyOption,
  ContactPropertyOutput,
  ContactPropertyServicePorts,
  ContactPropertyUpdateInput,
  ContactPropertyUsageReader,
  ContactPropertyValue,
} from './contact-property.types.js';
import { readContactPropertyValue } from './contact-property.validator.js';

/**
 * `404 contact_property_not_found` — absent, or another organization's (RC-3 … RC-5).
 *
 * @remarks
 * Failure modes: none — it builds the error. Side effects: none.
 */
export function contactPropertyNotFoundError(): NotFoundError {
  return new NotFoundError('Contact property').withReason('contact_property_not_found');
}

/** `409 contact_property_key_taken` — the account already has the key (CP2). */
function keyTakenError(): ConflictError {
  return new ConflictError('errors:contactPropertyKeyTaken').withReason(
    'contact_property_key_taken',
  );
}

/** `409 contact_property_label_taken` — the account already has the label in any case (CP3). */
function labelTakenError(): ConflictError {
  return new ConflictError('errors:contactPropertyLabelTaken').withReason(
    'contact_property_label_taken',
  );
}

/** `409 resource_limit_reached` — the account defines the cap already (CP1). */
function limitReachedError(): ConflictError {
  return new ConflictError('errors:contactPropertyLimitReached', {
    max: CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT,
  }).withReason('resource_limit_reached');
}

/** `409 contact_property_in_use` — a saved segment or a live broadcast names it (CP8, CP9). */
function inUseError(): ConflictError {
  return new ConflictError('errors:contactPropertyInUse').withReason('contact_property_in_use');
}

/** Runs a write, turning a lost race on the key or label index into its `409` (CP2, CP3). */
async function withUniqueRace<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const conflict = contactPropertyUniqueConflict(error);
    if (conflict === 'key') throw keyTakenError();
    if (conflict === 'label') throw labelTakenError();
    throw error;
  }
}

/** One stored value as the API speaks it — the column its type names (a number from its text). */
function storedValueOf(row: ContactPropertyValueReadRow): ContactPropertyValue | null {
  switch (row.property_type) {
    case 'text':
      return row.value_text;
    case 'number':
      return toAmount(row.value_number);
    case 'yes_no':
      return row.is_yes;
    case 'date':
      return row.value_date;
    case 'one_of':
      return row.value_option;
  }
}

/** Whether the stored option list and the sent one are the same, in order. */
function isSameOptionList({
  stored,
  sent,
}: {
  stored: readonly ContactPropertyOption[] | null;
  sent: readonly ContactPropertyOption[];
}): boolean {
  return (
    stored !== null &&
    stored.length === sent.length &&
    stored.every(
      (option, index) => option.value === sent[index]?.value && option.label === sent[index]?.label,
    )
  );
}

/** A property row with its account's public id, for the serializer. */
function withAccountPublicId({
  row,
  channelAccountPublicId,
}: {
  row: ContactPropertyRow;
  channelAccountPublicId: string;
}): ContactPropertyReadRow {
  return { ...row, channel_account_public_id: channelAccountPublicId };
}

/**
 * The contact property service (feat-audience routes-final § 1.B, RC-1 … RC-5, CPC5): a channel
 * account's custom properties, and the one writer of a contact's values (CT16).
 *
 * @remarks
 * - **Algorithm:** every route runs in the caller's organization scope (`withAppDatabaseContext`),
 *   team-only: reads answer `404 team_organization_required` on a personal organization, writes
 *   `422`. An add takes the account's advisory lock, counts and refuses at the cap (CP1); a key and
 *   a label (any case) are unique in the account — checked first, backed by the unique indexes (a
 *   lost race answers the same `409`). A change or a delete locks the property `FOR UPDATE` and then
 *   reads its usage through the `usageReader` port (the condition service): a saved segment or a
 *   broadcast that is not done or cancelled naming it refuses a delete, and naming a removed option
 *   refuses the change (AU-A16, AU-A17); a removed option's values go in the same unit (CP9). The
 *   condition service locks the properties a saved tree names `FOR SHARE`, so a save and a delete
 *   never cross.
 * - **Failure modes:** `404 channel_account_not_found`, `404 contact_property_not_found`, `409
 *   contact_property_key_taken`, `409 contact_property_label_taken`, `409 resource_limit_reached`,
 *   `409 contact_property_in_use`, `409 record_changed`, `400 options` (options on a property that
 *   is not `one_of`), `404` / `422 team_organization_required`; on the contact `PATCH`, `422
 *   contact_property_not_found` and `422 contact_property_value_invalid`.
 * - **Side effects:** writes `app.contact_properties` and `app.contact_property_values`. No audit
 *   entry — the plan names none for these routes.
 * - **Notes:** the contact service reaches the values through its `propertyValues` port, wired by
 *   the app container to this service.
 */
export class ContactPropertyService {
  constructor(
    private readonly contactPropertyRepository: ContactPropertyRepository,
    private readonly organizationService: OrganizationService,
    private readonly ports: ContactPropertyServicePorts = {},
  ) {}

  /**
   * Every property of one account (RC-1), by `created_at, id` — at most 20, no paging (CP10).
   *
   * @remarks
   * Algorithm: one unit — the team check, the account read back inside the organization, the list.
   * Failure modes: `404 channel_account_not_found`, `404 team_organization_required`. Side effects:
   * none.
   */
  async listContactProperties({
    scope,
    channelAccountPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
  }): Promise<ContactPropertyOutput[]> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({ scope, isWrite: false });
        const channelAccountId = await this.requireChannelAccountId({
          organizationId,
          channelAccountPublicId,
        });
        const rows = await this.contactPropertyRepository.listForAccount({
          organizationId,
          channelAccountId,
        });
        return rows.map(serializeContactProperty);
      },
    });
  }

  /**
   * One property (RC-3).
   *
   * @remarks
   * Algorithm: one unit — the team check and the read. Failure modes: `404
   * contact_property_not_found`, `404 team_organization_required`. Side effects: none.
   */
  async getContactProperty({
    scope,
    contactPropertyPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    contactPropertyPublicId: string;
  }): Promise<ContactPropertyOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({ scope, isWrite: false });
        const row = await this.contactPropertyRepository.findByPublicId({
          organizationId,
          contactPropertyPublicId,
        });
        if (row === null) throw contactPropertyNotFoundError();
        return serializeContactProperty(row);
      },
    });
  }

  /**
   * Adds a property to an account (RC-2).
   *
   * @remarks
   * Algorithm: one unit — the team check (`422`), the account (`404 channel_account_not_found`), the
   * account's add lock, the cap (`409 resource_limit_reached`), the key (`409
   * contact_property_key_taken`), the label in any case (`409 contact_property_label_taken`), the
   * insert with the creator. Failure modes: as listed. Side effects: one row.
   */
  async createContactProperty({
    caller,
    input,
  }: {
    caller: ContactPropertyCaller;
    input: ContactPropertyCreateInput;
  }): Promise<ContactPropertyOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const channelAccountId = await this.requireChannelAccountId({
          organizationId,
          channelAccountPublicId: input.channelAccountPublicId,
        });
        const repository = this.contactPropertyRepository;
        await repository.lockAccountAdds({ organizationId, channelAccountId });
        const held = await repository.countForAccount({ organizationId, channelAccountId });
        if (held >= CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT) throw limitReachedError();
        if (await repository.isKeyTaken({ organizationId, channelAccountId, key: input.key })) {
          throw keyTakenError();
        }
        const isLabelTaken = await repository.isLabelTaken({
          organizationId,
          channelAccountId,
          label: input.label,
        });
        if (isLabelTaken) throw labelTakenError();
        const createdByUserId = await this.resolveUserInternalId(caller.userPublicId);
        const row = await withUniqueRace(() =>
          repository.insert({
            organizationId,
            channelAccountId,
            key: input.key,
            label: input.label,
            propertyType: input.type,
            options: input.options,
            createdByUserId,
          }),
        );
        return serializeContactProperty(
          withAccountPublicId({ row, channelAccountPublicId: input.channelAccountPublicId }),
        );
      },
    });
  }

  /**
   * Relabels a property and adds, relabels or removes its options (RC-4, CP9).
   *
   * @remarks
   * Algorithm: one unit — the team check (`422`), the property locked `FOR UPDATE` (`404`),
   * `expected_updated_at` older than the row → `409 record_changed`; `options` on a property that
   * is not `one_of` → `400` at `options`; a new label taken in any case → `409
   * contact_property_label_taken`; options left out of the new list are removed — when a saved
   * segment or a live broadcast names one of them (the usage reader) → `409
   * contact_property_in_use`, else their values are deleted; the write when something changed.
   * Failure modes: as listed; a missing usage reader throws on an option removal (a wiring error).
   * Side effects: the property row; the removed options' values.
   */
  async updateContactProperty({
    caller,
    contactPropertyPublicId,
    input,
  }: {
    caller: ContactPropertyCaller;
    contactPropertyPublicId: string;
    input: ContactPropertyUpdateInput;
  }): Promise<ContactPropertyOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const repository = this.contactPropertyRepository;
        const locked = await repository.findByPublicId({
          organizationId,
          contactPropertyPublicId,
          lock: true,
        });
        if (locked === null) throw contactPropertyNotFoundError();
        await assertRecordNotChangedSince({
          row: locked,
          expected: input.expectedUpdatedAt,
          resolveUserPublicId: (userInternalId) =>
            this.organizationService.resolveUserPublicIdByInternalId(userInternalId),
        });
        if (input.options !== undefined && locked.property_type !== 'one_of') {
          throw fieldValidationError({
            field: 'options',
            messageKey: 'errors:validation.contactPropertyOptions',
          });
        }
        const values: { label?: string; options?: ContactPropertyOption[] } = {};
        if (input.label !== undefined && input.label !== locked.label) {
          const isTaken = await repository.isLabelTaken({
            organizationId,
            channelAccountId: locked.channel_account_id,
            label: input.label,
            exceptContactPropertyId: locked.id,
          });
          if (isTaken) throw labelTakenError();
          values.label = input.label;
        }
        if (
          input.options !== undefined &&
          !isSameOptionList({ stored: locked.options, sent: input.options })
        ) {
          await this.removeDroppedOptions({ organizationId, locked, sentOptions: input.options });
          values.options = input.options.map((option) => ({
            value: option.value,
            label: option.label,
          }));
        }
        if (values.label === undefined && values.options === undefined) {
          return serializeContactProperty(locked);
        }
        const updated = await withUniqueRace(async () =>
          repository.update({
            organizationId,
            contactPropertyId: locked.id,
            values,
            updatedByUserId: await this.resolveUserInternalId(caller.userPublicId),
          }),
        );
        if (updated === null) throw contactPropertyNotFoundError();
        return serializeContactProperty(
          withAccountPublicId({
            row: updated,
            channelAccountPublicId: locked.channel_account_public_id,
          }),
        );
      },
    });
  }

  /**
   * The options a change leaves out (CP9): refused with `409 contact_property_in_use` while a saved
   * segment or a live broadcast names one of them, else every value holding one deleted in the
   * caller's unit. Nothing is read when no option is removed.
   */
  private async removeDroppedOptions({
    organizationId,
    locked,
    sentOptions,
  }: {
    organizationId: number;
    /** The property, locked `FOR UPDATE` by the caller. */
    locked: ContactPropertyReadRow;
    sentOptions: readonly ContactPropertyOption[];
  }): Promise<void> {
    const keptValues = new Set(sentOptions.map((option) => option.value));
    const removedValues = (locked.options ?? [])
      .map((option) => option.value)
      .filter((value) => !keptValues.has(value));
    if (removedValues.length === 0) return;
    const usage = await this.requireUsageReader().findPropertyUsage({
      organizationId,
      channelAccountId: locked.channel_account_id,
      contactPropertyPublicId: locked.public_id,
    });
    if (usage.namedOptionValues.some((value) => removedValues.includes(value))) {
      throw inUseError();
    }
    await this.contactPropertyRepository.deleteValuesOfOptions({
      organizationId,
      contactPropertyId: locked.id,
      optionValues: removedValues,
    });
  }

  /**
   * Deletes a property for good with its values (RC-5, CP8).
   *
   * @remarks
   * Algorithm: one unit — the team check (`422`), the property locked `FOR UPDATE` (`404`), its
   * usage read — named by a saved segment or a broadcast that is not done or cancelled → `409
   * contact_property_in_use` — then the delete (its values go by the foreign-key cascade). Failure
   * modes: as listed (a repeat answers `404`); a missing usage reader throws (a wiring error). Side
   * effects: the property and its values are removed.
   */
  async deleteContactProperty({
    caller,
    contactPropertyPublicId,
  }: {
    caller: ContactPropertyCaller;
    contactPropertyPublicId: string;
  }): Promise<void> {
    await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.contactPropertyRepository.findByPublicId({
          organizationId,
          contactPropertyPublicId,
          lock: true,
        });
        if (locked === null) throw contactPropertyNotFoundError();
        const usage = await this.requireUsageReader().findPropertyUsage({
          organizationId,
          channelAccountId: locked.channel_account_id,
          contactPropertyPublicId: locked.public_id,
        });
        if (usage.isNamed) throw inUseError();
        const deleted = await this.contactPropertyRepository.delete({
          organizationId,
          contactPropertyId: locked.id,
        });
        if (!deleted) throw contactPropertyNotFoundError();
      },
    });
  }

  /**
   * The account's properties as the contact CSV export writes them (feat-audience CE5, AU-A14):
   * key, type and options, in the property list's order (`created_at, id`) — one column each.
   *
   * @remarks
   * Algorithm: one read of at most 20 rows, in the caller's unit (the export's build). Failure modes:
   * a database error propagates. Side effects: none.
   */
  async listPropertyColumns({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<ContactPropertyColumn[]> {
    const rows = await this.contactPropertyRepository.listForAccount({
      organizationId,
      channelAccountId,
    });
    return rows.map((row) => ({
      key: row.property_key,
      type: row.property_type,
      options: row.options,
    }));
  }

  /**
   * The stored values of these contacts (CT15): contact id → `{ <key>: value }`, set values only,
   * keyed by the property's key in the property list's order; a contact with none is absent.
   *
   * @remarks
   * Algorithm: one statement for every contact given (one extra read per list page). Failure modes:
   * a database error propagates to the caller's unit. Side effects: none. Notes: runs inside the
   * caller's unit of work (the contact list and detail, the CSV export, the contact `PATCH`'s
   * diff). Each contact's values are a null-prototype object: a key the pattern allows that every
   * plain object inherits (`constructor`) reads as absent unless she holds it (feat-audience AU-D36).
   */
  async listValuesForContacts({
    organizationId,
    contactIds,
  }: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<ReadonlyMap<number, Readonly<Record<string, ContactPropertyValue>>>> {
    const rows = await this.contactPropertyRepository.listValuesForContacts({
      organizationId,
      contactIds,
    });
    const valuesByContact = new Map<number, Record<string, ContactPropertyValue>>();
    for (const row of rows) {
      const value = storedValueOf(row);
      if (value === null) continue;
      const values =
        valuesByContact.get(row.contact_id) ??
        (Object.create(null) as Record<string, ContactPropertyValue>);
      values[row.property_key] = value;
      valuesByContact.set(row.contact_id, values);
    }
    return valuesByContact;
  }

  /**
   * Sets and clears one contact's values (CT16 — the contact `PATCH`, in its unit): each key must be
   * a property of her account, each value must fit its definition (CP6), `null` clears.
   *
   * @remarks
   * - **Algorithm:** the named properties of her account locked `FOR SHARE` (a concurrent delete or
   *   option change waits, so a value is never written for a property that is going); an unknown key
   *   → `422 contact_property_not_found` (`errors[]` at `body.properties.<key>`); each value checked
   *   by `readContactPropertyValue` → `422 contact_property_value_invalid` (`errors[]` at
   *   `body.properties.<key>`, every bad one); then only the values that differ from the stored ones
   *   are written (upsert) or cleared (delete). Answers the keys that changed.
   * - **Failure modes:** as listed; a database error propagates to the caller's unit.
   * - **Side effects:** her rows of `app.contact_property_values`.
   * - **Notes:** the caller (the contact service) bumps her `updated_at` when a key changed, so
   *   `expected_updated_at` guards the values too.
   */
  async setContactValues({
    organizationId,
    channelAccountId,
    contactId,
    values,
    updatedByUserId,
  }: {
    organizationId: number;
    channelAccountId: number;
    contactId: number;
    /** `<key>` → the value sent; `null` clears. */
    values: Readonly<Record<string, unknown>>;
    updatedByUserId: number | null;
  }): Promise<{ changedKeys: string[] }> {
    const keys = Object.keys(values);
    if (keys.length === 0) return { changedKeys: [] };
    const repository = this.contactPropertyRepository;
    const properties = await repository.lockByKeys({ organizationId, channelAccountId, keys });
    const propertyByKey = new Map(properties.map((property) => [property.property_key, property]));
    const unknownKeys = keys.filter((key) => !propertyByKey.has(key));
    if (unknownKeys.length > 0) {
      throw new UnprocessableEntityError('errors:contactPropertyKeysUnknown')
        .withReason('contact_property_not_found')
        .withErrorItems(
          unknownKeys.map((key) => ({
            field: `body.properties.${key}`,
            reason: 'contact_property_not_found',
            messageKey: 'errors:validation.contactPropertyKeyUnknown',
          })),
        );
    }
    const writes: (ContactPropertyValueWrite & { key: string })[] = [];
    const clears: { key: string; contactPropertyId: number }[] = [];
    const invalidItems: ValidationErrorItem[] = [];
    for (const key of keys) {
      const property = propertyByKey.get(key);
      if (property === undefined) continue;
      const sent = values[key];
      if (sent === null) {
        clears.push({ key, contactPropertyId: property.id });
        continue;
      }
      const reading = readContactPropertyValue({
        propertyType: property.property_type,
        options: property.options,
        value: sent,
      });
      if (!reading.isValid) {
        invalidItems.push({
          field: `body.properties.${key}`,
          reason: 'contact_property_value_invalid',
          messageKey: reading.messageKey,
          ...(reading.messageParams === undefined ? {} : { messageParams: reading.messageParams }),
        });
        continue;
      }
      writes.push({
        key,
        contactPropertyId: property.id,
        propertyType: property.property_type,
        value: reading.value,
      });
    }
    if (invalidItems.length > 0) {
      throw new UnprocessableEntityError('errors:contactPropertyValueInvalid')
        .withReason('contact_property_value_invalid')
        .withErrorItems(invalidItems);
    }
    const stored = (
      await this.listValuesForContacts({ organizationId, contactIds: [contactId] })
    ).get(contactId);
    const changedWrites = writes.filter((write) => stored?.[write.key] !== write.value);
    const changedClears = clears.filter((clear) => stored?.[clear.key] !== undefined);
    await repository.upsertValues({
      organizationId,
      contactId,
      values: changedWrites,
      updatedByUserId,
    });
    await repository.deleteValues({
      organizationId,
      contactId,
      contactPropertyIds: changedClears.map((clear) => clear.contactPropertyId),
    });
    return {
      changedKeys: [...changedWrites, ...changedClears].map((change) => change.key),
    };
  }

  /** The organization's internal id after the team check — `404` for a read, `422` for a write. */
  private async requireOrganizationId({
    scope,
    isWrite,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    isWrite: boolean;
  }): Promise<number> {
    const organization = await this.organizationService.requireOrganizationByPublicId(
      scope.organizationPublicId,
    );
    if (isWrite) assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    else assertTeamOrganizationForRead({ organization });
    return organization.id;
  }

  /** The organization's channel account by public id, else `404 channel_account_not_found`. */
  private async requireChannelAccountId({
    organizationId,
    channelAccountPublicId,
  }: {
    organizationId: number;
    channelAccountPublicId: string;
  }): Promise<number> {
    const channelAccountId = await this.contactPropertyRepository.findChannelAccountId({
      organizationId,
      channelAccountPublicId,
    });
    if (channelAccountId === null) throw channelAccountNotFoundError();
    return channelAccountId;
  }

  /** The usage reader — the app container always wires it; a missing one is a wiring error. */
  private requireUsageReader(): ContactPropertyUsageReader {
    const reader = this.ports.usageReader;
    if (reader === undefined) {
      throw new Error('contact property usage reader is not wired');
    }
    return reader;
  }

  /** The acting user's internal id, or `null` for an API key. */
  private resolveUserInternalId(userPublicId: string): Promise<number | null> {
    return this.organizationService.resolveUserInternalIdByPublicId(userPublicId);
  }
}
