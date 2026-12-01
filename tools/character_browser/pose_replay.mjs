export function bindPoseReplay(actor,definition,payload){
 const p=payload?.descriptor,declared=definition.replays.find(r=>r.id===p?.id);
 if(payload?.format!=='oc2-character-native-pose-replay-v1'||!declared||
    p.key!==actor.entry.key||p.modelSHA256!==actor.entry.modelSHA256||p.animationSHA256!==definition.animationSHA256||
    ['key','id','modelSHA256','animationSHA256','nativeSHA256','captureSHA256','configurationSHA256','startMs','endMs','duration','frames'].some(k=>p[k]!==declared[k])||
    payload.valueEncoding!=='float32-le-base64'||!Array.isArray(payload.frames)||payload.frames.length!==p.frames||
    !Number.isFinite(p.duration)||p.duration<=0||!Array.isArray(payload.propertyOrder)||!payload.propertyOrder.length||
    ['nativeSHA256','captureSHA256','configurationSHA256'].some(k=>typeof p[k]!=='string'||!/^[a-f0-9]{64}$/.test(p[k])))throw Error('原执行记录的体型、来源或时间范围不匹配');
 const widths={position:3,quaternion:4,scale:3},seen=new Set();let components=0;
 const targets=payload.propertyOrder.map(row=>{
  const node=actor.nodes[row.node],source=actor.data.rig.nodes[row.node],width=widths[row.type],identity=row.node+':'+row.type;
  if(!node?.isBone||!source||![source.name,...(source.aliases??[])].includes(row.sourceNode)||row.components!==width||!width||seen.has(identity))throw Error('原执行记录的骨架属性不匹配');
  seen.add(identity);const target={node,type:row.type,offset:components,width};components+=width;return target;
 });
 if(components*4!==payload.valueBytes)throw Error('原执行记录的完整属性长度不匹配');
 const frames=payload.frames.map((f,i)=>{
  if(!Number.isSafeInteger(f.timeMs)||i&&f.timeMs<=payload.frames[i-1].timeMs||!Array.isArray(f.layers)||f.layers.length!==2||
     f.layers.some((l,ch)=>l.channel!==ch||typeof l.current?.clip!=='string'||!Array.isArray(l.weights)||l.weights.length!==2||l.weights.some(v=>!Number.isFinite(v)||v<0||v>1)||Math.fround(l.weights[0]+l.weights[1])!==1))throw Error('原执行记录的时序不匹配');
  const bytes=Uint8Array.from(atob(f.values),c=>c.charCodeAt(0));if(bytes.length!==payload.valueBytes)throw Error('原姿态字节长度不匹配');
  const view=new DataView(bytes.buffer),values=Float32Array.from({length:components},(_,i)=>view.getFloat32(i*4,true));if(values.some(v=>!Number.isFinite(v)))throw Error('原姿态含无效值');
  return {...f,values};
 });
 const intervals=[...new Set(frames.slice(1).map((f,i)=>f.timeMs-frames[i].timeMs))].sort((a,b)=>a-b);
 if(frames[0].timeMs!==p.startMs||frames.at(-1).timeMs!==p.endMs||p.duration!==(p.endMs-p.startMs)/1000||JSON.stringify(intervals)!==JSON.stringify(p.frameIntervalsMs))throw Error('原执行记录边界不匹配');
 actor.bindPose();let disposed=false,current=0;
 return {kind:'native-pose-replay',duration:p.duration,loopRecommended:false,tracks:targets.length,stepLabel:'下一原记录帧',
  nextTime(seconds){const next=frames.find(f=>f.timeMs>p.startMs+seconds*1000);return next?(next.timeMs-p.startMs)/1000:p.duration;},
  sample(seconds){
   if(disposed||!Number.isFinite(seconds)||seconds<0||seconds>p.duration)throw Error('原执行记录回放时间越界');
   const time=p.startMs+seconds*1000;let low=0,high=frames.length;
   while(low<high){const mid=(low+high)>>>1;if(frames[mid].timeMs<=time)low=mid+1;else high=mid;}
   current=Math.max(0,low-1);const values=frames[current].values;
   for(const t of targets)t.node[t.type].fromArray(values,t.offset);actor.root.updateMatrixWorld(true);
  },
  describe(){const f=frames[current],layer=f.layers[0];return '原记录 '+f.timeMs+' ms · '+layer.current.clip+(layer.previous?' ← '+layer.previous.clip:'')+' · 原混合 '+layer.weights.map(v=>v.toFixed(3)).join(' / ')+' · '+p.frameIntervalsMs.join('/')+' ms采样';},
  inspect(){return {kind:'native-pose-replay',replay:p,frame:current,timeMs:frames[current].timeMs,layers:frames[current].layers,physicsPosture:frames[current].posture,controllerStates:frames[current].states,grounded:frames[current].grounded,tracks:targets.length,interpolated:false};},
  dispose(){disposed=true;targets.length=0;frames.length=0;},
 };
}
