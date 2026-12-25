import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('Coastal Glass desktop surfaces, keyboard tab shifter and accessible menu actions', async ({ page }) => {
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  const toolbar = page.getByRole('region', { name: 'Workspace toolbar' });
  const rail = page.getByRole('navigation', { name: 'Main' });
  const sidebar = page.getByRole('navigation', { name: 'Conversations' });
  const chrome = await page.evaluate(() => ({
    toolbar: getComputedStyle(document.querySelector('.hive-workspace-toolbar')!).backgroundImage,
    rail: getComputedStyle(document.querySelector('.space-rail')!).backgroundImage,
    sidebar: getComputedStyle(document.querySelector('.home-sidebar .on-sidebar')!).backgroundImage,
  }));
  expect(new Set(Object.values(chrome)).size).toBe(3);
  await expect(toolbar.getByRole('button', { name: 'Search (Ctrl+K)' })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);
  const tabs = page.getByRole('tablist', { name: 'Channel views' });
  const messages = tabs.getByRole('tab', { name: 'Messages' });
  await expect(messages).toHaveAttribute('aria-selected', 'true');
  const indicator = tabs.locator('.hive-tab-indicator');
  await expect(indicator).toBeVisible();
  await messages.focus();
  await messages.press('ArrowRight');
  const posts = tabs.getByRole('tab', { name: 'Posts' });
  await expect(posts).toHaveAttribute('aria-selected', 'true');
  await expect(posts).toBeFocused();
  await posts.press('Home');
  await expect(messages).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await rail.getByRole('button', { name: 'More' }).click();
  for (const label of ['All files', 'Feed', 'Explore']) await expect(page.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Explore' })).toBeHidden();
  await sidebar.getByRole('button', { name: 'New section', exact: true }).click();
  await expect(page.getByRole('dialog', {name:'New section'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name:'New section'})).toBeHidden();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: '../../output/coastal-glass-desktop.png', animations: 'disabled', style: 'nextjs-portal { display:none }' });
});

test('Coastal Glass phone navigation keeps all tabs reachable without overflow', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox',{name:'Message'})).toBeVisible();
  const tabs=page.getByRole('tablist',{name:'Channel views'});
  await expect(tabs.getByRole('tab',{name:'Files'})).toBeVisible();
  await tabs.getByRole('tab',{name:'Files'}).click();
  await expect(tabs.getByRole('tab',{name:'Files'})).toHaveAttribute('aria-selected','true');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await tabs.getByRole('tab',{name:'Messages'}).click();
  await expect(page.getByRole('textbox',{name:'Message'})).toBeVisible();
  await page.screenshot({ path:'../../output/coastal-glass-mobile.png', animations:'disabled', style:'nextjs-portal {display:none}'});
});
