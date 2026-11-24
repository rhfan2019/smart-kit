---
"@rhfan2019/smart-kit": minor
"@rhfan2019/smart-kit-core": minor
---

Object page sub-tables are editable in edit mode (D60, FE MdcTableTemplate): the properties a row can change are inputs in their cells; direct save keeps the changes until Save, a draft sends them at once. Inline creation adds an empty editable row to the table (FE EditFlow createDialogInlineDocument) instead of a form above it, and Save checks the mandatory cells of new rows. smart-kit-core: `PendingChanges.addValidator`, `PendingChanges.validate`.
