import { afterEach, describe, expect, it } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { instagramSendFastMessageJobId } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';

describe('instagramSendFastMessageJobId (fix-dm-engine-hardening SNM9)', () => {
  const isFenced = env.SEND_FENCE_ENABLED;

  afterEach(() => {
    env.SEND_FENCE_ENABLED = isFenced;
  });

  it('gives each reopen of a message its own ticket id with the fence on', () => {
    env.SEND_FENCE_ENABLED = true;
    const first = instagramSendFastMessageJobId({ instagramMessagePublicId: 'igm_a', tries: 0 });
    const reopened = instagramSendFastMessageJobId({
      instagramMessagePublicId: 'igm_a',
      tries: 0,
      reopenCount: 1,
    });
    const reopenedAgain = instagramSendFastMessageJobId({
      instagramMessagePublicId: 'igm_a',
      tries: 0,
      reopenCount: 2,
    });
    expect(first).toBe('fast-igm_a-0');
    expect(reopened).toBe('fast-igm_a-r1-0');
    expect(new Set([first, reopened, reopenedAgain]).size).toBe(3);
  });

  it('keeps the old id with the fence off', () => {
    env.SEND_FENCE_ENABLED = false;
    expect(
      instagramSendFastMessageJobId({
        instagramMessagePublicId: 'igm_a',
        tries: 0,
        reopenCount: 3,
      }),
    ).toBe('fast-igm_a-0');
  });
});
