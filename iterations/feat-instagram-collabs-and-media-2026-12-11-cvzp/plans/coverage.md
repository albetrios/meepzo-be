# Coverage — feat-instagram-collabs-and-media-2026-12-11-cvzp

MODE initial · Intake mode brief · Intake hash `85babc2ed67d` · 2026-12-11

Requirement identifiers and acceptance ids (A-n) are proposed here and fixed at Step 6.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:8` | What changes 1 — `collaborators[]` on the post picker, expansion + fallback, `[]` on refusal | `integrations.collaborators-read`, `operations.picker-collaborators` | collab-partners | A-1 | covered |
| `BRIEF.md:8` | What changes 1 — `collaborators` stored on posts | `data.media-collaborators` | collab-partners | A-1 | covered |
| `BRIEF.md:16` | What changes 2 — `pages_read_engagement` optional | `access.collaborators-permission` | collab-partners | A-2 | covered (owner action, F8) |
| `BRIEF.md:18` | What changes 3 — other creators' collab posts, read-only | `operations.collaborative-media-list`, `integrations.collaborative-media-read` | other-collabs | A-3 | covered |
| `BRIEF.md:23` | What changes 4 — `kind` and `media_type` filters, ≤ 3 Meta pages | `operations.picker-filters`, `quality.filter-call-cap` | picker-filters | A-4 | covered |
| `BRIEF.md:27` | What changes 5 — carousel thumbnail | `operations.carousel-thumbnail` | picker-filters | A-5 | covered |
| `BRIEF.md:29` | What changes 6 — 60 s picker cache | `quality.picker-cache` | picker-cache | A-6 | covered |
| `BRIEF.md:34` | What changes 7 — `post_unavailable` | `data.media-unavailable`, `background.post-unavailable-fact`, `notifications.post-unavailable` | post-unavailable | A-7 | covered |
| `BRIEF.md:38` | What changes 8 — `video/mp4` voice notes, no MP3 | `files.voice-note-types` | voice-notes | A-8 | covered |
| `BRIEF.md:59` | Rule — collaborators only for our media; no Stories | `integrations.collaborators-read` | collab-partners | A-1 | covered |
| `BRIEF.md:60` | Rule — missing permission never fails login or picker | `access.collaborators-permission` | collab-partners | A-2 | covered |
| `BRIEF.md:61` | Rule — other creators' collabs never automatable | `operations.collaborative-media-list` | other-collabs | A-3 | covered |
| `BRIEF.md:63` | Rule — cache scoping, fail-open | `quality.picker-cache` | picker-cache | A-6 | covered |
| `BRIEF.md:64` | Rule — ≤ 3 Meta calls per page, pace check per call | `quality.filter-call-cap` | picker-filters | A-4 | covered |
| `BRIEF.md:65` | Rule — `post_unavailable` from existing lookups, one open problem per automation | `background.post-unavailable-fact` | post-unavailable | A-7 | covered |
| `BRIEF.md:69`–`:77` | Acceptance criteria (9) | — | — | A-1 … A-9 | covered |
| `BRIEF.md:77` | Owner's real Meta test before freeze | `integrations.owner-meta-test` | collab-partners | A-9 | covered ([C-D6](decisions.md)) |
| finding F5 | `video/mp4` must be sent as `audio` | `files.voice-note-types` | voice-notes | A-8 | covered |
| finding F6 | carousel children carry no `thumbnail_url` today | `operations.carousel-thumbnail` | picker-filters | A-5 | covered |
| finding F7 | the shared media field list also feeds the webhook's post read | `integrations.collaborators-read` | collab-partners | A-1 | covered |
| `BRIEF.md:79` | Out of scope — invites, automating others' collabs, periodic deleted-post check, MP3, frontend, Developer B's folders | — | — | — | out-of-scope ([C-D9](decisions.md), [C-D12](decisions.md), [C-D13](decisions.md), [C-D3](decisions.md)) |

## Delta

n/a — initial (Baseline `none`).

## Reconciliation

Brief mode: there is no `PRD.md` / `schema-routes.md`. The brief is reconciled against the current code on `main`
`f7456ca` and Meta's docs. Each row cites both sides.

| # | Item | Brief says (file:line) | Code / Meta says | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| F1 | The "ad list" to cache | `BRIEF.md:29` "post, story, ad … lists" | two ad routes: ad accounts (`channel-connection.service.ts:951`, Meta's first 100, no paging) and ads (`channel-connection.service.ts:987`, paged by `ad_account_id`, `limit`, `after` — `channel-connection.dto.ts:102`) | the builder's ad picker is the **ads** list; the ad-account list is read once per screen | cache the **ads** list only ([C-D15](decisions.md)) |
| F2 | How `post_unavailable` is raised | `BRIEF.md:34` "raised … when an existing media lookup … gets not found" | problems are never raised directly: the evaluation pass derives them from stored facts and resolves those the facts no longer show (`health-problem.service.ts:128`, `health-problem-evaluation.util.ts:243`); it never calls Meta | the lookup records a **fact on the post**; the existing evaluation pass turns it into `post_unavailable` and resolves it | `data.media-unavailable` + `background.post-unavailable-fact`; no new worker (C-D12 holds) |
| F3 | Which lookups see a deleted post | `BRIEF.md:34` "an existing media lookup or a reply on it" | a deleted post gets no new comments, so the intake's post read (`instagram-webhook-intake.processor.ts:653`) rarely sees it; the 30-minute missed-comment check reads every **watched** post (`instagram-missed-comment-check.processor.ts:1029`) and today treats a refusal as "next" | the missed-comment check is the reliable source; the intake read and a failed reply on that post are secondary | record the fact on the two post reads only ([C-D16](decisions.md)) |
| F4 | Meta's "not found" answer for a deleted media id | `BRIEF.md:34` "Meta's 'not found'" | not stated on the pages read 2026-12-11; commonly Graph code 100 / subcode 33 (**unverified**) | detect code 100 + subcode 33 behind one helper; confirm with the owner's real test (C-D6) | code 100 / subcode 33 ([C-D17](decisions.md)) |
| F5 | `video/mp4` sendable | `BRIEF.md:38` "accept `video/mp4`" | the upload list (`upload.constants.ts:121`) **and** the sender's type map (`instagram-sending.constants.ts:309`, used by the attachment and inbox services) both need it, else the upload is accepted but not sendable | add `video/mp4 → audio` to both | `files.voice-note-types` |
| F6 | Carousel first-child picture | `BRIEF.md:27` | children are read as `children{id,media_type,media_url}` (`meta-graph.client.ts:104`) — no `thumbnail_url`, so a video first child has no picture | add the child's `thumbnail_url` to the read | `operations.carousel-thumbnail` |
| F7 | Expanding `collaborators` in the list call | `BRIEF.md:8` | the media field list is shared by the picker **and** the webhook's post read (`meta-graph.client.ts:103`, `:1034`); without `pages_read_engagement` Meta may refuse the **whole** call (unverified) | expand only when the connection holds the permission, and on a refusal of the expansion retry once without it — never fail the picker or the webhook | `integrations.collaborators-read` |
| F8 | Requesting `pages_read_engagement` | `BRIEF.md:16` "request … at Meta login" | the login sends a Facebook Login for Business `config_id` (`meta-login.ts:18`); the permissions requested live in **Meta's login configuration**, not in our code; the code only reads the granted `scopes` (`channel-connection.serializer.ts:79`) | the owner adds the permission to the login configuration (and Meta app review if needed); the code adds the optional permission constant and the read of it | owner action ([C-D18](decisions.md)) |
| F9 | Filters on the story picker | `BRIEF.md:23` "the picker accepts `kind` … `media_type`" | stories are their own route (`instagram-media.service.ts:194`) and are never carousels or reels | filters apply to the **post** picker only | none |
| F11 | The intake's post read and "gone" | `BRIEF.md:34` "an existing media lookup" | the intake reads Meta only when the post is **not stored** (`instagram-webhook-intake.processor.ts:667`), so it can never mark a stored post gone | "gone" comes from the missed-comment check alone; the intake only stores partners | routes-final § 4 WK3 |
| F10 | Stored posts and collaborators | `BRIEF.md:8` "refreshed whenever a post is upserted" | posts are stored only when a comment arrives on an unstored post (`upsertFromInstagram`, `instagram-media.service.ts:256`); the picker stores nothing | stored `collaborators` are as fresh as the last upsert; the picker is always live | none |
