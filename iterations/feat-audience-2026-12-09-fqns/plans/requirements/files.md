# Files — feat-audience-2026-12-09-fqns

Answers: uploads, images, prints, exports. The one file this iteration makes is the contact CSV export.
Sources: `BRIEF.md:<line>` in `../../intake-files/BRIEF.md`; `AU-D…` / `AU-A…` rows of
[decisions.md](../decisions.md).

- `files.contact-export-csv` — NEW: one CSV per export, its columns in this order: username, name,
  email, phone, followers, follows you, you follow them, tags, came in via, first seen, last active, the
  three engagement counts (messages sent, comments, automations triggered), then one column per custom
  property of the account, in the property list's order, headed by the property's key (AU-D16). Never in
  the file: the team's private note, the Instagram user identifier, the picture link. Cells that look like
  a spreadsheet formula are made safe. At most 100,000 rows; a larger selection is cut there and the
  export is marked truncated (AU-D17). Its download name carries the account's username (or its public
  identifier) and the date. Safe defaults, still open (AU-A14): the headers are the API's field names;
  "last active" is the last message received; a one-of value is written as its option label, a yes-no as
  `true` / `false`, dates in ISO form, tags joined with a vertical bar; UTF-8 with a byte-order mark so
  spreadsheet apps read it. Sources: BRIEF.md:17, BRIEF.md:50; AU-D16, AU-D17.
- `files.contact-export-retention` — NEW: the file lives 24 hours from completion, then it is deleted and
  its export row with it; the download link is valid 15 minutes and a fresh one comes with each status
  read; only the requester can get it. A contact erased after the file was built may stay in that file for
  at most those 24 hours — the data lifecycle reference says so. Sources: BRIEF.md:17; AU-D17, AU-D18.

## Before → after

none — every requirement here is NEW.
