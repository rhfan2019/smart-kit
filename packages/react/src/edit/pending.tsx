/**
 * What an object page in edit mode gives its sub-tables:
 * - direct save (D55, FE sticky session): its edit session's `PendingChanges`; the sub-tables keep their creations,
 *   deletions and mass edits there instead of writing at once, and show them; "Save" sends them, "Cancel" drops them;
 * - a draft (D61): the Common.SideEffects of the session (`SideEffectsRuntime`) with the page's context, so that the
 *   sub-tables' changes, creations and deletions request them, and the deferred ones run when the focus leaves the
 *   fields of their field group (FE validateFieldGroup).
 */
import { sideEffectsGroupsOf, type EntityPath, type MetaModel, type PendingChanges, type SideEffectsContext, type SideEffectsRuntime } from '@rhfan2019/smart-kit-core';
import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';

/** The SideEffects of a draft editing session and the context of the edited object. */
export interface EditSideEffects {
  runtime: SideEffectsRuntime;
  model: MetaModel;
  /** The edited object (the page). */
  context: SideEffectsContext;
}

interface PendingContextValue {
  /** Path of the edited object: the sub-tables bound to it keep their writes. */
  parent: EntityPath;
  changes?: PendingChanges;
  sideEffects?: EditSideEffects;
}

const PendingContext = createContext<PendingContextValue | undefined>(undefined);

/** The attribute that names the deferred SideEffects (field groups) of a field's element. */
export const SIDE_EFFECTS_GROUPS = 'data-sk-side-effects';

const groupsOf = (el: EventTarget | null): string[] => ((el as HTMLElement | null)?.closest?.(`[${SIDE_EFFECTS_GROUPS}]`)?.getAttribute(SIDE_EFFECTS_GROUPS) ?? '').split(' ').filter(Boolean);

export function PendingChangesProvider(p: { parent: EntityPath; changes?: PendingChanges; sideEffects?: EditSideEffects; children?: ReactNode }) {
  const runtime = p.sideEffects?.runtime;
  useEffect(() => {
    if (!runtime) return;
    // FE validateFieldGroup: leaving the fields of a field group runs its deferred SideEffects
    const out = (e: FocusEvent) => {
      const from = groupsOf(e.target);
      if (!from.length) return;
      const to = groupsOf(e.relatedTarget);
      const left = from.filter((g) => !to.includes(g));
      if (left.length) void runtime.fieldGroupLeft(left);
    };
    document.addEventListener('focusout', out);
    return () => document.removeEventListener('focusout', out);
  }, [runtime]);
  if (!p.changes && !p.sideEffects) return <>{p.children}</>;
  return <PendingContext.Provider value={{ parent: p.parent, changes: p.changes, sideEffects: p.sideEffects }}>{p.children}</PendingContext.Provider>;
}

const none = () => () => undefined;

/** The pending writes for a table bound to `parent` (a sub-table of the edited object), else undefined; re-renders on changes. */
export function usePendingChanges(parent: EntityPath | undefined): PendingChanges | undefined {
  const ctx = useContext(PendingContext);
  const changes = ctx?.changes && parent !== undefined && ctx.parent === parent ? ctx.changes : undefined;
  const subscribe = useCallback((l: () => void) => (changes ? changes.subscribe(l) : none()), [changes]);
  useSyncExternalStore(subscribe, () => changes?.version ?? 0);
  return changes;
}

/** The SideEffects of the edited draft for a table bound to `parent` (or the page itself: no parent given). */
export function useEditSideEffects(parent?: EntityPath): EditSideEffects | undefined {
  const ctx = useContext(PendingContext);
  return ctx?.sideEffects && (parent === undefined || ctx.parent === parent) ? ctx.sideEffects : undefined;
}

/** The value of the field group attribute of a field (deferred SideEffects whose source it is), or undefined. */
export function sideEffectsGroupsAttribute(se: EditSideEffects | undefined, ctx: SideEffectsContext | undefined, property: string | undefined): string | undefined {
  if (!se || !ctx || !property) return undefined;
  const groups = sideEffectsGroupsOf(se.model, ctx, property);
  return groups.length ? groups.join(' ') : undefined;
}
