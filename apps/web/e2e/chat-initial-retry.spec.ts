import { test, expect } from '@playwright/test';
import { mockApi } from './fixtures';

test('a chat whose first history request failed can recover once without resending anything', async ({page}) => {
  await mockApi(page,undefined,true);
  let unavailable=true;
  let reads=0;
  const packets:string[]=[];
  const events:string[]=[];
  await page.route(/\/socket\.io\//,async route=>{
    const request=route.request();
    const respond=(body:string)=>route.fulfill({contentType:'text/plain',body});
    if (!new URL(request.url()).searchParams.has('sid')) return respond('0{"sid":"retry-fixture","upgrades":[],"pingInterval":25000,"pingTimeout":20000}');
    if(request.method()==='POST') {
      for(const packet of (request.postData()??'').split('\x1e')){
        if(packet.startsWith('40')) packets.push('40{"sid":"retry-studio"}');
        const match=packet.match(/^42(\d+)(\[.*\])$/);
        if(!match) continue;
        const [event,payload]=JSON.parse(match[2]);events.push(event);
        packets.push('43'+match[1]+JSON.stringify([{ok:true,...(event==='sync'?{channels:{}}:event==='message:pins'?{channelId:payload.channelId,pins:[]}:{})}]));
      }
      return respond('ok');
    }
    if(!packets.length) await new Promise(resolve=>setTimeout(resolve,100));
    return respond(packets.splice(0).join('\x1e')||'6');
  });
  const message={id:'recover-message',channel_id:'studio-channel',parent_id:null,author:{id:'maya',username:'Maya',avatar_url:null},client_msg_id:null,created_at:'2026-12-25T04:00:00Z',edited_at:null,deleted:false,reply_count:0,reactions:[],attachments:[],body:'Recovered history'};
  await page.route('**/api/channels/studio-channel/messages',route=>{
    reads++;
    return unavailable ? route.fulfill({status:503,json:{detail:'History temporarily unavailable'}}) : route.fulfill({json:{items:[message],has_more:false}});
  });
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByText('History temporarily unavailable',{exact:true})).toBeVisible();
  await expect(page.getByText('No messages yet',{exact:true})).toHaveCount(0);
  unavailable=false;
  await page.getByRole('button',{name:'Retry loading messages',exact:true}).click();
  await expect(page.getByText('Recovered history',{exact:true})).toHaveCount(1);
  await expect(page.getByText('History temporarily unavailable',{exact:true})).toHaveCount(0);
  await expect.poll(()=>events.includes('sync')).toBeTruthy();
  expect(reads).toBe(2);
  expect(events).not.toContain('message:send');
});
