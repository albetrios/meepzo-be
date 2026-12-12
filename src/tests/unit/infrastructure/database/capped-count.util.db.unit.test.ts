import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { countWithCap } from '@/infrastructure/database/utils/capped-count.util.js';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { NotificationRepository } from '@/domains/notify/sub-domains/notification/notification.repository.js';
import { notifications } from '@/domains/notify/sub-domains/notification/notification.schema.js';
import { users } from '@/domains/user/user.schema.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

describe('countWithCap (database)', () => {
  const repository = new NotificationRepository();

  beforeEach(async () => {
    await cleanupDatabase();
  });

  async function seedNotifications(userId: number, total: number): Promise<void> {
    for (let index = 0; index < total; index += 1) {
      await repository.create({
        user_id: userId,
        type: 'SYSTEM',
        title: `Row ${index}`,
        message: 'Body',
      });
    }
  }

  it('returns the exact count when the row total is below the cap', async () => {
    const user = await createTestUser({ email: 'capped-count-under@example.com' });
    await seedNotifications(user.id, 3);

    const result = await countWithCap({
      database: getRequestDatabase(),
      table: notifications,
      where: eq(notifications.user_id, user.id),
      cap: 10,
    });

    expect(result).toBe(3);
  });

  it('stops counting at the cap so unbounded tables cannot be fully scanned', async () => {
    const user = await createTestUser({ email: 'capped-count-over@example.com' });
    await seedNotifications(user.id, 5);

    const result = await countWithCap({
      database: getRequestDatabase(),
      table: notifications,
      where: eq(notifications.user_id, user.id),
      cap: 2,
    });

    expect(result).toBe(2);
  });

  it('counts over inner joins the where reads, still capped (feat-audience CT13)', async () => {
    const counted = await createTestUser({ email: 'capped-count-joined@example.com' });
    const other = await createTestUser({ email: 'capped-count-other@example.com' });
    await seedNotifications(counted.id, 3);
    await seedNotifications(other.id, 2);
    const joins = [{ table: users, on: eq(users.id, notifications.user_id) }];
    // The where reads the joined table only: the join is what scopes the count.
    const where = eq(users.email, 'capped-count-joined@example.com');

    expect(
      await countWithCap({ database: getRequestDatabase(), table: notifications, where, joins }),
    ).toBe(3);
    expect(
      await countWithCap({
        database: getRequestDatabase(),
        table: notifications,
        where,
        joins,
        cap: 2,
      }),
    ).toBe(2);
  });
});
