import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createSourceSessionLifecycle} from '../deploy/source_session_lifecycle.mjs';

// Run the actual client API body without importing its private WebGL assets.
// The deferred HTTP boundary models replies arriving during a role switch.
const source=readFileSync(new URL('../deploy/quest_world.mjs',import.meta.url),'utf8');
const start=source.indexOf('async function api('),end=source.indexOf('\nfunction applyQuestState',start);
assert.ok(start>=0&&end>start);
const body=source.slice(start,end);
function client(){
 let finish;const applied=[],requests=[];
 const role={id:'role-A'},leases=createSourceSessionLifecycle({readRecord:id=>id===role.id?role:null});
 let pair;
 function nextSession(){
  const socket={readyState:1,close(){this.readyState=2;}};
  leases.attach(socket,()=>{});leases.claimAuthenticated(socket,role,pair);pair=leases.credentials(socket);return pair.sessionId;
 }
 const ctx={identity:{characterId:'role-A',resumeToken:'A'},generation:1,connected:true,sessionId:nextSession(),npcMarkerSession:null,
  applyQuestState:v=>applied.push(v),
  fetch:(url,options)=>{requests.push({url,data:JSON.parse(options.body)});return new Promise(resolve=>finish=resolve);}};
 const api=vm.runInNewContext(body+'\napi',ctx);
 return {ctx,api,applied,requests,replaceSession:()=>{ctx.sessionId=nextSession();},reply:(value,ok=true)=>finish({ok,json:async()=>value})};
}

test('late role-A details cannot be returned or applied to role-B',async()=>{
 const c=client(),pending=c.api('query',{questId:461});
 assert.equal(c.requests[0].data.identity.characterId,'role-A');
 assert.equal(c.requests[0].data.sessionId,c.ctx.sessionId);
 c.ctx.identity={characterId:'role-B',resumeToken:'B'};c.ctx.generation++;
 c.reply({info:{role:'role-A',Status:4},state:{role:'role-A'}});
 await assert.rejects(pending,/角色连接已变更/);assert.deepEqual(c.applied,[]);
});

test('reconnecting the same role and a disconnected session also invalidate in-flight details',async()=>{
 for(const change of [c=>c.generation++,c=>c.connected=false]){
  const c=client(),pending=c.api('query',{questId:461});change(c.ctx);
  c.reply({info:{Status:4},state:{revision:2}});
  await assert.rejects(pending,/角色连接已变更/);assert.deepEqual(c.applied,[]);
 }
});

test('a replaced RAM session rejects an old reply even if role and client generation match',async()=>{
 const c=client(),prior=c.ctx.sessionId,pending=c.api('query',{questId:461});
 c.replaceSession();assert.notEqual(c.ctx.sessionId,prior);assert.equal(c.ctx.generation,1);
 c.reply({info:{questId:461,Status:4},state:{revision:2}});
 await assert.rejects(pending,/角色连接已变更/);assert.deepEqual(c.applied,[]);
});

test('without a current session the client sends no task request',async()=>{
 const c=client();c.ctx.sessionId=null;
 await assert.rejects(c.api('action',{command:{type:'complete'}}),/请先选择角色/);
 assert.deepEqual(c.requests,[]);assert.deepEqual(c.applied,[]);
});

test('a stale server error does not escape as the new role response',async()=>{
 const c=client(),pending=c.api('action',{command:{type:'complete'}});
 c.ctx.identity={characterId:'role-B',resumeToken:'B'};c.ctx.generation++;
 c.reply({error:'old-role-rejection'},false);
 await assert.rejects(pending,/角色连接已变更/);assert.deepEqual(c.applied,[]);
});

test('current-session details and state remain available and server errors still reject',async()=>{
 const c=client(),value={info:{Status:4},state:{revision:3}},pending=c.api('query',{questId:461});
 c.reply(value);assert.equal(await pending,value);assert.equal(c.applied[0],value.state);
 const denied=c.api('action');c.reply({error:'current-role-rejection'},false);
 await assert.rejects(denied,/current-role-rejection/);assert.equal(c.applied.length,1);
});
