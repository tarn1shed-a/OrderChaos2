import {sampleTrack} from '/adapters/source-property-math-v1.mjs';
const F=Math.fround;
export function bindInspectionMotion(actor,definition,payload){
 if(payload?.format!=='oc2-character-source-clip-v1'||payload.key!==actor.entry.key||payload.key!==definition.key||
    payload.modelSHA256!==actor.entry.modelSHA256||payload.modelSHA256!==definition.modelSHA256||payload.animationSHA256!==definition.animationSHA256)
  throw Error('动作、骨架或体型身份不匹配');
 const declared=definition.actions.find(a=>a.id===payload.action?.id);
 if(!declared||JSON.stringify(declared)!==JSON.stringify(payload.action)||!Array.isArray(payload.tracks)||!payload.tracks.length)throw Error('原动作范围不匹配');
 const types={position:3,quaternion:4,scale:3},seen=new Set();
 const targets=payload.tracks.map(track=>{
  const target=actor.nodes[track.node],original=actor.data.rig.nodes[track.node],width=types[track.type],c=track.nativeClock;
  if(!target?.isBone||!original||![original.name,...(original.aliases??[])].includes(track.sourceNode)||!width||
     !c||c.timeType!==3||c.components!==width||c.msPerFrameBits!=='0x42055555'||c.framesPerMsBits!=='0x3cf5c290'||
     !Array.isArray(c.frames)||!c.frames.length||c.frames.some((v,i)=>!Number.isInteger(v)||v<0||v>65535||i>0&&v<=c.frames[i-1])||
     !Array.isArray(c.values)||c.values.length!==c.frames.length*width||c.values.some(v=>!Number.isFinite(v)||!Object.is(F(v),v)))throw Error('原动作属性绑定不匹配');
  const key=track.node+':'+track.type;if(seen.has(key))throw Error('动作重复写入同一骨架属性');seen.add(key);return {track,target};
 });
 actor.bindPose();let disposed=false;
 return {kind:'source-clip',duration:declared.duration,loopRecommended:declared.category==='movement',action:declared,tracks:targets.length,unboundChannels:payload.unboundChannels,stepLabel:'前进 1/30 秒',
  nextTime(seconds){return Math.min(declared.duration,seconds+1/30);},
  sample(seconds){
   if(disposed)throw Error('动作预览已释放');if(!Number.isFinite(seconds)||seconds<0||seconds>declared.duration)throw Error('动作预览时间越界');
   const absolute=F(Math.min(declared.endMs,Math.max(declared.startMs,declared.startMs+seconds*1000)));
   // Validate/compute the whole cut before touching the scene. Sampling uses
   // the same source float32 reader as the game's existing display library.
   const values=targets.map(({track})=>sampleTrack({type:track.type,nativeClock:track.nativeClock},absolute));
   targets.forEach(({track,target},i)=>target[track.type].fromArray(values[i]));actor.root.updateMatrixWorld(true);
  },
  describe(){return declared.name+' · 原范围 '+declared.startMs+'–'+declared.endMs+' ms';},
  inspect(){return {kind:'source-clip',animationSHA256:definition.animationSHA256,action:declared,tracks:targets.length,unboundChannels:payload.unboundChannels};},
  dispose(){disposed=true;targets.length=0;},
 };
}
