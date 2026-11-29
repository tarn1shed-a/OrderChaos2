import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {runInNewContext} from 'node:vm';
import {createSourceSessionLifecycle,matchesSourceSession,SourceSessionError,SourceSessionCleanupError} from './source_session_lifecycle.mjs';
import {stageSourceSessionServer} from './source_session_stage.mjs';
import {entryServer} from './entry_manage.mjs';
import {stageInspectorServer} from './map_inspector.mjs';
import {stagePlayerChoiceServer} from './player_choice_server.mjs';
import {stageOrdinaryQuestServer} from './quest_server_overlay.mjs';
import {stageSourceWorldCommandGate} from './source_world_command_stage.mjs';
import {stageHumanFemalePendingServer} from './source_world_pending_stage.mjs';
import {stageFixedStepServer} from './fixed_step_scheduler.mjs';
import {movementTrace} from './movement_trace.mjs';

const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
class Socket extends EventEmitter{
 constructor(){super();this.readyState=1;this.bufferedAmount=0;this.sent=[];this.closeCalls=[];}
 send(raw){this.sent.push(JSON.parse(raw));}
 close(code,reason){this.closeCalls.push({code,reason});this.readyState=2;}
 finishClose(){this.readyState=3;this.emit('close');}
 message(data){this.emit('message',Buffer.from(JSON.stringify(data)),false);}
 ping(){}
}
function fixture(options={}){
 let counter=0;const records=new Map([[A,{id:A}],[B,{id:B}]]),cleanups=[],
  leases=createSourceSessionLifecycle({readRecord:id=>records.get(id),nonce:()=> (++counter).toString(16).padStart(64,'0'),...options});
 const attach=(id,cleanup=()=>cleanups.push(id))=>{const ws=new Socket();leases.attach(ws,cleanup);return ws;};
 const claim=(ws,id=A,from)=>leases.claimAuthenticated(ws,records.get(id),from);
 return{records,leases,cleanups,attach,claim};
}

test('a current lease is private, record bound and visible to the HTTP generation check',()=>{
 const f=fixture(),ws=f.attach('a');f.claim(ws);const keys=f.leases.credentials(ws);
 assert.match(keys.sessionId,/^[a-f0-9]{64}$/);assert.notEqual(keys.sessionId,keys.resumeSessionToken);
 assert.equal(matchesSourceSession(ws,keys.sessionId),true);
 assert.equal(matchesSourceSession({...ws,sessionId:keys.sessionId},keys.sessionId),false);
 f.records.set(A,{id:A});assert.equal(matchesSourceSession(ws,keys.sessionId),false);
 assert.throws(()=>f.leases.credentials(ws),/Current session/);
});
test('a second tab or mismatched resume proof cannot release the active owner',()=>{
 for(const input of [undefined,{sessionId:'0'.repeat(64),resumeSessionToken:'1'.repeat(64)},{sessionId:'1'.repeat(64),resumeSessionToken:'2'.repeat(64),extra:true}]){
  const f=fixture(),old=f.attach('old'),next=f.attach('next');f.claim(old);
  assert.throws(()=>f.claim(next,A,input));assert.equal(f.leases.isCurrent(old),true);
  assert.equal(old.closeCalls.length,0);assert.deepEqual(f.cleanups,[]);
 }
});
test('proof is tied to its authenticated character and exact current record',()=>{
 const f=fixture(),old=f.attach('old'),next=f.attach('next');f.claim(old);const proof=f.leases.credentials(old);
 f.claim(next,B,proof);assert.equal(f.leases.isCurrent(old),true);assert.deepEqual(f.cleanups,[]);
 const impostor=f.attach('bad');assert.throws(()=>f.leases.claimAuthenticated(impostor,{id:A},proof),/authenticated/);
});
test('handoff executes real cleanup before publishing the successor and late close runs it once',()=>{
 const f=fixture(),order=[];let next;
 const old=f.attach('old',()=>{order.push('old-cleanup');assert.equal(f.leases.isCurrent(old),false);assert.equal(f.leases.isCurrent(next),false);});
 f.claim(old);const proof=f.leases.credentials(old);next=f.attach('next');f.claim(next,A,proof);order.push('successor');
 assert.deepEqual(order,['old-cleanup','successor']);assert.equal(old.closeCalls.length,1);
 assert.equal(matchesSourceSession(old,proof.sessionId),false);
 assert.notEqual(f.leases.credentials(next).sessionId,proof.sessionId);
 assert.equal(f.leases.close(old),false);assert.equal(f.leases.isCurrent(next),true);
 assert.equal(f.leases.close(next),true);assert.equal(f.leases.close(next),false);
});
test('normal close permits a new authenticated connection without inheriting transient state',()=>{
 const f=fixture(),old=f.attach('old');f.claim(old);const proof=f.leases.credentials(old);f.leases.close(old);
 const next=f.attach('next');f.claim(next,A,proof);assert.equal(f.leases.isCurrent(next),true);
 assert.notEqual(f.leases.credentials(next).sessionId,proof.sessionId);assert.deepEqual(f.cleanups,['old']);
 assert.deepEqual(f.leases.inspect(),{activeLeases:1,newTimer:false,newClock:false,persistentState:false});
});
test('cleanup exceptions and a host-reported failure never publish a successor',()=>{
 for(const cleanup of [()=>{throw Error('fixture release failed');},()=>false]){
  const f=fixture(),old=f.attach('old',cleanup),next=f.attach('next');f.claim(old);const proof=f.leases.credentials(old);
  assert.throws(()=>f.claim(next,A,proof),SourceSessionCleanupError);
  assert.equal(f.leases.isCurrent(next),false);assert.equal(old.closeCalls.length,1);
  assert.equal(f.leases.close(old),false);assert.equal(f.leases.inspect().activeLeases,0);
 }
});
test('bad nonce, duplicate attachment, changed record and a closing successor fail before takeover',()=>{
 const f=fixture(),old=f.attach('old'),next=f.attach('next');f.claim(old);const proof=f.leases.credentials(old);
 assert.throws(()=>f.leases.attach(old,()=>{}));next.readyState=2;assert.throws(()=>f.claim(next,A,proof));
 assert.equal(f.leases.isCurrent(old),true);assert.deepEqual(f.cleanups,[]);
 const bad=fixture({nonce:()=>''}),ws=bad.attach('bad');assert.throws(()=>bad.claim(ws),/credentials/);
});

