import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createSourceNormalClock,advanceOriginalNormalBlend} from './source_normal_clock.mjs';
import {createNormalPoseSampler} from './source_normal_sampling.mjs';
import * as propertyMath from './source-property-math-v1.mjs';
import {composeWorldLayers} from './source-world-layer-compose-v1.mjs';

class Epoch{}
const F=Math.fround;
const bits=v=>{const b=Buffer.alloc(4);b.writeFloatLE(v);return b.readUInt32LE().toString(16).padStart(8,'0');};
const expected={bodyKey:'host-math-fixture',bindingId:'a'.repeat(64),motionSHA256:'b'.repeat(64)};
function clock(currentMs=1500){
 const c={currentMs,rangeStartMs:1000,rangeEndMs:2000,speed:1,carryMs:0,rangeCount:1,rangeIndex:0,loop:false};
 for(const k of ['currentMs','rangeStartMs','rangeEndMs','speed','carryMs'])c[k==='speed'?'speedBits':k.replace('Ms','Bits')]=bits(c[k]);
 return c;
}
function snapshot({sequence=1,lifetime='lifetime-1',epoch=1,current=1500,remaining=100,previous=true}={}){
 const blend={durationMs:150,remainingMs:remaining,validWeightCount:previous?2:1,
  weights:previous?[F(1-F(remaining/150)),F(remaining/150)]:[1,0]};blend.weightBits=blend.weights.map(bits);
 const binding=(channel,fn)=>({finishedByte:0,finishBinding:{function:fn,channel,sameQueue:fn!==null,covered:true},markerBinding:null});
 return {format:'oc2-source-normal-display-v1',lifetimeId:lifetime,operationSequence:sequence,
  state:{format:'oc2-normal-display-state-v1',bodyKey:expected.bodyKey,bindingId:expected.bindingId,actorKey:'actual-host-actor',
   sourceMotion:{sha256:expected.motionSHA256,key:expected.bodyKey},observation:{cut:'after-successful-normal-operation',nativeEpoch:epoch},
   layers:[0,1].map(channel=>({channel,sequence:1,completionCount:0,rawQueueFlags:0,
    current:{clip:'run',ageMs:current-1000,clock:clock(current)},previous:previous?{clip:'idle',ageMs:400,clock:clock(1400)}:null,
    blend:structuredClone(blend)}))},
  queue:{channelCountRawByte:2,requestFlagsBytes:[0,0],selectedFlagsU32:[0,0]},
  bindings:[0,1].map(channel=>({channel,current:binding(channel,['0x32b210','0x32b24c'][channel]),previous:previous?binding(channel,null):null})),
  capabilities:{clockProjection:true,serverPoseRequired:false,unsupportedCallbacks:[]}};
}
function fixture(s=snapshot()){
 const epoch=new Epoch(),api=createSourceNormalClock({expected,actorEpoch:epoch}),owner={actorEpoch:epoch};
 const accepted=api.accept(s,owner);assert.equal(accepted.accepted,true,accepted.reason);
 return {api,owner,epoch,s};
}

