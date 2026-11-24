/**
 * Editable cells of a table in edit mode (D60). Fiori elements renders the fields of a table's columns with the edit
 * mode of the page (sap.fe.macros.table.MdcTableTemplate: the column's macros:Field without `editMode` when the table is
 * not read-only, so UIFormatters.getEditMode decides per row): a property that can be changed is an input, others stay
 * as text. A row that is not saved yet (a transient context, `@$ui5.context.isTransient`) also edits keys and immutable
 * properties, and edits a property that UpdateRestrictions excludes (FE getEditableExpression: `UI.IsTransientBinding`).
 */
import { isHiddenFor, TRANSIENT, type FieldModel, type PropertyModel, type Row } from '@rhfan2019/smart-kit-core';
import { useSyncExternalStore } from 'react';
import { fieldEditState } from '../edit/fieldControl';
import { Field, type Field$ChangeEvent, type FieldFormatOptions } from '../field/Field';

/** Errors of the cells (by row key and property path), shared by the cells of a table without re-rendering it. */
export class CellErrors {
  private errors = new Map<string, string>();
  private listeners = new Set<() => void>();
  version = 0;

  static key(rowKey: string, path: string): string {
    return `${rowKey}\u0000${path}`;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(rowKey: string, path: string): string | undefined {
    return this.errors.get(CellErrors.key(rowKey, path));
  }

  /** Sets (text) or clears (undefined) the error of a cell. */
  set(rowKey: string, path: string, text: string | undefined): void {
    const k = CellErrors.key(rowKey, path);
    if (this.errors.get(k) === text) return;
    if (text === undefined) this.errors.delete(k);
    else this.errors.set(k, text);
    this.changed();
  }

  clear(): void {
    if (!this.errors.size) return;
    this.errors.clear();
    this.changed();
  }

  private changed() {
    this.version++;
    for (const l of this.listeners) l();
  }
}

/** A column whose field can be edited in a cell: a plain property of the row (no link, action, group or navigation path). */
export function isEditableColumnField(f: FieldModel | undefined): f is FieldModel & { path: string } {
  return Boolean(f && f.kind === 'field' && f.path && !f.path.includes('/') && !f.action && !f.navigationPath && !f.dataPoint && !f.chart);
}

/**
 * Whether the property of a column is an input in the row (FE UIFormatters getEditableExpression / getEditMode):
 * `creating` for a row that is not saved yet; `updatable` false (UpdateRestrictions) leaves only such rows editable.
 */
export function cellEditState(prop: PropertyModel | undefined, row: Row, o: { updatable: boolean }): { editable: boolean; disabled: boolean; required: boolean } {
  const creating = Boolean(row[TRANSIENT]);
  const state = fieldEditState(prop, row, creating);
  if (!o.updatable && !creating) return { ...state, editable: false };
  return state;
}

export interface EditableCellProps {
  typeName: string;
  service?: string;
  field: FieldModel & { path: string };
  property: PropertyModel | undefined;
  /** Label of the column (the input's accessible name). */
  label: string;
  row: Row;
  rowKey: string;
  formatOptions?: FieldFormatOptions;
  errors: CellErrors;
  updatable: boolean;
  onChange(row: Row, field: FieldModel & { path: string }, e: Field$ChangeEvent): void;
}

/** The cell of an editable column in edit mode: the field's editor where the row can change it, its value otherwise. */
export function EditableCell(p: EditableCellProps) {
  useSyncExternalStore(p.errors.subscribe, () => p.errors.version);
  if (isHiddenFor(p.field, p.row)) return null;
  const state = cellEditState(p.property, p.row, { updatable: p.updatable });
  if (!state.editable) return <Field typeName={p.typeName} service={p.service} metaPath={p.field} row={p.row} formatOptions={p.formatOptions} cell />;
  return (
    <span className="sk-cell__editor" data-sk-cell-editor={p.field.path}>
      <Field
        typeName={p.typeName} service={p.service} metaPath={p.field} row={p.row} formatOptions={p.formatOptions} cell readOnly={false}
        aria-label={p.label} error={p.errors.get(p.rowKey, p.field.path)}
        onChange={(e) => p.onChange(p.row, p.field, e)}
      />
    </span>
  );
}
