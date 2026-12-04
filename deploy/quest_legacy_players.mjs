// The already supported legacy wire format uses its original factory/maths.
// This adapter changes ownership/dispatch only; it creates no source-avatar or
// Native readiness, and never rewrites the persisted character record.
export function createLegacyQuestPlayers({factory,resourceIdentity,position,wallClock,
  snapshotMotion,syncCharacterCombat,setCharacterEquipment,setCharacterLook,
  updateCharacterAnimation,characterAnimationState,disposeCharacterAnimation}){
 for(const fn of [factory,position,wallClock,snapshotMotion,syncCharacterCombat,setCharacterEquipment,setCharacterLook,updateCharacterAnimation,characterAnimationState,disposeCharacterAnimation])if(typeof fn!=='function')throw Error('Existing legacy factory and original animation ports required');
 if(typeof resourceIdentity!=='string'||!/^[a-f0-9]{64}$/.test(resourceIdentity))throw Error('Actual legacy model identity required');
 const views=new Set();
 function resolve(record){
  if(record.sourceAvatar||record.appearance&&(record.appearance.race!==2||record.appearance.gender!==1))throw Error('Legacy record does not belong to the existing ElfF format');
  return {kind:'legacy-compatible',definitionKey:JSON.stringify(['legacy-compatible',resourceIdentity,record.profession])};
 }
 return Object.freeze({resolve,
  create(record,{current}){
   resolve(record);if(typeof current!=='function'||!current())return null;
   const body=factory(),bones=characterAnimationState(body)?.bones;
   if(!body||!Array.isArray(bones)||!bones.length){if(body)disposeCharacterAnimation(body);throw Error('Actual legacy rig was not created');}
   let disposed=false,applied=false,previous=null,lastAt=null,lastRecord=null,motion={moving:false,speed:0};
   const live=()=>!disposed&&current();
   const view=Object.freeze({body,
    apply(next,at){
     if(!live())throw Error('Legacy actor owner expired');resolve(next);
     if(next===lastRecord&&at===lastAt)return;
     const point=position(next);if(!point||!Number.isFinite(at))throw Error('Actual legacy world position/time required');
     const sample={...next,x:point.x,y:point.z};
     motion=snapshotMotion(previous,sample,lastAt===null?0:(at-lastAt)/1000,1);
     if(previous){const dx=sample.x-previous.x,dy=sample.y-previous.y;if(Math.hypot(dx,dy)>.0001)body.rotation.y=Math.atan2(dx,dy);}
     previous={x:sample.x,y:sample.y};lastAt=at;lastRecord=next;
     setCharacterEquipment(body,next.equipment);setCharacterLook(body,next.look);syncCharacterCombat(body,next,at,.7);applied=true;
    },
    advance(milliseconds){
     if(!live()||!applied)return;
     updateCharacterAnimation(body,milliseconds/1000,motion,wallClock());
     const pose=characterAnimationState(body);body.position.y=pose?.jumpWorldMotion?0:pose?.jumpHeight||0;
    },
    dispose(){if(disposed)return false;disposed=true;views.delete(view);disposeCharacterAnimation(body);return true;},
    inspect:()=>({format:'legacy-compatible',clientReady:live()&&applied,providesNativeReady:false}),
   });views.add(view);return view;
  },
  advanceFrame(milliseconds){for(const view of views)view.advance(milliseconds);},
  inspect:()=>({actors:views.size,resourceIdentity,format:'legacy-compatible'}),
 });
}
