import { expect, test } from '@playwright/test';
import { postBackendGraphQL } from '../lib/requests/post-backend-graphql';

test('saving a field card changes the layout for both companies after reload', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto('/objects/companies');
  await expect(
    page.getByRole('button', { name: 'Create Company' }),
  ).toBeVisible();
  const result = await postBackendGraphQL<{
    createCompanies: { id: string }[];
  }>({
    page,
    data: {
      query:
        'mutation {createCompanies(data:[{name:"First layout company"},{name:"Second layout company"}]){id}}',
    },
  });
  expect(result.body.errors).toBeUndefined();
  const [first, second] = result.body.data!.createCompanies;
  await page.goto('/object/company/' + first.id);
  await expect(page.getByTestId('record-fields-widget')).toBeVisible();
  await page.getByRole('button', { name: 'Command Menu', exact: true }).click();
  await expect(
    page.getByText('Selection: First layout company', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Edit Layout', exact: true })
    .press('Enter');
  await page
    .getByRole('button', { name: /Single field with smart formats/ })
    .first()
    .click();
  const title = page.getByRole('textbox', { name: 'Field Widget' });
  await title.fill('Layout test card');
  await expect(title).toHaveValue('Layout test card');
  await title.press('Enter');
  await expect(
    page.getByText('Layout test card', { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Cancel', exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByText('Layout test card', { exact: true }),
  ).toBeVisible();
  await page.goto('/object/company/' + second.id);
  await expect(
    page.getByText('Layout test card', { exact: true }),
  ).toBeVisible();
});
