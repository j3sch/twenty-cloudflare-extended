import {
  GraphQLInt,
  GraphQLString,
  GraphQLNonNull,
  type GraphQLInputFieldConfigMap,
} from 'graphql';
import { isDefined, isPlainObject } from 'crm-shared/utils';
import { FieldMetadataType } from 'crm-shared/types';
import { type McpTool } from '@/mcp/types/mcp.type';
import { apiError } from '@/shared/errors/api-error.util';
import { type RecordQueryContext } from '@/workspace/record-api/types/record-query.type';
import { type MetadataOperationContext } from '@/workspace/metadata/types/metadata-operation-context.type';
import { MetadataStore } from '@/workspace/metadata/storage/metadata-store';
import {
  RecordLayoutService,
  type TabInput,
  type WidgetInput,
} from '@/workspace/metadata/operations/record-layout.service';
import { UiMetadataService } from '@/workspace/metadata/operations/ui-metadata.service';
import { createObject } from '@/workspace/metadata/operations/create-object.operation';
import { createField } from '@/workspace/metadata/operations/create-field.operation';
import {
  createObjectUi,
  synchronizeObjectUi,
} from '@/workspace/metadata/operations/utils/synchronize-object-ui.util';

export type MetadataWriter = (
  operation: (context: MetadataOperationContext) => Record<string, unknown>,
) => Record<string, unknown>;
type RegisterTool = (
  name: string,
  description: string,
  fields: GraphQLInputFieldConfigMap,
  execute: McpTool['execute'],
  readOnly: boolean,
  category: string,
) => void;

const required = { type: new GraphQLNonNull(GraphQLString) };
const optional = { type: GraphQLString };
const index = {
  type: GraphQLInt,
  description: 'Zero-based destination position.',
};
const positionOf = (widget: WidgetInput) =>
  isPlainObject(widget.position) ? Number(widget.position.index) : 0;

const readTabs = (
  layouts: RecordLayoutService,
  pageLayoutId: string,
): TabInput[] => {
  const { store } = layouts;
  const page = layouts.layout(pageLayoutId);
  if (page.type !== 'RECORD_PAGE') throw apiError('Expected a record page');
  return store
    .findMany('pageLayoutTab', {
      pageLayoutId,
      isActive: true,
      deletedAt: null,
    })
    .sort((left, right) => left.position - right.position)
    .map(({ id, title, position, icon, layoutMode }) => ({
      id,
      title,
      position,
      icon,
      layoutMode,
      widgets: store
        .findMany('pageLayoutWidget', {
          pageLayoutTabId: id,
          isActive: true,
          deletedAt: null,
        })
        .sort((left, right) => positionOf(left) - positionOf(right)),
    }));
};

const insertAt = <TItem>(items: TItem[], item: TItem, position: unknown) => {
  const destination = position ?? items.length;
  if (
    typeof destination !== 'number' ||
    destination < 0 ||
    destination > items.length
  )
    throw apiError('Invalid destination index');
  items.splice(destination, 0, item);
};

