/**
 * sap.fe.templates.ListReport (ADR-033, docs/30 §5.3): the list report page, configured with the Fiori elements manifest
 * settings (`sap.ui5 › routing › targets › <target> › options › settings`, docs/26c) as nested props. Built only from
 * public building blocks (AC-BOOT-01): variant management, filter bar, table or chart, views (IconTabBar), KPI tags,
 * share, footer messages (ADR-023) and the draft editing status.
 */
import { ActionIcon, Button, Group, Menu, SegmentedControl, Select, Tabs, Text, Title } from '@mantine/core';
import { ChevronDown, Sparkles } from 'lucide-react';
import {
  buildTotalsRequest, calculateCriticality, capabilitiesFor, DRAFT_EDIT_STATES, EDIT_STATE, editStateOf, isCustomAggregate, isFilterable, parseAnnotationPath, resolvePath,
  STANDARD_VARIANT_ID, withHiddenFilters,
  type ChartModel, type DataPointModel, type EntityUi, type FilterOperatorOptions, type FilterState, type OperatorConfiguration, type InitialCondition, type MetaModel, type ValueRef, type Operator, type QueryRequest, type Row, type SortItem, type VariantContent, type ViewModel,
} from '@rhfan2019/smart-kit-core';
import { keepPreviousData, useQueries } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  useMetaModel, usePageState, useService, useSmartKit, useText,
  type ExtendEntry,
} from '../index';
import FilterSummary from '../kit/FilterSummary';
import useFilterState from '../kit/useFilterState';
import useVariants from '../kit/useVariants';
import Table, { type $TableSettings, type Context, type $ColumnExportSettings, type Table$BeforeExportEvent, type Table$ExportedEvent, type Table$RowPressEvent, type Table$SelectionChangeEvent } from '../v4/fe/macros/Table';
import TreeTable from '../v4/fe/macros/TreeTable';
import { autoTableType, overflowGroupsOf, pairedHierarchy, tableActionsOf, tableColumnsOf, tableSettingsOf, thresholdOf } from './tableManifest';

export { autoTableType, thresholdOf };
import type { FieldFormatOptions } from '../v4/fe/macros/Field';
import FilterBar, { type $FilterFieldSettings, type FilterFieldItem, type FilterFieldTemplateContext, type SelectionVariant } from '../v4/fe/macros/FilterBar';
import VariantManagement from '../v4/fe/macros/VariantManagement';
import MessageButton from '../v4/fe/macros/MessageButton';
import Share from '../v4/fe/macros/Share';
import DynamicPage from '../f/DynamicPage';
import type { OverflowToolbarLayoutData } from '../m/OverflowToolbar';
import DynamicPageTitle from '../f/DynamicPageTitle';
import DynamicPageHeader from '../f/DynamicPageHeader';
import Chart, { type $ChartActionGroupSettings, type $ChartActionSettings, type Chart$SelectionChangeEvent, type ChartQuery } from '../v4/fe/macros/Chart';
import KPITag from '../v4/fe/macros/KPITag';
import MessageProvider from '../kit/MessageProvider';
import useColumn from '../kit/useColumn';
import useMessages from '../kit/useMessages';

/**
 * The field options of the filter bar from `@UI.SelectionFields` (FE FilterHelper getConditionsOfSupportedOperators,
 * ListReportConverter getDefaultSemanticDates): a filter field key is the property path with "::" for "/".
 */
function filterFieldSettings(c: $ManifestFilterConfiguration | undefined): { options?: FilterOperatorOptionsOf; defaults?: FilterState } {
  const semanticDates = c?.useSemanticDateRange !== false;
  const byPath = new Map(Object.entries(c?.filterFields ?? {}).map(([key, f]) => [f.property ?? key.replace(/::/g, '/'), f.settings]));
  const configured = !semanticDates || [...byPath.values()].some((x) => x?.operatorConfiguration?.length || x?.disableIntegerGrouping);
  const options: FilterOperatorOptionsOf | undefined = configured
    ? (path) => ({ semanticDates, operatorConfiguration: byPath.get(path)?.operatorConfiguration, disableIntegerGrouping: byPath.get(path)?.disableIntegerGrouping })
    : undefined;
  const defaults: FilterState = {};
  if (semanticDates) {
    for (const [path, x] of byPath) {
      const d = x?.defaultValues?.[0];
      if (d) defaults[path] = [{ operator: d.operator as Operator, values: d.values ?? [] }];
    }
  }
  return { options, defaults: Object.keys(defaults).length ? defaults : undefined };
}

/** The operator options of the filter bar's fields by property path (read by the filter bar's condition inputs). */
type FilterOperatorOptionsOf = (path: string) => (FilterOperatorOptions & { disableIntegerGrouping?: boolean }) | undefined;


// ---------------------------------------------------------------------------------------------- settings (docs/26c)

/** sap.fe.core.InitialLoadMode; `true` / `false` are accepted as "Enabled" / "Disabled" (sap.fe.core.library InitialLoadType). */
export type InitialLoadMode = 'Auto' | 'Enabled' | 'Disabled';

/** sap.fe.core.converters.helpers.ConfigurableObject Position. */
export interface $PositionSettings {
  /** Key of the item the new one is placed next to. */
  anchor?: string;
  /** "End" (or no anchor): after the last item. */
  placement?: 'After' | 'Before' | 'End';
}

/**
 * A manifest action (FE `ManifestAction`) of the page header or of the table toolbar. FE names an extension handler in
 * `press`; here it is the handler itself (react-idiom).
 */
export interface $ManifestActionSettings {
  /** Button text. */
  text?: string;
  /** The button was pressed; table actions receive the selected rows. */
  press?(e: { selectedContexts: Context[] }): void;
  /** @defaultValue true */
  visible?: boolean;
  /** @defaultValue true */
  enabled?: boolean;
  /** Table actions: enabled only with selected rows. */
  requiresSelection?: boolean;
  /** Table actions: enabled with exactly one ("single") or at least one ("multi") selected row. */
  enableOnSelect?: 'multi' | 'single';
  /** Table actions: a menu button with these actions (keys such as "DataFieldForAction::Namespace.action"). */
  menu?: string[];
  position?: $PositionSettings;
}

/**
 * A custom chart toolbar action (`controlConfiguration › @UI.Chart › actions`, FE getChartActions → MdcChartTemplate):
 * passed to the Chart building block as sap.fe.macros.chart.Action, a `menu` as sap.fe.macros.chart.ActionGroup.
 */
export interface $ManifestChartActionSettings extends $ManifestActionSettings {
  /** Overflow priority in the chart toolbar (sap.m.OverflowToolbarPriority). */
  priority?: 'AlwaysOverflow' | 'Disappear' | 'High' | 'Low' | 'NeverOverflow';
  /** Overflow group of the action: the actions of a group move into "More" together; `overflowGroups` adds separators. */
  overflowGroup?: number;
  /** Group of the action (used when there is no `overflowGroup`). */
  group?: number;
  /** An AI operation (the AI icon on the button; a menu shows it when all of its actions are AI operations). */
  isAIOperation?: boolean;
  /**
   * With `menu`: the key of the action (of this chart's manifest actions) run by the menu button itself; the menu
   * becomes a split button (FE MdcChartTemplate getActionToolbarMenuAction: MenuButton buttonMode "Split").
   */
  defaultAction?: string;
  /**
   * Accepted as in FE, without effect in the chart toolbar: FE 1.154 emphasizes manifest primary actions only in the
   * page header (ListReportConverter getHeaderActions → applyManifestPrimaryActionEmphasis); MdcChartTemplate renders
   * chart actions as Transparent / default buttons.
   */
  isPrimaryAction?: boolean;
  /**
   * Accepted as in FE, without effect in the chart toolbar: FE 1.154 templates custom toolbar content (a fragment in
   * `template`) only in the table toolbar (ActionsTemplating getCustomToolbarContent); MdcChartTemplate renders such an
   * action as a button with its `text` and `press`. FE names a fragment, here it is a render function (react-idiom).
   */
  template?(): ReactNode;
}

/** A custom header action of the page (`content › header › actions`, FE getHeaderActions). */
export interface $ManifestHeaderActionSettings extends $ManifestActionSettings {
  /**
   * Overflow priority in the title's toolbar (sap.m.OverflowToolbarPriority): "AlwaysOverflow" puts the action into
   * its overflow, "NeverOverflow" never.
   */
  priority?: 'AlwaysOverflow' | 'Disappear' | 'High' | 'Low' | 'NeverOverflow';
  /** Overflow group: the actions of a group move into the overflow together; `overflowGroups` adds separators (FE addSeparators). */
  overflowGroup?: number;
  /** Group of the action (used when there is no `overflowGroup`). */
  group?: number;
  /**
   * The primary action of the page (FE applyManifestPrimaryActionEmphasis): emphasized, first and never
   * in the overflow, while the emphasis is active (hidden filter bar or live mode).
   */
  isPrimaryAction?: boolean;
  /** With `menu`: the key of the menu action run by the button itself (a split button, FE getMenuAction). */
  defaultAction?: string;
  /** An AI operation (FE: the AI icon on the button). */
  isAIOperation?: boolean;
  /** Content shown instead of a button (FE: a fragment name; react-idiom). */
  template?(): ReactNode;
}

/** `content › header › overflowGroups › <group>` (FE OverflowGroupManifestConfiguration). */
export interface $ManifestOverflowGroupSettings {
  /** A separator before the first action of the group. */
  showSeparator?: boolean;
}

/**
 * `content › header › customHeader` (FE ListReportConverter expanded / collapsedHeaderFragment): FE names fragments,
 * here they are render functions (react-idiom).
 */
export interface $ManifestCustomHeaderSettings {
  /** Content of the expanded header, above the filter bar. */
  expandedHeaderFragment?(): ReactNode;
  /** Content of the collapsed (snapped) title, before the filter summary. */
  collapsedHeaderFragment?(): ReactNode;
}

/**
 * A custom column (FE `CustomDefinedTableColumn`; FE names a fragment in `template`, here it renders the cell,
 * react-idiom), or, with the key of an annotation column (e.g. "DataField::Status") and without `template`, settings
 * that change that column (FE `CustomDefinedTableColumnForOverride`: width, importance, horizontalAlign, availability,
 * widthIncludingColumnHeader, disableExport, exportSettings, formatOptions, aiNotice, showDataFieldsLabel, settings).
 */
export interface $ManifestColumnSettings {
  /** Column header. */
  header?: string;
  /** Cell content. */
  template?(row: Row): ReactNode;
  /**
   * "Slot" (a column of the Table building block's `columns`, FE ColumnType.Slot) or none (a manifest custom column);
   * both render `template` (FE getColumnsFromManifest isSlotColumn / isCustomColumn).
   */
  type?: 'Default' | 'Slot';
  /** Field group columns (override): each field with its label (FE MdcTableTemplate HEADER_FORM_LABEL). */
  showDataFieldsLabel?: boolean;
  /**
   * Accepted as in FE, without effect in the manifest: FE 1.154 reads `settings.mergeCells` of an annotation column
   * (Columns.ts getColumnsFromManifest; the top-level key comes from the Table building block's column).
   */
  mergeCells?: boolean;
  /** Accepted as in FE, without effect in the manifest: FE 1.154 reads `settings.mergeComparisonProperties`. */
  mergeComparisonProperties?: string | string[];
  /** Export settings of the column (FE ColumnExportSettings, sap.fe.macros.table.ColumnExportSettings). */
  exportSettings?: $ColumnExportSettings;
  /**
   * Format options of an annotation column's fields (override; FE _getDefaultFormatOptionsForTable). Custom columns
   * accept them without effect, as in FE (their template renders the cells).
   */
  formatOptions?: FieldFormatOptions;
  /** An AI notice in the column header (FE getColumnHeaderAiNotice). */
  aiNotice?: {
    /** Text of the popover. */
    contentText?: string;
    /** Content of the popover (FE: a fragment name; here a render function, react-idiom). */
    contentFragmentName?(): ReactNode;
  };
  /** Settings of an annotation column (FE TableColumnSettings). */
  settings?: {
    /** Responsive tables: size of a micro chart column. @defaultValue "XS" */
    microChartSize?: string;
    /** Responsive tables: a micro chart column also shows its labels. @defaultValue false */
    showMicroChartLabel?: boolean;
    /** Responsive tables: a cell equal to the one above is left empty (sap.m.Column mergeDuplicates). */
    mergeCells?: boolean;
    /** Properties compared for `mergeCells` (default the column's value). */
    mergeComparisonProperties?: string | string[];
  };
  /** Properties the column shows: they are selected from the service (and exported). */
  properties?: string[];
  position?: $PositionSettings;
  /** Column width (CSS length). */
  width?: string;
  /** Importance for the pop-in of responsive tables. */
  importance?: 'High' | 'Low' | 'Medium' | 'None';
  horizontalAlign?: 'Begin' | 'Center' | 'End';
  /** The column is not exported. */
  disableExport?: boolean;
  /** "Adaptation": only offered in the personalization; "Hidden": left out. @defaultValue "Default" */
  availability?: 'Adaptation' | 'Default' | 'Hidden';
  /** Tooltip of the column header. */
  tooltip?: string;
  /** The header shows the mandatory marker. */
  required?: boolean;
  /** The automatic width includes the column header. */
  widthIncludingColumnHeader?: boolean;
}

