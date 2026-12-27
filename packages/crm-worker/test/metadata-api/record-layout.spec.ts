import { beforeAll, expect, it } from 'vitest';
import seed from '@/workspace/seed/standard-metadata.json';
import {
  client,
  clearCoreTestDatabase,
  prepareWorkspace,
  setupCoreTestDatabase,
} from '../utils/auth-test.util';
import { metadataRequest } from '../utils/event-stream-test.util';
import { runInNewWorkspace } from '../utils/run-in-new-workspace.util';
import { createRecordIdentity } from '../utils/record-query-test.util';

const connection = client();
const company = seed.tables.objectMetadata.find(
  (row) => row.nameSingular === 'company',
)!;
const fieldId = company.labelIdentifierFieldMetadataId!;
const page = seed.tables.pageLayout.find(
  (row) => row.objectMetadataId === company.id && row.type === 'RECORD_PAGE',
)!;
const tabs = seed.tables.pageLayoutTab
  .filter((row) => row.pageLayoutId === page.id)
  .map(({ id, position, title, icon, layoutMode }) => ({
    id,
    position,
    title,
    icon,
    layoutMode,
    widgets: seed.tables.pageLayoutWidget
      .filter((row) => row.pageLayoutTabId === id)
      .map(
        ({
          id,
          title,
          type,
          objectMetadataId,
          configuration,
          position,
          pageLayoutTabId,
        }) => ({
          id,
          title,
          type,
          objectMetadataId,
          configuration,
          position,
          pageLayoutTabId,
        }),
      ),
  }));
const home = tabs.find((tab) => tab.title === 'Home')!;
const selection =
  'id name tabs {id title widgets {id title type position {... on PageLayoutWidgetVerticalListPosition {index}}}}';
type Page = {
  id: string;
  name: string;
  tabs: {
    id: string;
    title: string;
    widgets: { id: string; title: string; type: string }[];
  }[];
};
const read = async () =>
  (
    await metadataRequest<{ getPageLayout: Page }>(
      connection,
      'query($id:String!){getPageLayout(id:$id){' + selection + '}}',
      { id: page.id },
    )
  ).getPageLayout;
const save =
  'mutation($id:String!,$input:UpdatePageLayoutWithTabsInput!){updatePageLayoutWithTabsAndWidgets(id:$id,input:$input){' +
  selection +
  '}}';
const inputFor = (extra: Record<string, unknown>) => ({
  id: page.id,
  input: {
    name: page.name,
    type: page.type,
    objectMetadataId: company.id,
    isFirstTabPinned: true,
    tabs: tabs.map((tab) =>
      tab === home ? { ...tab, widgets: [...tab.widgets, extra] } : tab,
    ),
  },
});
const reset = () =>
  metadataRequest(
    connection,
    'mutation($id:String!){resetPageLayoutToDefault(id:$id){id}}',
    { id: page.id },
  );

beforeAll(async () => {
  await setupCoreTestDatabase();
  await clearCoreTestDatabase();
  await prepareWorkspace(connection);
});

it('persists a card, rejects cross-object references atomically and restores the default layout', async () => {
  const initial = await read();
  const card = {
    id: crypto.randomUUID(),
    title: 'Company name',
    type: 'FIELD',
    pageLayoutTabId: home.id,
    objectMetadataId: company.id,
    position: { layoutMode: 'VERTICAL_LIST', index: 3 },
    configuration: {
      configurationType: 'FIELD',
      fieldMetadataId: fieldId,
      fieldDisplayMode: 'CARD',
    },
  };
  const result = await metadataRequest<{
    updatePageLayoutWithTabsAndWidgets: Page;
  }>(connection, save, inputFor(card));
  const saved = await read();
  expect(saved).toEqual(result.updatePageLayoutWithTabsAndWidgets);
  expect(saved.tabs.flatMap((tab) => tab.widgets)).toContainEqual(
    expect.objectContaining({ id: card.id, title: card.title }),
  );
  const bad = inputFor({
    ...card,
    configuration: {
      ...card.configuration,
      fieldMetadataId: seed.tables.objectMetadata.find(
        (row) => row.nameSingular === 'person',
      )!.labelIdentifierFieldMetadataId,
    },
  });
  bad.input.tabs[0].title = 'Must roll back';
  const invalid = await connection.request(save, bad);
  expect(invalid.result.errors?.[0].message).toContain('Field');
  expect(await read()).toEqual(saved);
  await metadataRequest(
    connection,
    'mutation($id:String!){updatePageLayoutWidget(id:$id,input:{title:"New title"}){id}}',
    { id: card.id },
  );
  expect(
    (await read()).tabs
      .flatMap((tab) => tab.widgets)
      .find((row) => row.id === card.id)?.title,
  ).toBe('New title');
  await metadataRequest(
    connection,
    'mutation($id:String!){resetPageLayoutTabToDefault(id:$id){id}}',
    { id: home.id },
  );
  expect(await read()).toEqual(initial);
  await metadataRequest(connection, save, inputFor(card));
  await reset();
  expect(await read()).toEqual(initial);
});