// The private source is read only and must equal the currently declared base.
// No game module is imported or invoked: only its staged host body runs with
// explicit in-memory authentication, motion, clock and transport fixtures.
const baseURL=new URL('../analysis/raw/world-memory-attribution-20261119/latency-fps-20261120/network/sources/prototype/server.mjs',import.meta.url);
const hasBase=existsSync(baseURL),base=hasBase?readFileSync(baseURL,'utf8'):null;
function hostFixture(){
 assert.equal(createHash('sha256').update(base).digest('hex'),'3dcb69fed7f05eb5a38027a1bc440361832a873db93e5ad95f3dbe923997b7eb');
 let source=entryServer(base,'file:///fixture-trace.mjs');
 source=stageInspectorServer(stagePlayerChoiceServer(source,'file:///fixture-registry.mjs'));
 source=stageOrdinaryQuestServer(source);source=stageSourceWorldCommandGate(source);source=stageHumanFemalePendingServer(source);
 source=stageSourceSessionServer(stageFixedStepServer(source));
 const first=source.indexOf('export function createGameServer('),last=source.indexOf('\nif (process.argv[1]');
 assert.ok(first>=0&&last>first);const body=source.slice(first,last).replace('export function','function');
 let wss,store,positionFailure=false;const events=[],world={spawn:{x:0,y:0},width:10,height:10},avatar={key:'fixture-body'},
  record={id:A,name:'fixture',level:1,hp:100,maxHp:100,profession:1,positions:{},sourceAvatar:avatar};
 class Store{constructor(){store=this;this.records=new Map([[A,record]]);this.savedAt=0;}
  resolveCharacter(name,id,resumeToken,profession){events.push('authenticate');if(id!==A||resumeToken!=='ab'.repeat(32)||profession!==1)throw Error('fixture auth rejected');return{record,resumeToken,restored:true};}
  savePosition(){events.push('legacy-position');}touch(){}flush(){events.push('store-flush');}}
 class WSS extends EventEmitter{constructor(){super();wss=this;this.clients=new Set();}close(done){done();}}
 const motion={world,sourceNative:true,place:p=>{p.worldY=0;p.grounded=true;},point:(x,y)=>({x,z:y}),move(){},forget(){events.push('native-forget');}},
  pending={attach(){},room:()=>null,totalNewRooms:()=>0,count:()=>0,slots:()=>[],preflight:()=>true,
   stage:(ws,{commit})=>commit(),close(ws){if(ws.player){events.push('pending-close');ws.motion.forget(ws.player);}},failUncommitted:()=>false,dispose(){}},
  gate={join:()=>true,message:()=>true,forget:()=>events.push('gate-forget')},
  ledger={profile:{mapId:1},position:()=>null,savePosition:()=>{events.push('quest-position');if(positionFailure)throw Error('fixture final-position failed');},flush:()=>events.push('quest-flush')};
 class Combat{constructor(){this.motion=motion;this.range=1;this.buffs={clear:()=>events.push('buff-clear')};}skillDefinition(){return {};}}
 const context={createSourceSessionLifecycle,SourceSessionError,SourceSessionCleanupError,movementTrace,performance:{now:()=>0},
  startFixedStepScheduler:()=>({stop(){}}),setInterval:()=>({}),clearInterval(){},setTimeout:()=>({}),clearTimeout(){},
  CharacterStore:Store,WebSocketServer:WSS,WebSocket:{OPEN:1},
  PUBLIC:'/fixture/public',CONVERTED:'/fixture/converted',THREE_BUILD:'/fixture/three',COLORS:['x'],RESOURCE_WORLD:world,WORLD:world,
  http:{createServer:()=>new EventEmitter()},process:{env:{}},resolve:(...v)=>v.join('/'),sep:'/',
  loadGameplay:()=>({}),loadCollision:()=>motion,loadSourceWindowCollision:()=>motion,loadNavigation:()=>null,
  CombatRoom:Combat,walkable:()=>true,syncPlayerStats:ws=>Object.assign(ws.player,{hp:100,maxHp:100,profession:1}),
  originalPlayerChoiceRegistry:{check:v=>v},characterView:v=>v,prepareBasicAttack:()=>({state:null,slot:null}),SKILLS:{},COMBAT:{playerCooldownMs:1,monsterCooldownMs:1},
  Date,URL,Buffer,console:{error:message=>events.push('error:'+message)},setTimeout:()=>({}),clearTimeout(){},setInterval:()=>({}),clearInterval(){},
  startFixedStepScheduler:()=>({stop(){}}),movementReceived(){},movementSnapshot(){},isPhysicsTransportFailure:()=>false};
 const create=runInNewContext(body+'\ncreateGameServer',context);
 const game=create({maxPlayersPerRoom:1,gameplay:{},motion,mapWindowMotion:motion,navigation:null,
  ordinaryQuestLayer:ledger,ordinaryQuestMotion:motion,ordinaryGatherEvents:{closeOwner:()=>events.push('gather-close')},pendingSourceJoins:pending,sourceWorldGate:gate});
 const join=(ws,extra={})=>{wss.clients.add(ws);wss.emit('connection',ws);ws.message({type:'join',scene:'resources',mapWindow:'heaven-landing',room:'FIXTURE',name:'fixture',profession:1,characterId:A,resumeToken:'ab'.repeat(32),...extra});return ws.sent.find(p=>p.type==='welcome');};
 return{source,game,join,events,ledger,store,failPosition:()=>{positionFailure=true;}};
}
test('fully staged host admits same-tab handoff into its full room and rejects stale packets/close',{skip:!hasBase},()=>{
 const h=hostFixture(),old=new Socket(),welcome=h.join(old);assert.ok(welcome);h.events.length=0;
 const next=new Socket(),second=h.join(next,{resumeFromSession:{sessionId:welcome.sessionId,resumeSessionToken:welcome.resumeSessionToken}});
 assert.ok(second,JSON.stringify(next.sent));assert.equal(h.game.entryActive.get(A),next);
 for(const effect of ['pending-close','native-forget','gate-forget','gather-close','buff-clear'])assert.equal(h.events.filter(v=>v===effect).length,1,effect);
 // The old cleanup records one final position; the new committed join records
 // its own initial position through the unchanged host path.
 assert.equal(h.events.filter(v=>v==='quest-position').length,2);
 assert.ok(h.events.indexOf('quest-position')<h.events.indexOf('buff-clear'));
 const after=[...h.events];old.message({type:'input',x:1,y:0});old.finishClose();
 assert.deepEqual(h.events,after);assert.equal(h.game.entryActive.get(A),next);assert.equal(h.game.rooms.values().next().value.get(A),next);
 assert.equal(next.input.x,0);assert.notEqual(second.sessionId,welcome.sessionId);
 next.finishClose();assert.equal(h.game.entryActive.has(A),false);assert.equal(h.game.rooms.size,0);
});
test('fully staged host keeps an occupied owner when another tab has no takeover proof',{skip:!hasBase},()=>{
 const h=hostFixture(),old=new Socket();assert.ok(h.join(old));h.events.length=0;
 const second=new Socket();assert.equal(h.join(second),undefined);second.finishClose();
 assert.equal(second.sent.find(p=>p.type==='error').code,'SESSION_BUSY');
 assert.equal(second.sent.find(p=>p.type==='error').retryable,true);
 assert.equal(h.game.entryActive.get(A),old);assert.equal(h.events.includes('native-forget'),false);
 assert.equal(h.game.rooms.values().next().value.get(A),old);
});
test('full-room resume authenticates and checks the exact proof before touching the old owner',{skip:!hasBase},()=>{
 const h=hostFixture(),old=new Socket(),welcome=h.join(old);assert.ok(welcome);h.events.length=0;
 for(const change of [{resumeToken:'cd'.repeat(32)},{resumeFromSession:{sessionId:welcome.sessionId,resumeSessionToken:'0'.repeat(64)}},
  {resumeFromSession:{sessionId:welcome.sessionId,resumeSessionToken:welcome.resumeSessionToken,extra:true}}]){
  const second=new Socket();assert.equal(h.join(second,{resumeFromSession:{sessionId:welcome.sessionId,resumeSessionToken:welcome.resumeSessionToken},...change}),undefined);
  second.finishClose();assert.equal(h.game.entryActive.get(A),old);assert.equal(h.events.includes('native-forget'),false);
  if(!change.resumeToken){assert.equal(second.sent.find(p=>p.type==='error').code,'SESSION_PROOF_INVALID');assert.equal(second.sent.find(p=>p.type==='error').retryable,false);}
 }
 assert.equal(h.events.filter(v=>v==='authenticate').length,3);
});
test('a failed original final-position cleanup pauses the host and never welcomes the successor',{skip:!hasBase},()=>{
 const h=hostFixture(),old=new Socket(),welcome=h.join(old);assert.ok(welcome);h.events.length=0;h.failPosition();
 const next=new Socket();assert.equal(h.join(next,{resumeFromSession:{sessionId:welcome.sessionId,resumeSessionToken:welcome.resumeSessionToken}}),undefined);
 assert.equal(next.sent.some(p=>p.type==='welcome'),false);assert.ok(next.sent.some(p=>p.type==='error'));
 assert.equal(next.sent.find(p=>p.type==='error').code,'SESSION_CLEANUP_FAILED');assert.equal(next.sent.find(p=>p.type==='error').retryable,false);
 assert.equal(h.events.filter(v=>v==='native-forget').length,1);const after=[...h.events];old.finishClose();
 assert.deepEqual(h.events,after);assert.equal(h.game.entryActive.get(A),old);
 // The old map entry is retained by the unchanged failed close body. The host
 // has recorded storage failure; it is not a newly admitted or running actor.
 assert.ok(h.events.some(v=>v.startsWith('error:')));
});
test('stager rejects repeated or changed host anchors and preserves fixed dt',{skip:!hasBase},()=>{
 const h=hostFixture();assert.throws(()=>stageSourceSessionServer(h.source),/already/);
 assert.throws(()=>stageSourceSessionServer(base.replace("    ws.on('close', () => {","    ws.on('end', () => {")),/close body/);
 assert.ok(h.source.includes('ws.motion.move(ws.player,input,.05,ws.world)'));
 assert.ok(h.source.includes('pendingSourceJoins?.close(ws);\n      sourceWorldGate?.forget(ws);\n      ordinaryGatherEvents?.closeOwner(ws);'));
});
