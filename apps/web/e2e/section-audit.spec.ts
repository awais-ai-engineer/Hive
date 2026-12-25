import { expect, test, type Page } from '@playwright/test';
import { makeSpace, mockApi } from './fixtures';
import { safeReturnPath } from '../src/lib/return-path';
const studio = makeSpace('studio','Studio Team','work');
const garden = makeSpace('garden','Garden Club','community');
const alice={id:'alice',username:'alice',avatar_url:null,display_name:'Alice Studio'};
const bob={id:'bob',username:'bob',avatar_url:null,display_name:'Bob Kim'};
const profile=(person:typeof alice)=>({...person,cover_url:null,bio:'Design and engineering',status_text:null,status_emoji:null,created_at:'2026-01-01T00:00:00Z',online:true,shared_spaces:[{slug:'studio',name:'Studio Team',type:'workspace'}],blocked_by_me:false});
const post={id:'post-audit',space:{id:'studio',slug:'studio',name:'Studio Team',type:'workspace'},author:alice,title:'A design update',body:'The new designs are ready.',url:null,domain:null,media:[],score:0,upvotes:0,downvotes:0,comment_count:0,repost_count:0,my_vote:0,created_at:'2026-12-25T04:00:00Z',edited_at:null,deleted:false};
const emptyPage={items:[],next_cursor:null};
const emptyFiles={items:[],nextCursor:null,uploaders:[]};
const notifications={items:[],nextCursor:null,unreadCount:0};
const memberList=[{user:alice,online:true,role:'owner'},{user:bob,online:true,role:'member'}];
async function setup(page:Page) {
 const result=await mockApi(page,[studio,garden],true);
 const map:Record<string,unknown>={
 '/api/spaces/studio':studio,'/api/spaces/garden':garden,'/api/spaces/studio/members':{items:memberList,next_cursor:null},'/api/spaces/garden/members':{items:memberList,next_cursor:null},
 '/api/spaces/studio/invites':[], '/api/spaces/studio/webhooks':[], '/api/spaces/studio/bots':[], '/api/spaces/studio/commands':[], '/api/spaces/studio/workflows':[],
 '/api/users/alice':profile(alice),'/api/users/bob':profile(bob),'/api/feed':{items:[post],next_cursor:null},'/api/posts/post-audit':post,'/api/posts/post-audit/comments':emptyPage,
 '/api/channels/studio-channel/posts':emptyPage, '/api/channels/studio-channel/docs':[], '/api/channels/studio-channel/files':emptyFiles, '/api/files':emptyFiles,
 '/api/channels/studio-channel/messages/visibility':{hiddenIds:[]}, '/api/channels/studio-channel/draft':null,
 '/api/explore/categories':{categories:[]},'/api/explore/communities':{items:[{...garden,memberCount:12,postCount7d:2,joined:true}],nextCursor:null,needsInterests:false},
 '/api/notifications':notifications,'/api/notifications/preferences':{preferences:{}},'/api/me/devices':[],'/api/me/blocks':[],'/api/me/interests':{categories:[]},'/api/tasks':[],
 '/api/saved':{items:[],nextCursor:null}, '/api/directory/people':{items:[{...bob,online:true}],next_cursor:null}, '/api/directory/channels':emptyPage,
 '/api/search':{q:'test',type:'all',groups:{messages:[],posts:[],comments:[],people:[],channels:[],files:[]},items:null,nextCursor:null},'/api/users/search':[],
 '/api/games/hub':[{slug:'garden',name:'Garden Club',wordStatus:'playing',wordGuesses:0}], '/api/spaces/garden/games/summary':{word:{status:'playing',guesses:0},newQuizzes:0,openPredictions:0,canManage:true,badges:{topPlayer:false,wordStreak:0}},
 '/api/spaces/garden/games/word/today':{day:'2026-12-25',guesses:[],status:'playing',maxGuesses:6,answer:null,points:null,share:null},'/api/spaces/garden/games/leaderboard':{period:'weekly',game:null,entries:[],me:null},'/api/spaces/garden/games/quizzes':[],'/api/spaces/garden/games/predictions':[],
 '/api/invites/test-invite':{space:{name:'Studio Team',slug:'studio',type:'workspace',description:'Design team',member_count:2},valid:true},
 '/api/health':{status:'degraded',services:{postgres:'up',redis:'up',moderation:'down'},time:'2026-12-25T04:00:00Z'}
 };
 for(const [path,json] of Object.entries(map)) await page.route(url=>url.pathname===path,r=>r.fulfill({json}));
 return result;
}

test('safe internal return paths preserve section anchors without external redirects',()=>{
 expect(safeReturnPath('/settings?section=profile#profile-cover')).toBe('/settings?section=profile#profile-cover');
 expect(safeReturnPath('/invite/test-invite')).toBe('/invite/test-invite');
 for(const value of ['//evil.example','/\\evil.example','https://evil.example','/login','/signup','/\n/evil.example']) expect(safeReturnPath(value)).toBe('/home');
});

