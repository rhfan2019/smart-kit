/**
 * Common.SideEffects at run time (D61), after sap.fe.core's SideEffects controller extension and service: which
 * SideEffects a field change starts and on which context, immediate or deferred to the field group, what a created or
 * deleted sub-table entity starts, the requests for the targets and the repetition of a failed one.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildModel, SideEffectsRuntime, sideEffectsGroupsOf, sideEffectsOfField, sideEffectsOfNavigation, type DataProvider, type SideEffectsContext } from '../src';

const template = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
/** The template with one more SideEffects on the order: two source properties (deferred) and a trigger action. */
const xml = template.replace(
  '<Annotations Target="Purchasing.PurchaseOrder">\n',
  `<Annotations Target="Purchasing.PurchaseOrder">
        <Annotation Term="Common.SideEffects" Qualifier="Dates">
          <Record Type="Common.SideEffectsType">
            <PropertyValue Property="SourceProperties"><Collection><PropertyPath>OrderDate</PropertyPath><PropertyPath>Supplier</PropertyPath></Collection></PropertyValue>
            <PropertyValue Property="TargetEntities"><Collection><NavigationPropertyPath>_Item</NavigationPropertyPath></Collection></PropertyValue>
            <PropertyValue Property="TriggerAction" String="Purchasing.approve"/>
          </Record>
        </Annotation>
`,
);
const model = buildModel(xml);
const page: SideEffectsContext = { typeName: 'Purchasing.PurchaseOrder', path: "PurchaseOrders('1')" };
const row: SideEffectsContext = { typeName: 'Purchasing.PurchaseOrderItem', path: "PurchaseOrders('1')/_Item(PurchaseOrder='1',PurchaseOrderItem=10)", parent: page };

