import { describe, expect, it } from 'vitest';
import {
  INSTAGRAM_ACCOUNT_INSIGHT_METRICS,
  INSTAGRAM_MEDIA_INSIGHT_METRICS,
} from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.constants.js';
import { INSTAGRAM_STORY_INSIGHT_METRICS } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.constants.js';

/**
 * The Meta metric names we ask for or document (feat-never-silent N-D15, N-D16, N-D20): exactly the
 * names Meta's current Instagram reference (v27.0, checked 2026-12-02) lists — the retired ones gone,
 * with no replacement. Changing a list means checking Meta's reference again and updating
 * `iterations/feat-never-silent-2026-12-02-cvwd/plans/meta-metrics-audit.md`.
 */
describe('the Instagram insight metric names', () => {
  const RETIRED = [
    'profile_views',
    'website_clicks',
    'impressions',
    'taps_forward',
    'taps_back',
    'exits',
  ];

  it('asks the account snapshot for the four current account metrics only', () => {
    expect([...INSTAGRAM_ACCOUNT_INSIGHT_METRICS]).toEqual([
      'reach',
      'views',
      'accounts_engaged',
      'total_interactions',
    ]);
  });

  it('asks a post or reel for the seven metrics Meta serves for both', () => {
    expect([...INSTAGRAM_MEDIA_INSIGHT_METRICS]).toEqual([
      'reach',
      'views',
      'likes',
      'comments',
      'shares',
      'saved',
      'total_interactions',
    ]);
  });

  it('documents the two current story metrics', () => {
    expect([...INSTAGRAM_STORY_INSIGHT_METRICS]).toEqual(['reach', 'replies']);
  });

  it('names no retired metric anywhere', () => {
    const asked = [
      ...INSTAGRAM_ACCOUNT_INSIGHT_METRICS,
      ...INSTAGRAM_MEDIA_INSIGHT_METRICS,
      ...INSTAGRAM_STORY_INSIGHT_METRICS,
    ] as string[];
    for (const name of RETIRED) expect(asked, name).not.toContain(name);
  });
});
