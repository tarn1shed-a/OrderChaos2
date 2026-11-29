import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {questContext,installQuestTransport} from '../deploy/quest_transport.mjs';
import {createSourceSessionLifecycle} from '../deploy/source_session_lifecycle.mjs';

const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',token='12'.repeat(32);
function fixture(){
  const role={id,level:1,hp:100,tokenHash:createHash('sha256').update(token).digest('hex')};
  const store={records:new Map([[id,role]])},active=new Map();
  const leases=createSourceSessionLifecycle({readRecord:key=>store.records.get(key)});
  const socket=patch=>({readyState:1,character:role,player:{x:1,y:2,worldY:3,hp:100},ordinaryQuestMap:1,
    motion:{point:(x,y)=>({x:x+10,z:y+20})},close(){this.readyState=2;},...patch});
  let pair;
  function bind(ws){
    leases.attach(ws,()=>{if(active.get(id)===ws)active.delete(id);});
    leases.claimAuthenticated(ws,role,pair);active.set(id,ws);pair=leases.credentials(ws);return ws;
  }
  const ws=bind(socket());
  return {role,ws,store,active,leases,sessionId:()=>pair.sessionId,reconnect:patch=>bind(socket(patch))};
}
test('only authenticated active role and authoritative scene position enter the task layer',()=>{
  const f=fixture();const actual=questContext(f.store,f.active,{characterId:id,resumeToken:token,level:100,position:[0,0,0]},1);
  assert.deepEqual(actual,{characterId:id,mapId:1,level:1,position:[11,3,22],alive:true,inspector:false});
  assert.throws(()=>questContext(f.store,f.active,{characterId:id,resumeToken:'00'.repeat(32)},1),/凭据无效/);
  f.ws.ordinaryQuestMap=5;assert.throws(()=>questContext(f.store,f.active,{characterId:id,resumeToken:token},1),/任务地图/);
  f.active.clear();assert.throws(()=>questContext(f.store,f.active,{characterId:id,resumeToken:token},1),/任务地图/);
});
test('HTTP routes enforce origin/size/auth and do not leak private credentials',async()=>{
  const f=fixture(),calls=[];
  const server=http.createServer((req,res)=>{res.writeHead(200);res.end('base');});
  const ledger={profile:{mapId:1},snapshot:characterId=>({quests:[],characterId}),query:(ctx,questId)=>({questId,level:ctx.level}),act:(ctx,command)=>{calls.push({ctx,command});return {revision:1};}};
  installQuestTransport(server,{ledger,store:f.store,active:f.active});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port,identity={characterId:id,resumeToken:token};
  const post=(path,body,origin=url)=>fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({sessionId:f.sessionId(),...body})});
  try{
    assert.equal(await(await fetch(url+'/base')).text(),'base');
    assert.equal((await fetch(url+'/__quests/state')).status,405);
    assert.equal((await post('/__quests/state',{identity},'https://elsewhere.test')).status,403);
    const wrongIdentity=await post('/__quests/state',{identity:{characterId:id,resumeToken:'00'.repeat(32)}});
    assert.equal(wrongIdentity.status,400);assert.match((await wrongIdentity.json()).error,/凭据无效/);
    assert.equal((await post('/__quests/state',{identity,junk:'x'.repeat(4096)})).status,413);
    const query=await post('/__quests/query',{identity,questId:1,position:[0,0,0],level:99});
    const raw=await query.text();assert.equal(query.status,200);assert.equal(raw.includes(token),false);assert.equal(JSON.parse(raw).info.level,1);
    const action=await post('/__quests/action',{identity,command:{questId:1,revision:0,type:'accept'}});
    assert.equal(action.status,200);assert.deepEqual(calls[0].ctx.position,[11,3,22]);
    assert.equal(calls[0].ctx.level,1);
    for(const sessionId of [undefined,'0'.repeat(64)]){
      const rejected=await post('/__quests/action',{identity,sessionId,command:{questId:1,revision:0,type:'accept'}});
      assert.equal(rejected.status,400);assert.match((await rejected.json()).error,/连接已变更/);
    }
    assert.equal(calls.length,1,'Missing or forged session cannot reach the ledger');
  }finally{await new Promise(resolve=>server.close(resolve));}
});
test('optional channel routes use the active connection and block direct collection bypass',async()=>{
  const f=fixture(),calls=[];
  const ledger={profile:{mapId:1},snapshot:()=>({revision:0}),act:()=>{throw Error('direct ledger called');}};
  const collection={questId:461,
    begin:(ctx,owner,command)=>{calls.push({ctx,owner,command});return {id:'fixture-channel'};},
    finish:(ctx,owner,id)=>{calls.push({ctx,owner,id});return {pending:true,retryAfterMs:5};},
    cancel:(ctx,owner,id)=>{calls.push({ctx,owner,id});return {revision:0};}};
  const server=http.createServer();installQuestTransport(server,{ledger,store:f.store,active:f.active,collection});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  const post=(command,sessionId=f.sessionId())=>fetch(url+'/__quests/action',{method:'POST',headers:{'Content-Type':'application/json',Origin:url},
    body:JSON.stringify({identity:{characterId:id,resumeToken:token},sessionId,command,position:[0,0,0]})});
  try{
    const start=await post({type:'collect-start',questId:461,revision:0,objectId:'object:1'});
    assert.equal(start.status,200);assert.equal((await start.json()).channel.id,'fixture-channel');
    assert.equal(calls[0].owner,f.ws);assert.deepEqual(calls[0].ctx.position,[11,3,22]);
    assert.equal((await post({type:'collect',questId:461,revision:0})).status,400);
    const finish=await post({type:'collect-finish',channelId:'fixture-channel'});
    assert.deepEqual(await finish.json(),{pending:true,retryAfterMs:5});
    const oldSession=f.sessionId(),next=f.reconnect(),before=calls.length;
    const stale=await post({type:'collect-finish',channelId:'fixture-channel'},oldSession);
    assert.equal(stale.status,400);assert.match((await stale.json()).error,/连接已变更/);assert.equal(calls.length,before);
    const cancel=await post({type:'collect-cancel',channelId:'fixture-channel'});assert.equal(cancel.status,200);
    assert.equal(calls.at(-1).owner,next);assert.notEqual(next,f.ws);
    f.active.set(id,{...next});
    assert.equal((await post({type:'collect-finish',channelId:'fixture-channel'})).status,400);
    assert.equal(calls.length,before+1,'A cloned socket cannot inherit the actual private lease');
    f.active.clear();assert.equal((await post({type:'collect-finish',channelId:'fixture-channel'})).status,400);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
test('presentation replay is authenticated to the current authoritative room without accepting client room or actor fields',async()=>{
  const f=fixture(),rooms=[];f.ws.roomId='resources:ordinary-map:ROOM-A';
  const ledger={profile:{mapId:1},snapshot:()=>({revision:0})};
  const collection={snapshotRoom:room=>{rooms.push(room);return {roomKey:room,tick:12,records:[]};}};
  const server=http.createServer();installQuestTransport(server,{ledger,store:f.store,active:f.active,collection});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port,identity={characterId:id,resumeToken:token};
  const post=(body,origin=url)=>fetch(url+'/__quests/presentation',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({sessionId:f.sessionId(),...body})});
  try{
    assert.equal((await fetch(url+'/__quests/presentation')).status,405);
    assert.equal((await post({identity},'https://elsewhere.test')).status,403);
    assert.equal((await post({identity:{...identity,resumeToken:'00'.repeat(32)}})).status,400);
    const reply=await post({identity,roomKey:'ROOM-B',actorKey:'someone-else',position:[0,0,0]});
    assert.deepEqual(await reply.json(),{presentation:{roomKey:f.ws.roomId,tick:12,records:[]}});
    assert.deepEqual(rooms,[f.ws.roomId]);
    const oldSession=f.sessionId();f.reconnect({roomId:'resources:ordinary-map:ROOM-C'});
    const stale=await post({identity,sessionId:oldSession});assert.equal(stale.status,400);assert.match((await stale.json()).error,/连接已变更/);assert.equal(rooms.length,1);
    const resumed=await post({identity});assert.equal(resumed.status,200);assert.equal(rooms.at(-1),'resources:ordinary-map:ROOM-C');
    f.active.clear();assert.equal((await post({identity})).status,400);assert.equal(rooms.length,2);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