describe('Common.SideEffects (D61)', () => {
  it('reads the annotations as FE names them', () => {
    expect(model.entityTypes['Purchasing.PurchaseOrderItem']!.sideEffects).toEqual([
      { name: 'Purchasing.PurchaseOrderItem@com.sap.vocabularies.Common.v1.SideEffects#NetAmount', qualifier: 'NetAmount', sourceProperties: ['OrderQuantity'], sourceEntities: [], targetProperties: ['NetAmount'], targetEntities: [] },
    ]);
  });

  it('a field change: its property as the only source is immediate on the row, its entity as a source is immediate on the parent', () => {
    const list = sideEffectsOfField(model, row, 'OrderQuantity').map((a) => [a.sideEffects.qualifier, a.context.path, a.immediate]);
    expect(list).toEqual([
      ['ItemTotals', page.path, true],
      ['NetAmount', row.path, true],
    ]);
    // another property of the item: only the entity source (the order's totals)
    expect(sideEffectsOfField(model, row, 'Plant').map((a) => a.sideEffects.qualifier)).toEqual(['ItemTotals']);
    // without the parent context the order's SideEffects have no context (FE getContextForSideEffects)
    expect(sideEffectsOfField(model, { ...row, parent: undefined }, 'Plant')).toEqual([]);
  });

  it('several source properties wait for the field group (the focus leaving them)', () => {
    expect(sideEffectsOfField(model, page, 'OrderDate').map((a) => [a.sideEffects.qualifier, a.immediate])).toEqual([['Dates', false]]);
    expect(sideEffectsGroupsOf(model, page, 'Supplier')).toEqual(['Purchasing.PurchaseOrder@com.sap.vocabularies.Common.v1.SideEffects#Dates']);
  });

  it('created or deleted entities of a navigation start the parent SideEffects with it as SourceEntities', () => {
    expect(sideEffectsOfNavigation(model, page, '_Item').map((s) => s.qualifier)).toEqual(['ItemTotals']);
    expect(sideEffectsOfNavigation(model, page, '_Other')).toEqual([]);
  });

  it('requests: after the change is sent, the target properties of each context are read; entities refresh their table', async () => {
    const read = vi.fn(async (path: string) => (path === page.path ? { NetAmount: 50, BudgetAmount: 60, '@odata.etag': 'W/"2"', Other: 1 } : { NetAmount: 7 }));
    const invoke = vi.fn(async () => ({}));
    const se = new SideEffectsRuntime(model, { read, invoke } as unknown as DataProvider);
    const entity = vi.fn();
    const refresh = vi.fn();
    se.subscribe({ entity, refresh });
    let sent!: () => void;
    const done = se.fieldChanged(row, 'OrderQuantity', new Promise<void>((r) => (sent = r)));
    await Promise.resolve();
    expect(read).not.toHaveBeenCalled(); // not before the change is in the draft
    sent();
    await done;
    expect(read.mock.calls.map((c) => [c[0], (c[1] as { select: string[] }).select])).toEqual([[page.path, ['NetAmount', 'BudgetAmount']], [row.path, ['NetAmount']]]);
    expect(entity).toHaveBeenCalledWith(page.path, { NetAmount: 50, BudgetAmount: 60, '@odata.etag': 'W/"2"' });
    expect(entity).toHaveBeenCalledWith(row.path, { NetAmount: 7 });
    // a deferred one: the trigger action first, then the table of the target navigation
    void se.fieldChanged(page, 'OrderDate', Promise.resolve());
    await se.fieldGroupLeft(['Purchasing.PurchaseOrder@com.sap.vocabularies.Common.v1.SideEffects#Dates']);
    expect(invoke).toHaveBeenCalledWith('Purchasing.approve', { path: page.path });
    expect(refresh).toHaveBeenCalledWith(`${page.path}/_Item`);
  });

  it('a failed change requests nothing; a failed request is repeated with the next change of its context', async () => {
    let fail = true;
    const read = vi.fn(async () => {
      if (fail) throw new Error('offline');
      return { NetAmount: 1 };
    });
    const se = new SideEffectsRuntime(model, { read } as unknown as DataProvider);
    const error = vi.fn();
    se.subscribe({ error });
    await se.fieldChanged(row, 'OrderQuantity', Promise.reject(new Error('400')));
    expect(read).not.toHaveBeenCalled();
    await se.fieldChanged({ ...row, parent: undefined }, 'OrderQuantity', Promise.resolve());
    expect(error).toHaveBeenCalledTimes(1);
    fail = false;
    read.mockClear();
    await se.fieldChanged({ ...row, parent: undefined }, 'Plant', Promise.resolve()); // no SideEffects of its own
    expect(read).toHaveBeenCalledWith(row.path, { select: ['NetAmount'], expand: [] });
  });

  it('FE targets: no targets refresh the whole entity; a TriggerAction without targets is only invoked; SourceEntitiesInserted / Deleted per operation', async () => {
    const extra = buildModel(template.replace('<Annotations Target="Purchasing.PurchaseOrder">\n', `<Annotations Target="Purchasing.PurchaseOrder">
        <Annotation Term="Common.SideEffects" Qualifier="Whole"><Record><PropertyValue Property="SourceProperties"><Collection><PropertyPath>Notes</PropertyPath></Collection></PropertyValue></Record></Annotation>
        <Annotation Term="Common.SideEffects" Qualifier="OnlyAction"><Record><PropertyValue Property="SourceProperties"><Collection><PropertyPath>Description</PropertyPath></Collection></PropertyValue><PropertyValue Property="TriggerAction" String="Purchasing.approve"/></Record></Annotation>
        <Annotation Term="Common.SideEffects" Qualifier="Inserted"><Record><PropertyValue Property="SourceEntitiesInserted"><Collection><NavigationPropertyPath>_Item</NavigationPropertyPath></Collection></PropertyValue><PropertyValue Property="TargetProperties"><Collection><String>Status</String></Collection></PropertyValue></Record></Annotation>
`));
    const read = vi.fn(async () => ({}));
    const invoke = vi.fn(async () => ({}));
    const se = new SideEffectsRuntime(extra, { read, invoke } as unknown as DataProvider);
    const refresh = vi.fn();
    se.subscribe({ refresh });
    await se.fieldChanged(page, 'Notes', Promise.resolve());
    expect(refresh).toHaveBeenCalledWith(page.path);
    refresh.mockClear();
    await se.fieldChanged(page, 'Description', Promise.resolve());
    expect(invoke).toHaveBeenCalledWith('Purchasing.approve', { path: page.path });
    expect(refresh).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(sideEffectsOfNavigation(extra, page, '_Item', 'insert').map((x) => x.qualifier).sort()).toEqual(['Inserted', 'ItemTotals']);
    expect(sideEffectsOfNavigation(extra, page, '_Item', 'delete').map((x) => x.qualifier)).toEqual(['ItemTotals']);
  });
});
