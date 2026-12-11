import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganization } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { ConflictError, NotFoundError, UnprocessableEntityError } from '@/shared/errors/index.js';
import { normalizeContactTag } from '@/domains/app/sub-domains/contact/contact.validator.js';
import type { ContactTagRepository } from './contact-tag.repository.js';
import type {
  ContactTagCaller,
  ContactTagChangeResult,
  ContactTagJobOutput,
  ContactTagRow,
  ContactTagUsage,
  ContactTagWarning,
} from './contact-tag.types.js';
import type { ContactTagColor } from './contact-tag.constants.js';

/**
 * 404 `contact_tag_not_found` — not this organization's tag, or already deleted (§ 2.9).
 *
 * @remarks
 * A tag of another organization reads as not found too (row-level security hides it), so the
 * answer never says whether the id exists elsewhere.
 */
export function contactTagNotFoundError(): NotFoundError {
  return new NotFoundError('Contact tag').withReason('contact_tag_not_found');
}

/** 409 `contact_tag_change_running` — another tag job is changing this tag (CG7). */
function changeRunningError(): ConflictError {
  return new ConflictError('errors:contactTagChangeRunning').withReason(
    'contact_tag_change_running',
  );
}

/** 409 `contact_tag_changed` — `expected_updated_at` is not the tag's `updated_at` (§ 2.5). */
function tagChangedError(): ConflictError {
  return new ConflictError('errors:contactTagChanged').withReason('contact_tag_changed');
}

/** 422 `contact_tag_account_mismatch` — a merge's tags belong to different channel accounts. */
function accountMismatchError(): UnprocessableEntityError {
  return new UnprocessableEntityError('errors:contactTagAccountMismatch').withReason(
    'contact_tag_account_mismatch',
  );
}

/**
 * The `rename_tag` / `remove_tag` job a tag change writes in its unit, enqueued after commit.
 *
 * @remarks
 * Its bulk-action row is the outbox (L-D41): a lost enqueue leaves the row `running`, which the
 * resume duty picks up when it is on, and which stops blocking new changes after 10 minutes.
 */
export interface ContactTagPreparedJob {
  organizationPublicId: string;
  channelAccountPublicId: string;
  token: string;
  action: 'rename_tag' | 'remove_tag';
  tag: string;
  targetTag: string | null;
  actorUserPublicId: string;
  matchedCount: number;
}

/**
 * The contact sub-domain's side of a tag change (CG3–CG6): `ContactService` implements it, so the
 * tag service never reads or changes contacts itself.
 *
 * @remarks
 * A port, not a service import, because the contact service already depends on this sub-domain
 * (the list's on-demand rows); the container wires the two after both exist.
 */
export interface ContactTagJobPort {
  /**
   * Inside the caller's unit: counts the account's live contacts holding `tag` and, when any does,
   * writes the job's `app.contact_bulk_actions` row (always row-backed, L-D41); `null` for none.
   */
  recordTagJob(input: {
    organizationId: number;
    organizationPublicId: string;
    channelAccountId: number;
    channelAccountPublicId: string;
    action: 'rename_tag' | 'remove_tag';
    tag: string;
    targetTag: string | null;
    actorUserPublicId: string;
  }): Promise<ContactTagPreparedJob | null>;
  /** After commit: enqueues the job's first piece; a failure is logged (the row is the outbox). */
  enqueueTagJob(job: ContactTagPreparedJob): Promise<void>;
}

/**
 * The tag list's entry (route 2): the tag row, its count and its use (§ 2.6, § 2.10).
 *
 * @remarks
 * A name that contacts hold but no row has yet gets its row made on read (on-demand rows), so every
 * entry has an id the tag routes accept.
 */
export interface ContactTagListEntry {
  row: ContactTagRow;
  contactCount: number;
  usage: ContactTagUsage;
}

