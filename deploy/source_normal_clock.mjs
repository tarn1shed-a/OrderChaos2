// Browser display adaptation. The caller owns rAF and supplies its frame delta.
// Whole milliseconds are released from a local fractional accumulator to the
// original clock/blend kernels. This accumulator is NOT source clock carry.
// Server normal operations retain marker/RNG, action selection and authority.
import {advanceOriginalCallbackFreeClock} from './source_clock_advance.mjs';
import {createOriginalNormalCompletionClock} from './source_normal_finish_clock.mjs';
import {SOURCE_DISPLAY_MAX_FRAME_MS} from './source_display_schedule.mjs';

const F=Math.fround,OLD_CAP=F(.99),EPSILON=2**-23;
const plain=v=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const opaque=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&!plain(v)&&Object.getPrototypeOf(v)!==null;
const finiteF32=v=>typeof v==='number'&&Number.isFinite(v)&&Object.is(v,F(v));
const uint=(v,max=0xffffffff)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const fail=reason=>{throw Error(reason);};
function bits(v){const a=new ArrayBuffer(4),d=new DataView(a);d.setFloat32(0,v,true);return d.getUint32(0,true).toString(16).padStart(8,'0');}
class DisplayHandle{}

// Original 3312c4..33138c, S9=1, cap=1df79ec, epsilon=1df79e8.
// No new transition is started. A zero-weight previous child remains present.
export function advanceOriginalNormalBlend(input,milliseconds){
 if(!plain(input)||!uint(milliseconds,0x7fffffff)||!uint(input.durationMs,0x7fffffff)||!uint(input.remainingMs,input.durationMs)||
    ![1,2].includes(input.validWeightCount)||!Array.isArray(input.weights)||input.weights.length!==2||
    input.weights.some(v=>!finiteF32(v)||v<0||v>1)||F(input.weights[0]+input.weights[1])!==1||
    input.validWeightCount===1&&(input.weights[0]!==1||input.weights[1]!==0))fail('unsupported-original-blend');
 let remaining=input.remainingMs,weights=[...input.weights];
 if(remaining>=1&&input.validWeightCount>=2){
  remaining=Math.max(remaining-milliseconds,0);
  const old=input.durationMs>=1?F(Math.min(F(F(remaining)/F(input.durationMs)),OLD_CAP)):0;
  weights=[F(1-old),old];
 }
 return {...input,remainingMs:remaining,weights,weightBits:weights.map(bits),activeWeightCount:weights.filter(v=>v>EPSILON).length};
}

function markerProjection(binding,clock,channel,motionSHA256){
 if(binding===null)return null;
 const p=binding?.projection;
 if(!plain(binding)||binding.objectPresent!==true||binding.objectKind!=='original-marker-interval'||binding.covered!==true||binding.serverOwned!==true||
    !plain(p)||p.format!=='oc2-clock-inert-marker-v1'||p.motionSHA256!==motionSHA256||
    p.rangeStartBits!==clock.rangeStartBits||p.rangeEndBits!==clock.rangeEndBits||!uint(p.eventCount,131072))fail('unsupported-clock-binding');
 if(p.policy==='cleared-original-marker'){
  if(binding.notifyFunction!==null||binding.providerFunction!==null||binding.sameQueue!==false||binding.providerSameQueue!==false||p.eventCount!==0)fail('unsupported-cleared-marker');
 }else{
  if(!['empty-original-marker-source','original-audio-unregistered-bank'].includes(p.policy)||
     binding.notifyFunction!==['0x32b290','0x32b2e0'][channel]||binding.providerFunction!==binding.notifyFunction||
     binding.sameQueue!==true||binding.providerSameQueue!==true||p.policy==='empty-original-marker-source'&&p.eventCount!==0)fail('unsupported-marker-projection');
 }
 return {policy:p.policy,notifyFunction:binding.notifyFunction};
}

