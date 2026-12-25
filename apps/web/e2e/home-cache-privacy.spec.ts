import { test, expect } from '@playwright/test';
import { mockApi } from './fixtures';

test('home session caches for previous accounts and legacy versions are cleared without touching other data', async ({page})=>{
  await mockApi(page,undefined,true);
  await page.route('**/api/auth/logout',route=>route.fulfill({status:204}));
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('cache-fixture-seeded')) return;
    sessionStorage.setItem('cache-fixture-seeded','yes');
    sessionStorage.setItem('hive:home-cache:v1:alice','legacy fixture');
    sessionStorage.setItem('hive:home-cache:v1:former','legacy other account');
    sessionStorage.setItem('hive:home-cache:v2:former','previous account unread cache');
    sessionStorage.setItem('unrelated-app-cache','do not delete');
    sessionStorage.setItem('hive:messages:v1:former:old-channel:channel','previous account history');
    sessionStorage.setItem('hive:messages:v1:alice:unused-channel:channel','legitimate current-account history');
    sessionStorage.setItem('hive:secret:alice:test-key','test secret-device setting');
  });
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
  const remaining=()=>page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith('hive:home-cache:') || key.startsWith('hive:messages:v1:'))).then(keys=>keys.sort());
  await expect.poll(remaining).toEqual(['hive:home-cache:v2:alice','hive:messages:v1:alice:studio-channel:channel','hive:messages:v1:alice:unused-channel:channel']);
  await page.getByRole('button',{name:/Your profile and status/}).click();
  await page.getByRole('menuitem',{name:'Sign out',exact:true}).click();
  await expect(page.getByRole('link',{name:'Log in',exact:true}).first()).toBeVisible();
  await expect.poll(remaining).toEqual([]);
  expect(await page.evaluate(()=>sessionStorage.getItem('unrelated-app-cache'))).toBe('do not delete');
  expect(await page.evaluate(()=>sessionStorage.getItem('hive:secret:alice:test-key'))).toBe('test secret-device setting');
});

test('logout purges an active account cache that existed in the current browser session', async ({page})=>{
  await mockApi(page,undefined,true);
  await page.route('**/api/auth/logout',route=>route.fulfill({status:204}));
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
  await page.evaluate(()=>{
    sessionStorage.setItem('hive:home-cache:v1:alice','synthetic legacy current-account cache');
    sessionStorage.setItem('hive:messages:v1:alice:unused-channel:channel','synthetic cached history');
    sessionStorage.setItem('unrelated-app-cache','do not delete');
  });
  await page.getByRole('button',{name:/Your profile and status/}).click();
  await page.getByRole('menuitem',{name:'Sign out',exact:true}).click();
  await expect(page.getByRole('link',{name:'Log in',exact:true}).first()).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith('hive:home-cache:')||key.startsWith('hive:messages:v1:')))).toEqual([]);
  expect(await page.evaluate(()=>sessionStorage.getItem('unrelated-app-cache'))).toBe('do not delete');
});
