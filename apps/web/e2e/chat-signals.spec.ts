import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('authenticated chat typing signals are scoped, expire, stop on empty input, and show real presence', async ({ page }) => {
  await mockApi(page, undefined, true);
  const packets: string[] = [];
  const sent: string[] = [];
  const push = (event: string, payload: unknown) => packets.push('42' + JSON.stringify([event, payload]));
  await page.route(/\/socket\.io\//, async route => {
    const request = route.request();
    const respond = (body: string) => route.fulfill({ contentType: 'text/plain', body });
    if (!new URL(request.url()).searchParams.has('sid')) return respond('0{"sid":"signals","upgrades":[],"pingInterval":25000,"pingTimeout":20000}');
    if (request.method() === 'POST') {
      for (const packet of (request.postData() ?? '').split('\x1e')) {
        if (packet.startsWith('40')) packets.push('40{"sid":"studio"}');
        const match = packet.match(/^42(\d*)(\[.*\])$/);
        if (!match) continue;
        const [event, payload] = JSON.parse(match[2]);
        sent.push(event);
        const data = event === 'message:pins' ? { channelId: payload.channelId, pins: [] } : event === 'sync' ? { channels: {} } : {};
        if (match[1]) packets.push('43' + match[1] + JSON.stringify([{ ok: true, ...data }]));
      }
      return respond('ok');
    }
    if (!packets.length) await new Promise(resolve => setTimeout(resolve, 100));
    return respond(packets.splice(0).join('\x1e') || '6');
  });
  const maya = { id:'maya', username:'Maya', avatar_url:null };
  const noah = { id:'noah', username:'Noah', avatar_url:null };
  await page.route('**/api/dms', route => route.fulfill({ json: [{
    id:'dm-maya', is_group:false, participants:[{...maya, online:true}], last_message:null, unread:0, created_at:'2026-01-01T00:00:00Z',
  }] }));
  await page.route('**/api/channels/studio-channel/draft**', route => route.fulfill({ json:null }));
  await page.route('**/api/channels/studio-channel/messages/visibility', route => route.fulfill({ json:{hiddenIds:[]} }));
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox', {name:'Message'})).toBeEditable();
  await expect.poll(() => sent.includes('channel:join')).toBeTruthy();
  const status = page.getByTestId('typing-indicator');
  const sendTyping = (user: typeof maya, typing = true, channelId = 'studio-channel') => push('typing', {channelId,user,typing});
  sendTyping({...maya,id:'alice',username:'Alice'});
  sendTyping(noah,true,'someone-else-channel');
  sendTyping(maya);
  await expect(status).toHaveText('Maya is typing…');
  await expect(status.locator('img')).toHaveCount(1);
  sendTyping(noah);
  await expect(status).toHaveText('Maya and Noah are typing…');
  await expect(status.locator('img')).toHaveCount(2);
  await page.setViewportSize({width:390,height:844});
  await expect(status).toHaveText('Maya and Noah are typing…');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  push('message:new', {id:'m1',channel_id:'studio-channel',parent_id:null,author:maya,body:'Hello',client_msg_id:null,created_at:'2026-12-25T04:00:00Z',edited_at:null,deleted:false,reply_count:0,reactions:[],attachments:[]});
  await expect(status).toHaveText('Noah is typing…');
  sendTyping(noah,false);
  await expect(status).toHaveText('');
  sendTyping(maya);
  await expect(status).toHaveText('Maya is typing…');
  await expect(status).toHaveText('',{timeout:7000});
  const input = page.getByRole('textbox',{name:'Message'});
  await input.fill('Test');
  await expect.poll(() => sent.includes('typing:start')).toBeTruthy();
  await input.fill('');
  await expect.poll(() => sent.includes('typing:stop')).toBeTruthy();
  await page.setViewportSize({width:1280,height:900});
  await expect(page.getByTestId('dm-presence')).toHaveText('Online');
  push('presence',{userId:'maya',online:false});
  await expect(page.getByTestId('dm-presence')).toHaveText('Offline');
  await expect(status).toHaveText('');
});
