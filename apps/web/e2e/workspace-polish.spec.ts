import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('channel shortcuts stay unique and the shared message picker opens', async ({ page }) => {
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  const sidebar = page.getByRole('navigation', { name: 'Conversations' });
  await expect(sidebar.getByRole('button', { name: 'Add channels' })).toHaveCount(1);
  await expect(sidebar.getByText('All files')).toBeHidden();
  await expect(sidebar.getByText('Directories')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Tasks' })).toBeVisible();
  await sidebar.getByRole('button', { name: 'New message' }).click();
  await expect(sidebar.getByRole('combobox', { name: 'Add people' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: 'Feed' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Explore' })).toBeVisible();
});

test('mobile More keeps workspace destinations available', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  const globalNav = page.getByRole('navigation', { name: 'Global navigation' });
  await expect(globalNav).toBeHidden();
  await page.getByRole('button', { name: 'Back to conversations' }).click();
  await expect(globalNav).toBeVisible();
  await page.screenshot({ animations:'disabled', style:'nextjs-portal { display:none }', path:'../../output/playwright/hive-redesigned-home.png' });
  await globalNav.getByRole('button', { name: 'More' }).click();
  const sidebar = page.getByRole('navigation', { name: 'Conversations' });
  for (const label of ['All files', 'Feed', 'Explore']) {
    await expect(page.getByRole('menuitem', {name:label, exact:true})).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await sidebar.getByRole('button', {name:'general',exact:true}).click();
  await expect(page.getByRole('textbox', {name:'Message'})).toBeVisible();
  await expect(globalNav).toBeHidden();
});

test('DMs opens recent chats and keeps the people directory accessible', async ({ page }) => {
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'DMs' }).click();
  await expect(page.getByRole('tab', { name: 'Recent' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'People' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search people' })).toBeVisible();
});

test('rail profile and focus leave one workspace title and a reversible reading mode', async ({ page }) => {
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  const main = page.getByRole('navigation', { name: 'Main' });
  await expect(main.getByRole('button', { name: /Your profile and status/ })).toBeVisible();
  await expect(page.getByText('Studio Team', { exact: true }).filter({ visible: true })).toHaveCount(1);
  const focus = main.getByRole('button', { name: 'Focus mode' });
  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await focus.click();
  await expect(conversations).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await focus.click();
  await expect(conversations).toBeVisible();
});