const editLayout = (
  layouts: RecordLayoutService,
  action: string,
  input: Record<string, unknown>,
) => {
  const page = layouts.layout(String(input.pageLayoutId));
  const tabs = readTabs(layouts, page.id);
  if (
    isDefined(input.expectedUpdatedAt) &&
    page.updatedAt !== input.expectedUpdatedAt
  )
    throw apiError('Layout has changed. Read the current layout first.');
  if (action.endsWith('_tab')) {
    const current = tabs.find((tab) => tab.id === input.pageLayoutTabId);
    if (!current && action.startsWith('update')) throw apiError('Unknown tab');
    const tab = current ?? {
      id: crypto.randomUUID(),
      title: '',
      icon: null,
      layoutMode: 'VERTICAL_LIST',
      position: 0,
      widgets: [],
    };
    if (typeof input.title === 'string') tab.title = input.title;
    if (typeof input.icon === 'string') tab.icon = input.icon;
    if (current) tabs.splice(tabs.indexOf(current), 1);
    insertAt(
      tabs,
      tab,
      input.index ??
        (current
          ? tabs.filter((entry) => entry.position < tab.position).length
          : tabs.length),
    );
    tabs.forEach((entry, position) => {
      entry.position = (position + 1) * 10;
    });
    layouts.save(page.id, { ...page, tabs });
    return {
      pageLayoutTabId: tab.id,
      title: tab.title,
      position: tab.position,
    };
  }
  const original = tabs.find((entry) =>
    entry.widgets.some((widget) => widget.id === input.widgetId),
  );
  const destination = tabs.find(
    (entry) => entry.id === (input.pageLayoutTabId ?? original?.id),
  );
  if (
    !destination ||
    destination.layoutMode !== 'VERTICAL_LIST' ||
    (original && original.layoutMode !== 'VERTICAL_LIST')
  )
    throw apiError('Expected a vertical list tab on this page');
  let widget: WidgetInput;
  let previous: number | undefined;
  if (action === 'create_page_layout_widget') {
    const field = layouts.field(page.objectMetadataId, input.fieldMetadataId);
    const duplicate = tabs
      .flatMap((tab) => tab.widgets)
      .find(
        (entry) =>
          entry.type === 'FIELD' &&
          isPlainObject(entry.configuration) &&
          entry.configuration.fieldMetadataId === field.id,
      );
    if (duplicate)
      return {
        widgetId: duplicate.id,
        pageLayoutTabId: duplicate.pageLayoutTabId,
        created: false,
      };
    widget = {
      id: crypto.randomUUID(),
      title: typeof input.title === 'string' ? input.title : field.label,
      type: 'FIELD',
      pageLayoutTabId: destination.id,
      objectMetadataId: page.objectMetadataId,
      position: null,
      configuration: {
        configurationType: 'FIELD',
        fieldMetadataId: field.id,
        fieldDisplayMode: 'CARD',
      },
    };
  } else {
    if (!original) throw apiError('Unknown widget');
    const sourceIndex = original.widgets.findIndex(
      (entry) => entry.id === input.widgetId,
    );
    if (original === destination) previous = sourceIndex;
    widget = original.widgets.splice(sourceIndex, 1)[0];
    widget.pageLayoutTabId = destination.id;
    if (typeof input.title === 'string') widget.title = input.title;
  }
  insertAt(destination.widgets, widget, input.index ?? previous);
  for (const tab of new Set([original, destination])) {
    tab?.widgets.forEach((entry, index) => {
      entry.position = {
        ...(isPlainObject(entry.position) ? entry.position : {}),
        layoutMode: 'VERTICAL_LIST',
        index,
      };
    });
  }
  layouts.save(page.id, { ...page, tabs });
  return {
    widgetId: widget.id,
    pageLayoutTabId: destination.id,
    created: !original,
  };
};

