import { test, expect } from '@playwright/test';
import { mockApi } from './fixtures';

test('a delayed old workspace request cannot replace active workspace channels', async ({ page }) => {
  await mockApi(page, undefined, true);
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let studioRequested = false;
  await page.route('**/api/spaces/studio/channels', async route => {
    studioRequested = true;
    await delayed;
    await route.fulfill({json:[{id:'studio-channel',space_id:'studio',type:'text',name:'studio-only',topic:null,position:0,unread:0,is_private:false}]});
  });
  await page.route('**/api/spaces/design/channels', route => route.fulfill({json:[{id:'design-channel',space_id:'design',type:'text',name:'design-only',topic:null,position:0,unread:0,is_private:false}]}));
  await page.goto('/home?s=studio');
  await expect.poll(() => studioRequested).toBe(true);
  await page.getByRole('button',{name:'Show space switcher'}).click();
  await page.getByRole('navigation',{name:'Spaces'}).getByRole('button',{name:'Design Team',exact:true}).click();
  await expect(page).toHaveURL(/s=design&c=design-channel/);
  const sidebar=page.getByRole('navigation',{name:'Conversations'});
  await expect(sidebar.getByText('design-only',{exact:true})).toBeVisible();
  release();
  await page.waitForTimeout(500);
  await expect(sidebar.getByText('studio-only',{exact:true})).toHaveCount(0);
  await expect(sidebar.getByText('design-only',{exact:true})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
});

test('an unavailable unread feed exposes retry rather than an endless loading spinner', async ({page}) => {
  await mockApi(page);
  let unavailable = true;
  await page.route('**/api/me/unreads',route=>unavailable ? route.fulfill({status:503,json:{detail:'Temporarily unavailable'}}) : route.fulfill({json:{items:[]}}));
  await page.goto('/home?s=studio&view=unreads');
  await expect(page.getByText('Could not load unread messages',{exact:true})).toBeVisible();
  unavailable=false;
  await page.getByRole('button',{name:'Retry unread messages',exact:true}).click();
  await expect(page.getByText('All caught up',{exact:true})).toBeVisible();
});

test('failed channel list retries and opens a direct link without switching workspace', async ({page}) => {
  await mockApi(page, undefined, true);
  let unavailable=true;
  await page.route('**/api/spaces/studio/channels',route=>unavailable ? route.fulfill({status:503,json:{detail:'Temporarily unavailable'}}) : route.fulfill({json:[{id:'studio-channel',space_id:'studio',type:'text',name:'general',topic:null,position:0,unread:0,is_private:false}]}));
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('button',{name:'Retry channels',exact:true})).toBeVisible();
  unavailable=false;
  await page.getByRole('button',{name:'Retry channels',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
  await expect(page).toHaveURL(/s=studio&c=studio-channel/);
  await expect(page.getByRole('button',{name:'Retry channels',exact:true})).toHaveCount(0);
});

test('cached channels never appear under a different workspace during reload', async ({page}) => {
  await mockApi(page, undefined, true);
  await page.route('**/api/spaces/design/channels',route=>route.fulfill({json:[{id:'design-channel',space_id:'design',type:'text',name:'design-only',topic:null,position:0,unread:0,is_private:false}]}));
  await page.goto('/home?s=design&c=design-channel');
  await expect(page.getByRole('navigation',{name:'Conversations'}).getByText('design-only',{exact:true})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
  let release!:()=>void;
  let requested=false;
  const delayed=new Promise<void>(resolve=>{release=resolve});
  await page.route('**/api/spaces/studio/channels', async route=>{
    requested=true;
    await delayed;
    await route.fulfill({json:[{id:'studio-channel',space_id:'studio',type:'text',name:'studio-only',topic:null,position:0,unread:0,is_private:false}]});
  });
  await page.goto('/home?s=studio');
  await expect.poll(()=>requested).toBe(true);
  await expect(page.getByRole('navigation',{name:'Conversations'}).getByText('design-only',{exact:true})).toHaveCount(0);
  await expect(page).not.toHaveURL(/c=design-channel/);
  release();
  await expect(page).toHaveURL(/s=studio&c=studio-channel/);
});