/** `tableSettings › creationMode` (FE TableManifestSettingsConfiguration). */
export interface $ManifestCreationModeSettings {
  /**
   * The list report allows "NewPage" (draft: a new draft opens on the object page), "CreationDialog" and "External";
   * the other values fall back to "NewPage" as in FE. Services without draft: "NewPage" opens the object page in
   * create mode when the host gives `NavigationAdapter.toCreate`, else a dialog (kit-extension, D42).
   * @defaultValue "NewPage"
   */
  name?: 'AddViaValueHelp' | 'Async' | 'CreationDialog' | 'CreationRow' | 'Deferred' | 'External' | 'Inline' | 'InlineCreationRows' | 'NewPage' | 'Sync';
  /** "CreationDialog": the comma-separated properties the dialog asks. */
  creationFields?: string;
  /** Inline creation only: not used by the list report, which creates with NewPage / CreationDialog (FE _getCreationBehaviour). */
  createAtEnd?: boolean;
  /** Inline creation rows only: not used by the list report (FE _getCreationBehaviour). @defaultValue 1 */
  inlineCreationRowCount?: number;
  /** Inline creation rows only: not used by the list report (FE _getCreationBehaviour). @defaultValue false */
  inlineCreationRowsHiddenInEditMode?: boolean;
  /** Inline creation rows only: not used by the list report (FE _getCreationBehaviour). @defaultValue false */
  disableAddRowButtonForEmptyData?: boolean;
  /**
   * Accepted as in FE, without effect in the list report: FE 1.154 runs the custom validation only for the creation
   * row of a table (EditFlow createCustomValidationMessages on table.getCreationRow()), a creation mode the list report
   * does not offer (FE _getCreationBehaviour). FE names an extension function, here it is the function (react-idiom).
   */
  customValidationFunction?(data: Row): { messageTarget?: string; messageText: string }[] | Promise<{ messageTarget?: string; messageText: string }[]>;
}

/** `tableSettings › quickVariantSelection`: a segmented button (≤ 3) or a select (> 3) in the table toolbar. */
export interface $QuickVariantSelectionSettings {
  /** Annotation paths of UI.SelectionVariant (or UI.SelectionPresentationVariant) annotations. */
  paths: { annotationPath: string }[];
  /** Counts in the texts. */
  showCounts?: boolean;
  /** Hides the table title. @defaultValue false */
  hideTableTitle?: boolean;
}

/** `controlConfiguration › @UI.LineItem › tableSettings` (FE TableManifestSettingsConfiguration, docs/26c §4). */
export interface $ManifestTableSettings {
  /**
   * Not set: "AnalyticalTable" when Aggregation.ApplySupported allows filter, identity, orderby, skip, top, groupby,
   * aggregate and concat, "TreeTable" with a qualified Aggregation / Hierarchy RecursiveHierarchy pair, else
   * "ResponsiveTable" (FE getTableType).
   */
  type?: 'AnalyticalTable' | 'GridTable' | 'ResponsiveTable' | 'TreeTable';
  /** @defaultValue "Auto" */
  selectionMode?: 'Auto' | 'ForceMulti' | 'ForceSingle' | 'Multi' | 'None' | 'Single';
  /** Tree tables: leaves cannot be selected. @defaultValue false */
  disableLeafSelection?: boolean;
  creationMode?: $ManifestCreationModeSettings;
  /** @defaultValue true */
  enableExport?: boolean;
  exportFileName?: string;
  exportSheetName?: string;
  exportRequestSize?: number;
  disableCopyToClipboard?: boolean;
  /** Default: false on the list report (FE: true only on phones). */
  enableFullScreen?: boolean;
  /** true / false, or the panels: Sort and Column by default, Group for responsive tables, Group and Aggregate for analytical tables. */
  personalization?: boolean | { sort?: boolean; column?: boolean; filter?: boolean; group?: boolean; aggregate?: boolean };
  quickVariantSelection?: $QuickVariantSelectionSettings;
  /** Table title; default UI.HeaderInfo/TypeNamePlural. */
  header?: string;
  /** @defaultValue true */
  headerVisible?: boolean;
  /** Not read by the list report: its grid tables are "Auto" (FE _getTableMode). */
  rowCountMode?: 'Auto' | 'Fixed' | 'Interactive';
  /** Not read by the list report: its grid tables show at least 3 rows (FE _getTableMode). */
  rowCount?: number;
  /** Grid tables: rows read ahead while scrolling (added to the visible rows). */
  scrollThreshold?: number;
  /** Ctrl+V on the table creates rows from the pasted lines (tables that create inline). */
  enablePaste?: boolean;
  /** Pasted values also fill computed properties. */
  enablePastingOfComputedProperties?: boolean;
  /** "Edit" of the selected rows in one dialog; an object limits the fields (comma-separated) and sets the grouping. @defaultValue false */
  enableMassEdit?: boolean | {
    visibleFields?: string;
    ignoredFields?: string;
    /** @defaultValue "Isolated" */
    operationGroupingMode?: 'ChangeSet' | 'Isolated';
    /** Further content of the dialog (FE: a fragment name; react-idiom). */
    customFragment?(): ReactNode;
  };
  /** Analytical tables: how the leaves are read. */
  analyticalConfiguration?: {
    /** The leaves are aggregated by the shown properties. @defaultValue false */
    aggregationOnLeafLevel?: boolean;
  };
  /** Further properties read with the rows. */
  additionalProperties?: string[];
  /** Responsive tables: the "select all" check box. */
  selectAll?: boolean;
  /** @defaultValue 200 */
  selectionLimit?: number;
  frozenColumnCount?: number;
  /** @defaultValue false */
  disableColumnFreeze?: boolean;
  /** @defaultValue false */
  widthIncludingColumnHeader?: boolean;
  /** @defaultValue false */
  condensedTableLayout?: boolean;
  /** @defaultValue "Block" */
  popinLayout?: 'Block' | 'GridLarge' | 'GridSmall';
  /** Rows per request: UI.PresentationVariant/MaxItems, else 200 (TreeTable), 100 (GridTable, AnalyticalTable), 30 (FE getThreshold). */
  threshold?: number;
  /** Default: Capabilities.SearchRestrictions/Searchable; analytical tables: ApplySupported with "search". */
  isSearchable?: boolean;
  /** What an empty table says, e.g. what to do next (smart-kit addition). */
  noDataText?: string;
  readOnly?: boolean;
  /** Comma-separated properties whose columns are left out. */
  ignoredFields?: string;
  /** Tree tables: qualifier of Aggregation.RecursiveHierarchy (default: the type's first hierarchy pair). */
  hierarchyQualifier?: string;
  /** A row was pressed (FE names an extension function; react-idiom). Default: navigation to the object page. */
  rowPress?(e: Table$RowPressEvent): void;
  /** The selection changed (FE names an extension function; react-idiom). */
  selectionChange?(e: Table$SelectionChangeEvent): void;
}

/** A custom table toolbar action (`controlConfiguration › @UI.LineItem › actions`). */
export interface $ManifestTableActionSettings extends $ManifestActionSettings {
  /** Overflow priority in the table toolbar (sap.m.OverflowToolbarPriority). */
  priority?: 'AlwaysOverflow' | 'Disappear' | 'High' | 'Low' | 'NeverOverflow';
  /** Overflow group: the actions of a group move into "More" together; `overflowGroups` adds separators. */
  overflowGroup?: number;
  /** Group of the action (used when there is no `overflowGroup`). */
  group?: number;
  /** An AI operation (the AI icon on the button). */
  isAIOperation?: boolean;
  /**
   * With `menu`: the key of the action (a manifest or annotation action of this table) run by the menu button itself;
   * the menu becomes a split button (FE ActionsTemplating getMenuButton: MenuButton buttonMode "Split").
   */
  defaultAction?: string;
  /**
   * Accepted as in FE, without effect in the table toolbar: FE 1.154 emphasizes manifest primary actions only in the
   * page header (ListReportConverter getHeaderActions → applyManifestPrimaryActionEmphasis); the table toolbar keeps
   * its Transparent buttons (ActionsTemplating; ActionHelper.ensurePrimaryActionNeverOverflows reads `emphasized`).
   */
  isPrimaryAction?: boolean;
  /**
   * Custom content placed in the table toolbar instead of a button (FE ActionsTemplating getCustomToolbarContent; FE
   * names a fragment, here it is a render function, react-idiom). `text` names it in the overflow; `position`,
   * `priority` and `overflowGroup` apply; `press`, `enabled` and `requiresSelection` are not used.
   */
  template?(): ReactNode;
}

/** `controlConfiguration › @UI.LineItem` (FE TableManifestConfiguration). */
export interface $ManifestTableConfiguration {
  tableSettings?: $ManifestTableSettings;
  /** Custom toolbar actions and menus, by key. */
  actions?: Record<string, $ManifestTableActionSettings>;
  /** Separators of the toolbar actions' overflow groups, by group number. */
  overflowGroups?: Record<string, $ManifestOverflowGroupSettings>;
  /** Custom columns, by key. */
  columns?: Record<string, $ManifestColumnSettings>;
}

/** A filter field of `controlConfiguration › @UI.SelectionFields › filterFields` (FE FilterFieldManifestConfiguration). */
export interface $ManifestFilterFieldSettings {
  label?: string;
  /** The property the field filters; default the key. */
  property?: string;
  /** Editor of a custom filter field (FE: a fragment name; react-idiom). */
  template?(ctx: FilterFieldTemplateContext): ReactNode;
  /**
   * "Slot" (a filter field of the FilterBar building block's `filterFields`, FE filterFieldType.Slot) or "Default":
   * both render `template` as a custom filter field (FE FilterBar converter getManifestFilterFields: `template` or
   * Slot makes a custom filter).
   */
  type?: 'Default' | 'Slot';
  /** @defaultValue "Default" */
  availability?: 'Adaptation' | 'Default' | 'Hidden';
  required?: boolean;
  position?: $PositionSettings;
  /** Settings of the field (FE FilterSettings). */
  settings?: {
    /**
     * Semantic date operators offered or left out (FE SemanticDateOperators.getFilterOperations): entries with `path`
     * "key" or "category", comma-separated `equals` / `contains` values and `exclude`. Effective on date fields
     * restricted to SingleRange / SingleValue (Capabilities.FilterExpressionRestrictions), as in FE
     * (CommonHelper.getOperatorsForProperty); a "key" exclusion of "Empty" also removes Empty.
     */
    operatorConfiguration?: OperatorConfiguration[];
    /**
     * Initial semantic date condition of the field, e.g. `[{ operator: "LASTYEAR" }]` (FE getDefaultSemanticDates: the
     * first entry; it wins over the selection variant; only with `useSemanticDateRange`).
     */
    defaultValues?: { operator: string; values?: unknown[] }[];
    /**
     * Accepted as in FE, without effect: FE's FilterBar converter sets it itself on custom fields (with `template`)
     * and reads it only in the property keys mode (FilterBarDelegate).
     */
    isCustomFilter?: boolean;
    /** Integer values of the field's conditions are shown without grouping separators (FE FilterFieldTemplate). */
    disableIntegerGrouping?: boolean;
  };
}

/** `controlConfiguration › @UI.SelectionFields` (FE FilterManifestConfiguration). */
export interface $ManifestFilterConfiguration {
  filterFields?: Record<string, $ManifestFilterFieldSettings>;
  /**
   * false: date fields offer no semantic date operators (today, last year …) but the plain date and range operators, and
   * `defaultValues` are not applied (FE CommonHelper.getOperatorsForProperty, ListReportConverter).
   * @defaultValue true
   */
  useSemanticDateRange?: boolean;
  /** @defaultValue false */
  showClearButton?: boolean;
  /** Navigation properties offered in "Adapt Filters". */
  navigationPropertiesForPersonalization?: string[];
}

/** A KPI tag of `keyPerformanceIndicators` (FE AnalyticalKPIConfiguration / CustomKPIConfiguration). */
export interface $KPIConfiguration {
  /** Qualifier of the UI.KPI annotation. */
  qualifier?: string;
  /** Entity set of the KPI; default the page's. */
  entitySet?: string;
  /** Context path of the KPI ("/Set"); wins over `entitySet`. */
  contextPath?: string;
  /** A custom KPI (FE: a fragment name; react-idiom). */
  template?(): ReactNode;
}

