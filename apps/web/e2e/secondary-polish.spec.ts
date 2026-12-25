import { expect, test } from '@playwright/test';
import { makeSpace, mockApi } from './fixtures';

const studio = makeSpace('studio', 'Studio Team', 'work');
const channel = '/home?s=studio&c=studio-channel';

test('files show a failed request, not a misleading empty collection; retry restores the file view', async ({ page }) => {
  await mockApi(page, [studio], true);
  let failed = true;
  await page.route('**/api/channels/studio-channel/files?*', route => failed
    ? route.fulfill({ status: 503, json: { detail: 'Files temporarily unavailable' } })
    : route.fulfill({ json: { items: [], nextCursor: null, uploaders: [] } }));
  await page.goto(`${channel}&tab=files`);
  await expect(page.getByText('Couldn’t load files', { exact: true })).toBeVisible();
  await expect(page.getByText('No files yet', { exact: true })).toHaveCount(0);
  failed = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No files yet', { exact: true })).toBeVisible();
  await expect(page.getByText('Couldn’t load files', { exact: true })).toHaveCount(0);
});

test('docs retry a failed collection read without creating a document', async ({ page }) => {
  await mockApi(page, [studio], true);
  let failed = true;
  let writes = 0;
  await page.route('**/api/channels/studio-channel/docs', route => {
    if (route.request().method() !== 'GET') writes++;
    return failed ? route.fulfill({ status: 503, json: { detail: 'Docs temporarily unavailable' } })
      : route.fulfill({ json: [] });
  });
  await page.goto(`${channel}&tab=docs`);
  await expect(page.getByText('Couldn’t load documents', { exact: true })).toBeVisible();
  await expect(page.getByText('No docs yet', { exact: true })).toHaveCount(0);
  failed = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No docs yet', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New doc', exact: true })).toHaveCount(1);
  expect(writes).toEqual(0);
});

test('empty feed keeps only one Create Post action and opens the real composer', async ({ page }) => {
  await mockApi(page, [studio], true);
  await page.route('**/api/feed*', route => route.fulfill({ json: { items: [], next_cursor: null } }));
  await page.goto('/feed');
  await expect(page.getByText('No posts yet', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Create (Post|your first post)/i })).toHaveCount(1);
  await page.getByRole('button', { name: 'Create Post', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Create a post' })).toBeVisible();
});

test('settings retry reads after temporary blocked-list failure', async ({ page }) => {
  await mockApi(page, [studio], true);
  let failed = true;
  await page.route('**/api/me/blocks', route => failed
    ? route.fulfill({ status: 503, json: { detail: 'List temporarily unavailable' } })
    : route.fulfill({ json: [] }));
  await page.goto('/settings?section=blocked');
  await expect(page.getByText('List temporarily unavailable', { exact: true })).toBeVisible();
  await expect(page.getByText('No blocked people', { exact: true })).toHaveCount(0);
  failed = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No blocked people', { exact: true })).toBeVisible();
});
