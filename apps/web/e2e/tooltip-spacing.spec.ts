import { test, expect } from '@playwright/test';
import { makeSpace, mockApi } from './fixtures';

test('conversation tooltips never cover their neighboring controls', async ({page}) => {
  await mockApi(page, [makeSpace('studio','Studio Team','work')], true);
  await page.goto('/home?s=studio&c=studio-channel');
  const targets = [
    page.getByRole('button', {name: /^Disappearing messages:/}),
    page.getByRole('button', {name: 'Star this conversation'}),
    page.getByRole('button', {name: /^Notifications:/}),
  ];
  for (const target of targets) await expect(target).toBeVisible();
  for (const target of targets) {
    await target.hover();
    const tip = page.locator('.hive-tooltip[data-state$="open"]');
    await expect(tip).toBeVisible();
    await expect(tip).toHaveAttribute('data-side','bottom');
    await expect(tip).toHaveCSS('pointer-events','none');
    const pop = await tip.boundingBox();
    expect(pop).not.toBeNull();
    for (const sibling of targets) {
      const box = await sibling.boundingBox();
      expect(box).not.toBeNull();
      expect(pop!.y).toBeGreaterThanOrEqual(box!.y + box!.height);
    }
    await page.mouse.move(500,300);
    await expect(tip).toHaveCount(0);
  }
  const bell = targets[2];
  await bell.hover();
  await expect(page.locator('.hive-tooltip[data-state$="open"]')).toBeVisible();
  await bell.click();
  await expect(page.getByRole('menu',{name:'Notifications'})).toBeVisible();
  await expect(page.locator('.hive-tooltip[data-state$="open"]')).toHaveCount(0);
});

test('New section uses the section mark without losing its create flow', async ({page}) => {
  await mockApi(page, [makeSpace('studio','Studio Team','work')], true);
  await page.goto('/home?s=studio&c=studio-channel');
  const action = page.getByRole('button',{name:'New section',exact:true});
  await expect(action).toBeVisible();
  await expect(action.locator('svg[data-hive-icon="sectionAdd"] .section-add-mark')).toHaveCount(1);
  await action.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