it('updates field groups, switches back to ungrouped fields and restores default groups', async () => {
  const widget = home.widgets.find((row) => row.type === 'FIELDS')!;
  const field = seed.tables.viewField.find(
    (row) => row.viewId === widget.configuration.viewId,
  )!;
  const mutation =
    'mutation($input:UpsertFieldsWidgetInput!){upsertFieldsWidget(input:$input){viewFieldGroups{id name} viewFields{id viewFieldGroupId}}}';
  const group = {
    id: crypto.randomUUID(),
    name: 'Contacts',
    position: 1,
    isVisible: true,
    fields: [{ viewFieldId: field.id, isVisible: true, position: 0 }],
  };
  const grouped = await metadataRequest(connection, mutation, {
    input: { widgetId: widget.id, groups: [group] },
  });
  expect(grouped).toMatchObject({
    upsertFieldsWidget: {
      viewFieldGroups: [{ name: 'Contacts' }],
      viewFields: expect.arrayContaining([
        expect.objectContaining({ id: field.id, viewFieldGroupId: group.id }),
      ]),
    },
  });
  const flat = await metadataRequest(connection, mutation, {
    input: { widgetId: widget.id, fields: group.fields },
  });
  expect(flat).toMatchObject({ upsertFieldsWidget: { viewFieldGroups: [] } });
  await metadataRequest(
    connection,
    'mutation($id:String!){resetPageLayoutWidgetToDefault(id:$id){id}}',
    { id: widget.id },
  );
  const restored = await metadataRequest(
    connection,
    'query($id:String!){getView(id:$id){viewFieldGroups{name}}}',
    { id: field.viewId },
  );
  expect(restored).toMatchObject({
    getView: { viewFieldGroups: expect.arrayContaining([{ name: 'General' }]) },
  });
});

it('saves embedded table columns, grouped filters and sorts', async () => {
  const { createView } = await metadataRequest<{ createView: { id: string } }>(
    connection,
    'mutation($input:CreateViewInput!){createView(input:$input){id}}',
    {
      input: {
        name: 'Company table',
        icon: 'IconTable',
        objectMetadataId: company.id,
        type: 'TABLE_WIDGET',
      },
    },
  );
  const widgetId = crypto.randomUUID();
  await metadataRequest(
    connection,
    save,
    inputFor({
      id: widgetId,
      title: 'Table',
      type: 'RECORD_TABLE',
      pageLayoutTabId: home.id,
      objectMetadataId: company.id,
      position: { layoutMode: 'VERTICAL_LIST', index: 3 },
      configuration: {
        configurationType: 'RECORD_TABLE',
        viewId: createView.id,
      },
    }),
  );
  const groupId = crypto.randomUUID();
  const input = {
    widgetId,
    viewFields: [
      { fieldMetadataId: fieldId, isVisible: true, position: 0, size: 204 },
    ],
    viewFilterGroups: [{ id: groupId, logicalOperator: 'OR' }],
    viewFilters: [
      {
        fieldMetadataId: fieldId,
        viewFilterGroupId: groupId,
        value: 'CRM',
        operand: 'IS',
      },
    ],
    viewSorts: [{ fieldMetadataId: fieldId, direction: 'DESC' }],
  };
  const mutation =
    'mutation($input:UpsertViewWidgetInput!){upsertViewWidget(input:$input){viewFields{size} viewFilters{value} viewSorts{direction} viewFilterGroups{id}}}';
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(
      await metadataRequest(connection, mutation, { input }),
    ).toMatchObject({
      upsertViewWidget: {
        viewFields: [{ size: 204 }],
        viewFilters: [{ value: 'CRM' }],
        viewSorts: [{ direction: 'DESC' }],
        viewFilterGroups: [{ id: groupId }],
      },
    });
  }
  await reset();
});

it('pins, relabels, reorders and resets an action', async () => {
  const item = seed.tables.commandMenuItem.find(
    (row) => row.isActive && !row.isPinned && !row.payload,
  )!;
  const updated = await metadataRequest(
    connection,
    'mutation($input:UpdateCommandMenuItemInput!){updateCommandMenuItem(input:$input){shortLabel position isPinned}}',
    {
      input: { id: item.id, position: 13, shortLabel: 'Test', isPinned: true },
    },
  );
  expect(updated).toMatchObject({
    updateCommandMenuItem: { shortLabel: 'Test', position: 13, isPinned: true },
  });
  const original = await metadataRequest(
    connection,
    'mutation($id:UUID!){resetCommandMenuItem(id:$id){shortLabel position isPinned}}',
    { id: item.id },
  );
  expect(original).toMatchObject({
    resetCommandMenuItem: {
      shortLabel: item.shortLabel,
      position: item.position,
      isPinned: false,
    },
  });
});

it('rejects layout changes by members without layout permissions', async () =>
  runInNewWorkspace((_, instance) => {
    const identity = createRecordIdentity(instance);
    const result = JSON.parse(
      instance.executeMetadataMutation(
        'resetPageLayoutToDefault',
        JSON.stringify({ id: page.id }),
        identity,
      ),
    );
    expect(result.errors[0].extensions.code).toBe('FORBIDDEN');
  }));
