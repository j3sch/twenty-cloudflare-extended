import { isDefined, isPlainObject, isValidUuid } from 'crm-shared/utils';
import { apiError } from '@/shared/errors/api-error.util';
import { type UiMetadataService } from '@/workspace/metadata/operations/ui-metadata.service';
import { createUiMetadataRow } from '@/workspace/metadata/operations/utils/create-ui-metadata-row.util';
import { type MetadataRow } from '@/workspace/metadata/types/metadata-row.type';
import { type JsonValue } from '@/workspace/metadata/types/json-value.type';

type Widget = MetadataRow<'pageLayoutWidget'>;
type Tab = MetadataRow<'pageLayoutTab'>;
export type WidgetInput = Pick<
  Widget,
  | 'id'
  | 'title'
  | 'type'
  | 'pageLayoutTabId'
  | 'configuration'
  | 'position'
  | 'objectMetadataId'
> &
  Partial<
    Pick<Widget, 'conditionalDisplay' | 'conditionalAvailabilityExpression'>
  >;
export type TabInput = Pick<
  Tab,
  'id' | 'title' | 'position' | 'icon' | 'layoutMode'
> & { widgets: WidgetInput[] };
export type LayoutInput = Pick<
  MetadataRow<'pageLayout'>,
  'name' | 'objectMetadataId' | 'type'
> & { isFirstTabPinned?: boolean; tabs: TabInput[] };

const validatePosition = (position: JsonValue, mode: string) => {
  if (!isPlainObject(position) || position.layoutMode !== mode)
    throw apiError('Widget position must match tab layout');
  if (mode === 'VERTICAL_LIST') {
    if (
      !Number.isSafeInteger(position.index) ||
      Number(position.index) < 0 ||
      Number(position.index) > 2147483647 ||
      (isDefined(position.heightBehavior) &&
        !['TAB_VIEWPORT', 'FIT_CONTENT'].includes(
          String(position.heightBehavior),
        ))
    )
      throw apiError('Invalid widget position');
    return;
  }
  if (
    mode !== 'GRID' ||
    ['row', 'column', 'rowSpan', 'columnSpan'].some(
      (key) =>
        !Number.isSafeInteger(position[key]) ||
        Number(position[key]) < (key.endsWith('Span') ? 1 : 0) ||
        Number(position[key]) > 2147483647,
    )
  )
    throw apiError('Invalid grid position');
};

export const TABLE_WIDGET_TYPES = [
  'TABLE_WIDGET',
  'LIST_WIDGET',
  'KANBAN_WIDGET',
  'CALENDAR_WIDGET',
];

export class RecordLayoutService {
  constructor(readonly service: UiMetadataService) {
    service.requireFlag('LAYOUTS');
  }

  get store() {
    return this.service.context.store;
  }

  permission(objectMetadataId: string | null) {
    const access = this.service.permissions.objectRecordsPermissions.find(
      (item) => item.objectMetadataId === objectMetadataId,
    );
    if (!access?.canReadAllRecords)
      throw apiError('Object cannot be accessed', 'FORBIDDEN');
    return access;
  }

  layout(id: string) {
    const layout = this.store.findById('pageLayout', id);
    if (
      !layout ||
      layout.deletedAt ||
      !layout.objectMetadataId ||
      !['RECORD_PAGE', 'RECORD_FORM'].includes(layout.type)
    )
      throw apiError('Record layout not found', 'NOT_FOUND');
    this.permission(layout.objectMetadataId);
    return layout;
  }

  tab(id: string) {
    const tab = this.store.findById('pageLayoutTab', id);
    if (!tab || tab.deletedAt)
      throw apiError('Layout tab not found', 'NOT_FOUND');
    this.layout(tab.pageLayoutId);
    return tab;
  }

  widget(id: string) {
    const widget = this.store.findById('pageLayoutWidget', id);
    if (!widget || widget.deletedAt)
      throw apiError('Layout widget not found', 'NOT_FOUND');
    this.tab(widget.pageLayoutTabId);
    return widget;
  }

  field(objectId: string | null, fieldId: unknown) {
    const field =
      typeof fieldId === 'string'
        ? this.store.findById('fieldMetadata', fieldId)
        : undefined;
    if (
      !field?.isActive ||
      field.objectMetadataId !== objectId ||
      this.permission(objectId).unreadableFields.includes(field.id)
    )
      throw apiError('Field is unavailable on this object');
    if (field.relationTargetObjectMetadataId)
      this.permission(field.relationTargetObjectMetadataId);
    return field;
  }

