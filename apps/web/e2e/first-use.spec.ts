import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';
test('a confirmed empty account gets a separate welcome and choice on desktop and mobile', async ({page})=>{
  await mockApi(page,[]);
  await page.goto('/home');
  await expect(page.getByRole('heading',{name:/Good work/})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'Main',exact:true})).toHaveCount(0);
  await page.getByRole('link',{name:'Continue',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Where will you work?'})).toBeVisible();
  await expect(page.getByRole('link',{name:/Create a workspace/})).toHaveAttribute('href','/spaces/new');
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByRole('link',{name:/Explore communities/})).toBeVisible();
});
test('a failed space load is not a confirmed empty account',async ({page})=>{
  await mockApi(page,[]);
  await page.route('**/api/me/spaces',r=>r.fulfill({status:503,json:{detail:'Could not fetch your workspaces'}}));
  await page.goto('/home');
  await expect(page.getByRole('alert').filter({hasText:'Could not fetch your workspaces'})).toBeVisible();
  await expect(page.getByRole('heading',{name:/Good work/})).toHaveCount(0);
});
test('scheduled deep link opens the right tab with the current drag instructions', async ({page})=>{
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&view=drafts&drafttab=scheduled');
  await expect(page.getByRole('tab',{name:'Scheduled',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(page.getByText('Nothing scheduled',{exact:true})).toBeVisible();
  await expect(page.getByText(/Drag Send to the right/)).toBeVisible();
});
