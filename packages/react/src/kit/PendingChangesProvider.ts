'use client';

/**
 * `@rhfan2019/smart-kit/kit/PendingChangesProvider`: no UI5 counterpart (the OData V4 model keeps transient contexts of a
 * sticky session until Save). Provides the `pending` writes of a direct-save edit session (`EditSession.pending`) to the
 * sub-tables bound to `parent`, which keep their creations, deletions and mass edits there until Save (D55). While a
 * draft is edited it provides the Common.SideEffects of the session (`sideEffects`, D61; UI5: the SideEffects controller
 * extension of sap.fe.core), which the sub-tables request after their changes (`useEditSideEffects`).
 */
export { PendingChangesProvider as default, usePendingChanges, useEditSideEffects, type EditSideEffects } from '../edit/pending';