  view(id: unknown, objectId: string | null, types: string[]) {
    if (typeof id !== 'string') throw apiError('Missing widget view');
    const view = this.service.find('view', id);
    if (
      view.objectMetadataId !== objectId ||
      !types.includes(view.type) ||
      view.key === 'INDEX'
    )
      throw apiError('Invalid widget view');
    this.permission(objectId);

    return view;
  }

  validateWidget(
    widget: WidgetInput,
    tab: Tab,
    layout: MetadataRow<'pageLayout'>,
  ) {
    validatePosition(widget.position, tab.layoutMode);
    const config = widget.configuration;
    if (
      !isPlainObject(config) ||
      config.configurationType !== widget.type ||
      JSON.stringify(config).length > 500000
    )
      throw apiError('Invalid widget configuration');
    const owner = layout.objectMetadataId;
    if (
      widget.type !== 'RECORD_TABLE' &&
      widget.objectMetadataId &&
      widget.objectMetadataId !== owner
    )
      throw apiError('Invalid widget object');
    if ((layout.type === 'RECORD_FORM') !== (widget.type === 'FORM_FIELD'))
      throw apiError('Widget does not match layout type');
    switch (widget.type) {
      case 'FIELD': {
        const field = this.field(owner, config.fieldMetadataId);
        if (
          !['CARD', 'FIELD', 'EDITOR', 'TABLE', 'VIEW'].includes(
            String(config.fieldDisplayMode),
          )
        )
          throw apiError('Invalid field display mode');
        let target = field.relationTargetObjectMetadataId;
        if (isDefined(config.nestedRelationFieldMetadataId))
          target = this.field(
            target,
            config.nestedRelationFieldMetadataId,
          ).relationTargetObjectMetadataId;
        if (config.fieldDisplayMode === 'TABLE' || isDefined(config.viewId))
          this.view(config.viewId, target, TABLE_WIDGET_TYPES);
        break;
      }
      case 'FORM_FIELD':
        this.field(owner, config.fieldMetadataId);
        break;
      case 'FIELDS':
        this.view(config.viewId, owner, ['FIELDS_WIDGET']);
        break;
      case 'RECORD_TABLE':
        this.view(config.viewId, widget.objectMetadataId, TABLE_WIDGET_TYPES);
        if (
          isDefined(config.recordLimit) &&
          (!Number.isSafeInteger(config.recordLimit) ||
            Number(config.recordLimit) < 1 ||
            Number(config.recordLimit) > 2147483647)
        )
          throw apiError('Invalid record limit');
        break;
      case 'STANDALONE_RICH_TEXT':
        if (
          !isPlainObject(config.body) ||
          Object.values(config.body).some(
            (value) => isDefined(value) && typeof value !== 'string',
          )
        )
          throw apiError('Invalid rich text');
        break;
      case 'NOTES':
      case 'TASKS':
      case 'FILES':
      case 'TIMELINE':
      case 'FIELD_RICH_TEXT':
        break;
      default:
        throw apiError('Unsupported record widget');
    }
  }

  saveWidget(
    widget: WidgetInput,
    tab: Tab,
    layout: MetadataRow<'pageLayout'>,
    isActive = true,
  ) {
    if (!isValidUuid(widget.id) || widget.pageLayoutTabId !== tab.id)
      throw apiError('Invalid widget parent');
    const before = this.store.findById('pageLayoutWidget', widget.id);
    if (before && this.tab(before.pageLayoutTabId).pageLayoutId !== layout.id)
      throw apiError('Cannot move a widget across layouts');
    if (typeof widget.title !== 'string')
      throw apiError('Invalid widget title');
    this.validateWidget(widget, tab, layout);
    const {
      id,
      title,
      type,
      configuration,
      position,
      pageLayoutTabId,
      objectMetadataId,
    } = widget;
    const values = {
      id,
      title,
      type,
      configuration,
      position,
      pageLayoutTabId,
      objectMetadataId: objectMetadataId ?? null,
      isActive,
      conditionalDisplay:
        widget.conditionalDisplay === undefined
          ? (before?.conditionalDisplay ?? null)
          : widget.conditionalDisplay,
      conditionalAvailabilityExpression:
        widget.conditionalAvailabilityExpression ?? null,
      gridPosition:
        tab.layoutMode === 'GRID'
          ? position
          : (before?.gridPosition ?? {
              row: 0,
              column: 0,
              rowSpan: 1,
              columnSpan: 12,
            }),
    };
    if (before)
      this.store.update('pageLayoutWidget', id, {
        ...values,
        updatedAt: new Date().toISOString(),
        overrides:
          before.overrides ?? (before.isSystemSideEffect ? before : null),
      });
    else
      this.store.insert(
        'pageLayoutWidget',
        createUiMetadataRow('pageLayoutWidget', values),
      );
    return this.store.findById('pageLayoutWidget', id)!;
  }

