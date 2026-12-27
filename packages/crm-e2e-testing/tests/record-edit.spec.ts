import { expect, test } from '@playwright/test';
import { postBackendGraphQL } from '../lib/requests/post-backend-graphql';

test('edit one person, then update only the two selected people', async ({
  page,
}) => {
  test.setTimeout(80000);
  await page.goto('/objects/people');
  await expect(
    page.getByRole('button', { name: 'Create Person' }),
  ).toBeVisible();
  const result = await postBackendGraphQL<{ createPeople: { id: string }[] }>({
    page,
    data: {
      query:
        'mutation { createPeople(data:[{name:{firstName:"Ana",lastName:"Rivers"},jobTitle:"Editor"},{name:{firstName:"Max",lastName:"Stone"},jobTitle:"Writer"},{name:{firstName:"Mara",lastName:"Grove"},jobTitle:"Pilot"}]){id}}',
    },
  });
  expect(result.body.errors).toBeUndefined();
  const people = result.body.data!.createPeople;
  await page.goto('/object/person/' + people[0].id);
  await page
    .getByRole('button', { name: 'Edit field values', exact: true })
    .click({ timeout: 15000 });
  const title = page.getByRole('textbox', { name: 'Job Title', exact: true });
  await expect(title).toHaveText('Editor');
  await title.fill('Author');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(title).toHaveCount(0);
  await page.goto('/objects/people');
  await expect(page.getByText('Author', { exact: true })).toBeVisible();
  const rowFor = (name: string) =>
    page
      .getByRole('link', { name, exact: true })
      .locator('xpath=ancestor::*[.//*[@aria-label="Select row"]][1]');
  for (const name of ['Ana Rivers', 'Max Stone']) {
    const row = rowFor(name);
    await row
      .getByRole('checkbox', { name: 'Select row' })
      .click({ timeout: 8000 });
  }
  await page
    .getByRole('button', { name: /^Update( People)?$/ })
    .first()
    .click({ timeout: 8000 });
  await title.fill('Founder', { timeout: 8000 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page
    .getByRole('button', { name: 'Update records', exact: true })
    .click();
  await expect(title).toHaveCount(0);
  await page.reload();
  for (const [name, job] of [
    ['Ana Rivers', 'Founder'],
    ['Max Stone', 'Founder'],
    ['Mara Grove', 'Pilot'],
  ]) {
    await expect(rowFor(name)).toContainText(job);
  }
});
