import { expect, test } from '@playwright/test';

test('blue H appears on public auth screens and browser icons', async ({ page }) => {
  await page.route('**/api/auth/refresh', route => route.fulfill({ status: 401, json: {} }));
  for (const path of ['login', 'signup']) {
    await page.goto('/' + path);
    await expect(page.locator('form')).toBeVisible();
    await expect(page.locator('link[rel="icon"][type="image/svg+xml"]').first()).toHaveAttribute('href', /icon\.svg/);
    for (const href of await page.locator('link[rel="icon"]').evaluateAll(nodes => nodes.map(node => (node as HTMLLinkElement).href))) {
      expect((await page.request.get(href)).ok()).toBeTruthy();
    }
    for (const width of [1360, 390]) {
      await page.setViewportSize({ width, height: 910 });
      const logo = page.locator('.hive-logo:visible').first();
      await expect(logo).toBeVisible();
      await expect(logo).toHaveAttribute('src', /icon\.svg/);
      await expect.poll(() => logo.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await page.evaluate(() => document.fonts.ready);
      await expect(logo).toBeInViewport();
      await expect.poll(() => logo.evaluate(img => {
        const box = img.getBoundingClientRect();
        return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === img;
      })).toBe(true);
      await page.screenshot({ path: '../../output/playwright/blue-' + path + width + '.png', animations: 'disabled', style: 'nextjs-portal{display:none}' });
    }
  }
});
