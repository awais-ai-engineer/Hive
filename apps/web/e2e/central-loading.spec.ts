import { expect, test, type Page } from '@playwright/test';
import { makeSpace, mockApi } from './fixtures';

function deferred() {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  return { gate, release };
}

async function hold(page: Page, path: string, response: unknown) {
  const request = deferred();
  await page.route(url => url.pathname === path, async route => {
    await request.gate;
    return route.fulfill({ json: response });
  });
  return request.release;
}

async function centered(page: Page, label: string) {
  const canvas = page.locator('.conversation-canvas');
  const loader = canvas.locator('[data-workspace-loader]');
  await expect(loader).toHaveCount(1);
  await expect(loader.getByText(label, {exact: true})).toBeVisible();
  await expect(canvas.locator('.ui-loading-state-section')).toHaveCount(1);
  await expect(canvas.getByLabel('Loading pinned messages')).toHaveCount(0);
  const position = await loader.evaluate(element => {
    const canvas = element.closest('.conversation-canvas')!.getBoundingClientRect();
    const indicator = element.getBoundingClientRect();
    return [Math.abs(indicator.x + indicator.width / 2 - canvas.x - canvas.width / 2),
      Math.abs(indicator.y + indicator.height / 2 - canvas.y - canvas.height / 2)];
  });
  expect(position[0]).toBeLessThan(2);
  expect(position[1]).toBeLessThan(2);
  return loader;
}

test('cold workspace and section loaders share one persistent centered indicator', async ({page}) => {
  const space = makeSpace('studio', 'Studio Team', 'work');
  await mockApi(page, [space], true);
  await page.route('**/api/channels/studio-channel/messages/visibility', route => route.fulfill({json:{hiddenIds:[]}}));
  const releaseChannels = await hold(page, '/api/spaces/studio/channels', [{ id:'studio-channel',space_id:'studio',type:'text',name:'general',topic:null,position:0,unread:0,is_private:false }]);
  const releaseMessages = await hold(page, '/api/channels/studio-channel/messages', {items:[],has_more:false});
  const releasePosts = await hold(page, '/api/channels/studio-channel/posts', {items:[],next_cursor:null});
  const releaseDocs = await hold(page, '/api/channels/studio-channel/docs', []);
  const releaseTasks = await hold(page, '/api/tasks', []);
  const releaseFiles = await hold(page, '/api/channels/studio-channel/files', {items:[],nextCursor:null,uploaders:[]});
  const releases = [releaseChannels,releaseMessages,releasePosts,releaseDocs,releaseTasks,releaseFiles];
  try {
    await page.goto('/home?s=studio&c=studio-channel');
    const loader = await centered(page, 'Opening conversation');
    await loader.evaluate(element => element.setAttribute('data-test-persistent', 'yes'));
    releaseChannels();
    await centered(page, 'Loading messages');
    await expect(loader).toHaveAttribute('data-test-persistent','yes');
    await expect(page.getByText('Reconnecting…',{exact:true})).toHaveCount(0);
    releaseMessages();
    await expect(page.getByText('No messages yet',{exact:true})).toBeVisible();
    await expect(loader).toHaveCount(0);
    const tabs = page.getByRole('tablist',{name:'Channel views'});
    for (const [tab,label,release,empty] of [
      ['Posts','Loading posts',releasePosts,'No posts yet'],
      ['Docs','Loading docs',releaseDocs,'No docs yet'],
      ['Tasks','Loading to-dos',releaseTasks,'No to-dos here yet'],
      ['Files','Loading files',releaseFiles,'No files yet'],
    ] as const) {
      await tabs.getByRole('tab',{name:tab,exact:true}).click();
      await centered(page,label);
      release();
      await expect(page.getByText(empty,{exact:true})).toBeVisible();
      await expect(loader).toHaveCount(0);
    }
  } finally { releases.forEach(release => release()); }
});

test('mobile reload centers the loader and failed posts replace it with retry', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await mockApi(page,[makeSpace('studio','Studio Team','work')],true);
  let healthy=false;
  const request=deferred();
  await page.route('**/api/channels/studio-channel/posts**',async route=>{
    await request.gate;
    return healthy ? route.fulfill({json:{items:[],next_cursor:null}}) : route.fulfill({status:503,json:{detail:'Temporary outage'}});
  });
  try {
    await page.goto('/home?s=studio&c=studio-channel&tab=posts');
    const loader=await centered(page,'Loading posts');
    request.release();
    await expect(page.getByText('Couldn’t load posts',{exact:true})).toBeVisible();
    await expect(loader).toHaveCount(0);
    healthy=true;
    await page.getByRole('button',{name:'Try again'}).click();
    await expect(page.getByText('No posts yet',{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally { request.release(); }
});

test('Opening Hive is centered in the entire viewport while auth is pending', async ({page})=>{
  await mockApi(page,[makeSpace('studio','Studio Team','work')],true);
  const session=deferred();
  await page.route('**/api/auth/refresh',async route=>{await session.gate;return route.fallback()});
  try {
    await page.goto('/home?s=studio&c=studio-channel');
    const opening=page.locator('[data-hive-opening-loader]');
    await expect(opening).toHaveCount(1);
    await expect(opening.getByText('Opening Hive',{exact:true})).toBeVisible();
    for(const viewport of [{width:1280,height:900},{width:390,height:844}]) {
      await page.setViewportSize(viewport);
      const box=(await opening.boundingBox())!;
      expect(Math.abs(box.x+box.width/2-viewport.width/2)).toBeLessThan(2);
      expect(Math.abs(box.y+box.height/2-viewport.height/2)).toBeLessThan(2);
      await expect(opening.locator('.ui-spinner')).toHaveCSS('background-image', /icon\.svg/);
      await page.screenshot({path:'../../output/playwright/blue-opening'+viewport.width+'.png',animations:'disabled',style:'nextjs-portal{display:none}'});
      const spinner=(await opening.locator('.ui-spinner').boundingBox())!;
      expect(Math.abs(spinner.x+spinner.width/2-viewport.width/2)).toBeLessThan(2);
      expect(Math.abs(spinner.y+spinner.height/2-viewport.height/2)).toBeLessThan(25);
    }
    session.release();
    await expect(opening).toHaveCount(0);
    await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
  } finally {session.release()}
});
