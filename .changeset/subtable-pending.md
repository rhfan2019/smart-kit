---
"@rhfan2019/smart-kit": minor
"@rhfan2019/smart-kit-core": minor
---

Direct save: sub-table creations, deletions and mass edits made while editing an object are kept until Save and sent after the object's PATCH in one change set; Cancel drops them (FE sticky session, D55). smart-kit-core: `PendingChanges`, `EditSession.pending`, `TRANSIENT`, `TRANSIENT_ID`.
