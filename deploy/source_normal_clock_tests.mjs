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

function continuousFixture(){
 const epoch=new Epoch(),owner={actorEpoch:epoch},api=createSourceNormalClock({expected,actorEpoch:epoch,scheduling:'continuous-display'});
 const cut=(sequence,current)=>{const s=snapshot({sequence,current,previous:false,remaining:0});s.state.observation.milliseconds=50;return s;};
 const accept=(s,at)=>api.accept(s,{...owner,observedAtMs:at});
 const advance=(ms,at)=>api.advance(ms,{...owner,frameAtMs:at});
 assert.equal(accept(cut(1,1500),1000).accepted,true);
 assert.equal(advance(16,1016).sampleInput.layers[0].current.absoluteTimeMs,1516);
 assert.equal(advance(50,1066).sampleInput.layers[0].current.absoluteTimeMs,1566);
 return {api,cut,accept,advance};
}
test('continuous display preserves phase only after exact next native cut matches original clock arithmetic',()=>{
 const f=continuousFixture();assert.equal(f.accept(f.cut(2,1550),1067).accepted,true);
 assert.equal(f.advance(16,1082).sampleInput.layers[0].current.absoluteTimeMs,1582);
 assert.equal(f.api.inspect().continuedSnapshots,1);assert.equal(f.api.inspect().reanchors,1);
});
test('native seek, missing operation, selection, binding and long receive gaps reanchor continuous display',()=>{
 const changes=[s=>{s.state.layers[0].current.clock=clock(1800);},s=>s.operationSequence=3,
  s=>s.state.layers[0].sequence=2,s=>s.bindings[0].current.finishBinding.function=null];
 for(const change of changes){
  const f=continuousFixture(),s=f.cut(2,1550);change(s);
  if(s.bindings[0].current.finishBinding.function===null)s.bindings[0].current.finishBinding.sameQueue=false;
  assert.equal(f.accept(s,1067).accepted,true);assert.equal(f.api.inspect().continuedSnapshots,0);
  assert.equal(f.advance(16,1082).sampleInput.layers[0].current.absoluteTimeMs,s.state.layers[0].current.clock.currentMs+15);
 }
 const f=continuousFixture();assert.equal(f.accept(f.cut(2,1550),1200).accepted,true);
 assert.equal(f.advance(16,1208).sampleInput.layers[0].current.absoluteTimeMs,1558);assert.equal(f.api.inspect().continuedSnapshots,0);
});
test('unknown marker and suspended or replaced owners cannot retain an old continuous visual phase',()=>{
 const f=continuousFixture(),s=f.cut(2,1550);s.capabilities.unsupportedCallbacks=['unknown-marker'];
 assert.equal(f.accept(s,1067).projected,false);assert.equal(f.advance(16,1082).projected,false);
 assert.equal(f.accept(f.cut(3,1600),1083).projected,true);assert.equal(f.advance(16,1099).sampleInput.layers[0].current.absoluteTimeMs,1616);
 const g=continuousFixture();g.api.suspend();assert.equal(g.accept(g.cut(2,1550),1067).accepted,true);
 assert.equal(g.advance(16,1082).sampleInput.layers[0].current.absoluteTimeMs,1565);assert.equal(g.api.inspect().continuedSnapshots,0);
 const h=continuousFixture(),replacement=h.cut(2,1550);replacement.lifetimeId='lifetime-2';replacement.state.observation.nativeEpoch=2;
 assert.equal(h.accept(replacement,1067).accepted,true);assert.equal(h.advance(16,1082).sampleInput.layers[0].current.absoluteTimeMs,1565);
});
test('continuous scheduling preserves both blend children and uses original weights at every display tick',()=>{
 const epoch=new Epoch(),owner={actorEpoch:epoch},api=createSourceNormalClock({expected,actorEpoch:epoch,scheduling:'continuous-display'});
 const first=snapshot();first.state.observation.milliseconds=50;
 assert.equal(api.accept(first,{...owner,observedAtMs:1000}).accepted,true);
 api.advance(60,{...owner,frameAtMs:1060});
 const next=snapshot({sequence:2,current:1550,remaining:50});next.state.observation.milliseconds=50;
 for(const l of next.state.layers){l.previous.clock=clock(1450);l.previous.ageMs=450;}
 assert.equal(api.accept(next,{...owner,observedAtMs:1061}).accepted,true);
 const value=api.advance(16,{...owner,frameAtMs:1076}).sampleInput.layers[0];
 assert.equal(value.current.absoluteTimeMs,1576);assert.equal(value.previous.absoluteTimeMs,1476);
 assert.deepEqual(value.weights,[F(1-F(24/150)),F(24/150)]);assert.equal(api.inspect().continuedSnapshots,1);
});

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

