import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('settings remain responsive and notification switches show and persist actual states', async ({ page }, testInfo) => {
  await mockApi(page);
  await page.addInitScript(() => localStorage.setItem('hive:theme','light'));
  let preferences: Record<string,boolean> = {dm:true,mention:true,reply:false,missed_huddle:true,reaction:false,post_comment:true,invite_accepted:false};
  let writes = 0;
  await page.route('**/api/notifications/preferences', async route => {
    if (route.request().method() === 'PUT') {
      writes++;
      preferences = {...preferences, ...route.request().postDataJSON().preferences};
    }
    return route.fulfill({json:{preferences}});
  });
  await page.route('**/api/push/settings', r => r.fulfill({json:{quietStart:null,quietEnd:null,timezone:null}}));
  await page.goto('/settings?section=profile');
  const nav = page.getByRole('navigation',{name:'Settings sections'});
  await expect(nav.getByRole('link',{name:'Profile',exact:true})).toHaveAttribute('aria-current','page');
  await expect(page.getByText('Profile appearance',{exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('profile-desktop.png'),fullPage:true});
  await nav.getByRole('link',{name:'Notifications',exact:true}).click();
  const mentions = page.getByRole('switch',{name:'Mentions',exact:true});
  const reactions = page.getByRole('switch',{name:'Reactions',exact:true});
  await expect(mentions).toHaveAttribute('aria-checked','true');
  await expect(reactions).toHaveAttribute('aria-checked','false');
  await page.screenshot({path:testInfo.outputPath('notifications-desktop.png'),fullPage:true});
  await mentions.click();
  await expect(mentions).toHaveAttribute('aria-checked','false');
  await expect.poll(()=>preferences.mention).toBeFalsy();
  await expect(reactions).toBeEnabled();
  await reactions.focus();
  await page.keyboard.press('Space');
  await expect(reactions).toHaveAttribute('aria-checked','true');
  await expect.poll(()=>preferences.reaction).toBeTruthy();
  expect(writes).toBe(2);
  await page.screenshot({path:testInfo.outputPath('notifications-toggled.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await expect(mentions).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:testInfo.outputPath('notifications-mobile.png'),fullPage:true});
  await nav.getByRole('link',{name:'Profile',exact:true}).click();
  await expect(page.getByText('Profile appearance',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:testInfo.outputPath('profile-mobile.png'),fullPage:true});
});
