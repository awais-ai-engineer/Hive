import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('a cached thread parent is not shown before visibility validation and hidden parent is not saved again', async ({page})=>{
  await mockApi(page,undefined,true);
  const parent={id:'parent-fixture',channel_id:'studio-channel',parent_id:null,author:{id:'maya',username:'Maya',avatar_url:null},client_msg_id:null,created_at:'2026-12-25T04:00:00Z',edited_at:null,deleted:false,reply_count:0,reactions:[],attachments:[],body:'Hidden synthetic parent'};
  const key='hive:messages:v1:alice:studio-channel:parent-fixture';
  await page.addInitScript(({key,parent})=>{
    sessionStorage.setItem(key,JSON.stringify({messages:[],parent,hasOlder:false}));
  },{key,parent});
  await page.route('**/api/messages/parent-fixture/thread',route=>route.fulfill({json:{parent,items:[],has_more:false}}));
  let visibilityRequested=false;
  let release!:()=>void;
  const delayed=new Promise<void>(resolve=>{release=resolve});
  await page.route('**/api/channels/studio-channel/messages/visibility**',async route=>{
    if(new URL(route.request().url()).searchParams.getAll('ids').includes(parent.id)){
      visibilityRequested=true;
      await delayed;
      return route.fulfill({json:{hiddenIds:[parent.id]}});
    }
    return route.fulfill({json:{hiddenIds:[]}});
  });
  await page.goto('/home?s=studio&c=studio-channel&t=parent-fixture');
  await expect.poll(()=>visibilityRequested).toBe(true);
  await expect(page.getByText('Hidden synthetic parent',{exact:true})).toHaveCount(0);
  release();
  await expect.poll(()=>page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)??'{}').parent,key)).toBeNull();
  await expect(page.getByText('Hidden synthetic parent',{exact:true})).toHaveCount(0);
});
