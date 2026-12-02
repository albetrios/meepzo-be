# Meta metrics audit — N-D20 (R5)

Every Instagram metric name meepzo-be asks Meta for, checked on 2026-12-02 against Meta's current reference
(both pages show "latest version v27.0"; neither shows a page date). Rule (N-D15, N-D16, N-D20): a name that is retired,
renamed or not served for our media type is removed with no replacement.

Sources:

- [Instagram Account Insights](https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights) —
  "Available for the Instagram API with Facebook Login and Instagram API with Instagram Login"
- [Instagram Media Insights](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights.md)

## Account insights (`INSTAGRAM_ACCOUNT_INSIGHT_METRICS`)

| Metric | Meta lists it | Period / type | Verdict |
| --- | --- | --- | --- |
| `reach` | yes (estimated) | day · total_value, time_series | keep |
| `views` | yes (in development) | day · **total_value only** | keep — the request must use `metric_type=total_value` (checked in R5) |
| `accounts_engaged` | yes (estimated) | day · total_value | keep |
| `total_interactions` | yes | day · total_value | keep |
| `profile_views` | **no** | — | remove (N-D15, already planned) |
| `website_clicks` | **no** | — | remove (N-D15, already planned) |

## Post insights (`INSTAGRAM_MEDIA_INSIGHT_METRICS`)

| Metric | Meta lists it | Media types | Verdict |
| --- | --- | --- | --- |
| `reach` | yes | posts, reels, story | keep |
| `views` | yes (in development) | posts, reels, story | keep |
| `likes` | yes | posts, reels | keep (never asked for a story) |
| `comments` | yes | posts, reels | keep |
| `shares` | yes | posts, reels, story | keep |
| `saved` | yes (`saved` on media; the account metric is `saves`) | posts, reels | keep |
| `total_interactions` | yes (in development) | posts, reels, story | keep |

Not served: insights of media **inside an album** (carousel children) — checked in R5 that we never ask for them.

## Story insights (`INSTAGRAM_STORY_INSIGHT_METRICS`)

| Metric | Meta lists it | Verdict |
| --- | --- | --- |
| `reach` | yes (story) | keep |
| `replies` | yes (story only; 0 for stories by people in Europe and Japan) | keep |
| `impressions` | deprecated for media created after 2024-07-02 | remove (N-D16, already planned) |
| `taps_forward`, `taps_back`, `exits` | **not metrics** — only `navigation` breakdown values | remove (N-D16, already planned) |

## Result

No name beyond the ones N-D15 / N-D16 already remove is wrong. R5 still checks two request details: `views` with `metric_type=total_value`,
and no insight call for an album's child media. Meta also notes that story metrics last 24 hours and that a value under 5 viewers answers error 10.