/**
 * The tags screen's changes (feat-notifications-links-tags-and-inbox routes-final § 2.A, CG1–CG10):
 * the list's on-demand rows, rename / recolour, merge and delete.
 *
 * @remarks
 * - **Algorithm:** each change is one unit — the team check, the tags locked `FOR UPDATE`, the
 *   running-job check (CG7), the row writes and the job rows — then, after commit, the jobs'
 *   enqueues. A rename into a name another tag holds is a merge into it (CG3, L-D32). Contacts keep
 *   holding names: a rename / merge swaps them through `rename_tag` jobs, which record no tag
 *   events (CG1); a delete removes them through a `remove_tag` job.
 * - **Rows:** a rename renames the row at once; a merge source's row is deleted when its job's last
 *   piece commits (it lists with its falling count until then), or at once when no contact holds
 *   it; a deleted tag's row is deleted at once.
 * - **Failure modes:** `404 contact_tag_not_found`, `409 contact_tag_change_running`,
 *   `409 contact_tag_changed`, `422 contact_tag_account_mismatch`, the team-only `422`.
 * - **Side effects:** `app.contact_tags`; the job rows and their queued pieces.
 */
export class ContactTagService {
  constructor(
    private readonly options: {
      repository: ContactTagRepository;
      organizationService: Pick<OrganizationService, 'requireOrganizationByPublicId'>;
      /** Resolved at call time: the contact service is built with this service as its list port. */
      jobPort: () => ContactTagJobPort;
    },
  ) {}

  /**
   * The list's tags (route 2, CG2), inside the caller's unit: every listed name gets its row —
   * made gray on demand — except a name a tag job is removing or renaming away now, which is left
   * out until its job ends; each with how many automations and segments name it.
   */
  async describeTagCounts({
    organizationId,
    channelAccountId,
    counts,
  }: {
    organizationId: number;
    channelAccountId: number;
    counts: readonly { tag: string; contact_count: number }[];
  }): Promise<ContactTagListEntry[]> {
    const { repository } = this.options;
    const names = counts.map((count) => count.tag);
    const key = { organizationId, channelAccountId };
    let rows = await repository.listByNames({ ...key, names });
    const held = new Set(rows.map((row) => row.name));
    const missing = names.filter((name) => !held.has(name) && normalizeContactTag(name) === name);
    if (missing.length > 0) {
      const running = await repository.findNamesWithRunningChange({ ...key, names: missing });
      const toMake = missing.filter((name) => !running.has(name));
      if (toMake.length > 0) {
        await repository.insertMissing({ ...key, names: toMake });
        rows = await repository.listByNames({ ...key, names });
      }
    }
    const rowByName = new Map(rows.map((row) => [row.name, row]));
    const usage = await repository.countUsage({ ...key, names: [...rowByName.keys()] });
    const entries: ContactTagListEntry[] = [];
    for (const count of counts) {
      const row = rowByName.get(count.tag);
      if (row === undefined) continue;
      entries.push({
        row,
        contactCount: count.contact_count,
        usage: usage.get(count.tag) ?? { automation_count: 0, segment_count: 0 },
      });
    }
    return entries;
  }

  /**
   * Inside the last piece's unit of a `rename_tag` job (§ 2.10): deletes the source name's row — a
   * merge source, or a rename-into-existing — so it leaves the list in the same commit its last
   * contact moved. A plain rename already renamed its row, so nothing matches.
   */
  async deleteRenamedSourceRow(input: {
    organizationId: number;
    channelAccountId: number;
    name: string;
  }): Promise<void> {
    await this.options.repository.deleteByName(input);
  }

