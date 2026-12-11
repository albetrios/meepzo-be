import { signInWithEmailCode } from '@/tests/helpers/test-auth.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { users } from '@/domains/user/user.schema.js';
import { LAST_ACTIVE_WRITE_INTERVAL_SECONDS } from '@/domains/user/user.service.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';

function sessionCookiePair(headers: {
  'set-cookie'?: string | string[] | number | undefined;
}): string {
  const raw = headers['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const sessionCookie = cookies.find((cookie) => cookie.startsWith('session_id='));
  expect(sessionCookie).toBeDefined();
  return String(sessionCookie).split(';')[0]!.trim();
}

/**
 * change-billing-and-team D12 (AC-11): a sign-in refresh writes the user's `last_active_at` — the
 * member list's "last seen" — at most once per {@link LAST_ACTIVE_WRITE_INTERVAL_SECONDS}. The write
 * runs in the user's own context, so it holds under the application role (`pnpm test:rls-role`).
 */
describe("POST /auth/refresh — records the user's last activity (D12)", () => {
  let application: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    application = testApplication;
  });

  afterAll(async () => {
    await application.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  async function readLastActiveAt(userId: number): Promise<Date | null> {
    const [row] = await getOperatorDatabase()
      .select({ last_active_at: users.last_active_at })
      .from(users)
      .where(eq(users.id, userId));
    return row!.last_active_at;
  }

  async function refresh(cookie: string) {
    const response = await application.inject({
      method: 'POST',
      url: testApiPath('/auth/refresh'),
      headers: { cookie, origin: ALLOWED_ORIGIN },
      payload: {},
    });
    expect(response.statusCode).toBe(200);
    return sessionCookiePair(response.headers);
  }

  it('sign-in leaves it empty; the first refresh writes it, a second one inside the window does not', async () => {
    const user = await createTestUser();
    const login = await signInWithEmailCode(application, { email: user.email });
    expect(login.statusCode).toBe(200);
    expect(await readLastActiveAt(user.id)).toBeNull();

    const before = Date.now();
    const rotatedCookie = await refresh(sessionCookiePair(login.headers));
    const firstWrite = await readLastActiveAt(user.id);
    expect(firstWrite).not.toBeNull();
    expect(firstWrite!.getTime()).toBeGreaterThanOrEqual(before - 5_000);

    await refresh(rotatedCookie);
    expect(await readLastActiveAt(user.id)).toEqual(firstWrite);
  });

  it('a refresh after the window writes it again', async () => {
    const user = await createTestUser();
    const login = await signInWithEmailCode(application, { email: user.email });
    expect(login.statusCode).toBe(200);
    const longAgo = new Date(Date.now() - (LAST_ACTIVE_WRITE_INTERVAL_SECONDS + 60) * 1_000);
    await getOperatorDatabase()
      .update(users)
      .set({ last_active_at: longAgo })
      .where(eq(users.id, user.id));

    await refresh(sessionCookiePair(login.headers));

    expect((await readLastActiveAt(user.id))!.getTime()).toBeGreaterThan(longAgo.getTime());
  });
});
