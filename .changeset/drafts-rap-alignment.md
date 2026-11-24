---
'@rhfan2019/smart-kit-core': minor
'@rhfan2019/smart-kit': minor
'@rhfan2019/smart-kit-server': minor
---

Drafts checked against SAP RAP and SAPUI5 documentation (D62): Edit refuses PreserveChanges=true while a draft exists (the client then edits the user's own draft, or asks before overwriting another user's unsaved changes, `DraftUnsavedChangesError`); Prepare reports the checks of saving as messages; Resume and Activate check the total ETag; bound actions on an object another user holds locked are refused; drafts expire after `lifetimeDays` (28). The client calls the draft root's DiscardAction and ResumeAction (`DraftModel.resumeAction`). SideEffects: no targets refresh the entity, a TriggerAction alone is only invoked, SourceEntitiesInserted/Updated/Deleted are read.
