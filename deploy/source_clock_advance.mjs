// Exact bounded translation of original11962c0 when BOTH callback slots are
// null. Explicit source clock data only; no actor readiness or frame scheduler.
const F=Math.fround;
const names=['currentMs','rangeStartMs','rangeEndMs','speed','carryMs','loop','finished','onTimeChange','onFinish'];
const fail=message=>{throw Error('Original clock: '+message);};
const f32=v=>typeof v==='number'&&Number.isFinite(v)&&Object.is(v,F(v));
export function advanceOriginalCallbackFreeClock(state,deltaMs){
 if(!state||Object.getPrototypeOf(state)!==Object.prototype||Object.keys(state).sort().join(',')!==[...names].sort().join(','))fail('exact original state fields required');
 for(const k of names.slice(0,5))if(!f32(state[k]))fail('actual finite F32 '+k+' required');
 if(!f32(deltaMs)||deltaMs<0)fail('explicit nonnegative original F32 delta required');
 if(state.rangeStartMs>state.rangeEndMs||state.currentMs<state.rangeStartMs||state.currentMs>state.rangeEndMs)fail('bounded original range required');
 if(typeof state.loop!=='boolean'||typeof state.finished!=='boolean'||state.onTimeChange!=='none'||state.onFinish!=='none')fail('callback-free original branch only');
 let current=state.currentMs,carry=state.carryMs,finished=state.finished;
 let crossed=false,lastStepMs=0,delta=deltaMs;
 // Original W21 starts0; only a positive carry permits the one extra pass.
 // The second pass observes W21=-1 and always proceeds to1196500.
 for(let pass=0;pass<2;pass++){
  const step=F(F(delta+carry)*state.speed),next=F(current+step);
  if(!Number.isFinite(step)||!Number.isFinite(next))fail('uncovered nonfinite original arithmetic');
  carry=0;lastStepMs=step<0?-step:step;
  const boundary=step<0?state.rangeStartMs:state.rangeEndMs;
  const opposite=step<0?state.rangeEndMs:state.rangeStartMs;
  const beyond=step<0?next<boundary:next>boundary;
  if(!beyond)current=next;
  else{
   crossed=true;
   if(state.loop){
    const length=F(state.rangeEndMs-state.rangeStartMs);
    const remainder=length===0?0:F(F(next-boundary)%length);
    if(state.speed!==0)carry=F(remainder/state.speed);
    current=opposite;
   }else{
    if(state.speed!==0)carry=F(F(step-F(boundary-current))/state.speed);
    current=boundary;
    if(finished)carry=0;
    else finished=true;
   }
  }
  if(pass||!(carry>0))break;
  delta=0;
 }
 // 1196500 always clears the remaining carry; entry1196314 clears override.
 return {...state,currentMs:current,carryMs:0,finished,crossed,lastStepMs,override:false};
}
