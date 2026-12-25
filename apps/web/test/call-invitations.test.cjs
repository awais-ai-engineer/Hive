const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/call-invitations.ts'),'utf8'), { compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022} }).outputText;

const now = 100000;
const invitation = (extra={})=>({invitationId:'invite-1',channelId:'studio-channel',channelName:'General',caller:'alice',from:{id:'alice',username:'Alice'},people:[{id:'bob',username:'Bob'}],recipients:['bob'],declined:[],status:'ringing',version:1,createdAt:new Date(now).toISOString(),expiresAt:now+30000,sound:true,...extra});
function harness(user,snapshot=[]) {
  const handlers={},started=[],stopped=[]; let onSession; let sessionUser=user;
  const socket={on(name,fn){handlers[name]=fn;return this}};
  const sandbox={exports:{},window:{},Date:class extends Date{static now(){return now}},setTimeout(){return 1},clearTimeout(){},setInterval(){return 2},clearInterval(){},
    require(name){if(name==='react')return {useSyncExternalStore(){}};if(name==='./api')return {currentUserId:()=>sessionUser,subscribeSession:fn=>onSession=fn};
      if(name==='./spaces')return {apiData:async()=>snapshot};
      if(name==='./socket')return {socket,chatRequest:async()=>{}};
      if(name==='./sounds')return {startRing:(...args)=>started.push(args),stopRing:(...args)=>stopped.push(args)};
      throw Error(name);
    }};
  vm.runInNewContext(source,sandbox);
  return {started,stopped,handlers,api:sandbox.exports,signIn:()=>onSession({user:{id:user}}),logout:()=>{sessionUser=null;onSession(null)}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('caller receives outgoing state and reconnect snapshot without starting a ringtone',async()=>{
  const h=harness('alice',[invitation()]);
  h.signIn();await settle();h.handlers['call:invitation'](invitation());
  assert.deepEqual(h.started,[]);
  assert.equal(h.api.incomingInvitation([invitation()],'alice'),undefined);
});

test('invited recipient rings via immediate targeted event and resolution stops it',async()=>{
  const h=harness('bob');
  h.signIn();await settle();
  h.handlers['call:incoming'](invitation());
  assert.deepEqual(h.started,[['invite-1',false,now+30000]]);
  const before=h.stopped.length;
  h.handlers['call:resolved'](invitation({status:'accepted',version:2}));
  assert.ok(h.stopped.length>before);
  assert.equal(h.api.incomingInvitation([invitation({status:'accepted'})],'bob'),undefined);
  h.logout();
});

test('no ring for unrelated, declined, expired or sound-suppressed recipient',async()=>{
  const h=harness('bob');
  h.signIn();await settle();
  for(const row of [invitation({recipients:['carol']}), invitation({declined:['bob']}),invitation({expiresAt:now-1}),invitation({sound:false})]) h.handlers['call:invitation'](row);
  assert.deepEqual(h.started,[]);
  assert.equal(h.api.incomingInvitation([invitation()],'carol'),undefined);
  assert.equal(h.api.incomingInvitation([invitation()],null),undefined);
});
