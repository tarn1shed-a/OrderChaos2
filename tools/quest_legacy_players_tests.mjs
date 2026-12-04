import test from 'node:test';
import assert from 'node:assert/strict';
import {createLegacyQuestPlayers} from '../deploy/quest_legacy_players.mjs';
import {createSourceActorLifecycle} from '../deploy/source_actor_lifecycle.mjs';
function fixture(){
 const calls=[],bodies=[];let current=true;
 const port=name=>(...args)=>{calls.push({name,args});};
 const adapter=createLegacyQuestPlayers({resourceIdentity:'a'.repeat(64),factory(){const body={rotation:{y:0},position:{y:0},bones:[{}]};bodies.push(body);return body;},position:r=>({x:r.x,z:r.y}),wallClock:()=>123456,
  snapshotMotion(...args){calls.push({name:'snapshot',args});return {moving:true,speed:2};},syncCharacterCombat:port('combat'),setCharacterEquipment:port('equipment'),setCharacterLook:port('look'),updateCharacterAnimation:port('animate'),characterAnimationState:b=>({bones:b.bones,jumpHeight:.25}),disposeCharacterAnimation:port('dispose')});
 return {adapter,calls,bodies,current:()=>current,end:()=>{current=false;}};
}
const record=(id='old')=>({id,profession:1,x:3,y:4,equipment:{},look:{}});
test('legacy wire records use their own factory and exact existing animation ports',()=>{
 const f=fixture(),r=record(),view=f.adapter.create(r,{current:f.current});assert.equal(view.inspect().clientReady,false);view.apply(r,1000);view.apply(r,1000);view.apply({...r,x:6,y:8},1050);f.adapter.advanceFrame(16);
 const sample=f.calls.filter(c=>c.name==='snapshot');assert.deepEqual(sample[0].args,[null,r,0,1]);assert.deepEqual(sample[1].args,[{x:3,y:4},{...r,x:6,y:8},.05,1]);
 const animated=f.calls.find(c=>c.name==='animate');assert.deepEqual(animated.args,[view.body,.016,{moving:true,speed:2},123456]);assert.equal(view.body.position.y,.25);assert.equal(view.inspect().clientReady,true);assert.equal(view.inspect().providesNativeReady,false);
});
test('a source-avatar record or other legacy race cannot silently become legacy ElfF',()=>{
 const f=fixture();assert.throws(()=>f.adapter.resolve({...record(),sourceAvatar:{}}));assert.throws(()=>f.adapter.resolve({...record(),appearance:{race:0,gender:1}}));assert.equal(f.bodies.length,0);
});
test('each actor retains independent motion history and is disposed exactly once',()=>{
 const f=fixture(),a=f.adapter.create(record('a'),{current:f.current}),b=f.adapter.create(record('b'),{current:f.current});a.apply(record('a'),50);b.apply({...record('b'),x:30},100);assert.equal(f.adapter.inspect().actors,2);a.dispose();assert.equal(a.dispose(),false);f.adapter.advanceFrame(20);assert.equal(f.calls.filter(c=>c.name==='animate').length,1);assert.equal(f.calls.filter(c=>c.name==='dispose').length,1);f.end();assert.equal(b.inspect().clientReady,false);assert.throws(()=>b.apply(record('b'),150));b.dispose();assert.equal(f.adapter.inspect().actors,0);
});
test('legacy views share connection-owned lifecycle and removal',async()=>{
 const f=fixture(),entries=new Map();class Connection{}let live=true;
 const core=createSourceActorLifecycle({actors:{create:r=>f.adapter.create(r,{current:()=>live})},resolve:f.adapter.resolve,install:(view,r)=>{const entry={view};entries.set(r.id,entry);return entry;},update:(a,r,at)=>a.view.apply(r,at),remove:a=>{for(const[id,entry]of entries)if(entry===a)entries.delete(id);},readReady:a=>a.view.inspect().clientReady});
 const first=new Connection();await core.sync([record('a'),record('b')],100,{connection:first,current:()=>live});assert.equal(core.inspectLifecycle().actors,2);assert.equal(core.isPlayable('a'),true);assert.equal(core.isPlayable('b'),true);
 await core.sync([record('b')],150,{connection:new Connection(),current:()=>live});assert.equal(f.adapter.inspect().actors,1);assert.equal(core.isPlayable('a'),false);core.dispose();await core.drain();assert.equal(f.adapter.inspect().actors,0);assert.equal(entries.size,0);live=false;
});
