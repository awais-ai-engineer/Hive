import {expect,test} from '@playwright/test';
import {mockApi,makeSpace} from './fixtures';
test('owner can discover the catalog, use native workflows, and access admin without a fake connection',async({page})=>{
 await mockApi(page,undefined,true);
 for(const route of ['webhooks','bots','commands','workflows'])await page.route('**/api/spaces/*/'+route,r=>r.fulfill({json:[]}));
 await page.route('**/api/spaces/*/integrations',r=>r.fulfill({json:{storage_configured:true,callback_url:'https://hive.test/api/auth/integrations/callback',items:[{id:'drive',name:'Google Drive',configured:false,approved:false,status:'setup_required',has_connection:false,action:'View file names',scopes:['drive.metadata.readonly'],mode:'oauth',resource_label:null,last_checked_at:null}]}}));
 await page.goto('/home?s=studio&view=tools');
 await expect(page.getByRole('heading',{name:'Discover apps',exact:true})).toBeVisible();
 const label=page.getByRole('navigation',{name:'Main',exact:true}).getByRole('link',{name:'Agents & tools',exact:true}).locator('.rail-tools-label');
 await expect(label).toBeVisible();
 expect(await label.locator(':scope > span').allTextContents()).toEqual(['Agents','&','Tools']);
 const bounds=await label.boundingBox();
 const rail=await page.getByRole('navigation',{name:'Main',exact:true}).boundingBox();
 expect(bounds&&rail&&bounds.x>=rail.x&&bounds.x+bounds.width<=rail.x+rail.width).toBe(true);
 await expect(page.locator('img[src="/integrations/drive.svg"]')).toBeVisible();
 await page.getByRole('textbox',{name:'Search apps'}).fill('Google Drive');
 await expect(page.getByRole('heading',{name:'Google Drive',exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Zoom',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'View Google Drive',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'Google Drive'});
 await expect(modal.getByText('Coming soon',{exact:true})).toBeVisible();
 await expect(modal.getByText(/developer credentials|authorized file|webhook|documentation/i)).toHaveCount(0);
 await expect(modal.locator('img[src="/integrations/drive.svg"]')).toBeVisible();
 await expect(page.getByText('Client secret',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Connect account'})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await page.getByRole('link',{name:'Workflows',exact:true}).click();
 await expect(page.getByRole('button',{name:/Daily stand-up reminder/})).toBeVisible();
 await page.getByRole('navigation',{name:'Main',exact:true}).getByText('Admin',{exact:true}).click();
 await expect(page.getByRole('heading',{name:'Workspace administration',exact:true})).toBeVisible();
 await expect(page.locator('.ct-admin-grid').getByRole('link',{name:/Manage members/})).toHaveAttribute('href','/s/studio/members');
});
test('non-admin cannot access administration and app management routes are not called',async({page})=>{
 await mockApi(page,[makeSpace('studio','Studio Team','work',{my_role:'member',role:'member'})],true);
 const requests:string[]=[];page.on('request',r=>{if(/\/api\/spaces\/studio\/(bots|webhooks|workflows|commands)$/.test(r.url())) requests.push(r.url())});
 await page.goto('/home?s=studio&view=admin');
 await expect(page.getByText('Only workspace owners and admins can access administration.')).toBeVisible();
 await expect(page.getByRole('navigation',{name:'Main',exact:true}).getByText('Admin',{exact:true})).toHaveCount(0);
 expect(requests).toEqual([]);
});
test('navigation customization hides desktop items, restores them, and persists account-scoped preferences',async({page})=>{
 await mockApi(page,undefined,true);
 await page.goto('/home?s=studio&view=tools');
 const main=page.getByRole('navigation',{name:'Main',exact:true});
 await main.getByRole('button',{name:'More',exact:true}).click();
 await page.getByText('Customize navigation',{exact:true}).click();
 await page.getByRole('switch',{name:'Show DMs'}).click();
 await expect(main.getByText('DMs',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Move Agents & tools up'}).click();
 await page.keyboard.press('Escape');
 await page.reload();
 await expect(main.getByText('DMs',{exact:true})).toHaveCount(0);
 await main.getByRole('button',{name:'More',exact:true}).click();
 await expect(page.getByText('DMs',{exact:true}).last()).toBeVisible();
 await page.getByText('Customize navigation',{exact:true}).click();
 await page.getByRole('button',{name:'Reset defaults'}).click();
 await page.keyboard.press('Escape');
 await expect(main.getByText('DMs',{exact:true})).toBeVisible();
});

test('workspace Photos links open Files; community Photos remains accessible',async({page})=>{
 await mockApi(page,[makeSpace('studio','Studio Team','work'),makeSpace('garden','Garden Club','community')],true);
 const requests:string[]=[];
 await page.route('**/api/channels/*/files?*',route=>{requests.push(new URL(route.request().url()).searchParams.get('kind')??'all');return route.fulfill({json:{items:[],nextCursor:null,uploaders:[]}})});
 await page.goto('/home?s=studio&c=studio-channel&tab=photos');
 await expect(page.getByRole('tab',{name:'Photos'})).toHaveCount(0);
 await expect(page.getByRole('tab',{name:'Files'})).toHaveAttribute('aria-selected','true');
 await expect(page.getByText('No files yet')).toBeVisible();
 expect(requests.at(-1)).toBe('all');
 await page.goto('/home?s=garden&c=garden-channel&tab=photos');
 await expect(page.getByRole('tab',{name:'Photos'})).toHaveAttribute('aria-selected','true');
 await expect(page.getByText('No photos yet')).toBeVisible();
 expect(requests.at(-1)).toBe('image');
});


test('connector UI reflects authorization state and reads provider data only on explicit action',async({page})=>{
 await mockApi(page,undefined,true);
 let status='approval_required', approved=false, reads=0;
 await page.route('**/api/spaces/studio/integrations', r=>r.fulfill({json:{storage_configured:true,callback_url:'https://hive.test/api/auth/integrations/callback',items:[{id:'calendar',name:'Google Calendar',configured:true,approved,status,has_connection:status==='connected',action:'View upcoming events',mode:'oauth',resource_label:null,scopes:['calendar.events.readonly'],last_checked_at:null}]}}));
 await page.route('**/api/spaces/studio/integrations/calendar/approval',async r=>{approved=true;status='ready';await r.fulfill({json:{approved:true}})});
 await page.route('**/api/spaces/studio/integrations/calendar/items',async r=>{reads++;await r.fulfill({json:{items:[{title:'Synthetic event',detail:'Tomorrow'}],checked_at:'2026-12-26T00:00:00Z'}})});
 await page.goto('/home?s=studio&view=tools');
 await page.getByRole('textbox',{name:'Search apps'}).fill('Google Calendar');
 await page.getByRole('button',{name:'Connect to Google Calendar',exact:true}).click();
 await page.getByText('Workspace approval',{exact:true}).click();
 await page.getByRole('button',{name:'Approve for workspace'}).click();
 await expect(page.getByRole('button',{name:'Connect account'})).toBeVisible();
 expect(reads).toBe(0);
 status='connected';
 await page.reload();
 await page.getByRole('textbox',{name:'Search apps'}).fill('Google Calendar');
 await page.getByRole('button',{name:'Open Google Calendar',exact:true}).click();
 expect(reads).toBe(0);
 await page.getByRole('button',{name:'View upcoming events'}).click();
 await expect(page.getByText('Synthetic event',{exact:true})).toBeVisible();
 expect(reads).toBe(1);
});

test('connected agent submits explicit personal prompt only after cost acknowledgement',async({page})=>{
 await mockApi(page,undefined,true);
 let calls=0;
 await page.route('**/api/spaces/studio/integrations',r=>r.fulfill({json:{storage_configured:true,callback_url:'https://hive.test/api/auth/integrations/callback',items:[{id:'openai',name:'OpenAI',configured:true,approved:true,status:'connected',has_connection:true,action:'List API models',mode:'api_key',resource_label:null,scopes:[],last_checked_at:null}]}}));
 await page.route('**/api/spaces/studio/integrations/openai/prompt',r=>{calls++;expect(r.request().postDataJSON()).toEqual({model:'synthetic-model',prompt:'Only this text',accept_cost:true});return r.fulfill({json:{answer:'Synthetic answer'}})});
 await page.goto('/home?s=studio&view=tools&tooltab=agents');
 await page.getByRole('button',{name:/Chat with a model/}).click();
 await page.getByRole('button',{name:'Open OpenAI',exact:true}).click();
 await page.getByLabel('Model ID',{exact:true}).fill('synthetic-model');
 await page.getByLabel('Your prompt',{exact:true}).fill('Only this text');
 await expect(page.getByRole('button',{name:'Ask agent'})).toBeDisabled();
 expect(calls).toBe(0);
 await page.getByRole('checkbox',{name:/I understand this request/}).check();
 await page.getByRole('button',{name:'Ask agent'}).click();
 await expect(page.getByText('Synthetic answer',{exact:true})).toBeVisible();
 expect(calls).toBe(1);
 await expect(page.getByRole('button',{name:'Ask agent'})).toBeDisabled();
});

test('dedicated MCP navigation, safe permissions and native controls remain reachable',async({page})=>{
 await mockApi(page,undefined,true);
 for(const route of ['webhooks','commands','workflows'])await page.route('**/api/spaces/*/'+route,r=>r.fulfill({json:[]}));
 await page.route('**/api/spaces/*/bots',r=>r.fulfill({json:[{id:'test-bot',name:'Workspace assistant',description:'Synthetic',emoji:'✦',tokenHint:'test',webhookUrl:null,channels:[{id:'studio-channel',name:'general'}],createdAt:'2026-12-26T00:00:00Z'}]}));
 await page.route('**/api/spaces/*/integrations/mcp',r=>r.fulfill({json:[]}));
 let writes=0;
 await page.route('**/api/spaces/*/integrations/mcp/test-bot',r=>{writes++;return r.fulfill({json:{token:'synthetic-mcp-token',expiresAt:'2027-01-25T00:00:00Z'}})});
 await page.goto('/home?s=studio&view=tools');
 await page.getByRole('link',{name:'MCP connections',exact:true}).click();
 await expect(page.getByRole('heading',{name:'MCP connections',exact:true})).toBeVisible();
 await expect(page.getByText('Permissions for the next key',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Regenerate token'})).toHaveCount(0);
 await expect(page.getByRole('switch',{name:'Send messages',exact:true})).not.toBeChecked();
 await expect(page.getByRole('switch',{name:'Send photos',exact:true})).not.toBeChecked();
 await page.getByRole('switch',{name:'Send photos',exact:true}).click();
 await expect(page.getByRole('switch',{name:'Send messages',exact:true})).not.toBeChecked();
 expect(writes).toBe(0);
 await page.getByRole('link',{name:'Custom integrations',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Incoming webhooks'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Regenerate token'})).toHaveCount(0);
 await page.getByRole('button',{name:/Build a bot/}).click();
 await expect(page.getByRole('button',{name:'Regenerate token'})).toBeVisible();
 await page.getByRole('link',{name:'Manage MCP connections'}).click();
 await expect(page.getByRole('heading',{name:'MCP connections',exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:844});
 await page.goto('/home?s=studio&view=tools&tooltab=mcp');
 await expect(page.getByRole('button',{name:'MCP',exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'MCP connections',exact:true})).toBeVisible();
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(page.locator('.ts-page-header')).toHaveCSS('animation-name','none');
});

test('member selects a public channel and explicitly grants read-only access', async ({page}) => {
  await mockApi(page,[makeSpace('studio','Studio Team','work',{my_role:'member',role:'member'})],true);
  await page.route('**/api/spaces/*/integrations',r=>r.fulfill({json:{storage_configured:true,items:[]}}));
  await page.route('**/api/spaces/*/integrations/assistant', async r=>{
    if (r.request().method()==='POST') {
      expect(r.request().postDataJSON()).toMatchObject({confirm_read:true, channel_id:expect.any(String)});
      return r.fulfill({json:{token:'synthetic-link'}});
    }
    return r.fulfill({json:{enabled:true,link:null}});
  });
  await page.goto('/home?s=studio&view=tools');
  await page.getByRole('link',{name:'AI agents',exact:true}).click();
  const panel=page.getByRole('region',{name:'Personal assistant'});
  const create=panel.getByRole('button',{name:'Create read-only link'});
  await expect(create).toBeDisabled();
  await panel.getByRole('combobox').last().click();
  await page.getByRole('option',{name:/^#/}).first().click();
  await panel.getByRole('checkbox').check();
  await create.click();
  await expect(panel.getByText('synthetic-link')).toBeVisible();
  await panel.getByText('Hide key').click();
  await expect(panel.getByText('synthetic-link')).toHaveCount(0);
});
