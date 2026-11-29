import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {installQuestTransport} from './quest_transport.mjs';
import {createSourceSessionLifecycle} from './source_session_lifecycle.mjs';

for(const pending of [false,true])test('a late task body is rejected while the successor is '+(pending?'still preparing':'already active'),async()=>{
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',token='1'.repeat(64),record={id,level:1,hp:100,tokenHash:createHash('sha256').update(token).digest('hex')};
 const store={records:new Map([[id,record]])},active=new Map();let acts=0;
 const ledger={profile:{mapId:1},snapshot:()=>({}),act(){acts++;return{};}};
 const leases=createSourceSessionLifecycle({readRecord:key=>store.records.get(key)});
 const socket=()=>({readyState:1,player:{x:0,y:0,worldY:0,hp:100},character:record,ordinaryQuestMap:1,motion:{point:()=>({x:0,z:0})},close(){this.readyState=2;}});
 const old=socket();leases.attach(old,()=>{if(active.get(id)===old)active.delete(id);});leases.claimAuthenticated(old,record);active.set(id,old);
 const pair=leases.credentials(old),server=http.createServer((_req,res)=>res.end());installQuestTransport(server,{ledger,store,active});server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 try{
  let next;
  const response=new Promise((resolve,reject)=>{
   const req=http.request(base+'/__quests/action',{method:'POST',headers:{origin:base,'content-type':'application/json'}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks))}));});
   req.on('error',reject);req.write(JSON.stringify({identity:{characterId:id,resumeToken:token},sessionId:pair.sessionId}).slice(0,-1)+',"command":');
   next=socket();leases.attach(next,()=>{if(active.get(id)===next)active.delete(id);});leases.claimAuthenticated(next,record,pair);if(!pending)active.set(id,next);
   req.end('{"type":"accept","questId":461}}');
  });
  const rejected=await response;assert.equal(rejected.status,400);assert.match(rejected.body.error,/连接已变更/);assert.equal(acts,0);
  if(pending)active.set(id,next);
  const current=leases.credentials(active.get(id));const accepted=await fetch(base+'/__quests/action',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({identity:{characterId:id,resumeToken:token},sessionId:current.sessionId,command:{type:'accept',questId:461}})});
  assert.equal(accepted.status,200);assert.equal(acts,1);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
