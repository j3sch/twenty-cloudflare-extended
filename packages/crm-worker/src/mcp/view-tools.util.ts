import { type FilterableAndTSVectorFieldType } from 'crm-shared/types';
import { GraphQLInt } from 'graphql';
import {
  getFilterOperandsForFilterableFieldType,
  isDefined,
  isValidUuid,
} from 'crm-shared/utils';
import { apiError } from '@/shared/errors/api-error.util';
import { type RegisterTool } from '@/mcp/layout-tools.util';
import { type RegisterChange } from '@/mcp/configuration-tools.util';
import {
  configurationObject,
  inputList,
  optionalString,
  requiredString,
} from '@/mcp/configuration-input.util';
import { type RecordQueryContext } from '@/workspace/record-api/types/record-query.type';
import { type FieldMetadataRow } from '@/workspace/metadata/types/field-metadata-row.type';
import { type MetadataOperationContext } from '@/workspace/metadata/types/metadata-operation-context.type';
import { MetadataStore } from '@/workspace/metadata/storage/metadata-store';
import { UiMetadataService } from '@/workspace/metadata/operations/ui-metadata.service';

type Filter = { fieldMetadataId: string; operand: string; value?: string };
type Settings = {
  name?: string;
  columns?: { fieldMetadataId: string; size?: number }[];
  filters?: Filter[];
  sorts?: { fieldMetadataId: string; direction: string }[];
  groupByFieldMetadataId?: string;
};

