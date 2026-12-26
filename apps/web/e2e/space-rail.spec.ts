import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { makeSpace, mockApi } from './fixtures';

test('one space hides the strip and the current tile opens the shared space menu', async ({ page }) => {
  await mockApi(page, [makeSpace('solo', 'Solo Studio', 'work')]);
  await page.goto('/home');
  await expect(page.locator('.rail-switcher-width')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.getByRole('button', { name: 'Show space switcher' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Current space: Solo Studio' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByText('12 members')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Invite people' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Switch space' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Add a space' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect((await new AxeBuilder({ page }).include('[aria-label="Main"]').analyze()).violations).toEqual([]);
});

test('two-space strip toggles, switches by tile and Cmd+2, and remains in sync with sidebar', async ({ page }) => {
  const { errors } = await mockApi(page);
  await page.goto('/home');
  const strip = page.locator('.rail-switcher-width nav[aria-label="Spaces"]');
  const rail = page.getByRole('navigation', { name: 'Conversations' });
  await expect(page.locator('.rail-switcher-width')).toHaveAttribute('aria-hidden', 'true');
  await page.getByRole('button', { name: 'Show space switcher' }).click();
  await expect(strip).toBeVisible();
  await expect(strip.getByRole('button', { name: 'Studio Team' })).toHaveAttribute('aria-current', 'page');
  await strip.getByRole('button', { name: 'Garden Club', exact: true }).click();
  await expect(page).toHaveURL(/s=garden/);
  await expect(rail.getByRole('button', { name: 'Current space: Garden Club' })).toBeVisible();
  await expect(rail.getByText('Garden Club', { exact: true })).toBeVisible();
  await page.keyboard.press('Meta+2');
  await expect(page).toHaveURL(/s=design/);
  await expect(rail.getByRole('button', { name: 'Current space: Design Team' })).toBeVisible();
  const toggle = page.getByRole('button', { name: 'Hide space switcher' });
  await toggle.click();
  await expect(page.locator('.rail-switcher-width')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.getByRole('button', { name: 'Show space switcher' })).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(page.locator('.rail-switcher-width')).toHaveAttribute('aria-hidden', 'true');
  await page.keyboard.press('Control+Shift+S');
  await expect(page.getByRole('navigation', { name: 'Spaces' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.rail-switcher-width')).toHaveAttribute('aria-hidden', 'true');
  expect(errors).toEqual([]);
});

test('space shortcuts do not steal key presses from text fields', async ({ page }) => {
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio');
  const message = page.getByRole('textbox', { name: 'Message' });
  await expect(message).toHaveAttribute('contenteditable', 'true');
  await message.focus();
  await expect(message).toBeFocused();
  await page.keyboard.press('Meta+2');
  await expect(page).toHaveURL(/s=studio/);
  await message.fill('hello');
  await expect(message).toHaveText('hello');
  await message.blur();
  await page.keyboard.press('Meta+2');
  await expect(page).toHaveURL(/s=design/);
});

test('workspace actions live beside a single sidebar title', async ({ page }) => {
  await mockApi(page);
  await page.goto('/home');
  const header = page.locator('.space-sidebar-heading');
  await expect(header.getByRole('button', { name: 'Current space: Studio Team' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Create' })).toBeVisible();
  const toolbar = page.getByRole('region', { name: 'Workspace toolbar' });
  await expect(toolbar.getByRole('button', { name: 'Search (Ctrl+K)', exact: true })).toHaveCount(1);
  await expect(toolbar.getByText('Studio Team', {exact:true}).filter({visible:true})).toHaveCount(0);
  await page.getByRole('button', { name: 'Show space switcher' }).click();
  await page.getByRole('button', { name: 'Hide space switcher' }).click();
  await expect(page.locator('.rail-switcher-width')).toHaveAttribute('aria-hidden', 'true');
  await page.getByRole('button', { name: 'Show space switcher' }).click();
  await toolbar.getByRole('button', { name: 'Search (Ctrl+K)', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Current space: Studio Team' }).click();
  await expect(page.getByRole('menuitem', { name: 'Space settings', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Invite people' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.mouse.move(1200, 800);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  for (const dark of [false, true]) {
    await page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark);
    await expect(header.getByRole('button', { name: 'Current space: Studio Team' })).toBeVisible();
    await toolbar.screenshot({ path: `../../output/playwright/workspace-header-${dark ? 'dark' : 'light'}.png` });
  }
});

test('keyboard sorting persists within a group; rail and strip pass axe', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const api = await mockApi(page);
  await page.goto('/home');
  await page.getByRole('button', { name: 'Show space switcher' }).click();
  const strip = page.getByRole('navigation', { name: 'Spaces' });
  await strip.getByRole('button', { name: 'Studio Team' }).focus();
  await page.keyboard.press('Space');
  await expect(strip.getByRole('button', { name: 'Studio Team' })).toHaveAttribute('aria-pressed', 'true');
  // Wait for dnd-kit to measure the newly opened strip, then move the picked tile.
  await expect(strip.getByRole('status').first()).toContainText('droppable area studio');
  await page.keyboard.press('ArrowDown');
  await expect(strip.getByRole('status').first()).toContainText('design');
  await page.keyboard.press('Space');
  await expect.poll(() => api.saved.length).toBe(1);
  expect(api.saved[0]).toEqual(['design', 'studio', 'garden']);
  await page.reload();
  await expect(strip.locator('.space-row').first()).toHaveAttribute('aria-label', 'Design Team');
  for (const selector of ['[aria-label="Spaces"]', '[aria-label="Main"]']) {
    expect((await new AxeBuilder({ page }).include(selector).analyze()).violations).toEqual([]);
  }
  for (const button of await page.locator('[aria-label="Spaces"] button, [aria-label="Main"] button').all()) {
    const bounds = await button.boundingBox();
    if (bounds) { expect(bounds.width).toBeGreaterThanOrEqual(40); expect(bounds.height).toBeGreaterThanOrEqual(40); }
  }
});

test('390px mobile sheet switches spaces and the five-tab bar includes More', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await page.goto('/home');
  await expect(page.locator('.rail-shell')).toBeHidden();
  await expect(page.locator('.rail-switcher-width')).toBeHidden();
  await expect(page.locator('.rail-mobile-trigger')).toHaveText('Studio Team');
  await expect(page.locator('.rail-mobile-trigger img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Current space: Studio Team' }).click();
  const sheet = page.getByRole('dialog', { name: 'Your spaces' });
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.grid').first()).toHaveCSS('grid-template-columns', /^(\S+ ){3}\S+$/);
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
  await sheet.getByRole('button', { name: 'Studio Team', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Space settings', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Garden Club', exact: true }).click();
  await expect(page).toHaveURL(/s=garden/);
  await expect(sheet).not.toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Global navigation' }).getByRole('button', { name: 'More' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('zero spaces still has useful empty-state actions', async ({ page }) => {
  await mockApi(page, []);
  await page.goto('/home');
  await expect(page.getByRole('link', { name: 'Continue', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('link', { name: /Create a workspace/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Explore communities/ })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('link', { name: /Create a workspace/ })).toBeVisible();
});

async function connectedWorkspace(page: Page, withRecap = false, empty = false) {
  const events: string[] = [];
  await mockApi(page, undefined, true);
  // Simulate the connected workspace for screenshots without a live server.
  const packets: string[] = [];
  await page.route(/\/socket\.io\//, async route => {
    const request = route.request();
    const query = new URL(request.url()).searchParams;
    const respond = (body: string) => route.fulfill({ contentType: 'text/plain', body });
    if (!query.has('sid')) return respond('0{"sid":"demo","upgrades":[],"pingInterval":25000,"pingTimeout":20000}');
    if (request.method() === 'POST') {
      for (const packet of (request.postData() ?? '').split('\x1e')) {
        if (packet.startsWith('40')) packets.push('40{"sid":"studio"}');
        const match = packet.match(/^42(\d+)(\[.*\])$/);
        if (!match) continue;
        const [event, payload] = JSON.parse(match[2]);
        if (event.startsWith('call:')) events.push(event);
        const data = event === 'call:join' ? { sessionId: 'session', peers: [], iceServers: [], startedAt: new Date().toISOString() }
          : event === 'message:pins' ? { channelId: payload.channelId, pins: [] }
          : event === 'sync' ? { channels: {} } : {};
        packets.push('43' + match[1] + JSON.stringify([{ ok: true, ...data }]));
      }
      return respond('ok');
    }
    if (!packets.length) await new Promise(resolve => setTimeout(resolve, 150));
    return respond(packets.splice(0).join('\x1e') || '6');
  });
  await page.addInitScript(() => localStorage.setItem('hive:theme', 'dark'));
  await page.route('**/api/spaces/studio/channels', r => r.fulfill({json:['launch','design','engineering','leadership'].map((name,i)=>({id:name==='launch'?'studio-channel':`studio-${name}`,space_id:'studio',type:'text',name,topic:null,position:i,unread:i===1?2:0,is_private:name==='leadership'}))}));
  const messages = ['Finalized the launch plan. Please review the updated timeline.','Looks good! I added a few notes on positioning.','I’ll sync with design on the final build.'].map((body,i)=>({id:`msg-0${i}`,channel_id:'studio-channel',parent_id:null,author:{id:`person-${i}`,username:['Maya','Leo','Sam'][i],avatar_url:null},body,client_msg_id:null,created_at:`2026-12-25T04:0${i}:00Z`,edited_at:null,deleted:false,reply_count:0,reactions:[],attachments:[]}));
  await page.route('**/api/messages/msg-00/thread**', route => route.fulfill({ json: {
    parent: messages[0], items: [{ ...messages[1], id: 'reply-01', parent_id: 'msg-00', body: 'Ready for review.' }], has_more: false,
  } }));
  const recap = { ...messages[1], kind: 'huddle', body: 'A huddle happened.', huddle: {
    sessionId: 'completed', startedAt: '2026-12-25T03:30:00Z', endedAt: '2026-12-25T04:01:00Z',
    sharedNotes: { state: 'ready', partial: true, engine: 'groq', model: 'openai/gpt-oss-20b', points: ['The team reviewed launch readiness.'],
      decisions: ['Launch on Tuesday'], actions: ['Maya will send the checklist.'] },
  } };
  await page.route('**/api/channels/studio-channel/messages',r=>r.fulfill({json:{items:empty ? [] : withRecap ? [messages[0], recap] : messages,has_more:false}}));
  await page.route('**/api/channels/studio-channel/draft**',r=>r.fulfill({json:null}));
  await page.route('**/api/channels/studio-channel/messages/visibility**',r=>r.fulfill({json:{hiddenIds:[]}}));
  await page.goto('/home?s=studio&c=studio-channel');
  if (empty) await expect(page.getByRole('heading', {name: /Make #launch yours/})).toBeVisible();
  else await expect(page.getByText(messages[0].body)).toBeVisible();
  await expect(page.getByText('Reconnecting…')).toBeHidden();
  return events;
}

test('channel members see a shared AI recap without generating it themselves', async ({ page }) => {
  await connectedWorkspace(page, true);
  const recap = page.getByRole('region', { name: 'AI meeting notes' });
  await expect(recap.getByText('Launch on Tuesday')).toBeVisible();
  await expect(recap.getByText('Maya will send the checklist.')).toBeVisible();
  await expect(recap.getByText(/Generated by free Groq AI/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate AI meeting notes' })).toHaveCount(0);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await recap.scrollIntoViewIfNeeded();
    await page.screenshot({ animations: 'disabled', style: 'nextjs-portal {display:none}', path: `../../output/playwright/ai-recap-${width}.png` });
  }
  await page.getByRole('button', { name: 'Start a huddle', exact: true }).click();
  const consent = page.getByRole('button', { name: 'AI meeting notes', exact: true });
  await expect(consent).toHaveAttribute('aria-pressed', 'false');
  await consent.click();
  await expect(page.getByText(/Transcribe my mic for participants/)).toBeVisible();
  const external = page.getByRole('checkbox', { name: /Allow free Groq AI/ });
  await expect(external).not.toBeChecked();
  await external.check();
  await expect(external).toBeChecked();
  await consent.click();
  await consent.click();
  await expect(external).not.toBeChecked();
  await page.keyboard.press('Escape');
});

test('Huddle preview stays private until Join on desktop and mobile', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => {
      const context = new AudioContext();
      return context.createMediaStreamDestination().stream;
    } } });
  });
  const events = await connectedWorkspace(page);
  // The Next.js dev badge covers the bottom-left microphone on small screens.
  await page.addStyleTag({ content: 'nextjs-portal { display: none }' });
  const start = page.getByRole('button', { name: 'Start a huddle', exact: true });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await start.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Camera is off')).toBeVisible();
    await expect(page.getByRole('status', { name: 'Outgoing Huddle' })).toHaveCount(0);
    await page.screenshot({ animations: 'disabled', path: `../../output/playwright/approved-huddle-${width}.png` });
    if (width === 390) await dialog.getByRole('button', { name: 'Cancel' }).click();
    else await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(events).toEqual([]);
  }
  await start.click();
  await page.getByRole('button', { name: 'Mute microphone', exact: true }).click();
  await page.getByRole('button', { name: 'Join huddle', exact: true }).click();
  await expect.poll(() => events.filter(event => ['call:join', 'call:ring'].includes(event))).toEqual(['call:join', 'call:ring']);
  await expect(page.getByRole('dialog', { name: /Huddle in/ })).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: '../../output/playwright/approved-huddle-active.png' });
  const notes = page.getByRole('button', { name: 'Meeting notes', exact: true });
  await notes.click();
  await expect(page.getByRole('dialog', { name: 'AI meeting notes' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Meeting notes' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await notes.click();
  await expect(page.getByRole('button', { name: 'Include my speech' })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('toolbar spans the shell and search remains available on mobile without duplicated controls', async ({ page }) => {
  await connectedWorkspace(page);
  const toolbar = page.getByRole('region', { name: 'Workspace toolbar' });
  const search = page.getByRole('button', { name: 'Search (Ctrl+K)', exact: true });
  await expect(search).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);
  const bounds = await toolbar.boundingBox();
  expect(bounds?.x).toBe(0);
  expect(bounds?.width).toBe(1280);
  await search.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.mouse.move(900, 800);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  const screenshot = (name: string) => page.screenshot({ animations: 'disabled', style: 'nextjs-portal { display:none }', path: `../../output/playwright/hive-redesigned-${name}.png` });
  await screenshot('desktop');
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await screenshot('light');
  await page.getByRole('article').first().hover();
  await page.getByRole('button', { name: 'Reply in thread' }).first().click();
  const thread = page.getByRole('complementary', { name: 'Thread' });
  await expect(thread.getByText('Ready for review.')).toBeVisible();
  await page.mouse.move(0, 0);
  await screenshot('thread');
  await thread.getByRole('button', { name: 'Close thread' }).click();
  await expect(thread).toBeHidden();
  await page.setViewportSize({width:390,height:844});
  await expect(toolbar).toBeHidden();
  await expect(page.getByRole('button',{name:'Back to conversations'})).toBeVisible();
  await expect(search).toBeVisible();
  await expect(page.locator('.rail-shell')).toBeHidden();
  await search.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.mouse.move(160, 700);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await screenshot('mobile');
  await page.getByRole('button', {name:'Conversation options'}).click();
  await expect(page.getByRole('button', {name:'Star this conversation'})).toBeVisible();
  await page.getByRole('button', {name:'Conversation options'}).click();
  await page.getByRole('button', { name: 'Message actions', exact: true }).first().click();
  await expect(page.getByRole('menuitem', { name: 'Reply in thread' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Save', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'React', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /React with/ }).first()).toBeVisible();
});

test('workspace welcome and Files preserve media access without a separate Photos tab', async ({ page }) => {
  await connectedWorkspace(page, false, true);
  const requests: (string | null)[] = [];
  await page.route('**/api/channels/studio-channel/files?*', route => {
    requests.push(new URL(route.request().url()).searchParams.get('kind'));
    return route.fulfill({ json: { items: [], nextCursor: null, uploaders: [] } });
  });
  const filter = page.getByRole('searchbox', { name: 'Find a conversation' });
  await filter.fill('engineering');
  await expect(page.getByRole('button', { name: 'launch', exact: true })).toBeHidden();
  await filter.press('Escape');
  await filter.blur();
  const welcome = page.getByRole('heading', { name: /Make #launch yours/ });
  await expect(welcome).toBeVisible();
  await expect(page.getByRole('link',{name:/Make a team guide/})).toHaveAttribute('href',/tab=docs/);
  await expect(page.getByRole('button',{name:/Set the tone/})).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 940 });
    await welcome.scrollIntoViewIfNeeded();
    await page.mouse.move(0,0);
    await page.screenshot({ path: '../../output/playwright/harbor-' + width + '.png', animations: 'disabled', style: 'nextjs-portal{display:none}' });
    await expect(page.getByRole('tab', { name: 'Photos' })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Files' }).click();
    await expect(page.getByText('No files yet')).toBeVisible();
    expect(requests.at(-1)).toBeNull();
    await page.getByRole('tab', { name: 'Messages' }).click();
    await expect(welcome).toBeVisible();
  }
});
