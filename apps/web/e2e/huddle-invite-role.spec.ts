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