export const addLayoutTools = (
  context: RecordQueryContext,
  add: RegisterTool,
  write: MetadataWriter,
) => {
  const { permissions, sql } = context;
  const readable = (id: unknown) =>
    permissions.objectRecordsPermissions.find(
      (item) => item.objectMetadataId === id && item.canReadAllRecords,
    );
  if (permissions.permissionFlags.includes('DATA_MODEL')) {
    add(
      'create_custom_object',
      'Create a CRM object with its standard fields, record layout and views.',
      {
        nameSingular: required,
        namePlural: required,
        labelSingular: required,
        labelPlural: required,
        icon: optional,
      },
      (input) =>
        write((operation) => {
          const object = createObject(operation, {
            nameSingular: String(input.nameSingular),
            namePlural: String(input.namePlural),
            labelSingular: String(input.labelSingular),
            labelPlural: String(input.labelPlural),
            icon: typeof input.icon === 'string' ? input.icon : 'IconBox',
          });
          createObjectUi(operation, object);
          return { id: object.id, nameSingular: object.nameSingular };
        }),
      false,
      'METADATA',
    );
    add(
      'create_custom_field',
      'Add a nullable TEXT, NUMBER, BOOLEAN, DATE, DATE_TIME or RELATION field. RELATION requires targetObjectMetadataId and targetFieldLabel and creates the inverse field.',
      {
        objectMetadataId: required,
        name: required,
        label: required,
        type: required,
        targetObjectMetadataId: optional,
        targetFieldLabel: optional,
      },
      (input) =>
        write((operation) => {
          const type = [
            FieldMetadataType.TEXT,
            FieldMetadataType.NUMBER,
            FieldMetadataType.BOOLEAN,
            FieldMetadataType.DATE,
            FieldMetadataType.DATE_TIME,
            FieldMetadataType.RELATION,
          ].find((value) => value === input.type);
          if (!type || !readable(input.objectMetadataId))
            throw apiError('Invalid field type or object');
          const relation = type === FieldMetadataType.RELATION;
          if (
            relation &&
            (!readable(input.targetObjectMetadataId) ||
              typeof input.targetFieldLabel !== 'string')
          )
            throw apiError('Invalid relation target');
          const fields = createField(operation, {
            objectMetadataId: String(input.objectMetadataId),
            name: String(input.name),
            label: String(input.label),
            type,
            isNullable: true,
            ...(relation
              ? {
                  relationCreationPayload: {
                    type: 'MANY_TO_ONE',
                    targetObjectMetadataId: String(
                      input.targetObjectMetadataId,
                    ),
                    targetFieldLabel: String(input.targetFieldLabel),
                  },
                }
              : {}),
          });
          for (const objectId of new Set(
            fields.map((field) => field.objectMetadataId),
          ))
            synchronizeObjectUi(
              operation,
              operation.store.findById('objectMetadata', objectId)!,
            );
          return {
            fields: fields.map(({ id, name, objectMetadataId }) => ({
              id,
              name,
              objectMetadataId,
            })),
          };
        }),
      false,
      'METADATA',
    );
  }
  if (!permissions.permissionFlags.includes('LAYOUTS')) return;
  add(
    'list_record_page_layouts',
    'Read record page, tab, widget and field IDs in display order. Optionally filter by objectMetadataId.',
    { objectMetadataId: optional },
    (input) => {
      const store = new MetadataStore(sql);
      const layouts = new RecordLayoutService(
        new UiMetadataService({ sql, store }, permissions),
      );
      return {
        layouts: store
          .findMany('pageLayout', { type: 'RECORD_PAGE', deletedAt: null })
          .filter(
            (page) =>
              readable(page.objectMetadataId) &&
              (!input.objectMetadataId ||
                page.objectMetadataId === input.objectMetadataId),
          )
          .map((page) => ({
            id: page.id,
            name: page.name,
            objectMetadataId: page.objectMetadataId,
            updatedAt: page.updatedAt,
            tabs: readTabs(layouts, page.id).map((tab) => ({
              ...tab,
              widgets: tab.widgets.flatMap((widget) => {
                const fieldMetadataId = isPlainObject(widget.configuration)
                  ? widget.configuration.fieldMetadataId
                  : null;
                if (
                  typeof fieldMetadataId === 'string' &&
                  readable(page.objectMetadataId)?.unreadableFields.includes(
                    fieldMetadataId,
                  )
                )
                  return [];
                return [
                  {
                    id: widget.id,
                    type: widget.type,
                    title: widget.title,
                    position: widget.position,
                    fieldMetadataId,
                  },
                ];
              }),
            })),
          })),
      };
    },
    true,
    'METADATA',
  );
  const common = {
    pageLayoutId: required,
    expectedUpdatedAt: optional,
    index,
    title: optional,
  };
  const register = (
    name: string,
    description: string,
    fields: GraphQLInputFieldConfigMap,
  ) =>
    add(
      name,
      description,
      { ...common, ...fields },
      (input) =>
        write((operation) =>
          editLayout(
            new RecordLayoutService(
              new UiMetadataService(operation, permissions, 'update'),
            ),
            name,
            input,
          ),
        ),
      false,
      'METADATA',
    );
  register(
    'create_page_layout_widget',
    'Add a field card to a record page, returning an existing card for the same field if present.',
    { pageLayoutTabId: required, fieldMetadataId: required },
  );
  register(
    'update_page_layout_widget',
    'Rename or move an existing widget within a record page.',
    { widgetId: required, pageLayoutTabId: optional },
  );
  register(
    'create_page_layout_tab',
    'Add a vertical list tab to a record page.',
    { title: required, icon: optional },
  );
  register(
    'update_page_layout_tab',
    'Rename, reorder or change the icon of a record page tab.',
    { pageLayoutTabId: required, icon: optional },
  );
};