function readClock(slot,binding,channel,queueHandle,motionSHA256){
 if(slot===null){if(binding!==null)fail('stale-clock-binding');return null;}
 if(!plain(slot)||typeof slot.clip!=='string'||!slot.clip||!plain(slot.clock)||!plain(binding)||
    ![0,1].includes(binding.finishedByte)||!plain(binding.finishBinding))fail('unsupported-clock-binding');
 const c=slot.clock,f=binding.finishBinding;
 if(f.covered!==true||f.channel!==channel||typeof f.sameQueue!=='boolean'||![null,'0x32b210','0x32b24c'].includes(f.function)||
    f.function!==null&&(f.function!==['0x32b210','0x32b24c'][channel]||f.sameQueue!==true))fail('unsupported-finish-binding');
 for(const key of ['currentMs','rangeStartMs','rangeEndMs','speed','carryMs']){
  if(!finiteF32(c[key])||c[key==='speed'?'speedBits':key.replace('Ms','Bits')]!==bits(c[key]))fail('changed-clock-f32');
 }
 if(c.rangeCount!==1||c.rangeIndex!==0||c.carryBits!=='00000000'||typeof c.loop!=='boolean'||
    c.rangeStartMs>c.rangeEndMs||c.currentMs<c.rangeStartMs||c.currentMs>c.rangeEndMs)fail('unsupported-clock-range');
 const projection=markerProjection(binding.markerBinding,c,channel,motionSHA256),marker=projection?new DisplayHandle():null;
 const handle=new DisplayHandle(),fn=f.function;
 const state={currentMs:c.currentMs,rangeStartMs:c.rangeStartMs,rangeEndMs:c.rangeEndMs,
  speed:c.speed,carryMs:c.carryMs,loop:c.loop,finished:!!binding.finishedByte,
  onTimeChange:marker?'server-owned-clock-inert':'none',onFinish:fn===null?'none':fn};
 let advance;
 if(fn===null)advance=delta=>({clock:{...advanceOriginalCallbackFreeClock({...state,onTimeChange:'none'},delta),onTimeChange:state.onTimeChange},queueState:null,finishCalls:[],writes:[]});
 else{
  const observed={clock:handle,queue:queueHandle,channel,finishFunction:fn,finishArgument:queueHandle,markerObject:marker,notifyFunction:projection?.notifyFunction??null};
  const effect=marker?{clock:handle,marker,queue:queueHandle,channel,policy:projection.policy,notifyFunction:projection.notifyFunction,serverOwned:true}:null;
  const kernel=createOriginalNormalCompletionClock({readBinding:h=>h===handle?observed:null,readMarkerProjection:h=>h===handle?effect:null});
  advance=(delta,queueState)=>kernel.advance(state,delta,{clock:handle,queue:queueHandle,channel,queueState});
 }
 const markerSignature=binding.markerBinding===null?'none':JSON.stringify([projection.policy,projection.notifyFunction,
  binding.markerBinding.providerFunction,binding.markerBinding.sameQueue,binding.markerBinding.providerSameQueue,
  binding.markerBinding.projection.eventCount]);
 return {clip:slot.clip,state,fn,advance,markerSignature};
}

function advanceModel(model,milliseconds){
 const delta=F(milliseconds),queueEffects=[];
 for(const layer of model.layers){
  for(const child of [layer.current,layer.previous]){
   if(child===null)continue;
   const next=child.advance(delta,layer.queueState);
   for(const key of ['currentMs','carryMs','finished'])child.state[key]=next.clock[key];
   if(next.queueState)layer.queueState=next.queueState;
   if(next.finishCalls.length)queueEffects.push({channel:layer.channel,finishCalls:next.finishCalls,writes:next.writes,queueFlagByte:layer.queueState.queueFlagByte});
  }
  layer.blend=advanceOriginalNormalBlend(layer.blend,milliseconds);
 }
 return {held:model.layers.some(l=>(l.queueState.queueFlagByte&0x11)!==0),queueEffects};
}
function sameModel(a,b){
 const sameClock=(x,y)=>x===null||y===null?x===y:x.clip===y.clip&&x.fn===y.fn&&x.markerSignature===y.markerSignature&&
  Object.keys(x.state).every(k=>Object.is(x.state[k],y.state[k]));
 return a.actorKey===b.actorKey&&a.nativeEpoch===b.nativeEpoch&&a.layers.every((x,i)=>{
  const y=b.layers[i];return x.sequence===y.sequence&&sameClock(x.current,y.current)&&sameClock(x.previous,y.previous)&&
   ['durationMs','remainingMs','validWeightCount'].every(k=>x.blend[k]===y.blend[k])&&x.blend.weights.every((w,j)=>Object.is(w,y.blend.weights[j]))&&
   Object.keys(x.queueState).every(k=>x.queueState[k]===y.queueState[k]);
 });
}

