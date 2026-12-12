# Operations — feat-instagram-collabs-and-media-2026-12-11-cvzp

| Id | Kind | Requirement |
| --- | --- | --- |
| `operations.picker-collaborators` | CHANGED | The post picker shows each post's collab partners, `[]` when none or refused (IM1, IM2). |
| `operations.picker-filters` | CHANGED | The post picker filters by `kind` and `media_type` (IM4). |
| `operations.carousel-thumbnail` | CHANGED | A carousel without a top picture shows its first child's (IM5). |
| `operations.collaborative-media-list` | NEW | A read-only list of other creators' collab posts, each not automatable (IM6). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.picker-collaborators` | no partners | `collaborators[]` per post | C-D8 |
| `operations.picker-filters` | no filter | `kind`, `media_type` | C-D10 |
| `operations.carousel-thumbnail` | falls back to `permalink` | first child's picture | C-D14 |
