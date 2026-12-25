import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('desktop global navigation stays at the top on tall and short screens, without moving mobile tabs', async ({ page }) => {
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  const rail = page.getByRole('navigation',{name:'Main',exact:true});
  const home = rail.getByText('Home',{exact:true});
  await expect(home).toBeVisible();
  for (const height of [768, 900, 1080]) {
    await page.setViewportSize({width:1440,height});
    const top = await rail.evaluate(el => parseFloat(getComputedStyle(el).paddingTop));
    expect(top).toBeLessThanOrEqual(10);
    const links = await rail.locator('.rail-global > :is(a,button), .rail-global > * > :is(a,button)').count();
    expect(links).toBeGreaterThanOrEqual(4);
    const railBounds = await rail.boundingBox();
    const groupBounds = await rail.locator('.rail-global').boundingBox();
    expect(railBounds && groupBounds && groupBounds.y-railBounds.y).toBeLessThanOrEqual(12);
  }
  await page.setViewportSize({width:390,height:844});
  await expect(rail).toBeHidden();
  await page.getByRole('button', {name:'Back to conversations'}).click();
  await expect(page.getByRole('navigation',{name:'Global navigation'}).getByText('Home',{exact:true})).toBeVisible();
});
