---
'@rhfan2019/smart-kit-core': minor
'@rhfan2019/smart-kit': minor
'@rhfan2019/smart-kit-server': minor
---

Common.SideEffects while a draft is edited, as sap.fe.core requests them (D61): the targets are read again after a field change (immediately for the only source property or a source entity, on leaving the field group otherwise), after sub-table rows are created or deleted (SourceEntities), with TriggerAction first; draft cells take only the ETag of a PATCH response ($$patchWithoutSideEffects). smart-kit-server gets drafts after SAP RAP (`draft` option, ADR-035): a draft table per entity (`draftTablesSql()`), operation codes, the exclusive lock and its optimistic phase, the total ETag, the actions Edit, Activate, Discard, Resume and Prepare; `beforeCreate` / `beforeUpdate` run on draft changes (`e.draft`), `e.change` changes another entity of the same draft.
