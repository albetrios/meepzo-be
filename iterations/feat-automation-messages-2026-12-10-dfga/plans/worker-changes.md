# Worker changes — feat-automation-messages-2026-12-10-dfga

MODE initial · Intake mode brief · Intake hash `e9c2c7f87599` · 2026-12-10

No new background work; five existing pieces change. Plain words only — kickoff names the pieces in `AS-BUILT.md`.

| Change | Count |
| --- | --- |
| NEW | 0 |
| CHANGED | 6 |
| REMOVED | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | start an automation run and save its next message | an event matches a live automation; a message's result arrives | run (`version_numbers.messages`), waiting message (version, hello wait) | same as today — one unit of work, a repeat finds the open run | nobody | pending Step 6 | `BRIEF.md:11`, `:24` |
| WC-2 | CHANGED | send a waiting automation or broadcast message | its lane's turn after `not_before` | waiting message → skipped `replied` when she answered after the previous message; the run or broadcast moves on to its next message | safe to skip; never sent twice (the claim) | nobody (shown in the run's events) | pending Step 6 | `BRIEF.md:20`, `:63` |
| WC-3 | CHANGED | compose the message at send time | just before the Meta call | reads the drawn version; adds the card picture as a 1 h signed link | a missing version → skipped `cancelled_by_owner`; a link that cannot be made → as an unusable file today | nobody | pending Step 6 | `BRIEF.md:11`, `:26` |
| WC-4 | CHANGED | send a broadcast to its recipients | the broadcast's send | draws one version per recipient, used for each message (M-D21) | as today | nobody | pending Step 6 | `BRIEF.md:17` |
| WC-6 | CHANGED | save a text message's picture as its own row | a text message whose drawn version has a picture is saved (run or broadcast) | waiting messages (`image` row beside the text row) | a failed picture never stops the text; only the text row moves the run | nobody | pending Step 6 | routes-final AS8 (F2) |
| WC-5 | CHANGED | upload a live automation's or broadcast's files to Meta ahead of time | go-live, a live file change | every version's files, not only the top-level ones | retried 3×, as today | nobody | pending Step 6 | `BRIEF.md:56` |
| — | EXISTING (F1) | end waiting Live replies when the Live is over | the sending watch, per account | waiting Live replies → expired `live_ended`; the media's end time | a Meta read failure = "not read", the age rule still applies | nobody | reused as is — [M-D17](decisions.md) | `BRIEF.md:77` |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | start a run / save the next message | versions; hello timing | draws hello and follow versions; hello saved with no own wait | also draws one version per message with versions; the hello waits now / 30–90 s / 5 min | M-D6, M-D10 |
| WC-2 | send a waiting message | skip rule | sent unless the usual stops apply | a `no_reply` message is skipped `replied` if she sent a DM or tap after the previous message was sent | M-D9 |
| WC-3 | compose at send time | content | top-level content; cards without pictures | the drawn version's content; cards with `image_url` | M-D7, M-D11 |
| WC-4 | broadcast send | versions | one body per message | one version per recipient per message | M-D6 |
| WC-6 | save the next message | text pictures | a text's picture is never sent (F2) | the picture goes as its own row just before the text | M-D20 |
| WC-5 | file pre-upload | which files | top-level files only | every version's files | M-D7 |
