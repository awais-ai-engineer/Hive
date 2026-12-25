const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const sourcePath = process.env.HIVE_API_SOURCE || path.join(__dirname,'../src/lib/api.ts');
const source = ts.transpileModule(fs.readFileSync(sourcePath,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const session = (id,access_token=id+'-token') => ({user:{id},access_token,token_type:'bearer'});
const result = (status,data={detail:'Unavailable'})=>({status,ok:status>=200&&status<300,json:async()=>data});
const deferred=()=>{let resolve; const promise=new Promise(done=>resolve=done);return {promise,resolve}};
const create=(fetch,extra={})=>{
  const sandbox={exports:{},require:name=>{ if(name==='./session-cache')return {purgeSessionCaches(){}};throw Error(name); },process:{env:{}},fetch,Set,Headers,FormData,...extra};
  vm.runInNewContext(source,sandbox);
  return sandbox.exports;
};

test('401 arriving after account switch never retries write as the new account',async()=>{
  const first=deferred();const auths=[];
  const api=create((url,init)=>{auths.push(init.headers.get('Authorization'));return auths.length===1?first.promise:Promise.resolve(result(200));});
  api.setSession(session('alice'));
  const send=api.apiFetch('/api/tasks',{method:'POST',body:'{}'});
  api.setSession(session('bob'));
  first.resolve(result(401));
  assert.equal((await send).status,401);
  assert.deepEqual(auths,['Bearer alice-token']);
  assert.equal(api.currentUserId(),'bob');
});

test('an auth refresh in flight cannot replay an old mutation after account switch',async()=>{
  const refresh=deferred();const started=deferred();const auths=[];
  const api=create((url,init)=>{
    if(url.endsWith('/api/auth/refresh')){started.resolve();return refresh.promise;}
    auths.push(init.headers.get('Authorization'));
    return Promise.resolve(result(auths.length===1?401:200));
  });
  api.setSession(session('alice'));
  const send=api.apiFetch('/api/tasks',{method:'POST',body:'{}'});
  await started.promise;
  api.setSession(session('bob'));
  refresh.resolve(result(200,session('alice','fresh-alice')));
  assert.equal((await send).status,401);
  assert.deepEqual(auths,['Bearer alice-token']);
  assert.equal(api.currentUserId(),'bob');
});

test('same-account token refresh still retries exactly once',async()=>{
  const auths=[];
  const api=create((url,init)=>{
    if(url.endsWith('/api/auth/refresh'))return Promise.resolve(result(200,session('alice','fresh-alice')));
    auths.push(init.headers.get('Authorization'));
    return Promise.resolve(result(auths.length===1?401:200));
  });
  api.setSession(session('alice'));
  assert.equal((await api.apiFetch('/api/tasks',{method:'POST',body:'{}'})).status,200);
  assert.deepEqual(auths,['Bearer alice-token','Bearer fresh-alice']);
});

test('an old upload cannot retry under a new signed-in account',async()=>{
  const sent=[];
  class Xhr {
    upload={};
    open(){}
    setRequestHeader(name,value){this.auth=value}
    send(){sent.push(this)}
    abort(){}
  }
  const api=create(async()=>result(200,session('bob')),{XMLHttpRequest:Xhr});
  api.setSession(session('alice'));
  const file=new Blob(['fixture'],{type:'text/plain'});
  const upload=api.uploadFile('/api/uploads',file,()=>{});
  api.setSession(session('bob'));
  sent[0].status=401;sent[0].responseText=JSON.stringify({detail:'Expired'});
  const completed=assert.rejects(upload);
  await sent[0].onload();
  if(sent.length>1){sent[1].status=200;sent[1].responseText='{}';await sent[1].onload();}
  await completed;
  assert.deepEqual(sent.map(xhr=>xhr.auth),['Bearer alice-token']);
  assert.equal(api.currentUserId(),'bob');
});

test('a successful delayed old-account response cannot be rendered by the next account',async()=>{
  const response=deferred();
  const api=create(()=>response.promise);
  api.setSession(session('alice'));
  const load=api.apiFetch('/api/me/unreads');
  api.setSession(session('bob'));
  response.resolve(result(200,{items:['synthetic Alice-only content']}));
  await assert.rejects(load,/Account changed/);
  assert.equal(api.currentUserId(),'bob');
});

test('a delayed 401 from a retried same-account request cannot revoke a later account',async()=>{
  const second=deferred();const started=deferred();let writes=0;
  const api=create((url,init)=>{
    if(url.endsWith('/api/auth/refresh'))return Promise.resolve(result(200,session('alice','fresh-alice')));
    writes++;
    if(writes===2){started.resolve();return second.promise;}
    return Promise.resolve(result(401));
  });
  api.setSession(session('alice'));
  const load=api.apiFetch('/api/tasks');
  await started.promise;
  api.setSession(session('bob'));
  second.resolve(result(401));
  assert.equal((await load).status,401);
  assert.equal(api.currentUserId(),'bob');
});


test('an unowned mutation is not replayed using a restored login',async()=>{
  const requests=[];
  const api=create((url,init)=>{
    requests.push(url);
    if(url.endsWith('/api/auth/refresh'))return Promise.resolve(result(200,session('bob')));
    return Promise.resolve(result(401));
  });
  assert.equal((await api.apiFetch('/api/tasks',{method:'POST',body:'{}'})).status,401);
  assert.equal(requests.length,1);
  assert.equal(api.currentUserId(),undefined);
});
