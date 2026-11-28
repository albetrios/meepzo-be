import { describe, expect, it } from 'vitest';
import {
  downloadInstagramInboundFile,
  isInstagramInboundFileUrl,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-inbound-file.util.js';

/** The copy job's link check (feat-instagram-inbox WC-6, R11): Meta's file hosts over https only. */
describe('instagram-inbound-file.util', () => {
  it('accepts an https link on one of Meta’s file hosts', () => {
    expect(isInstagramInboundFileUrl('https://lookaside.fbsbx.com/ig_messaging_cdn/?asset=1')).toBe(
      true,
    );
    expect(isInstagramInboundFileUrl('https://scontent.cdninstagram.com/v/t51/x.jpg')).toBe(true);
    expect(isInstagramInboundFileUrl('https://video.xx.fbcdn.net/v/t42/x.mp4')).toBe(true);
  });

  it('refuses http, another host, a look-alike host and a bad link', () => {
    expect(isInstagramInboundFileUrl('http://lookaside.fbsbx.com/x')).toBe(false);
    expect(isInstagramInboundFileUrl('https://example.com/x.jpg')).toBe(false);
    expect(isInstagramInboundFileUrl('https://fbsbx.com.evil.example/x')).toBe(false);
    expect(isInstagramInboundFileUrl('not a link')).toBe(false);
  });

  it('refuses to download from another host without a request', async () => {
    await expect(
      downloadInstagramInboundFile({ url: 'https://169.254.169.254/latest/meta-data' }),
    ).resolves.toEqual({ kind: 'refused', reason: 'host' });
  });
});
