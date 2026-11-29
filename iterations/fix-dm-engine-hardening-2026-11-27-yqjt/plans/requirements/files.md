# Files requirements — fix-dm-engine-hardening-2026-11-27-yqjt

| Requirement | Kind | Rule |
| --- | --- | --- |
| `files.attachment-before-claim` | CHANGED | a message file is uploaded to Meta before the send is claimed (the upload is already once per account and upload) (SNM1) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `files.attachment-before-claim` | uploaded after the claim, using the lease | before the claim | F1, F16 |
