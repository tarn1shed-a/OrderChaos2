// Bounded decomposition of 11962c0 with the actual 32b210/32b24c finish.
// The frozen F32 core owns final clock values. This observer plans original
// finish call sites only; the two proven clock-inert functions own queue bytes.
// No native writes, actor admission, selection, frame schedule or markers.
import {advanceOriginalCallbackFreeClock} from './source_clock_advance.mjs';
import {originalNormalCompletion} from './source_normal_completion.mjs';

const F=Math.fround,functions=['0x32b210','0x32b24c'];
const opaque=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null;
const exact=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).sort().join(',')===[...keys].sort().join(',')&&Object.values(Object.getOwnPropertyDescriptors(v)).every(d=>Object.hasOwn(d,'value'));
const f32bits=v=>{const b=new ArrayBuffer(4),d=new DataView(b);d.setFloat32(0,v,true);return d.getUint32(0,true).toString(16).padStart(8,'0');};

function finishPlan(state,deltaMs){
 // Only event conditions and arguments are projected here. Positive carry
 // permits exactly one second pass in the original, even if it crosses again.
 let current=state.currentMs,carry=state.carryMs,finished=state.finished,delta=deltaMs;
 const calls=[];
 for(let pass=0;pass<2;pass++){
  const step=F(F(delta+carry)*state.speed),next=F(current+step),negative=step<0;
  const boundary=negative?state.rangeStartMs:state.rangeEndMs;
  const opposite=negative?state.rangeEndMs:state.rangeStartMs;
  carry=0;
  if(negative?next<boundary:next>boundary){
   let callPC=null;
   if(state.loop){
    const length=F(state.rangeEndMs-state.rangeStartMs);
    const remainder=length===0?0:F(F(next-boundary)%length);
    if(state.speed!==0)carry=F(remainder/state.speed);
    callPC='0x1196404';
   }else{
    if(state.speed!==0)carry=F(F(step-F(boundary-current))/state.speed);
    if(finished)carry=0;
    else{finished=true;callPC='0x11964cc';}
   }
   if(callPC)calls.push({pass,callPC,currentBits:f32bits(current),carryBits:f32bits(carry),finishedAtCall:finished});
   current=state.loop?opposite:boundary;
  }else current=next;
  if(pass||!(carry>0))break;
  delta=0;
 }
 return calls;
}

export function createOriginalNormalCompletionClock({readBinding,readMarkerProjection=null}={}){
 if(typeof readBinding!=='function')throw Error('Trusted actual clock binding observation required');
 return Object.freeze({advance(state,deltaMs,context){
  if(!exact(context,['clock','queue','channel','queueState'])||!opaque(context.clock)||!opaque(context.queue)||context.clock===context.queue||![0,1].includes(context.channel))throw Error('Actual distinct opaque clock, queue and channel required');
  const binding=readBinding(context.clock),fn=functions[context.channel];
  if(!exact(binding,['clock','queue','channel','finishFunction','finishArgument','markerObject','notifyFunction'])||
     binding.clock!==context.clock||binding.queue!==context.queue||binding.finishArgument!==context.queue||
     binding.channel!==context.channel||binding.finishFunction!==fn)throw Error('Same actual queue/channel and original nonempty finish binding required');
  // 11962c0 calls +48 virtual20. A proven inert server-owned marker is
  // represented honestly by its own handle; no null native binding is forged.
  const marked=binding.markerObject!==null||binding.notifyFunction!==null;
  if(marked){
   const proof=typeof readMarkerProjection==='function'?readMarkerProjection(context.clock):null;
   if(!opaque(binding.markerObject)||!exact(proof,['clock','marker','queue','channel','policy','notifyFunction','serverOwned'])||
      proof.clock!==context.clock||proof.marker!==binding.markerObject||proof.queue!==context.queue||proof.channel!==context.channel||
      proof.notifyFunction!==binding.notifyFunction||proof.serverOwned!==true||
      !['cleared-original-marker','empty-original-marker-source','original-audio-unregistered-bank'].includes(proof.policy)||
      (proof.policy==='cleared-original-marker'?binding.notifyFunction!==null:binding.notifyFunction!==['0x32b290','0x32b2e0'][context.channel]))
    throw Error('Same clock/queue proven inert server-owned marker projection required');
  }
  if(state?.onFinish!==fn||state?.onTimeChange!==(marked?'server-owned-clock-inert':'none'))throw Error('Explicit original finish and covered time-change projection required');
  if(!exact(context.queueState,['channel','countByte','requestFlagsU32','queueFlagByte'])||context.queueState.channel!==context.channel)throw Error('Same channel explicit queue bytes required');
  // Validate queue input even when the source would invoke no finish.
  originalNormalCompletion(context.queueState);
  const numeric=advanceOriginalCallbackFreeClock({...state,onFinish:'none',onTimeChange:'none'},deltaMs);
  const plan=finishPlan(state,deltaMs),finishCalls=[],writes=[];
  let queueState={...context.queueState};
  for(const event of plan){
   const effect=originalNormalCompletion(queueState);
   finishCalls.push({...event,function:fn,writes:effect.writes});
   writes.push(...effect.writes);
   queueState={...queueState,queueFlagByte:effect.queueFlagByte};
  }
  return {clock:{...numeric,onFinish:fn,onTimeChange:state.onTimeChange},queueState,finishCalls,writes};
 }});
}