/** `views › paths[]` (FE SingleViewPathConfiguration; a custom view with a React `template`). */
export interface $ViewPathSettings {
  key?: string;
  /** UI.SelectionPresentationVariant, UI.PresentationVariant or UI.LineItem path ("com.sap.vocabularies.UI.v1.SelectionPresentationVariant#Open"). */
  annotationPath?: string;
  /** Another entity set: a table per entity set (multiple content). */
  entitySet?: string;
  contextPath?: string;
  /** Tab text of a custom view. */
  label?: string;
  /** Content of a custom view (FE: a fragment name; react-idiom). */
  template?(): ReactNode;
  /**
   * The view's table keeps the personalization of the table of its annotation (FE: the table id is not the view key);
   * otherwise each view has its own. @defaultValue false
   */
  keepPreviousPersonalization?: boolean;
  /** Combined view (FE CombinedViewPathConfiguration, the only path): the chart, e.g. `[{ annotationPath: "com.sap.vocabularies.UI.v1.Chart" }]`. */
  primary?: { annotationPath: string }[];
  /** Combined view: the table, e.g. `[{ annotationPath: "com.sap.vocabularies.UI.v1.LineItem" }]`. */
  secondary?: { annotationPath: string }[];
  /**
   * Combined view: what is shown at first: "both" (chart and table), "primary" (the chart) or "secondary" (the table);
   * a switch changes it (FE ListReportController _getDefaultPath). @defaultValue "both"
   */
  defaultPath?: 'both' | 'primary' | 'secondary';
}

/** `controlConfiguration › @UI.Chart` (FE ChartManifestConfiguration). */
export interface $ManifestChartConfiguration {
  chartSettings?: {
    /**
     * true: all panels; false: none; or the panels. Default (FE getP13nMode): "Sort", "Type" and "Item"; with
     * `variantManagement` "Control" all.
     */
    personalization?: boolean | 'true' | 'false' | { sort?: boolean; type?: boolean; item?: boolean; filter?: boolean };
    /** Chart title; default UI.Chart Title. */
    header?: string;
    /** @defaultValue true */
    headerVisible?: boolean;
    /** @defaultValue "Multiple" */
    selectionMode?: 'Multiple' | 'None' | 'Single';
  };
  /** Custom chart toolbar actions by key. */
  actions?: Record<string, $ManifestChartActionSettings>;
  /** Separators between the overflow groups of the chart actions, by group number. */
  overflowGroups?: Record<string, $ManifestOverflowGroupSettings>;
}

/**
 * The context of an inbound navigation (`$ListReportSettings.navigationParameter`; FE: the `NavigationParameter` of
 * sap.fe.core.controllerextensions.ViewState `applyViewState`).
 */
export interface $NavigationParameterSettings {
  /**
   * The filter conditions, as the JSON object of a sap.fe.navigation.SelectionVariant (`SelectOptions`, `Parameters`).
   * They replace the conditions of the filter bar (FE FilterBar `setSelectionVariant`: the conditions are cleared
   * first); select options of properties the entity type does not have are ignored. Without it the conditions stay.
   */
  selectionVariant?: SelectionVariant;
  /** Key of the view to select (`views.paths[].key`; FE sap.fe.templates.ListReport.ExtensionAPI `setSelectedTab`). */
  selectedTab?: string;
  /**
   * Tells two navigations with the same content apart, e.g. the router's key of the history entry (React Router
   * `location.key`): with a new id the same conditions are applied again, with the same id (back navigation,
   * re-rendering) they are not. Without it only a different content is a new navigation.
   */
  navigationId?: string;
}

/** Settings of the list report: the FE manifest settings (docs/26c §3–§7) plus the registered smart-kit extensions. */
export interface $ListReportSettings {
  /** Entity set of the list, e.g. "Orders" (or `contextPath`). */
  entitySet?: string;
  /** Context path of the list, e.g. "/Orders" (a parameterized set: "/P/Set"); wins over `entitySet`. */
  contextPath?: string;
  /** Row navigation per entity set: `detail.route` makes rows navigate to the object page (NavigationAdapter.toObject). */
  navigation?: Record<string, { detail?: { route?: string } }>;
  /**
   * Settings of the controls by annotation path (table, filter bar). With views of several entity sets (`views.paths[]`
   * with `entitySet` / `contextPath`), the table of an entity set reads the key with its absolute path first,
   * `"/<EntitySet>/@com.sap.vocabularies.UI.v1.LineItem"`, and only when there is none (or it is empty) the relative
   * key `"@com.sap.vocabularies.UI.v1.LineItem"` — the whole configuration (`tableSettings`, `columns`, `actions`,
   * `overflowGroups`) is taken from one key, they are not merged (FE ConverterContext getManifestControlConfiguration).
   */
  controlConfiguration?: {
    '@com.sap.vocabularies.UI.v1.LineItem'?: $ManifestTableConfiguration;
    '@com.sap.vocabularies.UI.v1.SelectionFields'?: $ManifestFilterConfiguration;
    /** The chart's settings; a qualified chart: "@com.sap.vocabularies.UI.v1.Chart#Q". */
    '@com.sap.vocabularies.UI.v1.Chart'?: $ManifestChartConfiguration;
  } & {
    /** The table of another entity set's view (multiple views): "/<EntitySet>/@com.sap.vocabularies.UI.v1.LineItem". */
    [absolutePath: `/${string}/@com.sap.vocabularies.UI.v1.LineItem`]: $ManifestTableConfiguration | undefined;
  } & Record<string, object>;
  content?: {
    header?: {
      actions?: Record<string, $ManifestHeaderActionSettings>;
      /** Separators of the header actions' overflow groups, by group number. */
      overflowGroups?: Record<string, $ManifestOverflowGroupSettings>;
      customHeader?: $ManifestCustomHeaderSettings;
    };
  };
  /**
   * "Page": one variant management in the title for the filter bar and the table; "Control": the filter bar, the table
   * and the chart each have their own (the title shows the page title); "None": no variants. @defaultValue "Page"
   */
  variantManagement?: 'Control' | 'None' | 'Page';
  /**
   * Annotation path of the UI.SelectionPresentationVariant the list starts from (FE getCompliantVisualizationAnnotation):
   * its presentation is the table's, its selection variant the filter bar's defaults.
   */
  defaultTemplateAnnotationPath?: string;
  /** Overflow priority of the share button in the title's toolbar. @defaultValue "High" */
  shareOverflowPriority?: 'AlwaysOverflow' | 'Disappear' | 'High' | 'Low' | 'NeverOverflow';
  /**
   * "Enabled": load on start; "Disabled": only after "Go"; "Auto": load when the start variant has filter values (FE:
   * the standard variant applies automatically when filter values are set). @defaultValue "Auto"
   */
  initialLoad?: InitialLoadMode | boolean;
  /** Every filter change applies at once (no "Go"). @defaultValue false */
  liveMode?: boolean;
  /** Views: a tab per path (an IconTabBar), `showCounts` adds the number of items (default: with several entity sets). */
  views?: { paths: $ViewPathSettings[]; showCounts?: boolean };
  /** The view tabs stay at the top while the table scrolls. @defaultValue true */
  stickyMultiTabHeader?: boolean;
  /** KPI tags in the title by name (docs/29 §5). */
  keyPerformanceIndicators?: Record<string, $KPIConfiguration>;
  /** No filter bar (and no filter conditions). @defaultValue false */
  hideFilterBar?: boolean;
  /** The filter bar is not shown, its conditions apply. @defaultValue false */
  useHiddenFilterBar?: boolean;

  // smart-kit extensions (tools/ui5-alignment/deviations.lr5.json)
  /** Name of the service in `SmartKitProvider` `services`; default: the provider's `defaultService`. */
  service?: string;
  /** Key for variants and state restoration; defaults to the entity set. */
  pageKey?: string;
  /** Page title (standard variant text, e-mail subject); default UI.HeaderInfo/TypeNamePlural. */
  title?: string;
  /**
   * Loaded rows of the table that is shown: the main table, with `views` the table of the selected view — also a view
   * of another entity set (e.g. paging buttons in a flexible column layout).
   */
  onRowsChange?(rows: Row[]): void;
  /**
   * The context of an inbound navigation: another page opens the list with filter conditions and, optionally, a view.
   * FE receives it as the navigation parameter of a cross-application navigation (sap.fe.core ViewState
   * `applyViewState(viewState, navParameter)`, navigation type "xAppState"; sap.fe.macros.FilterBar
   * `applyNavigationParameters` / `_applySelectionVariant`); here the host passes it (kit-extension). Each navigation
   * is applied once, when the page is shown with it for the first time: the standard view is selected, the filter
   * conditions are replaced by the selection variant's (not merged, also the default conditions go; the search text is
   * cleared), the list is read at once whatever `initialLoad` says, and `selectedTab` is selected. The selection
   * variant has to bring the mandatory filter fields: with one of them empty nothing is read and the field shows its
   * error, as in FE. Without a filter bar (`hideFilterBar`) the conditions have no effect. The navigation wins over the restored page state
   * and over the user's default view. Rendering again with the same navigation — the same content and
   * `navigationId`, also after the page was left and opened again — changes nothing, so what the user changed since
   * stays; a different content or `navigationId` is a new navigation.
   */
  navigationParameter?: $NavigationParameterSettings;
  /** Change this value to reload the tables, tab counts and chart. The first value does not reload. */
  refreshToken?: number | string;
  /** Before an export is written; return false to cancel (FE: controller extension onBeforeExport). */
  onBeforeExport?(e: Table$BeforeExportEvent): boolean | void | Promise<boolean | void>;
  /** After an export was written. */
  onExported?(e: Table$ExportedEvent): void;
  /** Whether views may be saved (default: the service's `VariantStore.canSave`, else true). */
  canSaveVariants?: boolean;
  /** Extra CSS class on the root element. */
  className?: string;
}

// ---------------------------------------------------------------------------------------------- helpers

const LINE_ITEM = '@com.sap.vocabularies.UI.v1.LineItem';
const SELECTION_FIELDS = '@com.sap.vocabularies.UI.v1.SelectionFields';
const CHART = '@com.sap.vocabularies.UI.v1.Chart';