function inertMarkers(s=snapshot()){
 for(let channel=0;channel<2;channel++)for(const kind of ['current','previous']){
  const slot=s.state.layers[channel][kind],binding=s.bindings[channel][kind];if(!slot)continue;
  const cleared=kind==='previous';binding.markerBinding={objectPresent:true,objectKind:'original-marker-interval',covered:true,serverOwned:true,
   notifyFunction:cleared?null:['0x32b290','0x32b2e0'][channel],providerFunction:cleared?null:['0x32b290','0x32b2e0'][channel],sameQueue:!cleared,providerSameQueue:!cleared,
   projection:{format:'oc2-clock-inert-marker-v1',policy:cleared?'cleared-original-marker':'original-audio-unregistered-bank',motionSHA256:expected.motionSHA256,rangeStartBits:slot.clock.rangeStartBits,rangeEndBits:slot.clock.rangeEndBits,eventCount:cleared?0:2}};
 }
 return s;
}
test('same-clock inert server markers preserve both F32 clocks, original blend and finish effects',()=>{
 for(const current of [1500,1990]){
  const plain=fixture(snapshot({current})),covered=fixture(inertMarkers(snapshot({current})));
  for(const ms of [16,17,50,500]){const a=plain.api.advance(ms,plain.owner),b=covered.api.advance(ms,covered.owner);assert.deepEqual(b.sampleInput,a.sampleInput);assert.deepEqual(b.queueEffects,a.queueEffects);assert.equal(b.awaitingSnapshot,a.awaitingSnapshot);}
 }
});
test('cleared marker interval remains a blend child and never becomes an active notification',()=>{
 const s=inertMarkers(),f=fixture(s),before=structuredClone(s);const a=f.api.advance(50,f.owner);assert.equal(a.sampleInput.layers[0].previous.absoluteTimeMs,1450);assert.deepEqual(s,before);assert.equal(f.api.inspect().providesActionSelection,false);
});
test('unknown marker, changed source/range, wrong queue or false projection still use authoritative poses',()=>{
 const changes=[m=>m.covered=false,m=>m.serverOwned=false,m=>m.projection.motionSHA256='f'.repeat(64),m=>m.projection.rangeStartBits='00000000',m=>m.projection.policy='unknown',m=>m.projection.eventCount=-1,m=>m.notifyFunction='0x9188dc',m=>m.sameQueue=false,m=>m.objectKind='unsupported'];
 for(const change of changes){const f=fixture(),s=inertMarkers(snapshot({sequence:2}));change(s.bindings[0].current.markerBinding);assert.equal(f.api.accept(s,f.owner).projected,false);assert.equal(f.api.advance(16,f.owner).projected,false);}
 const f=fixture(),s=inertMarkers(snapshot({sequence:2}));s.bindings[0].previous.markerBinding.notifyFunction='0x32b290';assert.equal(f.api.accept(s,f.owner).projected,false);
});
test('actual same-cut ElfF marker publication can project without gaining native or callback authority',async t=>{
 let records;try{records=JSON.parse(await readFile(new URL('../analysis/raw/shared-marker-display-20261204-v1/native/elf-female-final/records.private.json',import.meta.url)));}catch(e){if(e.code==='ENOENT'){t.skip('private original execution records');return;}throw e;}
 const first=records.cases[0].originalFullResult.sourceNormalDisplay,wanted={bodyKey:first.state.bodyKey,bindingId:first.state.bindingId,motionSHA256:first.state.sourceMotion.sha256},epoch=new Epoch(),clock=createSourceNormalClock({expected:wanted,actorEpoch:epoch});
 for(const c of records.cases){const got=clock.accept(c.originalFullResult.sourceNormalDisplay,{actorEpoch:epoch});assert.equal(got.projected,true);assert.equal(clock.advance(16,{actorEpoch:epoch}).projected,true);}assert.equal(clock.inspect().providesNativeReady,false);assert.equal(clock.inspect().providesActionSelection,false);clock.dispose();
});

test('finish projection cannot borrow a marker proof from another clock, queue or channel',async()=>{
 const{createOriginalNormalCompletionClock}=await import('./source_normal_finish_clock.mjs');const clock=new Epoch(),queue=new Epoch(),marker=new Epoch();
 const binding={clock,queue,channel:0,finishFunction:'0x32b210',finishArgument:queue,markerObject:marker,notifyFunction:'0x32b290'};
 const proof={clock,marker,queue,channel:0,policy:'original-audio-unregistered-bank',notifyFunction:'0x32b290',serverOwned:true};
 const state={currentMs:1990,rangeStartMs:1000,rangeEndMs:2000,speed:1,carryMs:0,loop:false,finished:false,onTimeChange:'server-owned-clock-inert',onFinish:'0x32b210'};
 const context={clock,queue,channel:0,queueState:{channel:0,countByte:2,requestFlagsU32:0,queueFlagByte:0}};
 const good=createOriginalNormalCompletionClock({readBinding:()=>binding,readMarkerProjection:()=>proof});assert.equal(good.advance(state,20,context).queueState.queueFlagByte,0x11);
 for(const change of [{clock:new Epoch()},{marker:new Epoch()},{queue:new Epoch()},{channel:1},{serverOwned:false},{policy:'unknown'},{notifyFunction:null}]){
  const bad=createOriginalNormalCompletionClock({readBinding:()=>binding,readMarkerProjection:()=>({...proof,...change})});assert.throws(()=>bad.advance(state,20,context));
 }
 const missing=createOriginalNormalCompletionClock({readBinding:()=>binding});assert.throws(()=>missing.advance(state,20,context));
});