test('Feed → post detail and Explore → community and account profile links resolve',async({page})=>{
 await setup(page); await page.goto('/feed');
 await expect(page.getByRole('heading',{name:'Your feed'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Create Post',exact:true})).toHaveCount(1);
 await page.getByRole('link',{name:'A design update'}).click();
 await expect(page).toHaveURL(/\/p\/post-audit/); await expect(page.getByRole('heading',{name:'A design update'})).toBeVisible();
 await page.goto('/spaces');await expect(page.getByRole('heading',{name:'Explore'})).toBeVisible();
 await expect(page.getByRole('link',{name:'Open community'})).toBeVisible();
 await page.getByRole('link',{name:'Open community'}).click();await expect(page).toHaveURL(/\/home\?.*s=garden/);
 await page.goto('/u/alice');await expect(page.getByRole('heading',{name:'Alice Studio'})).toBeVisible();
 await page.getByRole('link',{name:'Edit cover'}).click();await expect(page).toHaveURL(/section=profile#profile-cover/);await expect(page.getByRole('heading',{name:'Cover image'})).toBeVisible();
});

test('all personal settings sections remain deep-linkable and mobile buttons fit',async({page})=>{
 await page.setViewportSize({width:390,height:844});await setup(page);await page.goto('/settings?section=profile');
 const nav=page.getByRole('navigation',{name:'Settings sections'});
 for(const [label,section] of [['Notifications','notifications'],['Privacy','privacy'],['Blocked people','blocked'],['Interests','interests'],['Sounds & availability','communication'],['Profile','profile']]){
  await nav.getByRole('link',{name:label,exact:true}).click();await expect(page).toHaveURL(new RegExp(`section=${section}`));await expect(nav.getByRole('link',{name:label,exact:true})).toHaveAttribute('aria-current','page');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
 }
 await page.goBack();await expect(nav.getByRole('link',{name:'Sounds & availability'})).toHaveAttribute('aria-current','page');
});

test('members destructive controls require confirmation and failed reads offer retry',async({page})=>{
 await setup(page);let failed=true;let writes=0;
 await page.route('**/api/spaces/studio/members**',r=>{if(r.request().method()!=='GET'){writes++;return r.fulfill({status:204});}return failed?r.fulfill({status:503,json:{detail:'Temporary outage'}}):r.fulfill({json:{items:memberList,next_cursor:null}})});
 await page.goto('/s/studio/members');await expect(page.getByText('Couldn’t load members')).toBeVisible();failed=false;await page.getByRole('button',{name:'Try again'}).click();
 await expect(page.getByRole('link',{name:'bob'})).toBeVisible();await page.getByRole('button',{name:'Remove',exact:true}).click();
 const confirm=page.getByRole('alertdialog');await expect(confirm).toBeVisible();await confirm.getByRole('button',{name:'Cancel'}).click();expect(writes).toBe(0);
 await page.getByRole('link',{name:'bob'}).click();await expect(page.getByRole('heading',{name:'Bob Kim'})).toBeVisible();
});

test('profile and post detail recover from failed reads without duplicate actions',async({page})=>{
 await setup(page);let fail=true;await page.route('**/api/users/alice',r=>fail?r.fulfill({status:503,json:{detail:'Temporary outage'}}):r.fulfill({json:profile(alice)}));
 await page.goto('/u/alice');await expect(page.getByText('Couldn’t load profile')).toBeVisible();fail=false;await page.getByRole('button',{name:'Try again'}).click();await expect(page.getByRole('heading',{name:'Alice Studio'})).toBeVisible();
 fail=true;await page.route('**/api/posts/post-audit',r=>fail?r.fulfill({status:503,json:{detail:'Temporary outage'}}):r.fulfill({json:post}));await page.goto('/p/post-audit');await expect(page.getByText('Couldn’t load post details')).toBeVisible();fail=false;await page.getByRole('button',{name:'Try again'}).click();await expect(page.getByRole('heading',{name:'A design update'})).toBeVisible();
});

test('private invitation is previewable via its valid code and login preserves destination',async({page})=>{
 await setup(page);await page.route('**/api/auth/refresh',r=>r.fulfill({status:401,json:{detail:'Session expired'}}));
 await page.goto('/invite/test-invite');await expect(page.getByRole('heading',{name:'You’ve been invited'})).toBeVisible();await page.getByRole('link',{name:'Log in to accept'}).click();await expect(page).toHaveURL(/\/login\?next=%2Finvite%2Ftest-invite/);await expect(page.getByRole('heading',{name:'Welcome back'})).toBeVisible();
});

test('authenticated route smoke: home views, docs, tasks, files, manage spaces, games, app settings and help',async({page})=>{
 test.setTimeout(240000);
 const {errors}=await setup(page);
 const routes:[string,RegExp][]=[
  ['/home?view=unreads',/Unreads|Unread messages/i],['/home?view=threads',/Threads/],['/home?view=directory',/Directories/],['/home?view=todos',/Tasks/],['/home?view=drafts',/Drafts & scheduled/],['/home?view=inbox',/Activity/],['/home?view=saved',/Saved items/],['/home?view=files',/All files/],
  ['/home?s=studio&c=studio-channel&tab=posts',/general/],['/home?s=studio&c=studio-channel&tab=docs',/general/],['/home?s=studio&c=studio-channel&tab=todos',/general/],['/home?s=studio&c=studio-channel&tab=files',/general/],
  ['/communities/manage',/Manage communities/],['/spaces/new',/Create|New/],['/s/studio/settings',/Space settings/],['/s/studio/settings/apps',/Space settings/],['/s/studio/submit',/Create post/],['/search?q=design',/Search/],['/games',/Games/],['/s/garden/games',/Games/],['/guide',/Everything your people need/],['/policies',/Hive policies/i],['/policies/privacy',/Privacy Policy/],['/policies/guidelines',/Community Guidelines/],['/policies/content',/Content Policy/],['/policies/terms',/Terms of Service/],['/status',/Hive/],
  ['/files',/All files/],['/inbox',/Activity/],['/saved',/Saved items/],['/dms',/general|Unreads|Unread messages/i],['/me',/Settings/],['/nonexistent-hive-page',/Page not found/],
 ];
 for(const [path,title] of routes){await test.step(path,async()=>{await page.goto(path);await expect(page.getByRole('heading',{name:title}).first()).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBeTruthy();});}
 expect(errors.filter(error=>!error.includes('Failed to load resource')&&!error.includes('WebSocket')&&!error.includes('Socket'))).toEqual([]);
});

test('mobile footer returns to actual profile; anonymous visitors get only public section links',async({page})=>{
 await page.setViewportSize({width:390,height:844});await setup(page);await page.goto('/feed');
 const footer=page.getByRole('navigation',{name:'Sections'});await footer.getByRole('link',{name:'You'}).click();await expect(page).toHaveURL(/\/u\/alice/);await expect(page.getByRole('heading',{name:'Alice Studio'})).toBeVisible();
 expect(await page.evaluate(()=>parseInt(getComputedStyle(document.body).paddingBottom,10))).toBeGreaterThanOrEqual(58);
 await page.route('**/api/auth/refresh',r=>r.fulfill({status:401,json:{detail:'Session expired'}}));await page.goto('/guide');
 await expect(footer.getByRole('link',{name:'Guide'})).toBeVisible();await expect(footer.getByRole('link',{name:'Policies'})).toBeVisible();await expect(footer.getByRole('link',{name:'Feed'})).toHaveCount(0);
});

test('channel and workspace views resolve through real links and tabs', async ({page}) => {
 test.setTimeout(120000);
 const {errors} = await setup(page);
 // Delay the initial channel list. Opening a direct chat link must show the
 // existing loading state instead of briefly painting an unrelated Unreads view.
 let release!: () => void;
 const gate = new Promise<void>(resolve => { release = resolve; });
 await page.route(url => url.pathname === '/api/spaces/studio/channels', async route => {
  await gate; return route.fallback();
 });
 try {
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByText('Opening conversation', {exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Unreads',exact:true})).toHaveCount(0);
 } finally { release(); }
 await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
 const tabs=page.getByRole('tablist',{name:'Channel views'});
 for(const [tab,content] of [['Posts','No posts yet'],['Docs','No docs yet'],['Tasks','No to-dos here yet'],['Files','No files yet']] as const){
  await tabs.getByRole('tab',{name:tab,exact:true}).click();
  await expect(page.getByText(content,{exact:true})).toBeVisible();
 }
 await tabs.getByRole('tab',{name:'Messages',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
 // Every global view must render its contents rather than just a header.
 for(const [path,content] of [
  ['threads','No threads yet'],['directory&dir=recent','No conversations yet'],['drafts','No drafts'],
  ['inbox','No work activity yet'],['saved','No saved messages'],['files','No files yet'],
  ['todos','My tasks']
 ] as const){
  await page.goto('/home?view='+path);
  await expect(page.locator('.conversation-canvas').getByText(content,{exact:true}).first()).toBeVisible();
 }
 await page.goto('/home?s=studio&c=studio-channel&tab=docs');
 await expect(page.getByText('No docs yet',{exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:844});
 await tabs.getByRole('tab',{name:'Messages',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBeTruthy();
 expect(errors.filter(error=>!error.includes('Failed to load resource')&&!error.includes('WebSocket')&&!error.includes('Socket'))).toEqual([]);
});
