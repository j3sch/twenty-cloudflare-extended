import { expect, test, type Page } from '@playwright/test';

const callTool = async <TResult>(
  page: Page,
  name: string,
  input: Record<string, unknown>,
) => {
  const result = await page.evaluate(
    async (params) => {
      const response = await fetch('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-crm-session-cookie': '1',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params,
        }),
      });
      return await response.json();
    },
    { name, arguments: input },
  );
  expect(result.error).toBeUndefined();
  expect(result.result.isError, JSON.stringify(result.result.content)).toBe(
    false,
  );
  return result.result.structuredContent as TResult;
};
const configure = async <TResult>(
  page: Page,
  name: string,
  input: Record<string, unknown>,
) => {
  const preview = await callTool<{
    confirmationToken: string;
    applied: boolean;
  }>(page, name, input);
  expect(preview.applied).toBe(false);
  return callTool<TResult>(page, name, {
    ...input,
    confirmationToken: preview.confirmationToken,
  });
};

test('a saved MCP view uses a new select field and keeps its filter after reload', async ({
  page,
}) => {
  await page.goto('/objects/companies');
  await expect(
    page.getByRole('button', { name: 'Create Company' }),
  ).toBeVisible();
  const { objects } = await callTool<{
    objects: { id: string; fields: { name: string; id: string }[] }[];
  }>(page, 'get_object_metadata', {
    objectName: 'companies',
    includeFields: true,
  });
  const objectMetadataId = objects[0].id;
  const { fields } = await configure<{ fields: { id: string }[] }>(
    page,
    'create_custom_field',
    {
      objectMetadataId,
      name: 'networkStatus',
      label: 'Network status',
      type: 'SELECT',
      options: [
        { value: 'MET', label: 'Met', color: 'blue' },
        { value: 'ACTIVE', label: 'In touch', color: 'green' },
      ],
    },
  );
  const fieldMetadataId = fields[0].id;
  await callTool(page, 'create_many_companies', {
    records: [
      { name: 'Network Alpha', networkStatus: 'ACTIVE' },
      { name: 'Network Beta', networkStatus: 'MET' },
    ],
  });
  const view = await configure<{ id: string }>(page, 'create_saved_view', {
    objectMetadataId,
    name: 'Active network',
    columns: [
      {
        fieldMetadataId: objects[0].fields.find(
          (field) => field.name === 'name',
        )!.id,
      },
      { fieldMetadataId },
    ],
    filters: [{ fieldMetadataId, operand: 'IS', value: 'ACTIVE' }],
  });
  await page.goto('/objects/companies?viewId=' + view.id);
  await expect(
    page.getByText('Network Alpha', { exact: true }).first(),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText('Network Alpha', { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText('In touch', { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText('Network Beta', { exact: true })).toHaveCount(0);
});