  updateWidget(
    id: string,
    input: Partial<WidgetInput> & { isActive?: boolean },
  ) {
    const before = this.widget(id);
    const tab = this.tab(input.pageLayoutTabId ?? before.pageLayoutTabId);
    const layout = this.layout(tab.pageLayoutId);
    const updated = this.saveWidget(
      { ...before, ...input, id },
      tab,
      layout,
      input.isActive ?? before.isActive,
    );
    this.store.update('pageLayout', layout.id, {
      updatedAt: updated.updatedAt,
    });
    return updated;
  }

  save(id: string, input: LayoutInput) {
    const layout = this.layout(id);
    if (
      input.objectMetadataId !== layout.objectMetadataId ||
      input.type !== layout.type ||
      !input.name.trim() ||
      !input.tabs.length ||
      input.tabs.length > 100
    )
      throw apiError('Invalid record layout');
    const originalTabs = this.store.findMany('pageLayoutTab', {
      pageLayoutId: id,
    });
    const tabs = new Set<string>();
    const widgets = new Set<string>();
    const updatedAt = new Date().toISOString();
    for (const entry of input.tabs) {
      if (
        !isValidUuid(entry.id) ||
        tabs.has(entry.id) ||
        !entry.title.trim() ||
        !Number.isFinite(entry.position) ||
        !['VERTICAL_LIST', 'GRID'].includes(entry.layoutMode)
      )
        throw apiError('Invalid layout tab');
      tabs.add(entry.id);
      const before = this.store.findById('pageLayoutTab', entry.id);
      if (before && before.pageLayoutId !== id)
        throw apiError('Cannot move a tab across layouts');
      const values = {
        id: entry.id,
        pageLayoutId: id,
        title: entry.title,
        position: entry.position,
        layoutMode: entry.layoutMode,
        icon: entry.icon ?? null,
        isActive: true,
      };
      if (before)
        this.store.update('pageLayoutTab', entry.id, {
          ...values,
          updatedAt,
          overrides:
            before.overrides ?? (before.isSystemSideEffect ? before : null),
        });
      else
        this.store.insert(
          'pageLayoutTab',
          createUiMetadataRow('pageLayoutTab', values),
        );
      const tab = this.tab(entry.id);
      for (const widget of entry.widgets) {
        if (widgets.has(widget.id) || widgets.size >= 500)
          throw apiError('Duplicate or excessive widgets');
        widgets.add(widget.id);
        this.saveWidget(widget, tab, layout);
      }
    }
    for (const tab of originalTabs) {
      for (const widget of this.store.findMany('pageLayoutWidget', {
        pageLayoutTabId: tab.id,
        isActive: true,
      })) {
        if (!widgets.has(widget.id))
          this.store.update('pageLayoutWidget', widget.id, {
            isActive: false,
            updatedAt,
          });
      }
      if (!tabs.has(tab.id))
        this.store.update('pageLayoutTab', tab.id, {
          isActive: false,
          updatedAt,
        });
    }
    this.store.update('pageLayout', id, {
      name: input.name,
      isFirstTabPinned: input.isFirstTabPinned ?? layout.isFirstTabPinned,
      updatedAt,
      defaultTabToFocusOnMobileAndSidePanelId: tabs.has(
        layout.defaultTabToFocusOnMobileAndSidePanelId ?? '',
      )
        ? layout.defaultTabToFocusOnMobileAndSidePanelId
        : null,
    });
    return this.layout(id);
  }
}