  /**
   * Renames and / or recolours one tag (route 3, CG3, CG9): a colour alone starts no job; a new
   * name nobody holds renames the row and swaps the name on its contacts (`rename_tag`); a name
   * another tag holds merges this tag into that one (the target keeps its id and colour).
   */
  async changeTag({
    caller,
    contactTagPublicId,
    input,
  }: {
    caller: ContactTagCaller;
    contactTagPublicId: string;
    input: {
      name?: string | undefined;
      color?: ContactTagColor | undefined;
      expectedUpdatedAt?: Date | undefined;
    };
  }): Promise<ContactTagChangeResult> {
    const { repository } = this.options;
    const outcome = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.requireTeamOrganization(caller);
        const [tag] = await repository.lockByPublicIds({
          organizationId: organization.id,
          publicIds: [contactTagPublicId],
        });
        if (tag === undefined) throw contactTagNotFoundError();
        if (
          input.expectedUpdatedAt !== undefined &&
          input.expectedUpdatedAt.getTime() !== tag.updated_at.getTime()
        ) {
          throw tagChangedError();
        }
        const key = { organizationId: organization.id, channelAccountId: tag.channel_account_id };
        const newName = input.name;
        if (newName === undefined || newName === tag.name) {
          if (input.color !== undefined && input.color !== tag.color) {
            await repository.update({
              organizationId: organization.id,
              contactTagId: tag.id,
              values: { color: input.color },
            });
          }
          return { targetPublicId: tag.public_id, jobs: [], warnings: [] };
        }
        await this.assertNoRunningChange({ ...key, names: [tag.name, newName] });
        const clash = await repository.lockByName({ ...key, name: newName });
        if (clash !== null) {
          return this.mergeLocked({
            caller,
            organizationId: organization.id,
            sources: [tag],
            target: clash,
          });
        }
        await repository.update({
          organizationId: organization.id,
          contactTagId: tag.id,
          values: { name: newName, ...(input.color === undefined ? {} : { color: input.color }) },
        });
        const job = await this.options.jobPort().recordTagJob({
          organizationId: organization.id,
          organizationPublicId: caller.scope.organizationPublicId,
          channelAccountId: tag.channel_account_id,
          channelAccountPublicId: tag.channel_account_public_id,
          action: 'rename_tag',
          tag: tag.name,
          targetTag: newName,
          actorUserPublicId: caller.userPublicId,
        });
        return {
          targetPublicId: tag.public_id,
          jobs: job === null ? [] : [job],
          warnings: await this.warningsFor({ ...key, names: [tag.name] }),
        };
      },
    });
    return this.finish({ caller, outcome });
  }

  /**
   * Merges 1–20 tags into one (route 4, CG4): every source's contacts get the target (held once),
   * through one `rename_tag` job per source that any contact holds; the sources' rows go when their
   * jobs end.
   */
  async mergeTags({
    caller,
    sourcePublicIds,
    targetPublicId,
  }: {
    caller: ContactTagCaller;
    sourcePublicIds: readonly string[];
    targetPublicId: string;
  }): Promise<ContactTagChangeResult> {
    const { repository } = this.options;
    const outcome = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.requireTeamOrganization(caller);
        const tags = await repository.lockByPublicIds({
          organizationId: organization.id,
          publicIds: [...sourcePublicIds, targetPublicId],
        });
        const target = tags.find((tag) => tag.public_id === targetPublicId);
        const sources = tags.filter((tag) => tag.public_id !== targetPublicId);
        if (target === undefined || sources.length !== new Set(sourcePublicIds).size) {
          throw contactTagNotFoundError();
        }
        if (sources.some((source) => source.channel_account_id !== target.channel_account_id)) {
          throw accountMismatchError();
        }
        await this.assertNoRunningChange({
          organizationId: organization.id,
          channelAccountId: target.channel_account_id,
          names: tags.map((tag) => tag.name),
        });
        return this.mergeLocked({ caller, organizationId: organization.id, sources, target });
      },
    });
    return this.finish({ caller, outcome });
  }

  /**
   * Deletes one tag (route 5, CG5): its row now, and — when any contact holds it — a `remove_tag`
   * job over every contact holding it (no 100,000 cap, L-D27), which records `removed` events as
   * route 21 does.
   */
  async deleteTag({
    caller,
    contactTagPublicId,
  }: {
    caller: ContactTagCaller;
    contactTagPublicId: string;
  }): Promise<void> {
    const { repository } = this.options;
    const jobs = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.requireTeamOrganization(caller);
        const [tag] = await repository.lockByPublicIds({
          organizationId: organization.id,
          publicIds: [contactTagPublicId],
        });
        if (tag === undefined) throw contactTagNotFoundError();
        await this.assertNoRunningChange({
          organizationId: organization.id,
          channelAccountId: tag.channel_account_id,
          names: [tag.name],
        });
        await repository.delete({ organizationId: organization.id, contactTagId: tag.id });
        const job = await this.options.jobPort().recordTagJob({
          organizationId: organization.id,
          organizationPublicId: caller.scope.organizationPublicId,
          channelAccountId: tag.channel_account_id,
          channelAccountPublicId: tag.channel_account_public_id,
          action: 'remove_tag',
          tag: tag.name,
          targetTag: null,
          actorUserPublicId: caller.userPublicId,
        });
        return job === null ? [] : [job];
      },
    });
    for (const job of jobs) await this.options.jobPort().enqueueTagJob(job);
  }

  /** The organization, read back and checked to be a team (writes, `422` otherwise). */
  private async requireTeamOrganization(caller: ContactTagCaller) {
    const organization = await this.options.organizationService.requireOrganizationByPublicId(
      caller.scope.organizationPublicId,
    );
    assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    return organization;
  }

  /** `409 contact_tag_change_running` when a tag job is changing any of these names (CG7). */
  private async assertNoRunningChange(input: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<void> {
    const running = await this.options.repository.findNamesWithRunningChange(input);
    if (running.size > 0) throw changeRunningError();
  }

  /** The merge inside its unit (the tags locked): one job per held source; empty sources go now. */
  private async mergeLocked({
    caller,
    organizationId,
    sources,
    target,
  }: {
    caller: ContactTagCaller;
    organizationId: number;
    sources: readonly ContactTagRow[];
    target: ContactTagRow;
  }): Promise<{
    targetPublicId: string;
    jobs: ContactTagPreparedJob[];
    warnings: ContactTagWarning[];
  }> {
    const jobs: ContactTagPreparedJob[] = [];
    for (const source of sources) {
      const job = await this.options.jobPort().recordTagJob({
        organizationId,
        organizationPublicId: caller.scope.organizationPublicId,
        channelAccountId: target.channel_account_id,
        channelAccountPublicId: target.channel_account_public_id,
        action: 'rename_tag',
        tag: source.name,
        targetTag: target.name,
        actorUserPublicId: caller.userPublicId,
      });
      if (job === null) {
        await this.options.repository.delete({ organizationId, contactTagId: source.id });
      } else {
        jobs.push(job);
      }
    }
    await this.options.repository.update({ organizationId, contactTagId: target.id, values: {} });
    return {
      targetPublicId: target.public_id,
      jobs,
      warnings: await this.warningsFor({
        organizationId,
        channelAccountId: target.channel_account_id,
        names: sources.map((source) => source.name),
      }),
    };
  }

  /** CG8: per old name still named by a live automation or segment, those that name it. */
  private async warningsFor({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<ContactTagWarning[]> {
    const warnings: ContactTagWarning[] = [];
    for (const name of names) {
      const users = await this.options.repository.listUsers({
        organizationId,
        channelAccountId,
        name,
      });
      if (users.automations.length > 0 || users.segments.length > 0) {
        warnings.push({ code: 'contact_tag_in_use', tag: name, ...users });
      }
    }
    return warnings;
  }

  /** After commit: the jobs enqueued, then the target tag read back with its count. */
  private async finish({
    caller,
    outcome,
  }: {
    caller: ContactTagCaller;
    outcome: {
      targetPublicId: string;
      jobs: ContactTagPreparedJob[];
      warnings: ContactTagWarning[];
    };
  }): Promise<ContactTagChangeResult> {
    for (const job of outcome.jobs) await this.options.jobPort().enqueueTagJob(job);
    const job: ContactTagJobOutput | null =
      outcome.jobs.length === 0
        ? null
        : {
            is_queued: true,
            matched_count: outcome.jobs.reduce((sum, each) => sum + each.matchedCount, 0),
          };
    const read = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.options.organizationService.requireOrganizationByPublicId(
          caller.scope.organizationPublicId,
        );
        const [tag] = await this.options.repository.lockByPublicIds({
          organizationId: organization.id,
          publicIds: [outcome.targetPublicId],
        });
        if (tag === undefined) throw contactTagNotFoundError();
        const counts = await this.options.repository.readContactCounts({
          organizationId: organization.id,
          channelAccountId: tag.channel_account_id,
          names: [tag.name],
        });
        return { tag, contactCount: counts.get(tag.name) ?? 0 };
      },
    });
    return { ...read, job, warnings: outcome.warnings };
  }
}
