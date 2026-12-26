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


test('pending realtime events stay in the correct thread while replies load', async ({page})=>{
  await mockApi(page,undefined,true);
  const packets:string[]=[]; let pushed=0;
  await page.route(/\/socket\.io\//,async route=>{
    const request=route.request(),respond=(body:string)=>route.fulfill({contentType:'text/plain',body});
    if(!new URL(request.url()).searchParams.has('sid')) return respond('0{"sid":"thread-race","upgrades":[],"pingInterval":25000,"pingTimeout":20000}');
    if(request.method()==='POST'){
      for(const packet of (request.postData()??'').split('\x1e')){
        if(packet.startsWith('40'))packets.push('40{"sid":"studio"}');
        const match=packet.match(/^42(\d*)(\[.*\])$/);if(!match)continue;
        const [event,payload]=JSON.parse(match[2]);const data=event==='message:pins'?{channelId:payload.channelId,pins:[]}:event==='sync'?{channels:{}}:{};
        if(match[1])packets.push('43'+match[1]+JSON.stringify([{ok:true,...data}]));
      }return respond('ok');
    }
    if(!packets.length)await new Promise(resolve=>setTimeout(resolve,50));
    const batch=packets.splice(0);pushed+=batch.filter(p=>p.startsWith('42')).length;return respond(batch.join('\x1e')||'6');
  });
  const base={channel_id:'studio-channel',author:{id:'maya',username:'Maya',avatar_url:null},client_msg_id:null,created_at:'2026-12-25T04:00:00Z',edited_at:null,deleted:false,reply_count:0,reactions:[],attachments:[]};
  const parent={...base,id:'parent-fixture',parent_id:null,body:'Thread root'};
  let release!:()=>void;let requested=false;const delayed=new Promise<void>(resolve=>{release=resolve});
  await page.route('**/api/messages/parent-fixture/thread',async route=>{requested=true;await delayed;return route.fulfill({json:{parent,items:[],has_more:false}})});
  await page.goto('/home?s=studio&c=studio-channel&t=parent-fixture');
  await expect.poll(()=>requested).toBe(true);
  const push=(payload:unknown)=>packets.push('42'+JSON.stringify(['message:new',payload]));
  push({...base,id:'unrelated-top',parent_id:null,body:'Unrelated channel message'});
  push({...base,id:'unrelated-reply',parent_id:'different-parent',body:'Unrelated thread message'});
  push({...base,id:'relevant-reply',parent_id:parent.id,body:'Correct thread reply'});
  await expect.poll(()=>pushed).toBeGreaterThanOrEqual(3);
  release();const thread=page.getByRole('complementary',{name:'Thread'});
  await expect(thread.getByText('Correct thread reply',{exact:true})).toBeVisible();
  await expect(thread.getByText('Unrelated channel message',{exact:true})).toHaveCount(0);
  await expect(thread.getByText('Unrelated thread message',{exact:true})).toHaveCount(0);
});
