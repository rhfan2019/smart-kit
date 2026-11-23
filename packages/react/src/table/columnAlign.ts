import { resolvePath, type FieldModel, type MetaModel } from '@rhfan2019/smart-kit-core';

const NUMERIC = new Set(['Edm.Int16', 'Edm.Int32', 'Edm.Int64', 'Edm.Byte', 'Edm.SByte', 'Edm.Single', 'Edm.Decimal', 'Edm.Double']);
const DATE_OR_TIME = new Set(['Edm.DateTimeOffset', 'Edm.DateTime', 'Edm.Date', 'Edm.TimeOfDay', 'Edm.Time']);

/**
 * The horizontal alignment of a table column from its annotation (sap.fe.macros FieldHelper getColumnAlignment /
 * getDataFieldAlignment / getPropertyAlignment, the column's `hAlign`): numbers, dates and times at the end; a value
 * shown with its Common.Text (other than TextSeparate) counts as a text; the semantic key and the first key property,
 * rating and progress data points and everything else at the beginning; a field group at the end only when all its
 * fields are.
 */
export function columnAlignment(model: MetaModel, typeName: string, field: FieldModel | undefined): 'Begin' | 'End' {
  if (!field) return 'Begin';
  const typeOf = (path: string | undefined) => {
    const prop = path ? resolvePath(model.entityTypes, typeName, path).property : undefined;
    if (!prop) return undefined;
    return prop.text && prop.textArrangement !== 'TextSeparate' ? 'Edm.String' : prop.edmType;
  };
  const align = (edmType: string | undefined): 'Begin' | 'End' => (edmType && (NUMERIC.has(edmType) || DATE_OR_TIME.has(edmType)) ? 'End' : 'Begin');
  if (field.kind === 'field') {
    if (field.isSemanticKey || !field.path) return 'Begin';
    if (model.entityTypes[typeName]?.keys[0] === field.path) return 'Begin';
    return align(typeOf(field.path));
  }
  if (field.kind === 'dataPoint') {
    const dp = field.dataPoint;
    if (!dp || dp.visualization === 'Rating' || dp.visualization === 'Progress') return 'Begin';
    return align(typeOf(dp.value));
  }
  if (field.kind === 'fieldGroup') {
    const fields = field.fields ?? [];
    return fields.length && fields.every((f) => f.kind === 'field' && align(typeOf(f.path)) === 'End') ? 'End' : 'Begin';
  }
  return 'Begin';
}
