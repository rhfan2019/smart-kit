/**
 * The draft edit strategy against a RAP-like service (D62): FE draft.ts createDraftFromActiveDocument (Edit with
 * PreserveChanges, 409: the own draft, locked, unsaved changes of another user), deleteDraft (DiscardAction), the
 * object page's handleDraftResumeAction (ResumeAction when a draft of a saved object is opened).
 */
import { describe, expect, it, vi } from 'vitest';
import { buildModel, DraftEditStrategy, DraftUnsavedChangesError, ODataError, type DataProvider, type Row } from '../src';

const xml = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/Common.xml"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>
  <edmx:DataServices><Schema Namespace="S" xmlns="http://docs.oasis-open.org/odata/ns/edm">
    <EntityType Name="Order"><Key><PropertyRef Name="ID"/><PropertyRef Name="IsActiveEntity"/></Key>
      <Property Name="ID" Type="Edm.String" Nullable="false"/><Property Name="IsActiveEntity" Type="Edm.Boolean" Nullable="false"/>
      <Property Name="HasActiveEntity" Type="Edm.Boolean"/><Property Name="Text" Type="Edm.String"/>
      <NavigationProperty Name="DraftAdministrativeData" Type="S.Admin"/></EntityType>
    <EntityType Name="Admin"><Key><PropertyRef Name="DraftUUID"/></Key><Property Name="DraftUUID" Type="Edm.Guid" Nullable="false"/>
      <Property Name="InProcessByUser" Type="Edm.String"/><Property Name="CreatedByUser" Type="Edm.String"/><Property Name="CreatedByUserDescription" Type="Edm.String"/></EntityType>
    <Action Name="Edit" IsBound="true"><Parameter Name="_it" Type="S.Order"/><Parameter Name="PreserveChanges" Type="Edm.Boolean"/><ReturnType Type="S.Order"/></Action>
    <Action Name="Activate" IsBound="true"><Parameter Name="_it" Type="S.Order"/><ReturnType Type="S.Order"/></Action>
    <Action Name="Discard" IsBound="true"><Parameter Name="_it" Type="S.Order"/></Action>
    <Action Name="Resume" IsBound="true"><Parameter Name="_it" Type="S.Order"/><ReturnType Type="S.Order"/></Action>
    <EntityContainer Name="C"><EntitySet Name="Orders" EntityType="S.Order"><NavigationPropertyBinding Path="DraftAdministrativeData" Target="Admins"/></EntitySet><EntitySet Name="Admins" EntityType="S.Admin"/></EntityContainer>
    <Annotations Target="S.C/Orders"><Annotation Term="Common.DraftRoot"><Record>
      <PropertyValue Property="ActivationAction" String="S.Activate"/><PropertyValue Property="EditAction" String="S.Edit"/>
      <PropertyValue Property="DiscardAction" String="S.Discard"/><PropertyValue Property="ResumeAction" String="S.Resume"/>
    </Record></Annotation></Annotations>
  </Schema></edmx:DataServices>