const filterValue = (field: FieldMetadataRow, { operand, value }: Filter) => {
  const allowed = getFilterOperandsForFilterableFieldType({
    filterType: field.type as FilterableAndTSVectorFieldType,
  });
  if (!allowed?.some((item) => item === operand))
    throw apiError('Unsupported operand for this field');
  if (
    [
      'IS_EMPTY',
      'IS_NOT_EMPTY',
      'IS_IN_PAST',
      'IS_IN_FUTURE',
      'IS_TODAY',
    ].includes(operand)
  ) {
    if (value) throw apiError('This operand takes no value');
    return '';
  }
  if (!isDefined(value) || value.length > 4000)
    throw apiError('Expected a filter value');
  if (
    field.type === 'TEXT' ||
    (['CONTAINS', 'DOES_NOT_CONTAIN'].includes(operand) &&
      field.type !== 'MULTI_SELECT')
  )
    return value;
  if (
    ['DATE', 'DATE_TIME'].includes(field.type) &&
    operand !== 'IS_RELATIVE' &&
    /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
    return value;
  if (field.type === 'BOOLEAN' && ['true', 'false'].includes(value))
    return value;
  if (field.type === 'NUMBER' && value.trim() && Number.isFinite(Number(value)))
    return value;
  if (['SELECT', 'MULTI_SELECT', 'RELATION'].includes(field.type)) {
    const values = value.split(',').map((entry) => entry.trim());
    if (
      values.every((entry) =>
        field.type === 'RELATION'
          ? isValidUuid(entry)
          : field.options?.some((option) => option.value === entry),
      )
    )
      return JSON.stringify(values);
  }
  throw apiError('Unsupported operand or value for this field');
};

const availableViews = (
  { store }: MetadataOperationContext,
  objectMetadataId: string,
) =>
  store
    .findMany('view', {
      objectMetadataId,
      deletedAt: null,
      isActive: true,
      visibility: 'WORKSPACE',
    })
    .filter((view) => ['TABLE', 'KANBAN'].includes(view.type));

const readSettings = (
  operation: MetadataOperationContext,
  viewId: string,
  fieldFor: (id: unknown) => FieldMetadataRow,
) => {
  const { store } = operation;
  const columns = store
    .findMany('viewField', { viewId, deletedAt: null })
    .sort((left, right) => left.position - right.position);
  const filters = store.findMany('viewFilter', { viewId, deletedAt: null });
  const sorts = store.findMany('viewSort', { viewId, deletedAt: null });
  for (const entry of [...columns, ...filters, ...sorts])
    fieldFor(entry.fieldMetadataId);
  if (filters.some((filter) => filter.relationTargetFieldMetadataId))
    throw apiError('Nested relation filters must be managed in the editor');
  return { columns, filters, sorts };
};

const applySettings = (
  context: RecordQueryContext,
  operation: MetadataOperationContext,
  objectId: string,
  settings: Settings,
  viewId?: string,
  type = 'TABLE',
) => {
  const { fieldFor, object } = configurationObject(
    context,
    operation,
    objectId,
  );
  const service = new UiMetadataService(
    operation,
    context.permissions,
    viewId ? 'update' : 'create',
  );
  const views = availableViews(operation, object.id);
  const previous = views.find((view) => view.id === viewId);
  if (viewId !== undefined && !previous)
    throw apiError('Unknown workspace view');
  const { columns, filters, sorts, groupByFieldMetadataId } = settings;
  const name = settings.name?.trim();
  if (
    !Object.values(settings).some(isDefined) ||
    (!name && (!previous || settings.name !== undefined)) ||
    (name &&
      views.some(
        (view) =>
          view.id !== viewId && view.name.toLowerCase() === name.toLowerCase(),
      ))
  )
    throw apiError('Supply changes and a unique non-empty view name');
  if (!previous && !['TABLE', 'KANBAN'].includes(type))
    throw apiError('Only TABLE and KANBAN are supported');
  if (previous?.mainGroupByFieldMetadataId)
    fieldFor(previous.mainGroupByFieldMetadataId);
  if (
    groupByFieldMetadataId !== undefined ||
    (!previous && type === 'KANBAN')
  ) {
    if (
      (previous?.type ?? type) !== 'KANBAN' ||
      fieldFor(groupByFieldMetadataId).type !== 'SELECT'
    )
      throw apiError('Kanban requires a SELECT grouping field');
  }
  if (
    [columns, filters, sorts].some(
      (list) => list === null || (list && list.length > 100),
    )
  )
    throw apiError('Expected arrays with at most 100 entries');
  if (!previous && !columns?.length)
    throw apiError('Supply at least one visible column');
  const current = previous
    ? readSettings(operation, previous.id, fieldFor)
    : undefined;
  const changes = {
    ...(name ? { name } : {}),
    ...(groupByFieldMetadataId &&
    groupByFieldMetadataId !== previous?.mainGroupByFieldMetadataId
      ? { mainGroupByFieldMetadataId: groupByFieldMetadataId }
      : {}),
  };
  const view = previous
    ? service.update('view', previous.id, changes)
    : service.create('view', {
        ...changes,
        objectMetadataId: object.id,
        type,
        icon: type === 'KANBAN' ? 'IconLayoutKanban' : 'IconTable',
        position: Math.max(0, ...views.map((item) => item.position)) + 1,
      });
  const parent = { viewId: view.id };
  if (columns) {
    if (
      !columns.length ||
      new Set(columns.map((column) => column.fieldMetadataId)).size !==
        columns.length
    )
      throw apiError('Expected distinct visible columns');
    for (const entry of current?.columns ?? []) {
      if (
        entry.isVisible &&
        !columns.some(
          (column) => column.fieldMetadataId === entry.fieldMetadataId,
        )
      )
        service.update('viewField', entry.id, { isVisible: false });
    }
    for (const [position, column] of columns.entries()) {
      const field = fieldFor(column.fieldMetadataId);
      const existing = current?.columns.find(
        (entry) => entry.fieldMetadataId === field.id,
      );
      if (isDefined(column.size) && (column.size < 40 || column.size > 2000))
        throw apiError('Column size must be 40 to 2000');
      const values = {
        position,
        isVisible: true,
        size: column.size ?? existing?.size ?? 150,
      };
      if (existing) service.update('viewField', existing.id, values);
      else
        service.create('viewField', {
          ...parent,
          ...values,
          fieldMetadataId: field.id,
        });
    }
  }
  if (filters) {
    if (
      operation.store.findMany('viewFilterGroup', {
        ...parent,
        deletedAt: null,
      }).length
    )
      throw apiError('Grouped filters must be managed in the editor');
    for (const filter of current?.filters ?? [])
      service.remove('viewFilter', filter.id, false);
    for (const [position, filter] of filters.entries()) {
      const field = fieldFor(filter.fieldMetadataId);
      service.create('viewFilter', {
        ...parent,
        fieldMetadataId: field.id,
        operand: filter.operand,
        value: filterValue(field, filter),
        positionInViewFilterGroup: position,
      });
    }
  }
  if (sorts) {
    if (
      new Set(sorts.map((sort) => sort.fieldMetadataId)).size !== sorts.length
    )
      throw apiError('Duplicate sort field');
    for (const sort of current?.sorts ?? [])
      service.remove('viewSort', sort.id, false);
    for (const sort of sorts) {
      const field = fieldFor(sort.fieldMetadataId);
      if (
        !['ASC', 'DESC'].includes(sort.direction) ||
        ['RELATION', 'MORPH_RELATION', 'TS_VECTOR'].includes(field.type)
      )
        throw apiError('Invalid sort');
      service.create('viewSort', { ...parent, ...sort });
    }
  }
  return {
    targetId: view.id,
    before: previous
      ? {
          name: previous.name,
          groupByFieldMetadataId: previous.mainGroupByFieldMetadataId,
          ...current,
        }
      : undefined,
    result: { id: view.id, name: view.name, type: view.type },
  };
};

export const addViewTools = (
  context: RecordQueryContext,
  add: RegisterTool,
  change: RegisterChange,
) => {
  if (!context.permissions.permissionFlags.includes('VIEWS')) return;
  const parent = { objectMetadataId: requiredString };
  add(
    'list_saved_views',
    'List shared table and Kanban views. Supply viewId to include columns, filters and sorts.',
    { ...parent, viewId: optionalString },
    ({ objectMetadataId, viewId }) => {
      const operation = {
        sql: context.sql,
        store: new MetadataStore(context.sql),
      };
      const { object, fieldFor, access } = configurationObject(
        context,
        operation,
        objectMetadataId,
      );
      const views = availableViews(operation, object.id).filter(
        (view) =>
          (!viewId || view.id === viewId) &&
          (!view.mainGroupByFieldMetadataId ||
            !access.unreadableFields.includes(view.mainGroupByFieldMetadataId)),
      );
      return {
        views: views.map(
          ({ id, name, type, mainGroupByFieldMetadataId, updatedAt }) => ({
            id,
            name,
            type,
            objectMetadataId: object.id,
            groupByFieldMetadataId: mainGroupByFieldMetadataId,
            updatedAt,
            ...(viewId ? readSettings(operation, id, fieldFor) : {}),
          }),
        ),
      };
    },
    true,
    'METADATA',
  );
  const field = { fieldMetadataId: requiredString };
  const common = {
    ...parent,
    groupByFieldMetadataId: {
      ...optionalString,
      description: 'SELECT field for Kanban. Changing it regenerates groups.',
    },
    columns: {
      ...inputList('McpViewColumn', { ...field, size: { type: GraphQLInt } }),
      description: 'All visible columns in order. Other columns are hidden.',
    },
    filters: {
      ...inputList('McpViewFilter', {
        ...field,
        operand: requiredString,
        value: optionalString,
      }),
      description:
        'Replace flat AND filters. Use IS, IS_NOT, CONTAINS, DOES_NOT_CONTAIN, IS_EMPTY, IS_NOT_EMPTY, IS_IN_FUTURE, IS_IN_PAST, IS_TODAY, IS_BEFORE, IS_AFTER, LESS_THAN_OR_EQUAL or GREATER_THAN_OR_EQUAL as applicable. Comma-separated choice values or related IDs.',
    },
    sorts: {
      ...inputList('McpViewSort', { ...field, direction: requiredString }),
      description: 'Replace sorts, using ASC or DESC.',
    },
  };
  change(
    'VIEWS',
    'create_saved_view',
    'Create a shared TABLE or KANBAN view. Include at least one column.',
    { ...common, name: requiredString, type: optionalString },
    (operation, { objectMetadataId, type, ...settings }) =>
      applySettings(
        context,
        operation,
        String(objectMetadataId),
        settings,
        undefined,
        String(type ?? 'TABLE'),
      ),
  );
  change(
    'VIEWS',
    'update_saved_view',
    'Edit a shared view. Omitted lists are preserved. Empty filters or sorts clear that list.',
    { ...common, viewId: requiredString, name: optionalString },
    (operation, { objectMetadataId, viewId, ...settings }) =>
      applySettings(
        context,
        operation,
        String(objectMetadataId),
        settings,
        String(viewId),
      ),
  );
};
