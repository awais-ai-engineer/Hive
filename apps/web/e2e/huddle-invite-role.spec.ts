import { test, expect } from '@playwright/test';
import { mockApi } from './fixtures';

const person = (id:string)=>({id,username:id,displayName:id,avatarUrl:null});
const invitation = (caller:string,recipient:string)=>({invitationId:'test-invitation',channelId:'studio-channel',channelName:'General',caller,from:person(caller),people:[person(recipient)],recipients:[recipient],declined:[],status:'ringing',version:1,createdAt:new Date().toISOString(),expiresAt:Date.now()+60000,sound:true});

test('the initiator gets no floating invitation and recipient sees join and decline',async({page})=>{
  await mockApi(page,undefined,true);
  let row = invitation('alice','bob');
  await page.route('**/api/calls/invitations',r=>r.fulfill({json:[row]}));
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('heading',{name:'general',exact:true})).toBeVisible();
  // Recover caller invitation, then verify neither incoming nor outgoing floating overlays.
  await expect(page.getByRole('alertdialog',{name:'Incoming huddle'})).toHaveCount(0);
  await expect(page.getByRole('status',{name:'Outgoing Huddle'})).toHaveCount(0);
  row = {...invitation('bob','alice'),version:2};
  await expect(page.getByRole('alertdialog',{name:'Incoming huddle'})).toBeVisible({timeout:15000});
  const dialog=page.getByRole('alertdialog',{name:'Incoming huddle'});
  await expect(dialog.getByRole('button',{name:'Join',exact:true})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Decline',exact:true})).toBeVisible();
  row = {...row,status:'cancelled',version:3};
  await expect(dialog).toHaveCount(0,{timeout:15000});
});

