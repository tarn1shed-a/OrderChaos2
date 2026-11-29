import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createSourceSessionAttemptDeadline,createSourceSessionInputFlow} from './source_session_client.mjs';

test('a stalled server cannot accumulate repeated movement packets; jump edges stay separate',()=>{
 const socket={readyState:1},current={socket,generation:1},sent=[];
 const flow=createSourceSessionInputFlow({readCurrent:()=>current,transmit:(ws,value)=>sent.push({ws,value})});
 assert.equal(flow.send({type:'join'}),true);
 flow.observeState(socket,1);assert.equal(flow.send({type:'input',x:1,y:0}),true);
 for(let i=0;i<200;i++)assert.equal(flow.send({type:'input',x:0,y:1}),false);
 assert.equal(flow.send({type:'jump',pressed:true}),true);assert.equal(flow.send({type:'jump',pressed:false}),true);
 for(let i=0;i<100;i++)flow.observeState(socket,1);
 assert.equal(flow.send({type:'input',x:0,y:1}),true);assert.equal(flow.send({type:'input',x:0,y:1}),false);
 assert.deepEqual(sent.map(r=>r.value.type),['join','input','jump','jump','input']);assert.ok(sent.every(r=>r.ws===socket));
});
test('retired sockets and generations cannot credit a replacement connection',()=>{
 const socket={readyState:1},current={socket,generation:1},sent=[];
 const flow=createSourceSessionInputFlow({readCurrent:()=>current,transmit:(ws,value)=>sent.push(value)});
 flow.observeState(socket,1);current.generation=2;assert.equal(flow.send({type:'input'}),false);
 assert.equal(flow.observeState(socket,1),false);flow.observeState(socket,2);flow.clear();assert.equal(flow.send({type:'input'}),false);
 current.socket={readyState:1};assert.equal(flow.observeState(socket,2),false);flow.observeState(current.socket,2);
 current.socket.readyState=2;assert.equal(flow.send({type:'input'}),false);assert.equal(sent.length,0);
});

function timers(){let now=0,next=0;const jobs=new Map(),all=new Map();return{
 setTimer(fn,ms){const id=++next,row={at:now+ms,fn};jobs.set(id,row);all.set(id,row);return id;},clearTimer:id=>jobs.delete(id),
 advance(ms){const end=now+ms;let count=0;while(true){const first=[...jobs].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!first)break;if(++count>1000)throw Error('Unexpected retry loop');const[id,row]=first;jobs.delete(id);now=row.at;row.fn();}now=end;},
 force:id=>all.get(id).fn(),now:()=>now,ids:()=>[...all.keys()],size:()=>jobs.size};}
function setup(){const time=timers(),scope={socket:{},generation:1},calls=[];
 const deadline=createSourceSessionAttemptDeadline({readCurrent:()=>scope,setTimer:time.setTimer,clearTimer:time.clearTimer});
 const begin=()=>deadline.begin({...scope,onTimeout:v=>calls.push(v)});return{time,scope,calls,deadline,begin};}
test('an attempt is allowed the full45s and expires once without reading game time',()=>{
 const f=setup();f.begin();f.time.advance(44999);assert.equal(f.calls.length,0);f.time.advance(1);assert.equal(f.calls.length,1);f.time.advance(90000);assert.equal(f.calls.length,1);assert.equal(f.deadline.inspect().pending,false);
});
test('welcome at20s cancels the remaining attempt deadline',()=>{
 const f=setup();f.begin();f.time.advance(20000);assert.equal(f.deadline.welcome(f.scope.socket,1),true);f.time.advance(90000);assert.equal(f.calls.length,0);assert.equal(f.time.size(),0);
});
test('clear and generation replacement refuse a queued stale timeout or welcome',()=>{
 const f=setup();f.begin();const old=f.scope.socket,first=f.time.ids()[0];f.scope.socket={};f.scope.generation=2;f.begin();
 assert.equal(f.deadline.welcome(old,1),false);f.time.force(first);assert.equal(f.calls.length,0);assert.equal(f.deadline.inspect().pending,true);
 f.deadline.clear();f.time.advance(90000);assert.equal(f.calls.length,0);
});
test('a changed active socket or epoch makes a due deadline inert',()=>{
 for(const change of [f=>f.scope.socket={},f=>f.scope.generation++]){const f=setup();f.begin();change(f);f.time.advance(45000);assert.equal(f.calls.length,0);assert.equal(f.deadline.inspect().pending,false);}
});

