import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('chat controls fit the canvas, completed huddles show real summaries, and schedule is separate from send', async ({ page }) => {
  await mockApi(page, undefined, true);
  const packets: string[] = [];
  const events: string[] = [];
  await page.route(/\/socket\.io\//, async route => {
    const request = route.request();
    const respond = (body: string) => route.fulfill({ contentType: 'text/plain', body });
    if (!new URL(request.url()).searchParams.has('sid')) return respond('0{"sid":"demo","upgrades":[],"pingInterval":25000,"pingTimeout":20000}');
    if (request.method() === 'POST') {
      for (const packet of (request.postData() ?? '').split('\x1e')) {
        if (packet.startsWith('40')) packets.push('40{"sid":"studio"}');
        const match = packet.match(/^42(\d+)(\[.*\])$/);
        if (!match) continue;
        const [event, payload] = JSON.parse(match[2]);
        events.push(event);
        const data = event === 'message:pins' ? { channelId: payload.channelId, pins: [] } : event === 'sync' ? { channels: {} } : {};
        packets.push('43' + match[1] + JSON.stringify([{ ok: true, ...data }]));
      }
      return respond('ok');
    }
    if (!packets.length) await new Promise(resolve => setTimeout(resolve, 150));
    return respond(packets.splice(0).join('\x1e') || '6');
  });
  const base = { channel_id:'studio-channel', parent_id:null, author:{id:'maya',username:'Maya',avatar_url:null}, client_msg_id:null, created_at:'2026-12-25T04:00:00Z', edited_at:null, deleted:false, reply_count:0, reactions:[], attachments:[] };
  await page.route('**/api/channels/studio-channel/messages', route => route.fulfill({ json: { items: [
    { ...base, id:'m1', body:'A plan is ready for review.' },
    { ...base, id:'m1-huddle', kind:'huddle', created_at:'2026-12-25T04:01:00Z', body:'A huddle happened. Maya and Leo were in the huddle for 8 minutes.', huddle:{ sessionId:'call-1', startedAt:'2026-12-25T03:52:00Z', endedAt:null } },
    { ...base, id:'m2', created_at:'2026-12-25T04:02:00Z', body:'Thanks for the review.' },
  ], has_more:false }}));
  await page.route('**/api/channels/studio-channel/draft**', r => r.fulfill({ json:null }));
  await page.route('**/api/channels/studio-channel/messages/visibility**', r => r.fulfill({ json:{hiddenIds:[]} }));
  let scheduled: Record<string,unknown> | undefined;
  await page.route('**/api/channels/studio-channel/scheduled', r => { scheduled = r.request().postDataJSON(); return r.fulfill({ json:{} }); });
  await page.goto('/home?s=studio&c=studio-channel');
  const row = page.locator('[data-message-id="m1"]');
  await expect(row).toContainText('A plan is ready for review.');
  await expect(page.getByText('Reconnecting…')).toBeHidden();
  await expect(page.getByText('Huddle completed', { exact:true })).toBeVisible();
  await expect(page.getByText('Maya and Leo were in the huddle for 8 minutes.')).toBeVisible();
  await expect(page.getByText('Huddle in progress')).toHaveCount(0);
  await expect(page.locator('[data-message-id="m2"]').getByRole('link', { name:"Maya's profile" })).toBeVisible();
  await row.hover();
  const control = row.getByRole('button', { name:'Add reaction', exact:true });
  const reading = await row.getByText('A plan is ready for review.').boundingBox();
  const toolbar = await row.getByRole('group', { name:'Message controls' }).boundingBox();
  expect(reading && toolbar && reading.x + reading.width <= toolbar.x + 1).toBeTruthy();
  await control.focus();
  await page.keyboard.press('Enter');
  const picker = page.getByRole('dialog', { name:'Quick reactions' });
  await expect(picker).toBeVisible();
  const bounds = await picker.boundingBox();
  const canvas = await page.getByLabel('Channel messages').boundingBox();
  expect(bounds && canvas && bounds.x >= canvas.x && bounds.x + bounds.width <= canvas.x + canvas.width).toBeTruthy();
  await page.getByRole('button', { name:'React with 👍' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name:'React with ❤️' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => events.includes('reaction:toggle')).toBeTruthy();
  await expect(picker).toBeHidden();

  await page.setViewportSize({width:390,height:844});
  await row.getByRole('button', { name:'Message actions', exact:true }).click();
  await page.getByRole('menuitem', { name:'React', exact:true }).click();
  await expect(page.getByRole('menuitem', { name:'React with 👍' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const textbox = page.getByRole('textbox', { name:'Message' });
  await textbox.fill('Schedule this note');
  await expect(page.getByRole('button', { name:'Send', exact:true })).toBeEnabled();
  const scheduleButton = page.getByRole('button', { name:'Send', exact:true });
  await scheduleButton.press('Alt+Enter');
  const schedulePanel = page.getByRole('region', { name:'Send later', exact:true });
  await expect(schedulePanel).toBeVisible();
  await schedulePanel.getByRole('button', { name:'In 1 hour' }).click();
  await expect.poll(() => scheduled?.body).toBe('Schedule this note');
  expect(Date.parse(scheduled?.sendAt as string)).toBeGreaterThan(Date.now());
  expect(events).not.toContain('message:send');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