test('caller who joins a Huddle sees quiet inline progress and can cancel invitation without leaving',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>new AudioContext().createMediaStreamDestination().stream}});
  });
  await mockApi(page,undefined,true);
  const packets:string[]=[];
  const sounds:string[]=[];
  page.on('request', request => { if (request.url().includes('/sounds/v2/')) sounds.push(request.url().split('/').pop()!); });
  let row:ReturnType<typeof invitation>|undefined;
  let cancelled=0, left=0, joins=0;
  await page.route('**/api/calls/invitations',r=>r.fulfill({json:row?[row]:[]}));
  await page.route(/\/socket\.io\//,async route=>{
    const request=route.request();const respond=(body:string)=>route.fulfill({contentType:'text/plain',body});
    if(!new URL(request.url()).searchParams.has('sid'))return respond('0{"sid":"demo","upgrades":[],"pingInterval":25000,"pingTimeout":20000}');
    if(request.method()==='POST'){
      for(const packet of (request.postData()??'').split('\x1e')){
        if(packet.startsWith('40'))packets.push('40{"sid":"studio"}');
        const m=packet.match(/^42(\d+)(\[.*\])$/);if(!m)continue;
        const [event,payload]=JSON.parse(m[2]);let data={};
        if(event==='call:join'){joins++;data={sessionId:'session',peers:[],iceServers:[],startedAt:new Date().toISOString(),transcript:[{id:'sample',segmentId:'sample',sid:'studio',userId:'alice',username:'Alice',timestamp:new Date().toISOString(),text:'Synthetic live caption',final:true,sessionId:'session'}]};}
        if(event==='call:ring'){row=invitation('alice','bob');data=row;packets.push('42'+JSON.stringify(['call:invitation',row]));}
        if(event==='call:respond'&&row){cancelled++;row={...row,status:'cancelled',version:2};data=row;packets.push('42'+JSON.stringify(['call:resolved',row]));}
        if(event==='call:leave')left++;
        if(event==='message:pins')data={channelId:payload.channelId,pins:[]};if(event==='sync')data={channels:{}};
        packets.push('43'+m[1]+JSON.stringify([{ok:true,...data}]));
      }
      return respond('ok');
    }
    if(!packets.length)await new Promise(resolve=>setTimeout(resolve,100));
    return respond(packets.splice(0).join('\x1e')||'6');
  });
  await page.goto('/home?s=studio&c=studio-channel');await expect(page.getByText('Reconnecting…')).toBeHidden();
  await page.getByRole('button',{name:'Start a huddle',exact:true}).click();
  await page.getByRole('button',{name:'Join huddle',exact:true}).click();
  const stage=page.getByRole('dialog',{name:/Huddle in/});
  await expect(stage).toBeVisible();
  // First join is fullscreen, and the member list and the side transcript panel is gone.
  await expect(stage.getByRole('button',{name:'Exit full screen'})).toBeVisible();
  const box = await stage.boundingBox(); expect(box?.width).toBe(page.viewportSize()!.width);
  const members=stage.getByRole('switch',{name:'Show members'});
  await expect(members).toHaveAttribute('aria-checked','false');
  await expect(stage.getByRole('complementary',{name:'Huddle members'})).toHaveCount(0);
  await expect(stage.getByRole('tab',{name:'Transcript'})).toHaveCount(0);
  await expect(stage.getByText('Alice: Synthetic live caption')).toBeVisible();
  await stage.getByRole('button',{name:'Hide captions'}).click();
  await expect(stage.getByText('Alice: Synthetic live caption')).toHaveCount(0);
  await stage.getByRole('button',{name:'Show captions'}).click();
  await expect(stage.getByText('Alice: Synthetic live caption')).toBeVisible();
  packets.push('42'+JSON.stringify(['call:disclosure',{channelId:'studio-channel',event:'transcription_started',id:'transcription:studio-channel:1:1',active:true,notesActive:false}]));
  await expect.poll(()=>sounds.includes('captions_start.wav')).toBe(true);
  await expect(stage.getByText('Speech transcription is active.',{exact:false})).toBeVisible();
  expect(sounds).not.toContain('notes_enabled.wav');
  packets.push('42'+JSON.stringify(['call:disclosure',{channelId:'studio-channel',event:'notes_enabled',id:'transcription:studio-channel:1:2',active:true,notesActive:true}]));
  await expect.poll(()=>sounds.includes('notes_enabled.wav')).toBe(true);
  await expect(stage.getByText('AI meeting notes are enabled.',{exact:false})).toBeVisible();
  expect(sounds.some(sound=>/^transcription_/.test(sound))).toBe(false);
  await members.click();
  await expect(stage.getByRole('complementary',{name:'Huddle members'})).toBeVisible();
  await members.click();
  await expect(stage.getByRole('complementary',{name:'Huddle members'})).toHaveCount(0);
  await stage.getByRole('button',{name:'Exit full screen'}).click();
  await expect(stage.getByRole('button',{name:'Full screen',exact:true})).toBeVisible();
  await stage.getByRole('button',{name:'Minimise'}).click();
  await expect(stage).toHaveCount(0);
  await page.getByRole('button',{name:'Return to huddle',exact:true}).filter({visible:true}).click();
  await expect(stage.getByRole('button',{name:'Full screen',exact:true})).toBeVisible();
  await stage.getByRole('button',{name:'Full screen',exact:true}).click();
  await expect(stage.getByRole('button',{name:'Exit full screen'})).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await stage.getByRole('button',{name:'Minimise'}).click();
  await expect(stage).toHaveCount(0);
  await page.getByRole('button',{name:'Return to huddle',exact:true}).filter({visible:true}).click();
  await expect(stage.getByRole('button',{name:'Exit full screen'})).toBeVisible();
  await members.click();
  await expect(stage.getByRole('complementary',{name:'Huddle members'})).toBeVisible();
  await stage.getByRole('button',{name:'Close members'}).click();
  await expect(stage.getByRole('complementary',{name:'Huddle members'})).toHaveCount(0);
  expect(joins).toBe(1); expect(left).toBe(0);
  await expect(stage.getByRole('status',{name:'Huddle invitation progress'})).toContainText('Invitation sent');
  await expect(page.getByRole('status',{name:'Outgoing Huddle'})).toHaveCount(0);
  await expect(page.getByRole('alertdialog',{name:'Incoming huddle'})).toHaveCount(0);
  await stage.getByRole('button',{name:'Cancel invitation'}).click();
  await expect(stage.getByRole('status',{name:'Huddle invitation progress'})).toHaveCount(0);
  await expect(stage).toBeVisible();expect(cancelled).toBe(1);expect(left).toBe(0);
  // The hidden global navigation must still deliver notification sounds; when
  // we switch to the visible header elsewhere, its badge loads and updates.
  await page.setViewportSize({width:1280,height:900});
  await stage.getByRole('button',{name:'Minimise'}).click();
  await expect(stage).toHaveCount(0);
  packets.push('42'+JSON.stringify(['audio:event',{event:'task_assigned',id:'synthetic-task-cue'}]));
  await expect.poll(()=>sounds.includes('task_assigned.wav')).toBe(true);
  await page.route('**/api/feed**',r=>r.fulfill({json:{items:[],next_cursor:null}}));
  await page.getByRole('navigation',{name:'Main'}).getByRole('button',{name:'More'}).click();
  await page.getByRole('menuitem',{name:'Feed',exact:true}).click();
  await expect(page).toHaveURL(/\/feed/);
  await expect(page.getByRole('link',{name:'Notifications, 3 unread'})).toBeVisible();
  await page.getByRole('button',{name:'Return to huddle',exact:true}).filter({visible:true}).waitFor();
  packets.push('42'+JSON.stringify(['notification:count',{count:7}]));
  await expect(page.getByRole('link',{name:'Notifications, 7 unread'})).toBeVisible();
  packets.push('42'+JSON.stringify(['notification:new',{id:'synthetic-alert',type:'mention',sound:true,channelId:'other-channel',actor:{id:'bob'}}]));
  await expect.poll(()=>sounds.includes('mention.wav')).toBe(true);
  await page.getByRole('button',{name:'Return to huddle',exact:true}).filter({visible:true}).click();
  await expect(stage).toBeVisible();
  expect(joins).toBe(1);expect(left).toBe(0);
});