test('original blend applies integer subtract, F32 division and old .99 cap',()=>{
 const source=snapshot().state.layers[0].blend;
 const after=advanceOriginalNormalBlend(source,50);
 assert.equal(after.remainingMs,50);assert.deepEqual(after.weightBits,['3f2aaaaa','3eaaaaab']);
 const capped=advanceOriginalNormalBlend({...source,remainingMs:150,weights:[0,1],weightBits:['00000000','3f800000']},0);
 assert.equal(capped.weights[1],F(.99));assert.equal(capped.weights[0],F(1-F(.99)));
 assert.deepEqual(source,snapshot().state.layers[0].blend);
});
test('one effective child or rem0 preserves actual weights; zero old weight is not a deleted child',()=>{
 const one={...snapshot({previous:false}).state.layers[0].blend,remainingMs:0};
 assert.deepEqual(advanceOriginalNormalBlend(one,50).weights,[1,0]);
 const f=fixture(snapshot({remaining:0})),r=f.api.advance(50,f.owner);
 assert.equal(r.sampleInput.layers[0].previous.clip,'idle');assert.deepEqual(r.sampleInput.layers[0].weights,[1,0]);
});
test('display advances both original clocks and original blend using caller frame milliseconds',()=>{
 const f=fixture(),before=structuredClone(f.s),r=f.api.advance(50,f.owner);
 assert.equal(r.projected,true);assert.equal(r.sampleInput.layers[0].current.absoluteTimeMs,1550);
 assert.equal(r.sampleInput.layers[0].previous.absoluteTimeMs,1450);
 assert.deepEqual(r.sampleInput.layers[0].weights,[F(1-F(50/150)),F(50/150)]);
 assert.deepEqual(f.s,before);assert.deepEqual(r.queueEffects,[]);
});
test('fractional rAF milliseconds accumulate locally and never populate native carry',()=>{
 const f=fixture();assert.equal(f.api.advance(.4,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1500);
 assert.equal(f.api.advance(.4,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1500);
 assert.equal(f.api.advance(.4,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1501);
 assert.equal(f.api.advance(16.8,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1518);
});
test('same lifetime and duplicate operation cannot reanchor advanced display state',()=>{
 const f=fixture();f.api.advance(25,f.owner);
 assert.equal(f.api.accept(f.s,f.owner).accepted,false);
 assert.equal(f.api.advance(10,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1535);
 assert.equal(f.api.accept(snapshot({sequence:2,current:1530}),f.owner).accepted,true);
 assert.equal(f.api.advance(10,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1540);
});
test('a new lifetime resets projection; retired packet and actor token cannot restore it',()=>{
 const f=fixture();f.api.advance(25,f.owner);
 const newer=snapshot({lifetime:'lifetime-2',epoch:2,current:1600});assert.equal(f.api.accept(newer,f.owner).accepted,true);
 assert.equal(f.api.accept(f.s,f.owner).accepted,false);
 assert.equal(f.api.advance(10,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1610);
 assert.equal(f.api.advance(10,{actorEpoch:new Epoch()}).projected,false);
 assert.equal(f.api.advance(10,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1620);
});
test('gather suspension needs a new normal operation; duplicate state cannot resume it',()=>{
 const f=fixture();f.api.advance(25,f.owner);f.api.suspend();
 assert.equal(f.api.advance(10,f.owner).projected,false);
 assert.equal(f.api.accept(f.s,f.owner).accepted,false);
 assert.equal(f.api.advance(10,f.owner).projected,false);
 assert.equal(f.api.accept(snapshot({sequence:2,current:1550}),f.owner).accepted,true);
 assert.equal(f.api.advance(10,f.owner).sampleInput.layers[0].current.absoluteTimeMs,1560);
});
test('known nonempty finish retains queue effects and waits instead of selecting a new action',()=>{
 const f=fixture(snapshot({current:1990,previous:false,remaining:0}));
 const r=f.api.advance(20,f.owner);assert.equal(r.projected,true);assert.equal(r.awaitingSnapshot,true);
 assert.equal(r.sampleInput.layers[0].current.absoluteTimeMs,2000);
 assert.deepEqual(r.queueEffects.map(x=>x.queueFlagByte),[0x11,0x11]);
 assert.equal(r.queueEffects[0].finishCalls[0].function,'0x32b210');
 assert.equal(f.api.advance(50,f.owner).sampleInput.layers[0].current.absoluteTimeMs,2000);
 assert.equal(f.api.inspect().providesActionSelection,false);
});
test('exact endpoint is not a finish; covered empty callback stays empty',()=>{
 const f=fixture(snapshot({current:1990,previous:false,remaining:0}));
 assert.equal(f.api.advance(10,f.owner).awaitingSnapshot,false);
 const s=snapshot({current:1990,previous:false,remaining:0});
 for(const b of s.bindings)b.current.finishBinding={...b.current.finishBinding,function:null,sameQueue:false};
 const g=fixture(s),r=g.api.advance(20,g.owner);assert.deepEqual(r.queueEffects,[]);assert.equal(r.awaitingSnapshot,false);
});
test('marker and unknown callback capability use authoritative pose without permanent actor failure',()=>{
 for(const change of [s=>{s.capabilities.clockProjection=false;s.capabilities.serverPoseRequired=true;},
  s=>{s.bindings[0].current.markerBinding={serverOwned:true,covered:false};},
  s=>{s.bindings[0].current.finishBinding.function='0x9188dc';},
  s=>{s.bindings[0].current.finishBinding.sameQueue=false;}]){
  const f=fixture(),next=snapshot({sequence:2});change(next);
  assert.equal(f.api.accept(next,f.owner).projected,false);assert.equal(f.api.advance(16,f.owner).projected,false);
  assert.equal(f.api.accept(snapshot({sequence:3}),f.owner).projected,true);
 }
});
test('server unsupported-callback diagnostics cannot be overridden by a conflicting capability boolean',()=>{
 const f=fixture(),next=snapshot({sequence:2});next.capabilities.unsupportedCallbacks=['original-marker-provider'];
 assert.equal(f.api.accept(next,f.owner).projected,false);
});
test('wrong native epoch, F32/range/binding or original queue shape cannot project',()=>{
 const changes=[s=>s.state.observation.nativeEpoch++,s=>s.state.bindingId='c'.repeat(64),
  s=>s.state.layers[0].current.clock.currentBits='00000000',s=>s.state.layers[0].current.clock.rangeCount=2,
  s=>s.bindings[0].current.finishedByte=2,s=>s.queue.selectedFlagsU32[0]=-1];
 for(const change of changes){const f=fixture(),next=snapshot({sequence:2});change(next);assert.equal(f.api.accept(next,f.owner).projected,false);}
});
test('dispose retires this display owner only',()=>{
 const a=fixture(),b=fixture();a.api.dispose();assert.equal(a.api.advance(16,a.owner).projected,false);
 assert.equal(b.api.advance(16,b.owner).sampleInput.layers[0].current.absoluteTimeMs,1516);
});

let original;
try{original=JSON.parse(await readFile(new URL('../analysis/raw/p2-frame-context-20261129-v1/clock-bindings/actual-human-female.json',import.meta.url)));}catch(error){if(error.code!=='ENOENT')throw error;}
test('HumanF actual successful operation case1 +50 reaches case2 clocks and blend bits',{skip:!original},()=>{
 const s=snapshot();s.state=structuredClone(original.cases[1].state);
 const wanted={bodyKey:s.state.bodyKey,bindingId:s.state.bindingId,motionSHA256:s.state.sourceMotion.sha256};
 const epoch=new Epoch(),api=createSourceNormalClock({expected:wanted,actorEpoch:epoch}),owner={actorEpoch:epoch};
 assert.equal(api.accept(s,owner).accepted,true);const actual=api.advance(50,owner).sampleInput;
 for(let i=0;i<2;i++){
  const target=original.cases[2].state.layers[i];
  assert.equal(actual.layers[i].current.absoluteTimeMs,target.current.clock.currentMs);
  assert.equal(actual.layers[i].previous.absoluteTimeMs,target.previous.clock.currentMs);
  assert.deepEqual(actual.layers[i].weights.map(bits),target.blend.weightBits);
 }
});

const actualPublisher={};
for(const body of ['human-female','elf-female']){
 try{actualPublisher[body]=JSON.parse(await readFile(new URL('../analysis/raw/p2-own-framework-20261129-v1/python/'+body+'-native.json',import.meta.url)));}
 catch(error){if(error.code!=='ENOENT')throw error;}
}
test('actual installed publisher DTO admits HumanF and preserves ElfF marker authority',{skip:!actualPublisher['human-female']||!actualPublisher['elf-female']},()=>{
 for(const [body,result]of Object.entries(actualPublisher)){
  const epoch=new Epoch(),first=result.cases[0].originalFullResult.sourceNormalDisplay;
  const api=createSourceNormalClock({expected:{bodyKey:body,bindingId:first.state.bindingId,motionSHA256:first.state.sourceMotion.sha256},actorEpoch:epoch});
  for(const c of result.cases){
   const got=api.accept(c.originalFullResult.sourceNormalDisplay,{actorEpoch:epoch});
   assert.equal(got.projected,body==='human-female');
   assert.equal(api.advance(16,{actorEpoch:epoch}).projected,body==='human-female');
  }
 }
});
test('four actual HumanF DTO same-cut inputs reproduce all original property F32 through installed shared math',{skip:!actualPublisher['human-female']},async()=>{
 const bank=JSON.parse(gunzipSync(await readFile(new URL('../analysis/raw/normal-display-restoration-20261122-v1/banks/human-female.json.gz',import.meta.url))));
 const wanted={bodyKey:bank.bodyKey,bindingId:bank.bindingId,motionSHA256:bank.sourceMotion.sha256,
  animationSHA256:bank.provenance.animationSHA256,maskSemanticSHA256:bank.provenance.maskSemanticSHA256};
 const sampler=createNormalPoseSampler({bank,expected:wanted,math:{...propertyMath,composeWorldLayers},
  composition:{specialParents:[-1,0,1,2],specialBlendWeights:[0,F(.33),F(.67),1]}});
 const epoch=new Epoch(),api=createSourceNormalClock({expected:wanted,actorEpoch:epoch});
 try{
  for(const c of actualPublisher['human-female'].cases){
   const state=api.accept(c.originalFullResult.sourceNormalDisplay,{actorEpoch:epoch});assert.equal(state.projected,true);
   const actual=sampler.sample(state.sampleInput),reference=c.originalFullResult.qaOriginalPoseEvidence.properties;
   assert.equal(actual.length,reference.length);
   for(let i=0;i<actual.length;i++){
    assert.equal(actual[i].node,reference[i].node);assert.equal(actual[i].type,reference[i].type);
    assert.deepEqual(actual[i].value.map(bits),reference[i].value.map(bits));
   }
  }
 }finally{sampler.dispose();api.dispose();}
});
