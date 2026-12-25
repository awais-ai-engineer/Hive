import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockApi } from './fixtures';

async function dragBetween(page: Page, from: Locator, to: Locator, group: Locator, selectedAttribute: string) {
  const a = (await from.boundingBox())!, b=(await to.boundingBox())!;
  const lens=group.locator('.hive-tab-indicator');
  const initial=(await lens.boundingBox())!;
  await page.mouse.move(a.x+a.width/2, a.y+a.height/2);
  await page.mouse.down();
  const target=b.x+b.width/2, mid=(a.x+a.width/2+target)/2;
  await page.mouse.move(mid,a.y+a.height/2,{steps:6});
  await expect(group).toHaveAttribute('data-dragging','true');
  await expect(from).toHaveAttribute(selectedAttribute,'true'); // no change during drag
  const inFlight=(await lens.boundingBox())!;
  expect(Math.abs(inFlight.x-initial.x)).toBeGreaterThan(10);
  await page.mouse.move(target,a.y+a.height/2,{steps:6});
  const moving=(await lens.boundingBox())!;
  expect(Math.abs(moving.x + moving.width/2-target)).toBeLessThan(5);
  await page.mouse.up();
  await expect(to).toHaveAttribute(selectedAttribute,'true');
  await expect.poll(async()=>Math.abs((await lens.boundingBox())!.x-(await to.boundingBox())!.x)).toBeLessThanOrEqual(1.5);
}

test('channel tabs can drag forward and back without switching mid-gesture',async({page})=>{
  await mockApi(page,undefined,true);
  await page.route('**/api/channels/studio-channel/files?**',r=>r.fulfill({json:{items:[],nextCursor:null,uploaders:[]}}));
  await page.goto('/home?s=studio&c=studio-channel');
  const group=page.getByRole('tablist',{name:'Channel views'});
  const messages=group.getByRole('tab',{name:'Messages'});
  const files=group.getByRole('tab',{name:'Files'});
  await expect(messages).toHaveAttribute('aria-selected','true');
  await dragBetween(page,messages,files,group,'aria-selected');
  await expect(page.getByRole('group',{name:'File type'})).toBeVisible();
  await dragBetween(page,files,messages,group,'aria-selected');
  await expect(page.getByRole('textbox',{name:'Message'})).toBeVisible();
  await group.getByRole('tab',{name:'Docs'}).click();
  await expect(group.getByRole('tab',{name:'Docs'})).toHaveAttribute('aria-selected','true');
});

test('file shifter follows finger and filters on release, including keyboard',async({page})=>{
  await mockApi(page,undefined,true);
  const kinds:string[]=[];
  await page.route('**/api/channels/studio-channel/files?**',r=>{kinds.push(new URL(r.request().url()).searchParams.get('kind')??'all');return r.fulfill({json:{items:[],nextCursor:null,uploaders:[]}})});
  await page.goto('/home?s=studio&c=studio-channel&tab=files');
  const group=page.getByRole('group',{name:'File type'});
  const all=group.getByRole('button',{name:'All',exact:true}), docs=group.getByRole('button',{name:'Documents'}), videos=group.getByRole('button',{name:'Videos'});
  await expect(all).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>kinds.length).toBeGreaterThan(0);
  await dragBetween(page,all,docs,group,'aria-pressed');
  await expect.poll(()=>kinds.at(-1)).toBe('file');
  expect(kinds.filter(k=>k==='image'||k==='video')).toHaveLength(0);
  await docs.press('ArrowLeft');
  await expect(videos).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>kinds.at(-1)).toBe('video');
});

test('mobile touch drag moves the active option and commits only on touch end', async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();
  await mockApi(page,undefined,true);
  await page.route('**/api/channels/studio-channel/files?**',r=>r.fulfill({json:{items:[],nextCursor:null,uploaders:[]}}));
  await page.goto('/home?s=studio&c=studio-channel&tab=files');
  const group=page.getByRole('group',{name:'File type'});
  const all=group.getByRole('button',{name:'All',exact:true}), videos=group.getByRole('button',{name:'Videos'});
  await expect(all).toHaveAttribute('aria-pressed','true');
  const a=(await all.boundingBox())!, b=(await videos.boundingBox())!;
  const cdp=await context.newCDPSession(page);
  const begin={x:a.x+a.width/2,y:a.y+a.height/2};
  const end={x:b.x+b.width/2,y:begin.y};
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[begin]});
  for(let i=1;i<=6;i++) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:begin.x+(end.x-begin.x)*i/6,y:begin.y}]});
  await expect(group).toHaveAttribute('data-dragging','true');
  await expect(all).toHaveAttribute('aria-pressed','true');
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect(videos).toHaveAttribute('aria-pressed','true');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await context.close();
});
