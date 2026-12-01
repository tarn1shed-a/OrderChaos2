import {bindInspectionMotion} from './motion.mjs';
export function createMotionControls({container,readActor,onSelect,onError}){
 const panel=document.createElement('div');panel.className='motion-controls';
 panel.innerHTML='<div class="motion-row"><label for="motion">原动作</label><select id="motion" aria-label="选择原动作" disabled><option value="">原展示待机</option></select><label class="loop-label"><input id="loop" type="checkbox" checked>循环预览</label></div><small id="motion-detail">正在读取原动作目录</small>';
 container.prepend(panel);
 const select=panel.querySelector('#motion'),loop=panel.querySelector('#loop'),detail=panel.querySelector('#motion-detail');
 let catalogPromise,definition=null,owner=null,active=null,generation=0,controller;
 const drop=()=>{generation++;controller?.abort();active?.dispose();active=null;};
 const catalog=()=>catalogPromise??=fetch('/api/character-actions').then(async r=>{if(!r.ok)throw Error('原动作目录读取失败');return r.json();});
 const api={
  async setActor(actor){
   drop();owner=actor;definition=null;select.replaceChildren(new Option('原展示待机',''));select.disabled=true;
   if(!actor){detail.textContent='等待人物资源';return;}
   const current=generation,data=await catalog();if(current!==generation||readActor()!==actor)return;
   if(!data.available){detail.textContent=data.reason;return;}
   definition=data.bodies.find(b=>b.key===actor.entry.key);
   if(!definition||definition.modelSHA256!==actor.entry.modelSHA256||definition.sourceSHA256!==actor.entry.sourceSHA256)throw Error('原动作目录与当前骨架不匹配');
   const groups={movement:'走路 / 跑步 / 游泳',jump:'跳跃阶段',skill:'技能动作片段',combat:'战斗动作片段'};
   for(const[category,label]of Object.entries(groups)){
    const group=document.createElement('optgroup');group.label=label;
    for(const action of definition.actions.filter(a=>a.category===category)){
     const option=new Option(action.sourceName+' · '+action.duration.toFixed(3)+'s',String(action.id));option.dataset.category=category;option.dataset.name=action.name;group.append(option);
    }select.append(group);
   }
   select.disabled=false;detail.textContent=definition.actions.length+' 段原动作'+(definition.missing.length?'；原库缺少：'+definition.missing.join(', '):'；按需读取');
  },
  get active(){return active;},get loop(){return loop.checked;},get definition(){return definition;},
  inspect(){return active?{animationSHA256:definition.animationSHA256,action:active.action,tracks:active.tracks,unboundChannels:active.unboundChannels}:null;},
 };
 select.onchange=async()=>{
  drop();onSelect(null);
  if(select.value==='')return;
  const current=generation,actor=owner,id=Number(select.value);controller=new AbortController();detail.textContent='读取原片段与关键帧…';
  try{
   const r=await fetch('/api/character-actions/'+encodeURIComponent(actor.entry.key)+'/'+id,{signal:controller.signal});
   const data=await r.json();if(!r.ok)throw Error(data.error??'原动作读取失败');
   if(current!==generation||actor!==readActor())return;
   active=bindInspectionMotion(actor,definition,data);loop.checked=active.action.category==='movement';
   detail.textContent=active.action.name+' · 原范围 '+active.action.startMs+'–'+active.action.endMs+' ms'+(active.unboundChannels.length?' · '+active.unboundChannels.length+' 条原未绑定轨道':'');
   onSelect(active);
  }catch(e){if(current===generation&&e.name!=='AbortError'){detail.textContent='原片段未就绪：'+e.message;onError(e);}}
 };
 return api;
}