</edmx:Edmx>`;
const model = buildModel(xml);
const ACTIVE = "Orders(ID='1',IsActiveEntity=true)";
const DRAFT = "Orders(ID='1',IsActiveEntity=false)";
const conflict = () => new ODataError({ status: 409, message: 'conflict' });

function provider(o: { edit?: (p: Row) => Row; own?: Row; admin?: Row } = {}) {
  const invoke = vi.fn(async (action: string, opts?: { parameters?: Row }) => {
    if (action === 'S.Edit') return { row: o.edit ? o.edit(opts?.parameters ?? {}) : { ID: '1', IsActiveEntity: false } };
    return { row: { ID: '1', IsActiveEntity: false } };
  });
  const read = vi.fn(async (path: string) => {
    if (path === DRAFT) { if (o.own) return o.own; throw new ODataError({ status: 404, message: 'not found' }); }
    return { ID: '1', IsActiveEntity: true, DraftAdministrativeData: o.admin ?? null };
  });
  const p = { query: vi.fn(), read, invoke, update: vi.fn(async () => ({ row: {} })), create: vi.fn(), remove: vi.fn(async () => ({})) };
  return { p: p as unknown as DataProvider, invoke, read, remove: p.remove };
}

describe('draft edit strategy against RAP (D62)', () => {
  it('reads DiscardAction and ResumeAction of the draft root', () => {
    expect(model.entitySets.Orders!.draft).toMatchObject({ discardAction: 'S.Discard', resumeAction: 'S.Resume' });
  });

  it('Edit sends PreserveChanges true; on 409 the own draft is edited (FE computeSiblingInformation)', async () => {
    const x = provider({ edit: () => { throw conflict(); }, own: { ID: '1', IsActiveEntity: false, Text: 'mine' } });
    const s = await new DraftEditStrategy(model, x.p).begin(ACTIVE, { ID: '1', IsActiveEntity: true });
    expect(x.invoke).toHaveBeenCalledWith('S.Edit', { path: ACTIVE, parameters: { PreserveChanges: true } });
    expect(s.path).toBe(DRAFT);
    expect(s.values.Text).toBe('mine');
  });

  it('on 409 another user\'s draft that the service lets one read is not taken for the own one (DraftIsCreatedByMe false)', async () => {
    const x = provider({ edit: () => { throw conflict(); }, own: { ID: '1', IsActiveEntity: false, DraftAdministrativeData: { DraftIsCreatedByMe: false } }, admin: { InProcessByUser: 'Alex', CreatedByUser: 'Alex' } });
    await expect(new DraftEditStrategy(model, x.p).begin(ACTIVE, { ID: '1', IsActiveEntity: true })).rejects.toThrow('conflict');
  });

  it('on 409 with another user holding the lock the service error stays; with unsaved changes DraftUnsavedChangesError, then PreserveChanges false', async () => {
    const locked = provider({ edit: () => { throw conflict(); }, admin: { InProcessByUser: 'bob', CreatedByUser: 'bob' } });
    await expect(new DraftEditStrategy(model, locked.p).begin(ACTIVE, { ID: '1', IsActiveEntity: true })).rejects.toThrow('conflict');
    const unsaved = provider({ edit: (p) => { if (p.PreserveChanges) throw conflict(); return { ID: '1', IsActiveEntity: false }; }, admin: { InProcessByUser: '', CreatedByUser: 'bob', CreatedByUserDescription: 'Bob B.' } });
    const strategy = new DraftEditStrategy(model, unsaved.p);
    const e = await strategy.begin(ACTIVE, { ID: '1', IsActiveEntity: true }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DraftUnsavedChangesError);
    expect((e as DraftUnsavedChangesError).user).toBe('Bob B.');
    const s = await strategy.begin(ACTIVE, { ID: '1', IsActiveEntity: true }, { preserveChanges: false });
    expect(unsaved.invoke).toHaveBeenLastCalledWith('S.Edit', { path: ACTIVE, parameters: { PreserveChanges: false } });
    expect(s.path).toBe(DRAFT);
  });

  it('opening a draft of a saved object calls ResumeAction; a new draft does not', async () => {
    const x = provider();
    await new DraftEditStrategy(model, x.p).begin(DRAFT, { ID: '1', IsActiveEntity: false, HasActiveEntity: true });
    expect(x.invoke).toHaveBeenCalledWith('S.Resume', { path: DRAFT });
    const y = provider();
    await new DraftEditStrategy(model, y.p).begin(DRAFT, { ID: '1', IsActiveEntity: false, HasActiveEntity: false });
    expect(y.invoke).not.toHaveBeenCalled();
  });

  it('cancel calls the DiscardAction of the draft root instead of DELETE (FE deleteDraft)', async () => {
    const x = provider();
    const s = await new DraftEditStrategy(model, x.p).begin(DRAFT, { ID: '1', IsActiveEntity: false, HasActiveEntity: false });
    await s.cancel();
    expect(x.invoke).toHaveBeenCalledWith('S.Discard', { path: DRAFT });
    expect(x.remove).not.toHaveBeenCalled();
  });
});
