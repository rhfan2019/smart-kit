/**
 * The pending sub-table writes of an object page that is edited with direct save (D55, FE sticky session): the object
 * page provides its edit session's `PendingChanges`, its sub-tables keep their creations, deletions and mass edits
 * there instead of writing at once, and show them; "Save" sends them, "Cancel" drops them.
 */
import type { EntityPath, PendingChanges } from '@rhfan2019/smart-kit-core';
import { createContext, useCallback, useContext, useSyncExternalStore, type ReactNode } from 'react';

interface PendingContextValue {
  /** Path of the edited object: the sub-tables bound to it keep their writes. */
  parent: EntityPath;
  changes: PendingChanges;
}

const PendingContext = createContext<PendingContextValue | undefined>(undefined);

export function PendingChangesProvider(p: { parent: EntityPath; changes?: PendingChanges; children?: ReactNode }) {
  if (!p.changes) return <>{p.children}</>;
  return <PendingContext.Provider value={{ parent: p.parent, changes: p.changes }}>{p.children}</PendingContext.Provider>;
}

const none = () => () => undefined;

/** The pending writes for a table bound to `parent` (a sub-table of the edited object), else undefined; re-renders on changes. */
export function usePendingChanges(parent: EntityPath | undefined): PendingChanges | undefined {
  const ctx = useContext(PendingContext);
  const changes = ctx && parent !== undefined && ctx.parent === parent ? ctx.changes : undefined;
  const subscribe = useCallback((l: () => void) => (changes ? changes.subscribe(l) : none()), [changes]);
  useSyncExternalStore(subscribe, () => changes?.version ?? 0);
  return changes;
}

