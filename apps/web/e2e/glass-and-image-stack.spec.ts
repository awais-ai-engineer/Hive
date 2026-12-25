import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

async function prepare(page: import('@playwright/test').Page) {
  await mockApi(page, undefined, true);
  const base={channel_id:'studio-channel',parent_id:null,author:{id:'maya',username:'Maya',avatar_url:null},client_msg_id:null,created_at:'2026-12-25T04:00:00Z',edited_at:null,deleted:false,reply_count:0,reactions:[],body:'Design concepts for review.'};
  const image=(n:number)=>({kind:'image',id:`image-${n}`,url:`http://127.0.0.1:${process.env.PLAYWRIGHT_PORT || '3000'}/avatars/space-${n}.svg`,filename:`concept-${n}.svg`,content_type:'image/svg+xml',size:100});
  await page.route('**/api/channels/studio-channel/messages',r=>r.fulfill({json:{items:[{...base,id:'m1',attachments:[image(1),image(2),image(3),{...image(4),viewOnce:true,viewState:'unopened',url:''}]},{...base,id:'m2',created_at:'2026-12-25T04:03:00Z',body:'Single image',attachments:[image(5)]}],has_more:false}}));
  await page.route('**/api/channels/studio-channel/messages/visibility**',r=>r.fulfill({json:{hiddenIds:[]}}));
  await page.route('**/api/channels/studio-channel/draft**',r=>r.fulfill({json:null}));
  await page.goto('/home?s=studio&c=studio-channel');
}

test('liquid glass indicator tracks desktop and keyboard tab switches with elastic lens',async({page})=>{
  await prepare(page);
  const tabs=page.getByRole('tablist',{name:'Channel views'});
  const lens=tabs.locator('.hive-tab-glass');
  await expect(lens).toBeVisible();
  expect(await lens.evaluate(e=>getComputedStyle(e).borderRadius)).toBe('14px');
  const indicator=tabs.locator('.hive-tab-indicator'); const start=await indicator.boundingBox();
  const posts=tabs.getByRole('tab',{name:'Posts'});await posts.click();
  await expect(posts).toHaveAttribute('aria-selected','true');
  expect(await lens.evaluate(e=>e.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(()=>indicator.evaluate(e=>e.getAnimations().some(a=>{const frames=(a.effect as KeyframeEffect)?.getKeyframes();return frames && frames.length>2 && Math.max(...frames.map(f=>Number.parseFloat(String(f.width))))>Math.max(Number.parseFloat(String(frames[0].width)),Number.parseFloat(String(frames.at(-1)?.width)))+8}))).toBeTruthy();
  await expect.poll(async()=>Math.abs((await indicator.boundingBox())!.x-(await posts.boundingBox())!.x)).toBeLessThan(1);
  expect((await indicator.boundingBox())!.x).toBeGreaterThan(start!.x);
  await posts.press('ArrowRight');const docs=tabs.getByRole('tab',{name:'Docs'});await expect(docs).toHaveAttribute('aria-selected','true');
  // Retarget while in motion; the indicator must settle on the most recent tab.
  await docs.press('ArrowRight');const tasks=tabs.getByRole('tab',{name:'Tasks'});await expect(tasks).toHaveAttribute('aria-selected','true');
  await expect.poll(async()=>Math.abs((await indicator.boundingBox())!.x-(await tasks.boundingBox())!.x)).toBeLessThan(1);
  await page.emulateMedia({reducedMotion:'reduce'});
  await tabs.getByRole('tab',{name:'Messages'}).click();await expect(tabs.getByRole('tab',{name:'Messages'})).toHaveAttribute('aria-selected','true');
  expect(await indicator.evaluate(e=>getComputedStyle(e).transitionDuration)).toBe('0s');
  await expect(page.getByRole('button',{name:'Open 3 images'})).toBeVisible();
});

test('stack displays ordinary images only; gallery keyboard, touch targets and single image remain usable',async({page})=>{
  await page.setViewportSize({width:390,height:844});await prepare(page);
  const row=page.locator('[data-message-id="m1"]');const stack=row.getByRole('button',{name:'Open 3 images'});
  await expect(stack).toBeVisible();
  await expect(row.locator('[data-layer]')).toHaveCount(3);
  await expect.poll(()=>row.locator('[data-layer]').evaluateAll(elements=>elements.every(e=>(e as HTMLImageElement).naturalWidth>0))).toBeTruthy();
  await expect(row.getByRole('button',{name:/view once/i})).toBeVisible();
  await expect(page.locator('[data-message-id="m2"]').getByRole('img',{name:'concept-5.svg'})).toBeVisible();
  await page.screenshot({path:'../../output/glass-stack-mobile.png',animations:'disabled',style:'nextjs-portal {display:none}'});
  await stack.click();const dialog=page.getByRole('dialog',{name:'Image gallery'});
  await expect(dialog).toBeVisible();await expect(dialog.getByText('1 of 3')).toBeVisible();
  await dialog.getByRole('button',{name:'Next image'}).click();await expect(dialog.getByText('2 of 3')).toBeVisible();
  await page.keyboard.press('ArrowRight');await expect(dialog.getByText('3 of 3')).toBeVisible();
  await dialog.getByRole('button',{name:'View image 1: concept-1.svg'}).click();await expect(dialog.getByText('1 of 3')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');await expect(dialog).toBeHidden();await expect(stack).toBeFocused();
});
