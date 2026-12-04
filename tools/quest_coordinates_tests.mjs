import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createSourceSessionInputFlow} from '../deploy/source_session_client.mjs';

// Execute the actual client source at its DOM/clock/Three interfaces. These
// tests do not load original art or manufacture a native actor/quest result.
const source=readFileSync(new URL('../deploy/quest_world.mjs',import.meta.url),'utf8');
function fragment(from,to){const a=source.indexOf(from),b=source.indexOf(to,a);assert.ok(a>=0&&b>a);return source.slice(a,b);}
const coordinates=fragment('function sourcePosition(', '\nasync function api(');
const timer=fragment('setInterval(()=>{\n  if(!connected', '\nsetInterval(()=>{if(connected');
const sync=fragment('function syncPlayers(', '\nfunction syncPlayerReadiness(');
const send=fragment('const send=', '\nconst me=');
class Vector3{
 constructor(x=0,y=0,z=0){Object.assign(this,{x,y,z});}
 sub(v){this.x-=v.x;this.y-=v.y;this.z-=v.z;return this;}
 copy(v){Object.assign(this,v);return this;}
}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} differs from ${b}`);
function frame({minX=-384,maxX=-128,minZ=-64,maxZ=128,width=2560,height=3840}={}){
 return {bounds:{min:[minX,0,minZ],max:[maxX,10,maxZ]},world:{width,height},origin:new Vector3()};
}
function logical(f,x,z){return {x:(x-f.bounds.min[0])/(f.bounds.max[0]-f.bounds.min[0])*f.world.width,y:(z-f.bounds.min[2])/(f.bounds.max[2]-f.bounds.min[2])*f.world.height};}

test('click input follows physical ground direction across square and rectangular coordinate windows',()=>{
 for(const f of [frame(),frame({minX:-320,maxX:-192,minZ:0,maxZ:64,width:1280,height:1280}),frame({minX:-64,maxX:64,minZ:-320,maxZ:-192,width:1280,height:1280})]){
  const x=f.bounds.min[0]+20,z=f.bounds.min[2]+20,p={...logical(f,x,z),worldY:2,hp:100};
  for(const [dx,dz]of [[1,1],[-3,4],[5,-2]]){
   let gatherCancelled=0;
   const sent=[],socket={readyState:1},ctx={...f,THREE:{Vector3},connected:true,document:{hidden:false},me:()=>p,blocked:()=>false,
    socket,generation:1,connectionRequest:null,performance:{now:()=>1000},lastStateAt:1000,
    gatherIntent:{cancel(){gatherCancelled++;}},joystickInput:{active:false},keys:new Set(),cameraYaw:0,destination:{source:{x:x+dx,z:z+dz},stopDistance:.35},setInterval:fn=>ctx.tick=fn};
   ctx.inputFlow=createSourceSessionInputFlow({readCurrent:()=>ctx,transmit:(actual,data)=>{assert.equal(actual,socket);sent.push(data);}});
   ctx.inputFlow.observeState(socket,ctx.generation);
   vm.runInNewContext(coordinates+'\n'+send+'\n'+timer,ctx);ctx.tick();
   close(sent[0].x,dx/Math.hypot(dx,dz));close(sent[0].y,dz/Math.hypot(dx,dz));assert.equal(gatherCancelled,1);
   ctx.tick();assert.equal(sent.length,1,'The timer cannot queue duplicate movement without a new state');
   ctx.inputFlow.observeState(socket,ctx.generation);ctx.tick();assert.equal(sent.length,2);
  }
 }
});

test('stale state recovery runs before coordinate movement can consume another credit',()=>{
 const f=frame(),socket={readyState:1},sent=[],recovery=[];
 const request={name:'fixture',credentials:{characterId:'role-fixture'},profession:1};
 const ctx={...f,THREE:{Vector3},connected:true,document:{hidden:false},socket,generation:1,
  connectionRequest:request,performance:{now:()=>4001},lastStateAt:1000,
  connect:(...args)=>recovery.push(args),setInterval:fn=>ctx.tick=fn};
 ctx.inputFlow=createSourceSessionInputFlow({readCurrent:()=>ctx,transmit:(_socket,data)=>sent.push(data)});
 ctx.inputFlow.observeState(socket,ctx.generation);
 vm.runInNewContext(coordinates+'\n'+send+'\n'+timer,ctx);ctx.tick();
 assert.equal(sent.length,0);assert.equal(recovery.length,1);
 assert.equal(recovery[0][0],request.name);assert.equal(recovery[0][1],request.credentials);assert.equal(recovery[0][2],request.profession);assert.equal(recovery[0][3].startedAt,4001);
});

test('frozen legacy fallback keeps animation distance and heading in rendered source units',()=>{
 const f=frame(),old={x:-250,y:20},p={id:'one',...logical(f,-249,21),worldY:2,hp:100};
 const actor={target:new Vector3(),body:{rotation:{}},previous:old,lastAt:0},calls=[];
 const ctx={...f,THREE:{Vector3},players:[p],avatars:new Map([['one',actor]]),sourcePlayers:null,playerDisplayTimes:new WeakMap(),lastStateAt:37,
  gatherIntent:{changed(){}},syncPlayerReadiness(){},snapshotMotion:(...args)=>{calls.push(args);return {};},
  setCharacterEquipment(){},setCharacterLook(){},syncCharacterCombat(){},updateHUD(){},me:()=>p};
 vm.runInNewContext(coordinates+'\n'+sync,ctx);vm.runInNewContext('syncPlayers(1000)',ctx);
 close(calls[0][1].x,-249);close(calls[0][1].y,21);assert.equal(calls[0][3],1);
 close(actor.body.rotation.y,Math.PI/4);close(actor.previous.x,-249);close(actor.previous.y,21);assert.equal(calls.length,1);
});

test('shared world forwards both record formats once with the actual connection owner',()=>{
 const p={id:'old',x:10,y:20},sourcePlayer={id:'source-fixture',sourceAvatar:{key:'host-boundary-fixture'}},sourceCalls=[];
 let gatherChanged=0,readinessChecks=0;class Connection{}const connection=new Connection();
 const ctx={players:[p,sourcePlayer],connected:true,socket:connection,generation:3,npcPageLive:true,playerDisplayTimes:new WeakMap(),lastStateAt:37,
  sourcePlayers:{sync:(...args)=>sourceCalls.push(args)},gatherIntent:{changed(){gatherChanged++;}},syncPlayerReadiness(){readinessChecks++;},
  updateHUD(){},me:()=>p};
 vm.runInNewContext(sync,ctx);vm.runInNewContext('syncPlayers(1000)',ctx);
 assert.equal(sourceCalls.length,1);assert.deepEqual(Array.from(sourceCalls[0][0]),[p,sourcePlayer]);assert.equal(sourceCalls[0][1],1000);
 assert.equal(ctx.playerDisplayTimes.get(p),37);assert.equal(ctx.playerDisplayTimes.get(sourcePlayer),37);
 assert.equal(sourceCalls[0][2].connection,connection);assert.equal(sourceCalls[0][2].current(),true);
 ctx.socket=new Connection();assert.equal(sourceCalls[0][2].current(),false);ctx.socket=connection;assert.equal(sourceCalls[0][2].current(),true);
 ctx.generation++;assert.equal(sourceCalls[0][2].current(),false);
 assert.equal(gatherChanged,1);assert.equal(readinessChecks,1);
});
