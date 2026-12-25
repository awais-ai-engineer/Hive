import { expect, test } from '@playwright/test';
import { makeSpace, mockApi } from './fixtures';

test('public landing provides a real onboarding path and labeled policy drafts on desktop and phone', async ({ page }) => {
  await page.route('**/api/auth/refresh', route => route.fulfill({ status: 401, json: { detail: 'Sign in required' } }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Good work starts with a conversation.' })).toBeVisible();
  await expect(page.getByText('Illustrative workspace · Sample content')).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Create a workspace' }).first()).toHaveAttribute('href', '/signup?next=%2Fspaces%2Fnew');
  await expect(page.getByRole('main').getByRole('link', { name: 'Create a community' })).toHaveAttribute('href', '/signup?next=%2Fspaces%2Fnew%3Ftype%3Dcommunity');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.getByRole('main').getByRole('link', { name: 'Privacy Policy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy Policy', exact: true })).toBeVisible();
  await expect(page.getByText('This text is a template and must be reviewed by a legal professional before launch.')).toBeVisible();
  await page.goto('/');
  await page.getByRole('main').getByRole('link', { name: 'Explore communities' }).first().click();
  await expect(page).toHaveURL(/\/login\?next=%2Fspaces/);
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByRole('link', { name: 'Create an account', exact: true }).click();
  await expect(page).toHaveURL(/\/signup\?next=%2Fspaces/);
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
});

test('workspace and user illustrated defaults are local and stable; custom icons override fallback', async ({ page }) => {
  await mockApi(page, [
    makeSpace('studio', 'Studio Team', 'work'),
    makeSpace('design', 'Design Team', 'work', { iconUrl: '/uploads/custom-space.svg' }),
  ]);
  await page.route('**/uploads/custom-space.svg', route => route.fulfill({ contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="teal"/></svg>' }));
  await page.goto('/');
  await expect(page).toHaveURL(/\/home/);
  const profile = page.getByRole('button', { name: /Your profile and status:/ });
  const portrait = profile.locator('img');
  await expect(portrait).toHaveAttribute('src', /\/avatars\/person-[1-4]\.svg$/);
  const initialSrc = await portrait.getAttribute('src');
  await expect.poll(() => portrait.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Show space switcher' }).click();
  const strip = page.getByRole('navigation', { name: 'Spaces' });
  const fallback = strip.getByRole('button', { name: 'Studio Team', exact: true }).locator('img');
  await expect(fallback).toHaveAttribute('src', /\/avatars\/space-[1-6]\.svg$/);
  await expect.poll(() => fallback.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(strip.getByRole('button', { name: 'Design Team', exact: true }).locator('img')).toHaveAttribute('src', /\/uploads\/custom-space\.svg$/);
  await page.reload();
  await expect(profile.locator('img')).toHaveAttribute('src', initialSrc!);
});
