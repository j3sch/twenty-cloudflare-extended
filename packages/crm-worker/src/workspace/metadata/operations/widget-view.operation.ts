import { isDefined, isPlainObject } from 'crm-shared/utils';
import { apiError } from '@/shared/errors/api-error.util';
import {
  type RecordLayoutService,
  TABLE_WIDGET_TYPES,
} from '@/workspace/metadata/operations/record-layout.service';
import { type MetadataRow } from '@/workspace/metadata/types/metadata-row.type';

type FieldInput = {
  viewFieldId?: string;
  fieldMetadataId?: string;
  isVisible: boolean;
  position: number;
  size?: number;
  aggregateOperation?: string | null;
};
type GroupInput = Pick<
  MetadataRow<'viewFieldGroup'>,
  'id' | 'name' | 'position' | 'isVisible'
> & { fields: FieldInput[] };
type WidgetViewInput = {
  widgetId: string;
  groups?: GroupInput[];
  fields?: FieldInput[];
  view?: Record<string, unknown>;
  viewFields?: FieldInput[];
  viewFilterGroups?: Partial<MetadataRow<'viewFilterGroup'>>[];
  viewFilters?: Partial<MetadataRow<'viewFilter'>>[];
  viewSorts?: Partial<MetadataRow<'viewSort'>>[];
};

export const saveWidgetView = (
  layouts: RecordLayoutService,
  input: WidgetViewInput,
  fieldsWidget: boolean,
) => {
  const { store, service } = layouts;
  const widget = layouts.widget(input.widgetId);
  const configuration = widget.configuration;
  if (!widget.isActive || !isPlainObject(configuration))
    throw apiError('Invalid widget');
  const layout = layouts.layout(
    layouts.tab(widget.pageLayoutTabId).pageLayoutId,
  );
  let target = widget.objectMetadataId ?? layout.objectMetadataId;
  if (fieldsWidget) {
    if (
      widget.type !== 'FIELDS' ||
      isDefined(input.groups) === isDefined(input.fields)
    )
      throw apiError('Supply groups or fields for a fields widget');
  } else if (
    widget.type === 'FIELD' &&
    configuration.fieldDisplayMode === 'TABLE'
  ) {
    target = layouts.field(
      layout.objectMetadataId,
      configuration.fieldMetadataId,
    ).relationTargetObjectMetadataId;
    if (isDefined(configuration.nestedRelationFieldMetadataId))
      target = layouts.field(
        target,
        configuration.nestedRelationFieldMetadataId,
      ).relationTargetObjectMetadataId;
  } else if (widget.type !== 'RECORD_TABLE')
    throw apiError('Expected a table widget');
  const view = layouts.view(
    configuration.viewId,
    target,
    fieldsWidget ? ['FIELDS_WIDGET'] : TABLE_WIDGET_TYPES,
  );
  service.viewAccess(view);
  const viewId = view.id;
  if (input.view) {
    if (
      input.view.type !== undefined &&
      !TABLE_WIDGET_TYPES.includes(String(input.view.type))
    )
      throw apiError('Invalid table widget view type');
    service.update('view', viewId, input.view);
  }
  const retainedGroups = new Set<string>();
  const retainedFields = new Set<string>();
  const existing = store.findMany('viewField', { viewId, deletedAt: null });
  const saveField = (entry: FieldInput, viewFieldGroupId: string | null) => {
    const current = existing.find((field) =>
      entry.viewFieldId
        ? field.id === entry.viewFieldId
        : field.fieldMetadataId === entry.fieldMetadataId,
    );
    if (
      (entry.viewFieldId && !current) ||
      (current &&
        entry.fieldMetadataId &&
        current.fieldMetadataId !== entry.fieldMetadataId)
    )
      throw apiError('Field belongs to another view');
    const field = layouts.field(
      target,
      current?.fieldMetadataId ?? entry.fieldMetadataId,
    );
    if (retainedFields.has(field.id)) throw apiError('Duplicate view field');
    retainedFields.add(field.id);
    const values = {
      viewFieldGroupId,
      fieldMetadataId: field.id,
      position: entry.position,
      isVisible: entry.isVisible,
      size: entry.size ?? current?.size ?? 150,
      ...(entry.aggregateOperation !== undefined
        ? { aggregateOperation: entry.aggregateOperation }
        : {}),
    };
    if (current) service.update('viewField', current.id, values);
    else service.create('viewField', { ...values, viewId });
  };
  for (const { fields, ...group } of input.groups ?? []) {
    if (retainedGroups.has(group.id)) throw apiError('Duplicate field group');
    retainedGroups.add(group.id);
    const current = store.findById('viewFieldGroup', group.id);
    if (current) {
      if (current.viewId !== viewId)
        throw apiError('Group belongs to another view');
      service.update('viewFieldGroup', group.id, group);
    } else service.create('viewFieldGroup', { ...group, viewId });
    for (const entry of fields) saveField(entry, group.id);
  }
  for (const field of input.fields ?? input.viewFields ?? [])
    saveField(field, null);
  if (fieldsWidget || input.viewFields) {
    for (const field of existing) {
      if (!retainedFields.has(field.fieldMetadataId))
        store.update('viewField', field.id, {
          isVisible: false,
          viewFieldGroupId: null,
          updatedAt: new Date().toISOString(),
        });
    }
  }
  if (fieldsWidget) {
    store.delete(
      'viewFieldGroup',
      store
        .findMany('viewFieldGroup', { viewId })
        .filter((group) => !retainedGroups.has(group.id))
        .map((group) => group.id),
    );
  }
  if (input.viewFilters)
    store.delete(
      'viewFilter',
      store.findMany('viewFilter', { viewId }).map((row) => row.id),
    );
  if (input.viewFilterGroups) {
    if (
      !input.viewFilters &&
      store
        .findMany('viewFilter', { viewId })
        .some((row) => row.viewFilterGroupId)
    )
      throw apiError('Include filters when replacing their groups');
    store.delete(
      'viewFilterGroup',
      store.findMany('viewFilterGroup', { viewId }).map((row) => row.id),
    );
    const groups = input.viewFilterGroups.map((group) => ({
      id: service.create('viewFilterGroup', {
        ...group,
        viewId,
        parentViewFilterGroupId: null,
      }).id,
      parent: group.parentViewFilterGroupId,
    }));
    for (const group of groups)
      if (group.parent)
        service.update('viewFilterGroup', group.id, {
          parentViewFilterGroupId: group.parent,
        });
  }
  for (const filter of input.viewFilters ?? []) {
    layouts.field(target, filter.fieldMetadataId);
    service.create('viewFilter', { ...filter, viewId });
  }
  if (input.viewSorts) {
    store.delete(
      'viewSort',
      store.findMany('viewSort', { viewId }).map((row) => row.id),
    );
    for (const sort of input.viewSorts) {
      layouts.field(target, sort.fieldMetadataId);
      service.create('viewSort', { ...sort, viewId });
    }
  }
  return service.find('view', viewId);
};
