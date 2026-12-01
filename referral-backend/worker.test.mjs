import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {ReferralGuard,validatePayload} from './worker.mjs';

const ORIGIN = 'https://mgi-connection-cash-review.pages.dev';
const fixture = () => ({yourName:'Test Do Not Call',yourPhone:'970-555-0100',yourAddress:'',yourEmail:'',theirName:'Referral Test Do Not Call',theirPhone:'970-555-0101',theirAddress:'',theirEmail:'',source:'Aaron card',website:''});
class Storage {
  data = new Map(); tail = Promise.resolve();
  async get(k) { return structuredClone(this.data.get(k)); }
  async put(k,v) { this.data.set(k,structuredClone(v)); }
  async delete(k) { this.data.delete(k); }
  async setAlarm(at) { this.alarm=at; }
  transaction(fn) { const result=this.tail.then(()=>fn(this)); this.tail=result.catch(()=>{}); return result; }
}
function setup() {
  const storage=new Storage(), sent=[];
  const env={FRONTEND_ORIGIN:ORIGIN,FRONTEND_HOSTNAME:new URL(ORIGIN).hostname,TURNSTILE_SECRET:'fixture-secret-no-provider-use',TURNSTILE_SITEKEY:'fixture-public',DELIVERY_MODE:'test',REFERRAL_TO:'reu@localnerds.co',MAIL_FROM:'forms@example.com',EMAIL:{send:async value=>{sent.push(value);return {messageId:'fixture-receipt'};}}};
  const guard=new ReferralGuard({storage},env);
  env.REFERRAL_GUARD={idFromName:value=>value,get:()=>guard};
  const request=(path,body,origin=ORIGIN)=>new Request('https://internal'+path,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const issue=async(age=4000)=>{const response=await guard.fetch(request('/session'));const {session}=await response.json();if(session){const state=await storage.get('state');state.sessions[session].issuedAt-=age;await storage.put('state',state);}return session;};
  return {storage,sent,env,guard,request,issue};
}
async function withVerification(value,run) {
  const original=globalThis.fetch; let calls=0;
  globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');assert.equal(options.method,'POST');assert.ok(options.signal);return Response.json(value);};
  try { await run(()=>calls); } finally { globalThis.fetch=original; }
}
const good={success:true,action:'connection_cash',hostname:new URL(ORIGIN).hostname};

test('validation requires both names and phones, allows optional blank address/email, rejects malformed/oversized values',()=>{
  assert.ok(validatePayload(fixture()));
  for(const change of [{yourName:''},{theirName:''},{yourPhone:'123'},{theirPhone:'not a phone'},{yourEmail:'bad'},{theirEmail:'a@b.com\r\nBcc: x@y.com'},{source:'x'.repeat(161)},{yourName:4}])assert.equal(validatePayload({...fixture(),...change}),null);
  assert.ok(validatePayload({...fixture(),yourEmail:'person@example.com'}));
});
test('origin/path/method are restricted; public config comes from env',async()=>{
  const f=setup();
  assert.equal((await worker.fetch(f.request('/config'),f.env)).status,200);
  assert.deepEqual(await (await worker.fetch(f.request('/config'),f.env)).json(),{sitekey:'fixture-public'});
  assert.equal((await worker.fetch(f.request('/config',undefined,'https://evil.example'),f.env)).status,403);
  assert.equal((await worker.fetch(f.request('/nope'),f.env)).status,405);
  assert.equal((await worker.fetch(f.request('/submit'),f.env)).status,405);
  const missing=new Request('https://internal/session',{headers:{Origin:ORIGIN}});
  assert.equal((await worker.fetch(missing,f.env)).status,403);
});
test('honeypot, missing token, too-fast, expired, and unknown sessions fail before provider calls',async()=>withVerification(good,async calls=>{
  const f=setup();const session=await f.issue(0);
  for(const change of [{website:'bot'},{token:''},{session:'unknown'},{}]) {
    const response=await f.guard.fetch(f.request('/submit',{...fixture(),session,token:'fixture-token',...change}));assert.equal(response.status,400);assert.equal((await response.json()).ok,false);
  }
  const old=await f.issue(31*60_000);
  assert.equal((await f.guard.fetch(f.request('/submit',{...fixture(),session:old,token:'fixture-token'}))).status,400);
  assert.equal(calls(),0);assert.equal(f.sent.length,0);
}));
test('wrong Turnstile hostname, action, and nonboolean success block email and consume session',async()=>{
  for(const result of [{...good,hostname:'evil.example'},{...good,action:'other'},{...good,success:'true'}])await withVerification(result,async calls=>{
    const f=setup(),session=await f.issue();const body={...fixture(),session,token:'fixture-token'};
    assert.equal((await f.guard.fetch(f.request('/submit',body))).status,400);
    assert.equal((await f.guard.fetch(f.request('/submit',body))).status,400);
    assert.equal(calls(),1);assert.equal(f.sent.length,0);
  });
});
test('accepted provider receipt returns a reference, escapes HTML, and stores no contact data',async()=>withVerification(good,async()=>{
  const f=setup(),session=await f.issue();const body={...fixture(),yourName:'<Test & person>',yourEmail:'test@example.com',session,token:'fixture-token'};
  const response=await f.guard.fetch(f.request('/submit',body));assert.equal(response.status,200);
  const receipt=await response.json();assert.equal(receipt.ok,true);assert.equal(receipt.receipt,true);assert.ok(receipt.reference);
  assert.equal(f.sent.length,1);assert.equal(f.sent[0].to,'reu@localnerds.co');assert.equal(f.sent[0].replyTo,'test@example.com');assert.match(f.sent[0].subject,/^TEST: Connection Cash referral/);assert.match(f.sent[0].html,/&lt;Test &amp; person&gt;/);
  const stored=JSON.stringify(await f.storage.get('state'));for(const value of ['970-555','Test & person','test@example.com','fixture-token'])assert.ok(!stored.includes(value));
  assert.equal((await f.storage.get('state')).sessions[session].state,'accepted');
}));
test('concurrent identical and changed-payload replays send once',async()=>withVerification(good,async calls=>{
  const f=setup(),session=await f.issue(),body={...fixture(),session,token:'fixture-token'};
  const responses=await Promise.all([f.guard.fetch(f.request('/submit',body)),f.guard.fetch(f.request('/submit',body)),f.guard.fetch(f.request('/submit',{...body,source:'different'}))]);
  assert.equal(responses.filter(r=>r.status===200).length,1);assert.equal(f.sent.length,1);assert.equal(calls(),1);
}));
test('email exception or missing acceptance ID marks uncertain and never automatically resends',async()=>{
  for(const missing of [true,false])await withVerification(good,async calls=>{
    const f=setup(),session=await f.issue(),body={...fixture(),session,token:'fixture-token'};let sends=0;
    f.env.EMAIL.send=async()=>{sends++;if(missing)return {};throw Error('provider failed');};
    assert.equal((await f.guard.fetch(f.request('/submit',body))).status,503);
    assert.equal((await f.storage.get('state')).sessions[session].state,'uncertain');
    assert.equal((await f.guard.fetch(f.request('/submit',body))).status,400);
    assert.equal(sends,1);assert.equal(calls(),1);
  });
});
test('test mode refuses any recipient other than the safe Reu destination',async()=>withVerification(good,async()=>{
  const f=setup(),session=await f.issue();f.env.REFERRAL_TO='other@example.com';
  assert.equal((await f.guard.fetch(f.request('/submit',{...fixture(),session,token:'fixture-token'}))).status,503);assert.equal(f.sent.length,0);
}));
test('strict session and submission limits survive concurrent calls',async()=>withVerification(good,async()=>{
  const f=setup();const responses=await Promise.all(Array.from({length:21},()=>f.guard.fetch(f.request('/session'))));assert.equal(responses.filter(r=>r.status===200).length,20);assert.equal(responses.filter(r=>r.status===429).length,1);
  const g=setup();const sessions=[];for(let n=0;n<6;n++)sessions.push(await g.issue());
  const submissions=await Promise.all(sessions.map(session=>g.guard.fetch(g.request('/submit',{...fixture(),session,token:'fixture-token'}))));assert.equal(submissions.filter(r=>r.status===200).length,5);assert.equal(g.sent.length,5);
}));
test('oversized requests are rejected before decoding or sending',async()=>{
  const f=setup();const response=await f.guard.fetch(f.request('/submit',{...fixture(),source:'x'.repeat(17000)}));assert.equal(response.status,413);assert.equal(f.sent.length,0);
});
test('alarms remove expired session state',async()=>{
  const f=setup(),session=await f.issue(25*60*60_000);await f.guard.alarm();assert.equal((await f.storage.get('state'))?.sessions[session],undefined);
});
test('verification network failures fail closed and never send',async()=>{
  const f=setup(),session=await f.issue();const original=globalThis.fetch;
  globalThis.fetch=async()=>{throw Error('network unavailable');};
  try { const response=await f.guard.fetch(f.request('/submit',{...fixture(),session,token:'fixture-token'}));assert.equal(response.status,503);assert.equal(f.sent.length,0);assert.equal((await f.storage.get('state')).sessions[session].state,'blocked'); }
  finally {globalThis.fetch=original;}
});
test('all block logs contain only reasons and references, and response hides bot reasons',async()=>{
  const f=setup(),logs=[],original=console.warn;console.warn=value=>logs.push(JSON.parse(value));
  try {const response=await f.guard.fetch(f.request('/submit',{...fixture(),website:'bot',session:'fake',token:'secret-token'}));const body=await response.json();assert.equal(body.message,'We could not send your referral. Please try again or call MGI.');assert.ok(!JSON.stringify(body).includes('honeypot'));assert.ok(logs.length);for(const entry of logs)assert.deepEqual(Object.keys(entry).sort(),['reason','reference']);}
  finally {console.warn=original;}
});