/** The entity set of `contextPath` / `entitySet`. */
export function entitySetOf(p: Pick<$ListReportSettings, 'entitySet' | 'contextPath'>): string {
  const set = p.contextPath ? p.contextPath.replace(/^\//, '') : p.entitySet;
  if (!set) throw new Error('ListReport: entitySet or contextPath is required');
  return set;
}

/** The entity set of a view path (`contextPath` wins over `entitySet`); default the page's. */
const viewEntitySet = (cfg: Pick<$ViewPathSettings, 'entitySet' | 'contextPath'>, entitySet: string) => (cfg.contextPath ? cfg.contextPath.replace(/^\//, '') : cfg.entitySet ?? entitySet);

/** Whether the views show several entity sets (FE ManifestWrapper hasMultipleEntitySets; custom views do not count). */
export function hasMultipleEntitySets(p: Pick<$ListReportSettings, 'entitySet' | 'contextPath' | 'views'>): boolean {
  const entitySet = entitySetOf(p);
  return Boolean(p.views?.paths.some((x) => !x.template && viewEntitySet(x, entitySet) !== entitySet));
}

/**
 * The table configuration of an entity set's table (FE ConverterContext getManifestControlConfiguration): with several
 * entity sets the key with the absolute path, "/<EntitySet>/@UI.LineItem", when it has content, else the relative key
 * "@UI.LineItem" (for the tables of every entity set); the configurations are not merged.
 */
export function tableConfigurationOf(controlConfiguration: $ListReportSettings['controlConfiguration'], entitySet: string, multipleEntitySets: boolean): $ManifestTableConfiguration {
  const relative = controlConfiguration?.[LINE_ITEM] ?? {};
  if (!multipleEntitySets) return relative;
  const absolute = controlConfiguration?.[`/${entitySet}/${LINE_ITEM}`];
  return absolute && Object.keys(absolute).length ? absolute : relative;
}

/**
 * Identifies an inbound navigation: its id and content. The list report keeps the one it applied in its page state, so
 * the same navigation is applied once (also when the page is left and shown again).
 */
export function navigationKey(n: $NavigationParameterSettings | undefined): string | undefined {
  return n ? JSON.stringify([n.navigationId ?? null, n.selectionVariant ?? null, n.selectedTab ?? null]) : undefined;
}

/**
 * Whether the page runs on a desktop (SAPUI5 `Device.system.desktop`, which is also true for touch devices with a
 * mouse): a device with a fine pointer; without media queries (server, tests) a desktop.
 */
export const isDesktopSystem = () => typeof window === 'undefined' || window.matchMedia?.('(pointer: fine)').matches !== false;

/** initialLoad with booleans as FE reads them (InitialLoadType). */
export const initialLoadOf = (v: InitialLoadMode | boolean | undefined): InitialLoadMode => (v === true ? 'Enabled' : v === false ? 'Disabled' : v ?? 'Auto');

/**
 * Whether the list loads on start with the standard variant (FE ListReportController `_shouldAutoTriggerSearch`,
 * FilterBar `isSearchTriggeredByInitialLoad`; the standard variant's executeOnSelect is true for "Enabled" and "Auto"):
 * "Enabled" always, "Disabled" never, "Auto" with page variant management and a filter value ($-keys such as the
 * editing status do not count).
 */
export function loadsOnStart(mode: InitialLoadMode, variantManagement: 'Page' | 'None' | 'Control', filters: FilterState): boolean {
  if (mode === 'Enabled') return true;
  if (mode === 'Disabled' || variantManagement === 'None') return false;
  return Object.entries(filters).some(([k, conds]) => !k.startsWith('$') && conds.length > 0);
}

/**
 * Filters for a table: conditions of other entity sets are dropped; draft lists always get the editing status
 * (FE DraftEditState: "All" when none is chosen); a view adds its selection variant as hidden filters (FE multiple
 * views: the view's SV is the table's `filters.hiddenFilters`).
 */
export function tableFilters(filters: FilterState, applies: (path: string) => boolean, draft: boolean, conditions: InitialCondition[] = []): { filters: FilterState; ignored: string[] } {
  const out: FilterState = {};
  const ignored: string[] = [];
  for (const [path, conds] of Object.entries(filters)) {
    if (path === EDIT_STATE) continue;
    if (applies(path)) out[path] = conds;
    else if (conds.length) ignored.push(path);
  }
  const hidden: FilterState = {};
  for (const c of conditions) (hidden[c.path] ??= []).push({ operator: c.operator as Operator, values: c.values, exclude: c.exclude || undefined });
  const withView = withHiddenFilters(out, hidden);
  if (draft) withView[EDIT_STATE] = [{ operator: 'EQ', values: [editStateOf(filters)] }];
  return { filters: withView, ignored };
}

/**
 * Filter bar fields a set of views takes away (FE FilterBar.ts getExcludedFilterProperties): the properties of the
 * views' selection variants that are not selection fields.
 */
export function viewExcludedPaths(views: { conditions: InitialCondition[] }[], selectionFields: string[]): Set<string> {
  return new Set(views.flatMap((v) => v.conditions.map((c) => c.path)).filter((path) => !selectionFields.includes(path)));
}

/**
 * Rows per request of a grid, analytical or tree table: the threshold (the OData list binding's prefetch) plus the
 * row count sap.ui.table's "Auto" row mode estimates before the table is rendered — the screen height divided by the
 * condensed row height, 25 px (sap.ui.table.rowmodes.Auto getMinRequestLength, TableUtils.DefaultRowHeight). FE's first
 * request of a grid list report is therefore `$top` = threshold + ⌈window height / 25⌉ (e.g. 100 + 44 at 1100 px).
 */
export function gridRequestSize(threshold: number, height = typeof window === 'undefined' ? 0 : window.innerHeight): number {
  return threshold + Math.ceil(height / 25);
}

/** Creation modes of a list report (FE _getCreationBehaviour: others fall back to NewPage). */
export function listCreationMode(name: $ManifestCreationModeSettings['name']): 'NewPage' | 'CreationDialog' | 'External' | 'AddViaValueHelp' {
  return name === 'CreationDialog' || name === 'External' || name === 'AddViaValueHelp' ? name : 'NewPage';
}

/** One tab of `views` (FE MultipleModeControl). */
interface ViewTab {
  key: string;
  entitySet: string;
  title: string;
  /** Selection variant of the view (hidden filters). */
  conditions: InitialCondition[];
  /** Table metaPath (SPV or PV); undefined: the default LineItem. */
  metaPath?: string;
  /** The chart the view shows instead of a table, and its metaPath. */
  chart?: ChartModel;
  chartMetaPath?: string;
  /** A custom view. */
  template?: () => ReactNode;
  /** keepPreviousPersonalization: the table's settings are those of its annotation, not of the view. */
  keep?: boolean;
}

/** The tabs of `views.paths` (FE ListReportConverter getViewsFromManifest). */
export function viewTabs(model: MetaModel, entitySet: string, paths: $ViewPathSettings[], defaultMetaPath?: string): ViewTab[] {
  return paths.flatMap((cfg, i): ViewTab[] => {
    if (cfg.template) return [{ key: cfg.key ?? `custom${i}`, entitySet, title: cfg.label ?? '', conditions: [], template: cfg.template }];
    const set = viewEntitySet(cfg, entitySet);
    const typeName = model.entitySets[set]?.typeName;
    const ui = typeName ? model.ui[typeName] : undefined;
    if (!ui) return [];
    const path = cfg.annotationPath ?? 'com.sap.vocabularies.UI.v1.LineItem';
    const { term, qualifier } = parseAnnotationPath(path.startsWith('@') ? path : `@${path}`);
    const key = cfg.key ?? path;
    const plural = ui.headerInfo.typeNamePlural;
    const keep = cfg.keepPreviousPersonalization || undefined;
    // FE getCompliantVisualizationAnnotation: defaultTemplateAnnotationPath (main entity set), the default PV, the LineItem
    const defaultView = (title: string): ViewTab => (set === entitySet && defaultMetaPath
      ? { key, entitySet: set, title, conditions: [], metaPath: defaultMetaPath, keep }
      : ui.defaultChart !== undefined
        ? { key, entitySet: set, title, conditions: [], chart: ui.charts[ui.defaultChart], chartMetaPath: '@com.sap.vocabularies.UI.v1.PresentationVariant' }
        : { key, entitySet: set, title, conditions: [], keep });
    if (term === 'SelectionPresentationVariant' && qualifier) {
      const v = ui.views.find((x) => x.id === qualifier);
      if (!v) return [];
      const chartQualifier = v.chart ? Object.keys(ui.charts).find((k) => ui.charts[k] === v.chart) : undefined;
      return [v.visualization === 'chart' && v.chart
        ? { key, entitySet: set, title: v.text, conditions: v.conditions, chart: v.chart, chartMetaPath: `@com.sap.vocabularies.UI.v1.Chart${chartQualifier ? `#${chartQualifier}` : ''}` }
        : { key, entitySet: set, title: v.text, conditions: v.conditions, metaPath: `@com.sap.vocabularies.UI.v1.SelectionPresentationVariant#${qualifier}`, keep }];
    }
    if (term === 'SelectionVariant') {
      // FE getViews: a SelectionVariant view shows the default visualization with the SV as hidden filters; its tab
      // text is the SV's Text (getViewTitle)
      const sv = ui.selectionVariants[qualifier];
      if (!sv) return [];
      return [{ ...defaultView(ui.selectionVariantTexts?.[qualifier] ?? ''), conditions: sv }];
    }
    if (term === 'PresentationVariant' && qualifier) {
      const pv = ui.presentationVariants[qualifier];
      if (!pv) return [];
      const title = pv.text ?? plural;
      if (pv.lineItemQualifier === undefined && pv.chartQualifier !== undefined && ui.charts[pv.chartQualifier]) {
        return [{ key, entitySet: set, title, conditions: [], chart: ui.charts[pv.chartQualifier], chartMetaPath: `@com.sap.vocabularies.UI.v1.PresentationVariant#${qualifier}` }];
      }
      return [{ key, entitySet: set, title, conditions: [], metaPath: `@com.sap.vocabularies.UI.v1.PresentationVariant#${qualifier}`, keep }];
    }
    return [defaultView(ui.presentationVariants['']?.text ?? plural)];
  });
}

/** One entry of `quickVariantSelection` (FE QuickFilter): a selection variant applied as hidden filters of the table. */
interface QuickVariant { key: string; text: string; conditions: InitialCondition[]; view?: ViewModel }

function quickVariants(ui: EntityUi, cfg: $QuickVariantSelectionSettings | undefined): QuickVariant[] {
  return (cfg?.paths ?? []).flatMap(({ annotationPath }) => {
    const { term, qualifier } = parseAnnotationPath(annotationPath.startsWith('@') ? annotationPath : `@${annotationPath}`);
    if (term === 'SelectionPresentationVariant') {
      const v = ui.views.find((x) => x.id === qualifier);
      return v ? [{ key: annotationPath, text: v.text, conditions: v.conditions, view: v }] : [];
    }
    if (term === 'SelectionVariant') {
      const sv = ui.selectionVariants[qualifier];
      return sv ? [{ key: annotationPath, text: ui.selectionVariantTexts?.[qualifier] ?? qualifier, conditions: sv }] : [];
    }
    return [];
  });
}

/**
 * The UI.SelectionPresentationVariant of `defaultTemplateAnnotationPath` (FE getSelectionPresentationVariant: only an SPV
 * counts; FE requires its PresentationVariant).
 */
export function defaultTemplateView(ui: EntityUi, path: string | undefined): ViewModel | undefined {
  if (!path) return undefined;
  const { term, qualifier } = parseAnnotationPath(path.startsWith('@') ? path : `@${path}`);
  return term === 'SelectionPresentationVariant' ? ui.views.find((x) => x.id === qualifier) : undefined;
}

/** Filter conditions of a selection variant's ranges. */
export function conditionsToFilters(conditions: InitialCondition[]): FilterState {
  const out: FilterState = {};
  for (const c of conditions) (out[c.path] ??= []).push({ operator: c.operator as Operator, values: c.values, exclude: c.exclude || undefined });
  return out;
}

/** What a combined view shows (FE TemplateContentView): chart and table, the chart, the table. */
export type CombinedContent = 'Hybrid' | 'Chart' | 'Table';

/** The content a combined view starts with (FE ListReportController _getDefaultPath; not on desktops: the chart). */
export function combinedDefault(defaultPath: $ViewPathSettings['defaultPath'], desktop = true): CombinedContent {
  const c: CombinedContent = defaultPath === 'primary' ? 'Chart' : defaultPath === 'secondary' ? 'Table' : 'Hybrid';
  return c === 'Hybrid' && !desktop ? 'Chart' : c;
}

/** Chart personalization of `chartSettings.personalization` (FE Chart converter getP13nMode). */
export function chartPersonalization(v: NonNullable<$ManifestChartConfiguration['chartSettings']>['personalization'], variantManagement: string): string | false {
  if ((v !== undefined && !v) || v === 'false') return false;
  if (v && typeof v === 'object') return [v.type && 'Type', v.item && 'Item', v.sort && 'Sort', v.filter && 'Filter'].filter(Boolean).join(',');
  return variantManagement === 'Control' || v ? 'Sort,Type,Item,Filter' : 'Sort,Type,Item';
}

const withAt = (path: string) => (path.startsWith('@') ? path : `@${path}`);

/** The UI.Chart of a Chart, PresentationVariant or SelectionPresentationVariant path. */
function chartOf(ui: EntityUi, metaPath: string): ChartModel | undefined {
  const { term, qualifier } = parseAnnotationPath(metaPath);
  if (term === 'Chart') return ui.charts[qualifier];
  if (term === 'PresentationVariant') { const q = ui.presentationVariants[qualifier]?.chartQualifier; return q === undefined ? undefined : ui.charts[q]; }
  if (term === 'SelectionPresentationVariant') return ui.views.find((x) => x.id === qualifier)?.chart;
  return undefined;
}

/** The selected data points after a chart `selectionChange`. */
export function nextPoints(points: Record<string, unknown>[], e: Chart$SelectionChangeEvent): Record<string, unknown>[] {
  const key = (d: Record<string, unknown>) => JSON.stringify(d);
  const changed = new Set(e.data.map((x) => key(x.data)));
  const rest = points.filter((d) => !changed.has(key(d)));
  return e.selected ? [...rest, ...e.data.map((x) => x.data)] : rest;
}

/**
 * Table conditions of the selected data points (FE ChartUtils setChartFilters): the dimension values of the points, one
 * EQ condition per value and dimension.
 */
export function pointConditions(points: Record<string, unknown>[], isDimension: (path: string) => boolean): InitialCondition[] {
  const out: InitialCondition[] = [];
  const seen = new Set<string>();
  for (const d of points) {
    for (const [path, value] of Object.entries(d)) {
      const k = JSON.stringify([path, value]);
      if (!isDimension(path) || seen.has(k)) continue;
      seen.add(k);
      out.push({ path, operator: 'EQ', values: [value], exclude: false });
    }
  }
  return out;
}

/** A child of the title's OverflowToolbar with its layout data (the toolbar reads `layoutData` from its children). */
function ToolbarSlot(p: { layoutData?: OverflowToolbarLayoutData; children?: ReactNode }) {
  return <>{p.children}</>;
}

/** Orders keyed entries by `position` (FE ConfigurableObject insertCustomElements, relative to each other). */
function positioned<T extends { position?: { anchor?: string; placement?: string } }>(entries: Record<string, T>): [string, T][] {
  const out: [string, T][] = [];
  const pending = Object.entries(entries);
  for (const e of pending.filter(([, v]) => !v.position?.anchor || !(v.position.anchor in entries))) out.push(e);
  for (const e of pending.filter(([, v]) => v.position?.anchor && v.position.anchor in entries)) {
    const at = out.findIndex(([k]) => k === e[1].position!.anchor);
    if (at < 0) out.push(e);
    else out.splice(e[1].position!.placement === 'Before' ? at : at + 1, 0, e);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- component

/**
 * An initial focus (FE onPageReady), not the user's: marked with data-sk-auto-focus until it is lost, so that it draws
 * no focus ring before keyboard input (styles.css; util/inputModality focusInitially, which templates do not import).
 */
function focusInitially(el: HTMLElement, options?: FocusOptions): void {
  el.dataset.skAutoFocus = '';
  el.addEventListener('blur', () => { delete el.dataset.skAutoFocus; }, { once: true });
  el.focus(options);
}

export function ListReport(props: $ListReportSettings) {
  return (
    <MessageProvider>
      <ListReportInner {...props} />
    </MessageProvider>
  );
}

function ListReportInner(p: $ListReportSettings) {
  const entitySet = entitySetOf(p);
  const liveMode = p.liveMode ?? false;
  const initialLoad = initialLoadOf(p.initialLoad);
  const variantManagement = p.variantManagement ?? 'Page';
  // The table configuration of an entity set's table: with several entity sets "/<Set>/@UI.LineItem", else "@UI.LineItem"
  const multipleSets = hasMultipleEntitySets(p);
  const tableConfigOf = (set: string) => tableConfigurationOf(p.controlConfiguration, set, multipleSets);
  const ts: $ManifestTableSettings = tableConfigOf(entitySet).tableSettings ?? {};
  const filterConfig = p.controlConfiguration?.[SELECTION_FIELDS];
  const hideFilterBar = p.hideFilterBar ?? false;
  const t = useText();
  const { navigation } = useSmartKit();
  const service = useService(p.service);
  const model = service.model;
  const messages = useMessages();
  const pageKey = p.pageKey ?? `list:${entitySet}`;
  const { ui, set } = useMetaModel(entitySet, { service: p.service });
  const draft = Boolean(set.draft?.root);
  // defaultTemplateAnnotationPath (FE getCompliantVisualizationAnnotation / getSelectionVariant): the SPV's presentation
  // is the main table's, its selection variant the filter bar's defaults.
  const defaultSpv = useMemo(() => defaultTemplateView(ui, p.defaultTemplateAnnotationPath), [ui, p.defaultTemplateAnnotationPath]);
  const defaultMetaPath = defaultSpv ? `@com.sap.vocabularies.UI.v1.SelectionPresentationVariant#${defaultSpv.id}` : undefined;
  const defaultFilters = useMemo(() => (defaultSpv ? conditionsToFilters(defaultSpv.conditions) : undefined), [defaultSpv]);

  // Views (FE ListReportConverter / MultipleModeControl): a tab per path; the properties of the views' selection
  // variants that are not selection fields leave the filter bar (FE FilterBar.ts getExcludedFilterProperties).
  // A combined view (`primary` / `secondary`) is the only view (FE getViews: "ALP flavor cannot have multiple views").
  const combined = p.views?.paths.find((x) => x.primary?.length && x.secondary?.length);
  const tabs = useMemo(() => (p.views && !combined ? viewTabs(model, entitySet, p.views.paths, defaultMetaPath) : []), [model, entitySet, p.views, combined, defaultMetaPath]);
  const quick = useMemo(() => quickVariants(ui, ts.quickVariantSelection), [ui, ts.quickVariantSelection]);
  const viewPaths = useMemo(() => viewExcludedPaths([...tabs.filter((x) => x.entitySet === entitySet), ...quick], ui.selectionFields), [tabs, quick, entitySet, ui.selectionFields]);
  const showCounts = p.views?.showCounts ?? new Set(tabs.map((x) => x.entitySet)).size > 1;

  // FE useSemanticDateRange and the filter fields' settings (operatorConfiguration, defaultValues, disableIntegerGrouping):
  // the operators of the fields and the initial semantic date conditions (FE FilterHelper getFilterConditions)
  const filterSettingsKey = JSON.stringify([filterConfig?.useSemanticDateRange, Object.entries(filterConfig?.filterFields ?? {}).map(([k, f]) => [k, f.property, f.settings])]);
  const filterSettings = useMemo(() => filterFieldSettings(filterConfig), [filterSettingsKey]); // eslint-disable-line react-hooks/exhaustive-deps -- by value
  const filter = useFilterState(entitySet, {
    service: p.service, pageKey, liveMode, autoExecute: false, initial: defaultFilters ? { filters: defaultFilters } : undefined,
    operatorOptions: filterSettings.options, defaultConditions: filterSettings.defaults,
  });
  const [view, setView] = usePageState<{ columns?: string[]; sort?: SortItem[]; groupBy?: string | null; totals?: string[]; headerExpanded?: boolean; headerPinned?: boolean; tab?: string; quick?: string; content?: CombinedContent; navigation?: string }>(`${pageKey}:view`, {});
  // FE isSearchTriggeredByInitialLoad: the list was read on start (initialLoad, the default variant, an inbound navigation)
  const [startSearched, setStartSearched] = useState(false);
  const columns = view.columns;
  const sort = view.sort ?? ui.presentation.sortOrder;
  // An inbound navigation that was not applied yet (`navigationParameter`): nothing is read before it is applied, and
  // its view is the selected one from the first render.
  const inbound = p.navigationParameter;
  const navKey = navigationKey(inbound);
  const navigationPending = navKey !== undefined && navKey !== view.navigation;
  const wantedTab = navigationPending ? inbound?.selectedTab ?? view.tab : view.tab;
  const activeTab = wantedTab && tabs.some((x) => x.key === wantedTab) ? wantedTab : tabs[0]?.key;
  const activeQuick = quick.find((x) => x.key === view.quick) ?? quick[0];
  // The views opened so far: their tables stay (sap.m.IconTabBar keeps the content of its filters).
  const [openedTabs, setOpenedTabs] = useState<ReadonlySet<string>>(() => new Set());
  if (activeTab && !openedTabs.has(activeTab)) setOpenedTabs(new Set(openedTabs).add(activeTab));

  const standard = useMemo<VariantContent>(
    () => (variantManagement === 'Control'
      // "Control": the filter bar's own variants hold the filter bar only (the table and the chart have theirs)
      ? { filters: defaultFilters ?? filter.defaults.filters, search: '', filterFields: filter.defaults.fields }
      : { filters: defaultFilters ?? filter.defaults.filters, search: '', filterFields: filter.defaults.fields, sort: ui.presentation.sortOrder, custom: tabs.length || quick.length ? { tab: tabs[0]?.key, quick: quick[0]?.key } : undefined }),
    [filter.defaults, ui, defaultFilters, variantManagement], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const apply = (v: { key?: string; content: VariantContent; autoApply: boolean }) => {
    // the standard variant applies automatically by initialLoad (FE executeOnSelectionForStandardDefault)
    const auto = v.key === STANDARD_VARIANT_ID ? loadsOnStart(initialLoad, variantManagement, v.content.filters ?? {}) : v.autoApply;
    const applied = filter.load({ filters: v.content.filters, search: v.content.search, fields: v.content.filterFields }, auto || liveMode);
    if (variantManagement === 'Control') return applied;
    const custom = v.content.custom as { tab?: string; quick?: string } | undefined;
    setView((s) => ({ ...s, columns: v.content.columns, sort: v.content.sort, groupBy: v.content.groupBy, totals: v.content.totals, tab: custom?.tab ?? s.tab, quick: custom?.quick ?? s.quick }));
    return applied;
  };
  // The variant management of the title: the page's ("Page") or the filter bar's ("Control" with a filter bar; FE
  // VariantManagement.fragment.xml), else the page title.
  const titleVariants = variantManagement === 'Page' || (variantManagement === 'Control' && !hideFilterBar);
  // "Control": the variants of the filter bar (FE <filterBarId>::VariantManagement) are kept apart from the page's.
  const variants = useVariants(variantManagement === 'Control' ? `${pageKey}:filterBar` : pageKey, { service: p.service, standard, enabled: titleVariants, onDefaultLoaded: (v) => { if (apply({ key: v.id, content: v.content, autoApply: v.autoApply })) setStartSearched(true); } });
  // Inbound navigation (FE ViewState applyViewState with an xAppState navigation parameter; FilterBar
  // _applySelectionVariant with requiresStandardVariant, isSearchTriggeredByInitialLoad): the standard variant is
  // activated, the selection variant replaces the conditions, the search runs, the header is collapsed. Applied once
  // per navigation, after the variants were read (so that the user's default variant does not override it).
  const latestNavigation = useRef({ inbound, filter, variants });
  latestNavigation.current = { inbound, filter, variants };
  useEffect(() => {
    if (!navigationPending || variants.isLoading) return;
    const { inbound: n, filter: f, variants: vm } = latestNavigation.current;
    const sv = n?.selectionVariant;
    if (sv) {
      if (titleVariants) vm.select(STANDARD_VARIANT_ID);
      // a mandatory field the navigation leaves empty: nothing is read, the field shows its error (as in FE)
      setStartSearched(f.applySelectionVariant(sv));
    } else {
      setStartSearched(f.go());
    }
    setView((s) => ({
      ...s, navigation: navKey, tab: n?.selectedTab ?? s.tab, headerExpanded: undefined,
      // the standard variant's table settings (the page variant holds them)
      ...(sv && variantManagement !== 'Control' ? { columns: undefined, sort: undefined, groupBy: undefined, totals: undefined } : {}),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per navigation
  }, [navigationPending, navKey, variants.isLoading]);
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current || variants.isLoading) return;
    initialized.current = true;
    // an inbound navigation decides what is read on start (the effect above)
    if (navigationPending) return;
    if (filter.applied !== null) { setStartSearched(true); return; }
    if (variants.variants.some((v) => v.isDefault)) return;
    if (hideFilterBar || loadsOnStart(initialLoad, variantManagement, filter.filters)) setStartSearched(filter.go());
  }, [variants.isLoading, variants.variants, filter, initialLoad, variantManagement, hideFilterBar, navigationPending]);
  // The page variant stores the selected view (FE: the IconTabBar's selected key is part of the page variant).
  const content: VariantContent = variantManagement === 'Control'
    ? { filters: filter.filters, search: filter.search, filterFields: filter.fields }
    : { filters: filter.filters, search: filter.search, filterFields: filter.fields, columns, sort, groupBy: view.groupBy, totals: view.totals, custom: tabs.length || quick.length ? { tab: activeTab, quick: activeQuick?.key } : undefined };

  // FE ListReportController onSearch (D63): the header starts expanded; a search on start (searchTriggeredByInitialLoad)
  // collapses it on phones and tablets only, on a desktop it stays expanded. Later it collapses when the content
  // scrolls or the user collapses it (kept in the page state).
  const headerExpanded = view.headerExpanded ?? !(startSearched && !isDesktopSystem());
  const setHeaderExpanded = (v: boolean) => setView((s) => ({ ...s, headerExpanded: v }));

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    const list = root?.querySelector<HTMLElement>('.sk-list-tabs__list');
    if (!root) return;
    if (!list || typeof ResizeObserver === 'undefined') { root.style.removeProperty('--sk-tabs-height'); return; }
    const ro = new ResizeObserver(() => root.style.setProperty('--sk-tabs-height', `${list.offsetHeight}px`));
    ro.observe(list);
    return () => ro.disconnect();
  });
  const tableTypeOf = (set: string) => tableConfigOf(set).tableSettings?.type ?? autoTableType(model, set);
  const tableType = tableTypeOf(entitySet);
  const responsive = tableType === 'ResponsiveTable';

  // LR-14: initial focus.
  const latestFilter = useRef(filter);
  latestFilter.current = filter;
  const column = useColumn();
  const latestColumn = useRef(column);
  latestColumn.current = column;
  useEffect(() => {
    let tries = 0;
    let stopped = false;
    let focusedWith: boolean | undefined; // whether the header was expanded when the focus was first set
    const stop = () => { stopped = true; };
    document.addEventListener('pointerdown', stop, true);
    document.addEventListener('keydown', stop, true);
    document.addEventListener('wheel', stop, true);
    const h = setInterval(() => {
      const root = rootRef.current;
      if (!root || stopped || ++tries > 60) return clearInterval(h);
      if (!initialized.current) return;
      if (latestFilter.current.applied !== null && !root.querySelector('.ag-row[row-index="0"], [data-sk-row], [data-sk-nodata], .sk-table__error, [data-sk-chart]')) return;
      const expanded = Boolean(root.querySelector('.sk-dynamic-page__header'));
      // the header collapsed (scrolling) or expanded after the focus was set: the focus is not moved (nor the table scrolled) again
      if (focusedWith !== undefined && focusedWith !== expanded) { stopped = true; return; }
      const activeEl = document.activeElement;
      if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) return;
      // in a FlexibleColumnLayout only the page of the last column shown sets the focus (FE onPageReady of the
      // right-most view): with an object page next to it, the object page does
      if (latestColumn.current?.rightmost === false) return;
      let target: HTMLElement | null = null;
      if (expanded) {
        // FE _focusWhenHeaderExpanded: the first empty mandatory field; with initialLoad "Enabled" the search field or
        // the first filter field; else Go (live mode has none: the first filter field)
        const missing = latestFilter.current.missingRequired[0];
        const firstField = () => root.querySelector<HTMLElement>('[data-sk-filter] input:not([type="hidden"])');
        if (missing) target = root.querySelector<HTMLElement>(`[data-sk-filter="${missing}"] input:not([type="hidden"])`);
        else if (initialLoad === 'Enabled') target = firstField();
        target ??= root.querySelector<HTMLElement>('[data-sk-go]') ?? firstField();
      } else target = root.querySelector<HTMLElement>('.ag-row[row-index="0"] [role="gridcell"], tr[data-sk-row] [data-sk-cell]');
      // FE _focusSilent: a filter field gets the focus without opening its suggestions
      if (target) {
        // data-sk-silent-focus: the field's useSilentDropdown (filter/silentFocus) keeps its list closed
        if (expanded) target.dataset.skSilentFocus = '';
        focusInitially(target);
        delete target.dataset.skSilentFocus;
        focusedWith ??= expanded;
      }
    }, 100);
    return () => {
      clearInterval(h);
      document.removeEventListener('pointerdown', stop, true);
      document.removeEventListener('keydown', stop, true);
      document.removeEventListener('wheel', stop, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount
  }, []);

  // Draft lists: "Editing Status" filter (FE sap.fe.macros.filterBar.DraftEditState, non-collaborative draft).
  const filterExtend = useMemo<ExtendEntry<FilterFieldItem>[] | undefined>(() => (draft ? [
    {
      id: EDIT_STATE, position: 'start',
      item: {
        id: EDIT_STATE, label: t('draft.editingStatus'),
        render: ({ conditions, onChange, label, id }) => (
          <Select
            id={id} label={label} allowDeselect={false} data-sk-editing-status
            value={editStateOf({ [EDIT_STATE]: conditions }) || 'ALL'}
            data={DRAFT_EDIT_STATES.map((v) => ({ value: v || 'ALL', label: t(`draft.editState.${v || 'ALL'}`) }))}
            onChange={(v) => onChange(!v || v === 'ALL' ? [] : [{ operator: 'EQ', values: [v] }])}
          />
        ),
      },
    },
  ] : undefined), [draft, t]);
  const filterFields = useMemo<$FilterFieldSettings[] | undefined>(() => (filterConfig?.filterFields
    ? Object.entries(filterConfig.filterFields).map(([key, f]) => ({
      key, label: f.label, property: f.property ?? undefined, required: f.required, availability: f.availability, template: f.template,
      ...(f.position?.placement === 'End' ? {} : { anchor: f.position?.anchor, placement: f.position?.placement }),
    }))
    : undefined), [filterConfig?.filterFields]);
  // FE: the basic search follows the main table; an AnalyticalTable searches only with the `search` transformation
  const aggregation = model.entitySets[entitySet]?.capabilities.aggregation;
  const noSearch = tableType === 'AnalyticalTable' && Boolean(aggregation) && !aggregation!.transformations.includes('search');
  // a main table with its own search field (tableSettings.isSearchable, smart-kit addition): the search lives in the
  // table's toolbar, always in view, not in the filter bar that the collapsed header hides
  const searchInTable = ts.isSearchable === true;
  const barState = viewPaths.size || noSearch || searchInTable ? { ...filter, fields: viewPaths.size ? filter.fields.filter((f) => !viewPaths.has(f)) : filter.fields, ...(noSearch || searchInTable ? { searchable: false } : {}) } : filter;

  const queryFor = (set: string, conditions: InitialCondition[] = []) => {
    const applied = navigationPending ? null : hideFilterBar ? { filters: {}, search: '' } : filter.applied;
    if (applied === null) return { query: null, ignored: [] as string[] };
    const typeName = model.entitySets[set]!.typeName;
    const caps = model.entitySets[set]!.capabilities;
    const applies = (path: string) => Boolean(model.entityTypes[typeName]!.properties[path.split('/')[0]!] || model.entityTypes[typeName]!.navigations[path.split('/')[0]!]) && isFilterable(caps, path);
    const r = tableFilters(applied.filters, applies, Boolean(model.entitySets[set]!.draft?.root), conditions);
    return { query: { filters: r.filters, search: applied.search }, ignored: r.ignored };
  };

  // Host refresh (refreshToken): counts the changes, so the first value does not reload.
  const [refreshRevision, setRefreshRevision] = useState(0);
  const lastToken = useRef(p.refreshToken);
  useEffect(() => {
    if (lastToken.current === p.refreshToken) return;
    lastToken.current = p.refreshToken;
    setRefreshRevision((n) => n + 1);
  }, [p.refreshToken]);
  // The tables reload through their ref (sap.fe.macros.Table#refresh). The table of a view that is not shown is
  // reloaded when its tab is opened again (FE MultipleModeControl setTabContentToBeRefreshedOnNextOpening).
  const tableRefs = useRef(new Map<string, { refresh(): void }>());
  const refCallbacks = useRef(new Map<string, (r: { refresh(): void } | null) => (() => void) | undefined>());
  const tableRefFor = (key: string) => {
    let cb = refCallbacks.current.get(key);
    if (!cb) {
      cb = (r) => {
        if (!r) return undefined;
        tableRefs.current.set(key, r);
        return () => { if (tableRefs.current.get(key) === r) tableRefs.current.delete(key); };
      };
      refCallbacks.current.set(key, cb);
    }
    return cb;
  };
  const refreshOnOpening = useRef(new Set<string>());
  const refreshedRevision = useRef(refreshRevision);
  useEffect(() => {
    if (refreshedRevision.current === refreshRevision) return;
    refreshedRevision.current = refreshRevision;
    for (const [key, r] of tableRefs.current) {
      if (tabs.length > 1 && key !== activeTab) refreshOnOpening.current.add(key);
      else r.refresh();
    }
  }, [refreshRevision]); // eslint-disable-line react-hooks/exhaustive-deps -- on a new revision only
  useEffect(() => {
    if (!activeTab || !refreshOnOpening.current.delete(activeTab)) return;
    tableRefs.current.get(activeTab)?.refresh();
  }, [activeTab]);

  // Counts (FE MultipleModeControl / QuickFilter with showCounts): `<set>/$count` with the view's selection variant
  // first, for the views that are not shown (the shown table counts its own rows).
  // The count of each view (FE: the `tabsInternal` model's counts): the shown table reports its own; a count stays on its
  // tab until the next one is in (no tab text that vanishes and comes back while a view is switched or reloaded).
  const [tableCounts, setTableCounts] = useState<Record<string, number | undefined>>({});
  const countSetters = useRef(new Map<string, (n: number | undefined) => void>());
  const countSetterFor = (key: string) => {
    let f = countSetters.current.get(key);
    if (!f) {
      f = (n) => setTableCounts((c) => (c[key] === n ? c : { ...c, [key]: n }));
      countSetters.current.set(key, f);
    }
    return f;
  };
  const lastCounts = useRef(new Map<string, number>());
  const countRequest = (set: string, q: { filters: FilterState; search: string }): QueryRequest => ({
    source: { entitySet: set }, select: [], expand: [], orderBy: [], filters: q.filters,
    search: model.entitySets[set]!.capabilities.searchable && q.search ? q.search : undefined, count: false, hiddenFiltersFirst: true,
  });
  const countTargets = [
    ...(showCounts ? tabs.filter((x) => !x.template && x.key !== activeTab).map((x) => ({ key: `tab:${x.key}`, set: x.entitySet, q: queryFor(x.entitySet, x.conditions).query })) : []),
    ...(ts.quickVariantSelection?.showCounts ? quick.map((x) => ({ key: `quick:${x.key}`, set: entitySet, q: queryFor(entitySet, x.conditions).query })) : []),
  ];
  const countResults = useQueries({
    queries: countTargets.map((x) => ({
      queryKey: ['smart-kit', 'view-count', service.name, x.set, JSON.stringify(x.q), refreshRevision],
      placeholderData: keepPreviousData,
      enabled: Boolean(x.q) && model.entitySets[x.set]!.capabilities.countable,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const req = countRequest(x.set, x.q!);
        return service.dataProvider.count ? service.dataProvider.count(req, { signal }) : (await service.dataProvider.query({ ...req, top: 0, count: true }, { signal })).count;
      },
    })),
  });
  const countOf = (key: string): number | undefined => countResults[countTargets.findIndex((x) => x.key === key)]?.data;

  const drilldown = (dimension: string, value: string) => {
    // Drilldown to the details of the aggregated amount: filter the list by the element (docs/12 U-4).
    filter.setConditions(dimension, [{ operator: 'EQ', values: [value] }]);
    if (!liveMode) setTimeout(() => latestFilter.current.go(), 0);
  };

  // Quick variant selection (FE QuickFilter: a segmented button with ≤ 3 entries, else a select).
  const quickLabel = (x: QuickVariant) => { const n = countOf(`quick:${x.key}`); return n === undefined ? x.text : t('table.title', { title: x.text, count: n }); };
  const contentSwitch = quick.length > 1 ? (
    quick.length <= 3 ? (
      <SegmentedControl size="xs" value={activeQuick?.key} onChange={(v) => setView((s) => ({ ...s, quick: v }))} data={quick.map((x) => ({ value: x.key, label: quickLabel(x) }))} aria-label={t('views.label')} data-sk-view-switch="segmented" />
    ) : (
      <Select size="xs" w={200} value={activeQuick?.key} allowDeselect={false} onChange={(v) => v && setView((s) => ({ ...s, quick: v }))} data={quick.map((x) => ({ value: x.key, label: quickLabel(x) }))} aria-label={t('views.label')} data-sk-view-switch="select" />
    )
  ) : null;

  // Columns and actions of the manifest (FE getTableAnnotationConfiguration / getActionsFromManifest).
  // A column without template is an override of the annotation column of its key (FE isColumnOverride; the Table
  // building block applies it); only overrides carry formatOptions, showDataFieldsLabel and settings.
  // Per entity set (multiple views): the table of a set has the columns and actions of its own configuration.
  const manifestCache = useRef(new Map<string, { columnsOf: unknown; actionsOf: unknown; columns: ReturnType<typeof tableColumnsOf>; actions: ReturnType<typeof tableActionsOf> }>());
  const manifestOf = (set: string) => {
    const config = tableConfigOf(set);
    const hit = manifestCache.current.get(set);
    if (hit && hit.columnsOf === config.columns && hit.actionsOf === config.actions) return hit;
    const next = { columnsOf: config.columns, actionsOf: config.actions, columns: tableColumnsOf(config.columns), actions: tableActionsOf(config.actions) };
    manifestCache.current.set(set, next);
    return next;
  };
  // Row navigation: navigation › <set> › detail › route (else the NavigationAdapter decides, kit-extension).
  const navigable = (set: string) => {
    const n = p.navigation?.[set];
    return n ? Boolean(n.detail?.route) : undefined;
  };
  const maxItems = ui.presentationVariants['']?.maxItems;

  // controlConfiguration › @UI.Chart[#qualifier] (FE ChartManifestConfiguration, getManifestControlConfiguration of the
  // chart's annotation path; MacroChart.fragment.xml: header level H3)
  const chartConfigOf = (set: string, metaPath: string): $ManifestChartConfiguration | undefined => {
    const setUi = model.ui[model.entitySets[set]?.typeName ?? ''];
    const c = setUi ? chartOf(setUi, metaPath) : undefined;
    const q = setUi && c ? Object.keys(setUi.charts).find((k) => setUi.charts[k] === c) : undefined;
    return p.controlConfiguration?.[`${CHART}${q ? `#${q}` : ''}`] as $ManifestChartConfiguration | undefined;
  };
  // Selected data points of a combined view's chart: they filter its table.
  const [chartPoints, setChartPoints] = useState<Record<string, unknown>[]>([]);
  const chartSelection = useMemo(() => {
    const typeProps = model.entityTypes[set.typeName]?.properties ?? {};
    const measures = new Set(combined ? chartOf(ui, withAt(combined.primary![0]!.annotationPath))?.measures ?? [] : []);
    return pointConditions(chartPoints, (k) => Boolean(typeProps[k]) && !measures.has(k));
  }, [chartPoints, model, set.typeName, ui, combined]);
  const chart = (set: string, metaPath: string, query: ChartQuery | null, extra?: { headerContent?: ReactNode; onSelectionChange?: (e: Chart$SelectionChangeEvent) => void }) => {
    const config = chartConfigOf(set, metaPath);
    // FE getActionsFromManifest: a `menu` is a menu button of other manifest actions (they leave the toolbar, FE
    // MdcChartTemplate removeMenuItems), its `defaultAction` the action of the split button's main part
    const all = config?.actions ?? {};
    const inMenu = new Set(Object.values(all).flatMap((a) => a.menu ?? []));
    const pressOf = (a: $ManifestChartActionSettings | undefined) => (a?.press ? (e: { selectedContexts: Row[] }) => a.press!({ selectedContexts: e.selectedContexts.map((r) => ({ getPath: () => '', getObject: () => r })) }) : undefined);
    const settings = (key: string, a: $ManifestChartActionSettings): $ChartActionSettings => ({
      key, text: a.text ?? key, enabled: a.enabled, visible: a.visible, requiresSelection: a.requiresSelection,
      overflowGroup: a.overflowGroup, group: a.group, priority: a.priority, isAIOperation: a.isAIOperation,
      anchor: a.position?.anchor, placement: a.position?.placement === 'End' ? undefined : a.position?.placement,
      press: pressOf(a),
    });
    const actions = positioned(all).filter(([key]) => !inMenu.has(key)).map(([key, a]): $ChartActionSettings | $ChartActionGroupSettings => {
      if (!a.menu) return settings(key, a);
      // FE mapMenuDefaultAction: only a visible action can be the default action
      const def = a.defaultAction && all[a.defaultAction]?.visible !== false ? all[a.defaultAction] : undefined;
      return { ...settings(key, a), requiresSelection: undefined, press: def ? pressOf(def) ?? (() => undefined) : undefined, actions: a.menu.flatMap((k) => (all[k] ? [settings(k, all[k])] : [])) };
    });
    return (
      <Chart
        revision={refreshRevision} contextPath={`/${set}`} metaPath={metaPath} service={p.service} query={query} onDrilldown={(e) => drilldown(e.dimension, e.value)}
        personalization={chartPersonalization(config?.chartSettings?.personalization, variantManagement)}
        header={config?.chartSettings?.header} headerVisible={config?.chartSettings?.headerVisible} selectionMode={config?.chartSettings?.selectionMode}
        actions={actions.length ? actions : undefined}
        actionOverflowGroups={config?.overflowGroups ? Object.entries(config.overflowGroups).map(([k, g]) => ({ overflowGroup: Number(k), showSeparator: g.showSeparator })) : undefined}
        variantManagement={variantManagement === 'Control' ? 'Control' : undefined}
        headerContent={extra?.headerContent} onSelectionChange={extra?.onSelectionChange}
      />
    );
  };

  const frozenQueries = useRef(new Map<string, unknown>());
  const pluralOf = (set: string) => { const typeName = model.entitySets[set]?.typeName; return typeName ? model.ui[typeName]?.headerInfo.typeNamePlural : undefined; };
  const table = (tab: ViewTab | undefined, key: string, title: string, extra?: { conditions?: InitialCondition[]; toolbarEnd?: ReactNode; main?: boolean; defaultSort?: SortItem[] }) => {
    const set = tab?.entitySet ?? entitySet;
    const main = extra?.main ?? (set === entitySet && (!tab?.metaPath || tab.metaPath === defaultMetaPath));
    const conditions = [...(tab?.conditions ?? []), ...(set === entitySet && activeQuick ? activeQuick.conditions : []), ...(extra?.conditions ?? [])];
    const q = queryFor(set, conditions);
    // A hidden view's table keeps the query it was last shown with (FE MultipleModeControl _setInnerBinding: its
    // binding is suspended); shown again it is rebound with the current one, its rows kept until the new ones are in.
    if (tab && tabs.length > 1) {
      if (tab.key === activeTab || !frozenQueries.current.has(key)) frozenQueries.current.set(key, q.query);
      else q.query = frozenQueries.current.get(key) as typeof q.query;
    }
    if (tab?.template) return tab.template();
    if (tab?.chart || (!tab && ui.defaultChart !== undefined && !defaultMetaPath)) return chart(set, tab?.chartMetaPath ?? '@com.sap.vocabularies.UI.v1.PresentationVariant', q.query);
    const type = tableTypeOf(set);
    // the configuration of the table's entity set (FE getManifestControlConfiguration)
    const config = tableConfigOf(set);
    const tset: $ManifestTableSettings = config.tableSettings ?? {};
    const manifest = manifestOf(set);
    const creation = listCreationMode(tset.creationMode?.name);
    const threshold = thresholdOf(type, tset.threshold, set === entitySet ? maxItems : undefined);
    const own = main && !activeQuick?.view;
    const common: Omit<$TableSettings, 'type' | 'ref'> = {
      service: p.service,
      contextPath: `/${set}`,
      metaPath: tab?.metaPath ?? (activeQuick?.view ? `@com.sap.vocabularies.UI.v1.SelectionPresentationVariant#${activeQuick.view.id}` : defaultMetaPath),
      query: q.query,
      showOverlay: filter.dirty && !liveMode,
      visibleColumns: own ? columns : undefined,
      onVisibleColumnsChange: own ? (c) => setView((s) => ({ ...s, columns: c })) : undefined,
      sort: own ? view.sort ?? extra?.defaultSort ?? sort : undefined,
      onSortChange: own ? (s) => setView((x) => ({ ...x, sort: s })) : undefined,
      groupBy: own ? view.groupBy : undefined,
      onGroupByChange: own ? (g) => setView((x) => ({ ...x, groupBy: g })) : undefined,
      totals: own ? view.totals : undefined,
      onTotalsChange: own ? (ids) => setView((x) => ({ ...x, totals: ids })) : undefined,
      columns: manifest.columns,
      actions: manifest.actions.actions,
      actionGroups: manifest.actions.groups,
      extend: manifest.actions.extend,
      creationMode: { name: creation, creationFields: creation === 'CreationDialog' ? tset.creationMode?.creationFields : undefined },
      onRowPress: tset.rowPress,
      onSelectionChange: tset.selectionChange,
      navigable: navigable(set),
      // keepPreviousPersonalization: the table of the annotation, not of the view (FE configureMultiViews: the table id)
      pageKey: tab?.keep ? `${pageKey}${tab.metaPath && tab.metaPath !== defaultMetaPath ? `:${tab.metaPath}` : ''}` : `${pageKey}${key === 'main' ? '' : `:${key}`}`,
      variantManagement: variantManagement === 'Control' ? 'Control' : undefined,
      toolbarEnd: extra?.toolbarEnd,
      // FE TableConverter: the title is `header` or the entity set's TypeNamePlural, also in a view (the view's title is
      // on its tab; MdcTableTemplate hides a title equal to the tab's); the count is on the tabs when they show counts
      header: tset.header ?? (tab && tabs.length > 1 ? undefined : title),
      headerVisible: tset.headerVisible === false || (quick.length > 0 && ts.quickVariantSelection?.hideTableTitle)
        || (tab && tabs.length > 1 && (tset.header ?? pluralOf(set)) === tab.title) ? false : undefined,
      showRowCount: quick.length > 0 || p.views?.showCounts ? false : undefined,
      titleAddon: set === entitySet ? contentSwitch : undefined,
      // the tables of views opened before stay mounted, hidden (FE MultipleModeControl: a table per tab, its binding
      // suspended while the tab is not selected): the host gets the rows of the table it sees
      onRowsChange: !tab || tabs.length < 2 || tab.key === activeTab ? p.onRowsChange : undefined,
      onCountChange: tab && tab.key === activeTab ? countSetterFor(tab.key) : undefined,
      // the settings the object page's sub-tables map the same way (./tableManifest); each object is saved on its own
      ...tableSettingsOf(tset, { massEditGrouping: 'Isolated' }),
      // FE _getTableMode: a list report's grid tables are always "Auto" with at least 3 rows (rowCountMode / rowCount are not read)
      rowCountMode: type === 'ResponsiveTable' ? undefined : 'Auto',
      rowCount: type === 'ResponsiveTable' ? undefined : 3,
      threshold,
      // FE reads threshold + ⌈window height / 25⌉ first also with a fixed row count (fe:macros6-lr-row-count)
      scrollThreshold: type === 'ResponsiveTable' ? undefined : gridRequestSize(tset.scrollThreshold ?? threshold),
      additionalProperties: tset.additionalProperties,
      actionOverflowGroups: overflowGroupsOf(config.overflowGroups),
      onBeforeExport: p.onBeforeExport,
      onExported: p.onExported,
    };
    return (
      <>
        {q.ignored.length ? <Text size="sm" c="dimmed" data-sk-ignored-filters>{t('views.ignoredFilters', { fields: q.ignored.join(', ') })}</Text> : null}
        {type === 'TreeTable'
          ? <TreeTable key={key} ref={tableRefFor(key)} {...common} disableLeafSelection={tset.disableLeafSelection} hierarchyQualifier={tset.hierarchyQualifier ?? (tset.type ? undefined : pairedHierarchy(model, set))} />
          : <Table key={key} ref={tableRefFor(key)} {...common} type={type} />}
      </>
    );
  };

  const mainTitle = ui.headerInfo.typeNamePlural || t('object.sections');
  let body: ReactNode;
  if (tabs.length === 1) {
    // FE getMultiViewsControl: one view is no IconTabBar; its table is the content (title TypeNamePlural)
    body = table(tabs[0], tabs[0]!.key, pluralOf(tabs[0]!.entitySet) || mainTitle);
  } else if (tabs.length) {
    body = (
      <Tabs value={activeTab} onChange={(v) => v && setView((s) => ({ ...s, tab: v }))} keepMounted={false} className="sk-list-tabs" data-sk-list-tabs>
        <Tabs.List className="sk-list-tabs__list">
          {tabs.map((x) => {
            let n = !showCounts || x.template ? undefined : x.key === activeTab ? tableCounts[x.key] : countOf(`tab:${x.key}`);
            if (n !== undefined) lastCounts.current.set(x.key, n);
            else if (showCounts && !x.template) n = lastCounts.current.get(x.key);
            return (
              <Tabs.Tab key={x.key} value={x.key} data-sk-list-tab={x.key}>
                <span data-sk-tab-text>{x.title}</span>
                {n === undefined ? null : <span data-sk-tab-count={n}>{` (${n})`}</span>}
              </Tabs.Tab>
            );
          })}
        </Tabs.List>
        {tabs.map((x) => (
          // sap.m.IconTabBar keeps the content of a tab opened before (FE: a table per tab); one never opened is not rendered
          <Tabs.Panel key={x.key} value={x.key} className="sk-list-tabs__panel" keepMounted={openedTabs.has(x.key)}>
            {table(x, x.key, x.title)}
          </Tabs.Panel>
        ))}
      </Tabs>
    );
  } else if (combined) {
    // FE CollectionVisualization.fragment.xml: the content switcher (Chart and Table / Chart / Table), the primary
    // visualization (chart) unless "Table", the secondary (table) unless "Chart"; selecting data points in the chart
    // filters the table (ListReportController onChartSelectionChanged, ChartUtils setChartFilters).
    const desktop = isDesktopSystem();
    const shown = view.content ?? combinedDefault(combined.defaultPath, desktop);
    const items: { value: CombinedContent; label: string }[] = [...(desktop ? [{ value: 'Hybrid' as const, label: t('views.hybrid') }] : []), { value: 'Chart', label: t('views.chart') }, { value: 'Table', label: t('views.table') }];
    const switcher = <SegmentedControl size="xs" value={shown} onChange={(v) => setView((s) => ({ ...s, content: v as CombinedContent }))} data={items} aria-label={t('views.switch')} data-sk-content-switch={shown} />;
    const chartPath = withAt(combined.primary![0]!.annotationPath);
    const tablePath = withAt(combined.secondary![0]!.annotationPath);
    const chartQ = queryFor(entitySet).query;
    // a LineItem path is the table without a presentation variant (FE getDataVisualizationConfiguration: no sort)
    const lineItem = parseAnnotationPath(tablePath).term === 'LineItem';
    const tableTab: ViewTab = { key: combined.key ?? 'combined', entitySet, title: mainTitle, conditions: [], metaPath: tablePath };
    body = (
      <div className="sk-list-combined" data-sk-combined-view>
        {shown !== 'Table' ? chart(entitySet, chartPath, chartQ, { headerContent: switcher, onSelectionChange: (e) => setChartPoints((pts) => nextPoints(pts, e)) }) : null}
        {shown !== 'Chart' ? table(tableTab, 'main', mainTitle, { conditions: chartSelection, toolbarEnd: shown === 'Table' ? switcher : undefined, main: true, defaultSort: lineItem ? [] : undefined }) : null}
      </div>
    );
  } else {
    body = table(undefined, 'main', mainTitle);
  }

  const pageTitle = p.title ?? ui.headerInfo.typeNamePlural;
  const shareHref = navigation?.href?.({ kind: 'list', entitySet, service: service.name });
  const share = shareHref ? <Share title={pageTitle} href={shareHref} /> : null;
  // Header actions (FE getHeaderActions) in the title's OverflowToolbar: the primary action is emphasized, first and never
  // in the overflow while the emphasis is active (hidden filter bar or live mode, LR_EMPHASIS_SUPPRESSION_CONDITION);
  // `priority` and `overflowGroup` / `group` are the OverflowToolbarLayoutData; `overflowGroups` add separators before
  // their group (FE addSeparators); `menu` makes a menu button of other header actions, `defaultAction` a split button.
  const emphasis = hideFilterBar || Boolean(p.useHiddenFilterBar) || liveMode;
  const allHeader = p.content?.header?.actions ?? {};
  const inMenu = new Set(Object.values(allHeader).flatMap((a) => a.menu ?? []));
  const entries = positioned(allHeader).filter(([key, a]) => a.visible !== false && !inMenu.has(key));
  const ordered = emphasis ? [...entries.filter(([, a]) => a.isPrimaryAction), ...entries.filter(([, a]) => !a.isPrimaryAction)] : entries;
  const separators = p.content?.header?.overflowGroups ?? {};
  const run = (a: $ManifestHeaderActionSettings | undefined) => a?.press?.({ selectedContexts: [] });
  const headerActions: ReactNode[] = [];
  let lastGroup: number | undefined;
  for (const [key, a] of ordered) {
    const primary = emphasis && a.isPrimaryAction;
    const group = a.overflowGroup ?? a.group;
    const layoutData = { priority: primary ? 'NeverOverflow' as const : a.priority, group };
    if (group !== undefined && group !== lastGroup && separators[String(group)]?.showSeparator) {
      headerActions.push(<ToolbarSlot key={`${key}:separator`} layoutData={layoutData}><span className="sk-list-report__separator" role="separator" data-sk-header-separator /></ToolbarSlot>);
    }
    lastGroup = group;
    const icon = a.isAIOperation ? <Sparkles className="sk-icon" /> : undefined;
    let el: ReactNode;
    if (a.template) el = a.template();
    else if (a.menu) {
      const items = a.menu.map((k) => [k, allHeader[k]] as const).filter(([, m]) => m && m.visible !== false);
      const def = a.defaultAction ? allHeader[a.defaultAction] : undefined;
      const dropdown = (
        <Menu.Dropdown>
          {items.map(([k, m]) => <Menu.Item key={k} disabled={m!.enabled === false} onClick={() => run(m)} data-sk-header-action={k}>{m!.text ?? k}</Menu.Item>)}
        </Menu.Dropdown>
      );
      el = def ? (
        <Group gap={0} wrap="nowrap" data-sk-header-menu={key}>
          <Button size="xs" variant={primary ? 'filled' : 'subtle'} leftSection={icon} disabled={a.enabled === false} onClick={() => run(def)} data-sk-header-action={key}>{a.text ?? key}</Button>
          <Menu position="bottom-end">
            <Menu.Target><ActionIcon size="md" variant={primary ? 'filled' : 'subtle'} aria-label={a.text ?? key} data-sk-header-menu-arrow><ChevronDown className="sk-icon" /></ActionIcon></Menu.Target>
            {dropdown}
          </Menu>
        </Group>
      ) : (
        <Menu position="bottom-end">
          <Menu.Target>
            <Button size="xs" variant={primary ? 'filled' : 'subtle'} leftSection={icon} rightSection={<ChevronDown className="sk-icon" />} disabled={a.enabled === false} data-sk-header-menu={key}>{a.text ?? key}</Button>
          </Menu.Target>
          {dropdown}
        </Menu>
      );
    } else {
      el = <Button size="xs" variant={primary ? 'filled' : 'subtle'} leftSection={icon} disabled={a.enabled === false} onClick={() => run(a)} data-sk-header-action={key}>{a.text ?? key}</Button>;
    }
    headerActions.push(<ToolbarSlot key={key} layoutData={layoutData}>{el}</ToolbarSlot>);
  }
  const custom = p.content?.header?.customHeader;
  const hasMessages = Boolean(messages?.messages.length);
  const kpis = p.keyPerformanceIndicators && Object.keys(p.keyPerformanceIndicators).length ? p.keyPerformanceIndicators : undefined;
  const heading = !titleVariants
    ? <Title order={2} size="h4" data-sk-page-title>{pageTitle}</Title>
    : <VariantManagement variants={variants} content={content} onSelect={apply} standardName={p.title} supportApplyAutomatically={!liveMode} creationAllowed={p.canSaveVariants} />;

  return (
    // data-sk-initial-focus: the page sets its initial focus (LR-14); a FlexibleColumnLayout leaves it to the page
    <div ref={rootRef} data-sk-initial-focus="" className={['sk-list-report', responsive ? 'sk-list-report--responsive' : '', p.stickyMultiTabHeader === false ? 'sk-list-report--static-tabs' : '', p.className].filter(Boolean).join(' ')}>
      <DynamicPage
        fitContent={!responsive}
        headerPinned={view.headerPinned ?? false}
        onPinnedStateChange={(e) => setView((s) => ({ ...s, headerPinned: e.pinned }))}
        title={(
          <DynamicPageTitle
            heading={kpis ? (
              // FE ListReport.view.xml: the variant management and the KPI tags in one horizontal layout
              <Group gap="xs" wrap="nowrap" data-sk-kpi-tags>
                {heading}
                <KpiTags entitySet={entitySet} service={p.service} keyPerformanceIndicators={kpis} />
              </Group>
            ) : heading}
            snappedTitleOnMobile={pageTitle}
            actions={headerActions.length || share ? [...headerActions, ...(share ? [<ToolbarSlot key="$share" layoutData={{ priority: p.shareOverflowPriority ?? 'High' }}>{share}</ToolbarSlot>] : [])] : undefined}
            snappedContent={custom?.collapsedHeaderFragment || !(hideFilterBar || p.useHiddenFilterBar) ? (
              <>
                {custom?.collapsedHeaderFragment ? <div data-sk-collapsed-header>{custom.collapsedHeaderFragment()}</div> : null}
                {hideFilterBar || p.useHiddenFilterBar ? null : <FilterSummary entitySet={entitySet} service={p.service} filters={Object.fromEntries(Object.entries(filter.filters).filter(([k]) => k !== EDIT_STATE))} search={filter.search} />}
              </>
            ) : undefined}
            onStateChange={(e) => setHeaderExpanded(e.isExpanded)}
          />
        )}
        header={hideFilterBar || (p.useHiddenFilterBar && !custom?.expandedHeaderFragment) ? undefined : (
          <DynamicPageHeader>
            {custom?.expandedHeaderFragment ? <div data-sk-expanded-header>{custom.expandedHeaderFragment()}</div> : null}
            {p.useHiddenFilterBar ? null : (
              <FilterBar
                state={barState} extend={filterExtend} filterFields={filterFields} showClearButton={filterConfig?.showClearButton}
                navigationPropertiesForPersonalization={filterConfig?.navigationPropertiesForPersonalization} showMessages={false}
                variants={titleVariants ? variants : undefined} onVariantSelect={titleVariants ? apply : undefined}
              />
            )}
          </DynamicPageHeader>
        )}
        headerExpanded={headerExpanded}
        footer={hasMessages ? <Group justify="flex-start" data-sk-footer><MessageButton /></Group> : undefined}
        showFooter={hasMessages}
        data-testid={`list-${entitySet}`}
        content={body}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- KPI tags

/**
 * KPI tags of the list report title (FE manifest `keyPerformanceIndicators`, sap.fe.core.converters.controls.Common.KPI,
 * sap.fe.core.controllerextensions.KPIManagement, sap.fe.macros.kpiTag.AnalyticalKPITag; docs/29 §5): one tag per
 * configured UI.KPI, its value aggregated on the server (`aggregate(<value>,<unit>)` with the KPI's selection variant and,
 * on draft entity sets, `IsActiveEntity eq true`), shown as a KPITag (sap.fe.macros.KPITag); a custom KPI renders its template.
 */

const constant = (r: ValueRef | undefined): number | undefined => {
  if (!r || !('value' in r)) return undefined;
  const n = Number(r.value);
  return Number.isFinite(n) ? n : undefined;
};

/** FE KPIFormatter labelFormat: the first letters of the title's words (one word: its first three letters), upper case. */
export function kpiLabel(title: string | undefined): string {
  if (!title) return '';
  const w = title.split(' ');
  if (w.length === 1) return w[0]!.substring(0, 3).toUpperCase();
  if (w.length === 2) return (w[0]!.substring(0, 1) + w[1]!.substring(0, 1)).toUpperCase();
  return (w[0]!.substring(0, 1) + w[1]!.substring(0, 1) + w[2]!.substring(0, 1)).toUpperCase();
}

/** sap.ui.core.MessageType of a criticality (FE getMessageTypeFromCriticalityType / MessageTypeFromCriticality). */
const MESSAGE_TYPE: Record<number, string> = { 0: 'None', 1: 'Error', 2: 'Warning', 3: 'Success', 5: 'Information' };

function statusOf(dp: DataPointModel, value: number, row: Record<string, unknown>): string {
  if (dp.criticality) {
    const c = 'value' in dp.criticality ? Number(dp.criticality.value) : Number(row[dp.criticality.path]);
    return MESSAGE_TYPE[c] ?? 'None';
  }
  if (dp.criticalityCalculation) return MESSAGE_TYPE[calculateCriticality(dp.criticalityCalculation, value, constant) ?? 0] ?? 'None';
  return 'None';
}

/** The KPI tags of `keyPerformanceIndicators` (FE: a KPI without ApplySupported, chart or aggregatable value is skipped). */
function KpiTags(p: { entitySet: string; service?: string; keyPerformanceIndicators: Record<string, $KPIConfiguration> }) {
  const service = useService(p.service);
  const { namespace, locale, intlLocale } = useSmartKit();
  const t = useText();
  const model = service.model;
  const custom = Object.entries(p.keyPerformanceIndicators).filter(([, c]) => c.template);
  const defs = Object.entries(p.keyPerformanceIndicators).flatMap(([name, c]) => {
    if (c.template || !c.qualifier) return [];
    const entitySet = c.contextPath ? c.contextPath.replace(/^\//, '') : c.entitySet ?? p.entitySet;
    const set = model.entitySets[entitySet];
    const kpi: NonNullable<EntityUi['kpis']>[string] | undefined = set ? model.ui[set.typeName]?.kpis?.[c.qualifier] : undefined;
    const source = { entitySet };
    // FE createAnalyticalKPIDefinition: ApplySupported, a chart in the Detail PV, and a custom aggregate as value
    if (!set || !kpi || !capabilitiesFor(model, entitySet).aggregation || kpi.chart === undefined || !isCustomAggregate(model, source, kpi.dataPoint.value)) return [];
    const filters: FilterState = {};
    for (const x of kpi.conditions) (filters[x.path] ??= []).push({ operator: x.operator as Operator, values: x.values, exclude: x.exclude || undefined });
    if (set.draft) filters.IsActiveEntity = [{ operator: 'EQ', values: [true] }];
    const crit = kpi.dataPoint.criticality && 'path' in kpi.dataPoint.criticality ? [kpi.dataPoint.criticality.path] : [];
    const req = buildTotalsRequest(model, { source, measures: [kpi.dataPoint.value, ...crit], filters: Object.keys(filters).length ? filters : undefined });
    const prop = resolvePath(model.entityTypes, set.typeName, kpi.dataPoint.value).property;
    return [{ name, kpi, req, prop }];
  });
  const results = useQueries({
    queries: defs.map((d) => ({
      queryKey: ['smart-kit', namespace, service.name, locale, 'kpi-tag', JSON.stringify(d.req)],
      queryFn: ({ signal }: { signal: AbortSignal }) => service.dataProvider.query({ ...d.req, top: 1, skip: 0 }, { signal }),
    })),
  });
  return (
    <>
      {defs.map((d, i) => {
        const row = results[i]?.data?.rows[0];
        if (!row) return null;
        const dp = d.kpi.dataPoint;
        const unitRef = d.prop?.unit;
        const unit = unitRef ? ('path' in unitRef ? row[unitRef.path] : unitRef.value) : undefined;
        const value = Number(row[dp.value.replace(/\//g, '_')]);
        // several units: "*" without unit (FE loadKPITagData)
        const multi = Boolean(unitRef) && (unit === null || unit === undefined || unit === '');
        const number = multi ? '*' : new Intl.NumberFormat(intlLocale, { notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: dp.fractionDigits ?? 1 }).format(value);
        const status = multi ? 'None' : statusOf(dp, value, row);
        const amount = unitRef ? (multi ? t('kpi.multiUnit') : `${number} ${String(unit)}`) : number;
        return (
          <span key={d.name} data-sk-kpi-tag={d.name}>
            <KPITag text={kpiLabel(d.kpi.title)} number={number} unit={multi ? undefined : unit === undefined ? undefined : String(unit)} status={status}
              tooltip={d.kpi.title ? t(`kpi.tooltip.${status === 'Error' || status === 'Warning' || status === 'Success' ? status : 'None'}`, { title: d.kpi.title, amount }) : undefined} />
          </span>
        );
      })}
      {custom.map(([name, c]) => <span key={name} data-sk-kpi-tag={name}>{c.template!()}</span>)}
    </>
  );
}
