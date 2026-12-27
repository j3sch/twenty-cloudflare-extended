import { isPlainObject } from 'crm-shared/utils';
import { apiError } from '@/shared/errors/api-error.util';
import { isCoreCommandMenuItem } from '@/metadata-api/utils/is-core-command-menu-item.util';
import {
  RecordLayoutService,
  type LayoutInput,
} from '@/workspace/metadata/operations/record-layout.service';
import { type UiMetadataService } from '@/workspace/metadata/operations/ui-metadata.service';
import { saveWidgetView } from '@/workspace/metadata/operations/widget-view.operation';
import { type MetadataRow } from '@/workspace/metadata/types/metadata-row.type';
import standard from '@/workspace/seed/standard-metadata.json';

export const LAYOUT_MUTATIONS = [
  'updatePageLayoutWithTabsAndWidgets',
  'updatePageLayoutWidget',
  'upsertFieldsWidget',
  'upsertViewWidget',
  'resetPageLayoutToDefault',
  'resetPageLayoutWidgetToDefault',
  'resetPageLayoutTabToDefault',
  'updateCommandMenuItem',
  'resetCommandMenuItem',
];

const resetWidget = (
  layouts: RecordLayoutService,
  widget: MetadataRow<'pageLayoutWidget'>,
) => {
  const { store } = layouts;
  const original = isPlainObject(widget.overrides) ? widget.overrides : widget;
  const configuration = original.configuration;
  if (
    widget.isSystemSideEffect &&
    original.type === 'FIELDS' &&
    isPlainObject(configuration) &&
    typeof configuration.viewId === 'string'
  ) {
    const viewId = configuration.viewId;
    const groups = standard.tables.viewFieldGroup.filter(
      (group) => group.viewId === viewId,
    );
    const fields = standard.tables.viewField.filter(
      (field) => field.viewId === viewId,
    );
    const view = layouts.view(viewId, widget.objectMetadataId, [
      'FIELDS_WIDGET',
    ]);
    const currentGroups = store.findMany('viewFieldGroup', { viewId });
    if (fields.length || currentGroups.length) {
      layouts.service.viewAccess(view);
      for (const field of store.findMany('viewField', { viewId })) {
        if (
          field.viewFieldGroupId &&
          !groups.some((group) => group.id === field.viewFieldGroupId)
        )
          store.update('viewField', field.id, { viewFieldGroupId: null });
      }
      store.delete(
        'viewFieldGroup',
        currentGroups.map((group) => group.id),
      );
      for (const group of groups) store.insert('viewFieldGroup', group);
      for (const field of fields) {
        const current = store.findMany('viewField', {
          viewId,
          fieldMetadataId: field.fieldMetadataId,
          deletedAt: null,
        })[0];
        if (current)
          store.update('viewField', current.id, {
            position: field.position,
            size: field.size,
            isVisible: field.isVisible,
            viewFieldGroupId: field.viewFieldGroupId,
          });
      }
    }
  }
  store.update('pageLayoutWidget', widget.id, {
    ...original,
    isActive: widget.isSystemSideEffect,
    overrides: null,
    updatedAt: new Date().toISOString(),
  });
  return layouts.widget(widget.id);
};

const resetLayout = (
  layouts: RecordLayoutService,
  id: string,
  tabId?: string,
) => {
  const { store } = layouts;
  const layout = layouts.layout(id);
  const updatedAt = new Date().toISOString();
  for (const tab of store.findMany('pageLayoutTab', { pageLayoutId: id })) {
    if (!tabId || tab.id === tabId) {
      store.update('pageLayoutTab', tab.id, {
        ...(isPlainObject(tab.overrides) ? tab.overrides : {}),
        overrides: null,
        isActive: tab.isSystemSideEffect,
        updatedAt,
      });
    }
    for (const widget of store.findMany('pageLayoutWidget', {
      pageLayoutTabId: tab.id,
    })) {
      const originalTabId = isPlainObject(widget.overrides)
        ? widget.overrides.pageLayoutTabId
        : widget.pageLayoutTabId;
      if (!tabId || tabId === tab.id || tabId === originalTabId)
        resetWidget(layouts, widget);
    }
  }
  if (tabId) {
    store.update('pageLayout', id, { updatedAt });
    return layouts.tab(tabId);
  }
  const seed = standard.tables.pageLayout.find((row) => row.id === id);
  const object = store.findById('objectMetadata', layout.objectMetadataId!);
  store.update('pageLayout', id, {
    name:
      seed?.name ??
      (layout.type === 'RECORD_FORM'
        ? 'Creation Form'
        : 'Default ' + object?.labelSingular + ' Layout'),
    isFirstTabPinned: seed?.isFirstTabPinned ?? true,
    defaultTabToFocusOnMobileAndSidePanelId:
      seed?.defaultTabToFocusOnMobileAndSidePanelId ?? null,
    updatedAt,
  });
  return layouts.layout(id);
};

export const executeLayoutMutation = (
  service: UiMetadataService,
  name: string,
  id: string,
  input: Record<string, unknown>,
) => {
  const layouts = new RecordLayoutService(service);
  switch (name) {
    case 'updatePageLayoutWithTabsAndWidgets':
      return layouts.save(id, input as LayoutInput);
    case 'updatePageLayoutWidget':
      return layouts.updateWidget(id, input);
    case 'upsertFieldsWidget':
    case 'upsertViewWidget':
      return saveWidgetView(
        layouts,
        input as Parameters<typeof saveWidgetView>[1],
        name === 'upsertFieldsWidget',
      );
    case 'resetPageLayoutWidgetToDefault': {
      const widget = resetWidget(layouts, layouts.widget(id));
      layouts.store.update(
        'pageLayout',
        layouts.tab(widget.pageLayoutTabId).pageLayoutId,
        { updatedAt: widget.updatedAt },
      );
      return widget;
    }
    case 'resetPageLayoutTabToDefault':
      return resetLayout(layouts, layouts.tab(id).pageLayoutId, id);
    case 'resetPageLayoutToDefault':
      return resetLayout(layouts, id);
    case 'updateCommandMenuItem':
    case 'resetCommandMenuItem': {
      const item = layouts.store.findById('commandMenuItem', id);
      if (!item || !isCoreCommandMenuItem(item))
        throw apiError('Command not found', 'NOT_FOUND');
      const reset = name === 'resetCommandMenuItem';
      const original = isPlainObject(item.overrides)
        ? item.overrides
        : {
            isPinned: item.isPinned,
            shortLabel: item.shortLabel,
            position: item.position,
          };
      const patch = reset ? original : input;
      if (
        Object.keys(patch).some(
          (key) => !['id', 'shortLabel', 'position', 'isPinned'].includes(key),
        )
      )
        throw apiError('Unsupported command customization');
      layouts.store.update('commandMenuItem', id, {
        shortLabel:
          patch.shortLabel === undefined
            ? item.shortLabel
            : (patch.shortLabel as string | null),
        position:
          typeof patch.position === 'number' ? patch.position : item.position,
        isPinned:
          typeof patch.isPinned === 'boolean' ? patch.isPinned : item.isPinned,
        overrides: reset ? null : original,
        updatedAt: new Date().toISOString(),
      });
      return layouts.store.findById('commandMenuItem', id);
    }
    default:
      throw apiError('Unknown layout mutation');
  }
};
