import test from 'node:test';
import assert from 'node:assert/strict';
import {createSourceNormalDisplayBridge} from './source_normal_bridge.mjs';

function fixture(){
 const profile={format:'oc2-source-species-motion-v1',sha256:'a'.repeat(64),key:'body-a',race:0,gender:1,sourceModelId:32};
 const player={id:'public-a',profession:1,sourceAvatar:{key:'body-a'}},sourceIdentity='native-a';
 const result=()=>({sourceAnimation:{sourceMotion:profile,layers:[{sequence:1},{sequence:2}]},
  sourceNormalDisplay:{format:'oc2-source-normal-display-v1',state:{format:'oc2-normal-display-state-v1',actorKey:sourceIdentity,bodyKey:'body-a',bindingId:'b'.repeat(64),sourceMotion:profile,
   observation:{cut:'after-successful-normal-operation'},layers:[{channel:0,sequence:1},{channel:1,sequence:2}]},lifetimeId:'process-owner-a',operationSequence:1,capabilities:{clockProjection:false,serverPoseRequired:true}}});
 let next=result();const rpc=Object.freeze({request(){assert.equal(this,rpc,'The original frozen RPC retains its actual receiver');return next;}});
 const contract={sourceMotion:profile,poseField:'sourceBodyPose',policy:{bindingId:'b'.repeat(64)}};
 const bridge=createSourceNormalDisplayBridge(({rpc})=>({reset(){return true;},forget(){return true;},tick(p){const r=rpc.request('tick');return{position:[1,2,3],sourceFields:{sourceAnimation:r.sourceAnimation,sourceBodyPose:{actorKey:p.id}}};}}),{rpc},
  {registry:{check:avatar=>avatar},getContract:key=>key==='body-a'?contract:null});
 return{player,sourceIdentity,bridge,read:()=>next,set:value=>{next=value;},result};
}
test('only the same actual RPC tick is projected, preserving fields and remapping its private actor identity',()=>{
 const f=fixture(),before=structuredClone(f.read()),out=f.bridge.tick(f.player,f.sourceIdentity,{});
 assert.equal(out.sourceFields.sourceNormalDisplay.state.actorKey,f.player.id);
 assert.equal(out.sourceFields.sourceNormalDisplay.capabilities.clockProjection,false);
 assert.deepEqual(out.position,[1,2,3]);assert.deepEqual(f.read(),before);
});
test('another native actor or channel sequence cannot attach display data to a current actor',()=>{
 for(const change of [v=>v.sourceNormalDisplay.state.actorKey='other',v=>v.sourceNormalDisplay.state.layers[0].sequence=99]){
  const f=fixture();change(f.read());assert.throws(()=>f.bridge.tick(f.player,f.sourceIdentity,{}),/completed normal operation/);
 }
});
test('a later result without a normal publication cannot reuse the previous tick display data',()=>{
 const f=fixture();f.bridge.tick(f.player,f.sourceIdentity,{});const later=f.result();delete later.sourceNormalDisplay;f.set(later);
 assert.equal(f.bridge.tick(f.player,f.sourceIdentity,{}).sourceFields.sourceNormalDisplay,null);
});
