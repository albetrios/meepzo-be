import { afterEach, describe, expect, it } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { instagramSendFastMessageJobId } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';

/**
 * The fast ticket's job id (fix-dm-engine-hardening SNM9): a reopened message's id carries its
 * reopen counter whatever `SEND_FENCE_ENABLED` says (fix-instagram-automation-test-run SN2, D2).
 */
describe('instagramSendFastMessageJobId (fix-dm-engine-hardening SNM9)', () => {
  const isFenced = env.SEND_FENCE_ENABLED;

  afterEach(() => {
    env.SEND_FENCE_ENABLED = isFenced;
  });

  it.each([false, true])(
    'gives each reopen of a message its own ticket id (SEND_FENCE_ENABLED %s)',
    (isFenceOn) => {
      env.SEND_FENCE_ENABLED = isFenceOn;
      const first = instagramSendFastMessageJobId({ instagramMessagePublicId: 'igm_a', tries: 0 });
      const unopened = instagramSendFastMessageJobId({
        instagramMessagePublicId: 'igm_a',
        tries: 0,
        reopenCount: 0,
      });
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
      expect(unopened).toBe(first);
      expect(reopened).toBe('fast-igm_a-r1-0');
      expect(new Set([first, reopened, reopenedAgain]).size).toBe(3);
    },
  );
});