const source=readFileSync(process.env.OC2_SESSION_CLIENT_REVIEW_SOURCE??new URL('./quest_world.mjs',import.meta.url),'utf8'),candidate=source;
function client(text=candidate){
 const time=timers(),sockets=[],notes=[];
 class Socket{constructor(){this.readyState=0;this.events=new Map();this.sent=[];this.closed=0;sockets.push(this);}
  addEventListener(k,fn){this.events.set(k,fn);}send(raw){this.sent.push(JSON.parse(raw));}
  close(){this.readyState=2;this.closed++;}open(){this.readyState=1;this.events.get('open')?.();}
  message(data){return this.events.get('message')?.({data:JSON.stringify(data)});}end(code=1006){this.readyState=3;this.events.get('close')?.({code});}}
 const ctx={ready:true,generation:0,socket:null,sessionId:null,resumeSession:null,connectionRequest:null,lastStateAt:0,handoffUnconfirmedUntil:0,connected:false,
  retryTimer:null,identity:null,character:null,sourceWorldFailed:false,sourcePlayers:null,npcProjection:null,npcMarkerSession:null,npcMarkerAttempt:0,
  selfId:null,world:null,gatherRoomKey:null,entry:{error:v=>notes.push(v),hide(){}},skills:null,canvas:{focus(){}},
  room:'FIXTURE',URL,WebSocket:Socket,location:{href:'https://fixture.invalid/quests.html'},performance:{now:time.now},
  setTimeout:time.setTimer,clearTimeout:time.clearTimer,note:v=>notes.push(v),openEntry(){},syncPlayerReadiness(){},
  $:()=>({hidden:false}),api:async()=>({}),send:data=>ctx.socket.send(JSON.stringify(data))};
 ctx.attemptDeadline=createSourceSessionAttemptDeadline({readCurrent:()=>ctx,setTimer:time.setTimer,clearTimer:time.clearTimer});
 ctx.clearConnection=()=>{ctx.attemptDeadline.clear();ctx.connected=false;ctx.sessionId=null;};
 const start=text.indexOf('function connect('),end=text.indexOf('\nasync function loadSourcePlayers',start);
 assert.ok(start>=0&&end>start);ctx.connect=runInNewContext(text.slice(start,end)+'\nconnect',ctx);
 const connect=()=>ctx.connect('fixture',{characterId:'role-A',resumeToken:'permanent-fixture'},1);
 return{ctx,time,sockets,notes,connect};
}
test('actual candidate connect recovers a socket that never opens after45s plus its existing300ms retry',()=>{
 const f=client();f.connect();assert.equal(f.sockets.length,1);f.time.advance(45299);assert.equal(f.sockets.length,1);f.time.advance(1);assert.equal(f.sockets.length,2);assert.equal(f.sockets[0].closed,2);
});
test('actual candidate connect also bounds open/join without any welcome',()=>{
 const f=client();f.connect();f.sockets[0].open();assert.equal(f.sockets[0].sent[0].type,'join');f.time.advance(45300);assert.equal(f.sockets.length,2);assert.equal(f.ctx.connected,false);
});
test('actual candidate welcome within a20s preparation cancels45s without changing the post-welcome watchdog',async()=>{
 const f=client();f.connect();f.sockets[0].open();f.time.advance(20000);
 await f.sockets[0].message({type:'welcome',id:'role-A',room:'FIXTURE',world:{},character:{id:'role-A'},sessionId:'1'.repeat(64),resumeSessionToken:'2'.repeat(64),resumeToken:'permanent-fixture'});
 f.time.advance(30000);assert.equal(f.sockets.length,1);assert.equal(f.ctx.connected,true);assert.equal(f.ctx.sessionId,'1'.repeat(64));
 assert.ok(candidate.includes('performance.now()-lastStateAt>3000'));
 assert.equal(f.ctx.attemptDeadline.inspect().pending,false);
});
test('retired socket close after timeout cannot add a second retry and replacement clears old deadline',()=>{
 const f=client();f.connect();const old=f.sockets[0];f.time.advance(45000);old.end();f.time.advance(300);assert.equal(f.sockets.length,2);
 f.time.advance(100);f.connect();assert.equal(f.sockets.length,3);f.time.advance(44900);assert.equal(f.sockets.length,3);
});
test('an unwelcomed timed-out handoff gets its own35s proof wait even after the original recovery budget expired',async()=>{
 const f=client();f.ctx.resumeSession={characterId:'role-A',sessionId:'1'.repeat(64),resumeSessionToken:'2'.repeat(64)};
 f.ctx.connect('fixture',{characterId:'role-A',resumeToken:'permanent-fixture'},1,{startedAt:0});
 f.time.advance(45300);assert.equal(f.sockets.length,2);assert.equal(f.ctx.handoffUnconfirmedUntil,80000);
 await f.sockets[1].message({type:'error',code:'SESSION_PROOF_INVALID',retryable:false,message:'fixture mismatch'});
 f.sockets[1].end(1008);f.time.advance(300);assert.equal(f.sockets.length,3);
 assert.equal(f.ctx.handoffUnconfirmedUntil,80000); // an error/retry never extends the window
});
test('ordinary invalid proof never retries, including a recovery with no locally timed-out attempt',async()=>{
 for(const recovery of [null,{startedAt:0}]){
  const f=client();f.ctx.resumeSession={characterId:'role-A',sessionId:'1'.repeat(64),resumeSessionToken:'2'.repeat(64)};
  f.ctx.connect('fixture',{characterId:'role-A',resumeToken:'permanent-fixture'},1,recovery);
  await f.sockets[0].message({type:'error',code:'SESSION_PROOF_INVALID',retryable:false,message:'fixture mismatch'});
  f.sockets[0].end(1008);f.time.advance(500);assert.equal(f.sockets.length,1);
 }
});
test('an expired unconfirmed handoff window refuses further proof retries',async()=>{
 const f=client();f.ctx.resumeSession={characterId:'role-A',sessionId:'1'.repeat(64),resumeSessionToken:'2'.repeat(64)};
 f.ctx.connect('fixture',{characterId:'role-A',resumeToken:'permanent-fixture'},1,{startedAt:0});
 f.time.advance(80000);assert.equal(f.sockets.length,2);
 await f.sockets[1].message({type:'error',code:'SESSION_PROOF_INVALID',retryable:false,message:'fixture mismatch'});
 f.sockets[1].end(1008);f.time.advance(500);assert.equal(f.sockets.length,2);
});