/** Pure per-actor display state. It never supplies nativeReady or a game event. */
export function createSourceNormalClock({expected,actorEpoch,scheduling='snapshot'}={}){
 if(!plain(expected)||typeof expected.bodyKey!=='string'||!expected.bodyKey||
    !digest(expected.bindingId)||!digest(expected.motionSHA256)||!opaque(actorEpoch))fail('explicit-normal-display-owner-required');
 if(!['snapshot','continuous-display'].includes(scheduling))fail('explicit-display-scheduling-required');
 const identity={bodyKey:expected.bodyKey,bindingId:expected.bindingId,motionSHA256:expected.motionSHA256};
 const retiredLifetimes=new Set();
 let disposed=false,paused=false,model=null,lastLifetime=null,lastSequence=null,lastActorKey=null,lastNativeEpoch=null,fraction=0,held=false,lastReason='no-normal-snapshot';
 let authoritative=null,lastFrameAt=null,anchorAt=null,reanchors=0,continuedSnapshots=0;
 let sourceElapsedMs=0,displayElapsedMs=0;
 const owned=epoch=>!disposed&&epoch===actorEpoch;
 function input(){
  return {...identity,layers:model.layers.map(layer=>({
   current:layer.current?{clip:layer.current.clip,absoluteTimeMs:layer.current.state.currentMs}:null,
   previous:layer.blend.validWeightCount===2&&layer.previous?{clip:layer.previous.clip,absoluteTimeMs:layer.previous.state.currentMs}:null,
   weights:[...layer.blend.weights],
  }))};
 }
 function result(projected,reason,queueEffects=[]){return {projected,reason,sampleInput:projected?input():null,
  queueEffects,awaitingSnapshot:projected&&held,lifetimeId:lastLifetime,operationSequence:lastSequence};}
 function accept(snapshot,{actorEpoch:epoch,observedAtMs}={}){
  if(!owned(epoch))return {accepted:false,...result(false,'expired-display-owner')};
  try{
   if(!plain(snapshot)||snapshot.format!=='oc2-source-normal-display-v1'||typeof snapshot.lifetimeId!=='string'||!snapshot.lifetimeId||
      !uint(snapshot.operationSequence,Number.MAX_SAFE_INTEGER)||!plain(snapshot.state))fail('invalid-normal-snapshot');
   const lifetime=snapshot.lifetimeId,sequence=snapshot.operationSequence,s=snapshot.state;
   if(retiredLifetimes.has(lifetime))return {accepted:false,...result(!!model&&!paused,'retired-normal-lifetime')};
   if(lifetime===lastLifetime&&sequence<=lastSequence)return {accepted:false,...result(!!model&&!paused,lastReason)};
   if(s.format!=='oc2-normal-display-state-v1'||s.bodyKey!==identity.bodyKey||s.bindingId!==identity.bindingId||
      s.sourceMotion?.sha256!==identity.motionSHA256||s.sourceMotion?.key!==identity.bodyKey||
      typeof s.actorKey!=='string'||!s.actorKey||s.observation?.cut!=='after-successful-normal-operation'||
      !uint(s.observation.nativeEpoch,Number.MAX_SAFE_INTEGER)||!Array.isArray(s.layers)||s.layers.length!==2)fail('changed-normal-source-identity');
   if(lastLifetime!==null&&lifetime!==lastLifetime)retiredLifetimes.add(lastLifetime);
   if(lifetime===lastLifetime&&(lastActorKey!==s.actorKey||lastNativeEpoch!==s.observation.nativeEpoch))fail('changed-normal-owner-without-lifetime');
   const previous={model,authoritative,lifetime:lastLifetime,sequence:lastSequence,fraction,held,paused};
   lastActorKey=s.actorKey;lastNativeEpoch=s.observation.nativeEpoch;
   lastLifetime=lifetime;lastSequence=sequence;fraction=0;held=false;paused=false;model=null;
   if(snapshot.capabilities?.clockProjection!==true||snapshot.capabilities?.serverPoseRequired!==false||
      !Array.isArray(snapshot.capabilities?.unsupportedCallbacks)||snapshot.capabilities.unsupportedCallbacks.length!==0)fail('server-pose-required');
   const q=snapshot.queue;
   if(!plain(q)||!uint(q.channelCountRawByte,255)||!Array.isArray(q.requestFlagsBytes)||q.requestFlagsBytes.length!==2||
      q.requestFlagsBytes.some(v=>!uint(v,255))||!Array.isArray(q.selectedFlagsU32)||q.selectedFlagsU32.length!==2||
      q.selectedFlagsU32.some(v=>!uint(v))||!Array.isArray(snapshot.bindings)||snapshot.bindings.length!==2)fail('invalid-normal-queue');
   const readModel=()=>{const queueHandle=new DisplayHandle(),layers=s.layers.map((layer,channel)=>{
    const b=snapshot.bindings[channel];
    if(layer.channel!==channel||!plain(b)||b.channel!==channel)fail('unordered-normal-channel');
    const blend=advanceOriginalNormalBlend(layer.blend,0);
    if(!Array.isArray(layer.blend.weightBits)||layer.blend.weightBits.length!==2||layer.blend.weightBits.some((x,i)=>x!==bits(layer.blend.weights[i])))fail('changed-blend-f32');
    // Preserve the actual cut weights. A zero-delta validation must not
    // manufacture an extra original blend tick at the snapshot boundary.
    blend.weights=[...layer.blend.weights];blend.weightBits=[...layer.blend.weightBits];
    const current=readClock(layer.current,b.current,channel,queueHandle,identity.motionSHA256),previous=readClock(layer.previous,b.previous,channel,queueHandle,identity.motionSHA256);
    if(!current||blend.validWeightCount===2&&!previous)fail('missing-normal-child');
    return {channel,sequence:layer.sequence,current,previous,blend,queueState:{channel,countByte:q.channelCountRawByte,
     requestFlagsU32:q.selectedFlagsU32[channel],queueFlagByte:q.requestFlagsBytes[channel]}};
   });
   return {actorKey:s.actorKey,nativeEpoch:s.observation.nativeEpoch,layers};};
   const candidate=readModel(),ms=s.observation.milliseconds;
   // This is the web display schedule, not a native clock or an interpolation.
   // Preserve an already advancing display only after the NEXT actual native
   // cut exactly matches the old cut advanced by its original delta. Thus a
   // seek, changed queue/binding, missing operation or unknown effect reanchors.
   let continuous=false;
   if(scheduling==='continuous-display'&&previous.model&&previous.authoritative&&!previous.paused&&
      previous.lifetime===lifetime&&sequence===previous.sequence+1&&uint(ms,1000)&&ms>0&&
      Number.isFinite(observedAtMs)&&lastFrameAt!==null&&observedAtMs>=lastFrameAt&&observedAtMs-lastFrameAt<=SOURCE_DISPLAY_MAX_FRAME_MS&&
      Math.abs(sourceElapsedMs+ms-displayElapsedMs)<=SOURCE_DISPLAY_MAX_FRAME_MS&&
      previous.authoritative.layers.every((l,i)=>uint(l.sequence,Number.MAX_SAFE_INTEGER)&&l.sequence===candidate.layers[i].sequence&&!(l.queueState.queueFlagByte&0x11))&&
      candidate.layers.every(l=>!(l.queueState.queueFlagByte&0x11))){
    try{advanceModel(previous.authoritative,ms);continuous=sameModel(previous.authoritative,candidate);}catch{continuous=false;}
   }
   authoritative=candidate;
   if(continuous){model=previous.model;fraction=previous.fraction;held=previous.held;sourceElapsedMs+=ms;continuedSnapshots++;}
   else{model=scheduling==='continuous-display'?readModel():candidate;held=model.layers.some(l=>(l.queueState.queueFlagByte&0x11)!==0);anchorAt=Number.isFinite(observedAtMs)?observedAtMs:null;sourceElapsedMs=0;displayElapsedMs=0;reanchors++;}
   lastReason=held?'awaiting-source-selection':'normal-clock-ready';
   return {accepted:true,...result(true,lastReason)};
  }catch(error){model=null;authoritative=null;paused=true;lastReason=error.message;return {accepted:false,...result(false,lastReason)};}
 }
 function advance(deltaMs,{actorEpoch:epoch,frameAtMs}={}){
  if(!owned(epoch))return result(false,'expired-display-owner');
  if(!model||paused)return result(false,lastReason);
  if(typeof deltaMs!=='number'||!Number.isFinite(deltaMs)||deltaMs<0)return result(false,'invalid-display-frame-delta');
  if(scheduling==='continuous-display'&&Number.isFinite(frameAtMs)){
   if(anchorAt!==null){deltaMs=Math.min(deltaMs,Math.max(0,frameAtMs-anchorAt));anchorAt=null;}
   lastFrameAt=frameAtMs;
  }
  if(held)return result(true,'awaiting-source-selection');
  const elapsed=fraction+deltaMs,milliseconds=Math.floor(elapsed);
  if(!uint(milliseconds,0x7fffffff))return result(false,'unsupported-display-frame-gap');
  fraction=elapsed-milliseconds;
  if(milliseconds===0)return result(true,'normal-clock-ready');
  try{
   const step=advanceModel(model,milliseconds);held=step.held;displayElapsedMs+=milliseconds;
   lastReason=held?'awaiting-source-selection':'normal-clock-ready';
   return result(true,lastReason,step.queueEffects);
  }catch(error){paused=true;lastReason=error.message;return result(false,lastReason);}
 }
 return Object.freeze({accept,advance,
  suspend(){if(disposed)return false;paused=true;lastReason='normal-display-suspended';fraction=0;return true;},
  dispose(){if(disposed)return false;disposed=true;model=null;authoritative=null;retiredLifetimes.clear();return true;},
  inspect:()=>({disposed,paused,hasSnapshot:!!model,lifetimeId:lastLifetime,operationSequence:lastSequence,awaitingSnapshot:held,
   scheduling,reanchors,continuedSnapshots,providesNativeReady:false,providesActionSelection:false}),
 });
}
