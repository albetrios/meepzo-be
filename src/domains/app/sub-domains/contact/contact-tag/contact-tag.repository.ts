import { and, eq, inArray, type SQL, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { CONTACT_TAG_CHANGE_RUNNING_WINDOW_MINUTES } from './contact-tag.constants.js';
import { contact_tags } from './contact-tag.schema.js';
import type { ContactTagRow, ContactTagUsage, ContactTagUser } from './contact-tag.types.js';

/** The columns a tag read returns: the row and its account's public id. */
const TAG_COLUMNS = {
  id: contact_tags.id,
  public_id: contact_tags.public_id,
  organization_id: contact_tags.organization_id,
  channel_account_id: contact_tags.channel_account_id,
  channel_account_public_id: channel_accounts.public_id,
  name: contact_tags.name,
  color: contact_tags.color,
  created_at: contact_tags.created_at,
  updated_at: contact_tags.updated_at,
};

/**
 * Drizzle access to `app.contact_tags` (feat-notifications-links-tags-and-inbox routes-final § 2.A,
 * CG2–CG8): the list's on-demand rows, the tag routes' reads and writes, the in-use reads over
 * automations and segments, and the "another tag job is running" check over
 * `app.contact_bulk_actions`.
 *
 * @remarks
 * - **Algorithm:** every statement runs in the caller's organization unit and names
 *   `organization_id`. The on-demand insert is `ON CONFLICT DO NOTHING` on
 *   `(organization_id, channel_account_id, name)`, so two lists at once make one row.
 * - **Failure modes:** none of its own; database errors propagate.
 * - **Side effects:** writes `app.contact_tags` only; the in-use and running reads are read-only.
 */
export class ContactTagRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The account's rows of these names (any order). */
  async listByNames({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<ContactTagRow[]> {
    if (names.length === 0) return [];
    return this.db()
      .select(TAG_COLUMNS)
      .from(contact_tags)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, contact_tags.organization_id),
          eq(channel_accounts.id, contact_tags.channel_account_id),
        ),
      )
      .where(
        and(
          eq(contact_tags.organization_id, organizationId),
          eq(contact_tags.channel_account_id, channelAccountId),
          inArray(contact_tags.name, [...names]),
        ),
      );
  }

  /** Makes a gray row for each name that has none (CG2); a name another call made first is kept. */
  async insertMissing({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<void> {
    if (names.length === 0) return;
    await this.db()
      .insert(contact_tags)
      .values(
        names.map((name) => ({
          public_id: generatePublicId('contactTag'),
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          name,
        })),
      )
      .onConflictDoNothing({
        target: [contact_tags.organization_id, contact_tags.channel_account_id, contact_tags.name],
      });
  }

  /** This organization's tags by public id, locked `FOR UPDATE` (a change reads them first). */
  async lockByPublicIds({
    organizationId,
    publicIds,
  }: {
    organizationId: number;
    publicIds: readonly string[];
  }): Promise<ContactTagRow[]> {
    if (publicIds.length === 0) return [];
    return this.lockThenRead({
      organizationId,
      where: and(
        eq(contact_tags.organization_id, organizationId),
        inArray(contact_tags.public_id, [...publicIds]),
      ),
    });
  }

  /**
   * Locks the matching tag rows `FOR UPDATE` in id order, then reads them with their account's
   * public id. Two statements on purpose: Postgres refuses `FOR UPDATE OF` a schema-qualified
   * table (SQLSTATE 42601), and a plain `FOR UPDATE` on the join would lock the channel account too.
   */
  private async lockThenRead({
    organizationId,
    where,
  }: {
    organizationId: number;
    where: SQL | undefined;
  }): Promise<ContactTagRow[]> {
    const locked = await this.db()
      .select({ id: contact_tags.id })
      .from(contact_tags)
      .where(where)
      .orderBy(contact_tags.id)
      .for('update');
    if (locked.length === 0) return [];
    return this.db()
      .select(TAG_COLUMNS)
      .from(contact_tags)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, contact_tags.organization_id),
          eq(channel_accounts.id, contact_tags.channel_account_id),
        ),
      )
      .where(
        and(
          eq(contact_tags.organization_id, organizationId),
          inArray(
            contact_tags.id,
            locked.map((row) => row.id),
          ),
        ),
      )
      .orderBy(contact_tags.id);
  }

  /** The account's row of this name, locked `FOR UPDATE`, or `null` (the rename's clash check). */
  async lockByName({
    organizationId,
    channelAccountId,
    name,
  }: {
    organizationId: number;
    channelAccountId: number;
    name: string;
  }): Promise<ContactTagRow | null> {
    const [row] = await this.lockThenRead({
      organizationId,
      where: and(
        eq(contact_tags.organization_id, organizationId),
        eq(contact_tags.channel_account_id, channelAccountId),
        eq(contact_tags.name, name),
      ),
    });
    return row ?? null;
  }

  /** Changes a tag's name and / or colour; `updated_at` moves. */
  async update({
    organizationId,
    contactTagId,
    values,
  }: {
    organizationId: number;
    contactTagId: number;
    values: Partial<Pick<ContactTagRow, 'name' | 'color'>>;
  }): Promise<void> {
    await this.db()
      .update(contact_tags)
      .set({ ...values, updated_at: sql`now()` })
      .where(
        and(eq(contact_tags.organization_id, organizationId), eq(contact_tags.id, contactTagId)),
      );
  }

  /** Deletes one tag's row (hard delete, § 2.A.3). */
  async delete({
    organizationId,
    contactTagId,
  }: {
    organizationId: number;
    contactTagId: number;
  }): Promise<void> {
    await this.db()
      .delete(contact_tags)
      .where(
        and(eq(contact_tags.organization_id, organizationId), eq(contact_tags.id, contactTagId)),
      );
  }

  /** Deletes the account's row of this name, if any (a merge source when its job ends). */
  async deleteByName({
    organizationId,
    channelAccountId,
    name,
  }: {
    organizationId: number;
    channelAccountId: number;
    name: string;
  }): Promise<void> {
    await this.db()
      .delete(contact_tags)
      .where(
        and(
          eq(contact_tags.organization_id, organizationId),
          eq(contact_tags.channel_account_id, channelAccountId),
          eq(contact_tags.name, name),
        ),
      );
  }

  /**
   * How many live contacts of the account hold each name: the folded count plus the account's
   * pending deltas (as route 2 reads them); a name nobody holds is absent.
   */
  async readContactCounts({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<Map<string, number>> {
    if (names.length === 0) return new Map();
    const nameArray = sql`ARRAY[${sql.join(
      names.map((name) => sql`${name}`),
      sql`, `,
    )}]::text[]`;
    const result = await this.db().execute(sql`
      SELECT listed.name,
        (
          coalesce((
            SELECT counts.contact_count FROM app.contact_tag_counts AS counts
            WHERE counts.organization_id = ${organizationId}
              AND counts.channel_account_id = ${channelAccountId}
              AND counts.tag = listed.name
          ), 0)
          + coalesce((
            SELECT sum(deltas.change) FROM app.contact_tag_count_deltas AS deltas
            WHERE deltas.organization_id = ${organizationId}
              AND deltas.channel_account_id = ${channelAccountId}
              AND deltas.tag = listed.name
          ), 0)
        )::int AS contact_count
      FROM unnest(${nameArray}) AS listed (name)
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{
      name: string;
      contact_count: number;
    }>;
    return new Map(
      rows
        .filter((row) => Number(row.contact_count) > 0)
        .map((row) => [row.name, Number(row.contact_count)]),
    );
  }

  /**
   * The names of these that a tag job is changing now (CG7): a `running` `rename_tag` or
   * `remove_tag` action of the account naming it as its tag or its new name, whose last piece is
   * under {@link CONTACT_TAG_CHANGE_RUNNING_WINDOW_MINUTES} old (L-D41).
   */
  async findNamesWithRunningChange({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<Set<string>> {
    if (names.length === 0) return new Set();
    const nameList = sql.join(
      names.map((name) => sql`${name}`),
      sql`, `,
    );
    const result = await this.db().execute(sql`
      SELECT DISTINCT changed.name
      FROM app.contact_bulk_actions AS action
      CROSS JOIN LATERAL (VALUES (action.tag), (action.target_tag)) AS changed (name)
      WHERE action.organization_id = ${organizationId}
        AND action.channel_account_id = ${channelAccountId}
        AND action.status = 'running'
        AND action.action IN ('rename_tag', 'remove_tag')
        AND action.last_piece_at > now() - make_interval(mins => ${CONTACT_TAG_CHANGE_RUNNING_WINDOW_MINUTES})
        AND changed.name IN (${nameList})
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{ name: string }>;
    return new Set(rows.map((row) => row.name));
  }

  /**
   * How many of the account's live automations add each name (`steps.tags.list`) and how many of
   * its live segments name it in a `tags` condition (CG8, § 2.10's `used_by`) — any case and
   * spacing, as a contact would hold it.
   */
  async countUsage({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<Map<string, ContactTagUsage>> {
    if (names.length === 0) return new Map();
    const result = await this.db().execute(sql`
      SELECT
        listed.name,
        (
          SELECT count(*)::int FROM app.automations AS automation
          WHERE automation.organization_id = ${organizationId}
            AND automation.channel_account_id = ${channelAccountId}
            AND automation.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(
                CASE WHEN jsonb_typeof(automation.steps -> 'tags' -> 'list') = 'array'
                  THEN automation.steps -> 'tags' -> 'list' ELSE '[]'::jsonb END
              ) AS added (tag)
              WHERE btrim(added.tag) = listed.name
            )
        ) AS automation_count,
        (
          SELECT count(*)::int FROM app.segments AS segment
          WHERE segment.organization_id = ${organizationId}
            AND segment.channel_account_id = ${channelAccountId}
            AND segment.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM jsonb_path_query(
                segment.conditions, 'lax $.** ? (@.field == "tags").values[*]'
              ) AS named (value)
              WHERE btrim(named.value #>> '{}') = listed.name
            )
        ) AS segment_count
      FROM unnest(${sql`ARRAY[${sql.join(
        names.map((name) => sql`${name}`),
        sql`, `,
      )}]::text[]`}) AS listed (name)
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{
      name: string;
      automation_count: number;
      segment_count: number;
    }>;
    return new Map(
      rows.map((row) => [
        row.name,
        {
          automation_count: Number(row.automation_count),
          segment_count: Number(row.segment_count),
        },
      ]),
    );
  }

  /** The account's live automations and segments that name this tag (CG8's warnings), by name. */
  async listUsers({
    organizationId,
    channelAccountId,
    name,
  }: {
    organizationId: number;
    channelAccountId: number;
    name: string;
  }): Promise<{ automations: ContactTagUser[]; segments: ContactTagUser[] }> {
    const automationResult = await this.db().execute(sql`
      SELECT automation.public_id AS id, automation.name
      FROM app.automations AS automation
      WHERE automation.organization_id = ${organizationId}
        AND automation.channel_account_id = ${channelAccountId}
        AND automation.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(automation.steps -> 'tags' -> 'list') = 'array'
              THEN automation.steps -> 'tags' -> 'list' ELSE '[]'::jsonb END
          ) AS added (tag)
          WHERE btrim(added.tag) = ${name}
        )
      ORDER BY automation.name, automation.id
    `);
    const segmentResult = await this.db().execute(sql`
      SELECT segment.public_id AS id, segment.name
      FROM app.segments AS segment
      WHERE segment.organization_id = ${organizationId}
        AND segment.channel_account_id = ${channelAccountId}
        AND segment.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM jsonb_path_query(
            segment.conditions, 'lax $.** ? (@.field == "tags").values[*]'
          ) AS named (value)
          WHERE btrim(named.value #>> '{}') = ${name}
        )
      ORDER BY segment.name, segment.id
    `);
    const rowsOf = (result: unknown) =>
      ((result as { rows?: unknown[] }).rows ?? result) as ContactTagUser[];
    return { automations: rowsOf(automationResult), segments: rowsOf(segmentResult) };
  }
}
