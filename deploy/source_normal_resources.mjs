// Display resources share the world's existing lease. No actor admission or
// server callback is produced by loading an animation bank or writing a pose.
import {createNormalPoseSampler} from './source_normal_sampling.mjs';
import * as properties from './source-property-math-v1.mjs';
import * as layers from './source-world-layer-compose-v1.mjs';

const hex=bytes=>[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
const sha=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
export async function loadSourceNormalLibrary({definition,loadBytes,current,crypto=globalThis.crypto}){
 const d=definition?.normalDisplay,pin=d?.bank;
 if(!d||typeof loadBytes!=='function'||typeof current!=='function'||!crypto?.subtle||
    !pin?.url?.startsWith('/assets/source-normal-display/')||!sha(pin.sha256)||!sha(pin.uncompressedSHA256)||
    !Number.isSafeInteger(pin.bytes)||!Number.isSafeInteger(pin.uncompressedBytes)||
    d.expected?.bodyKey!==definition.bodyKey||d.expected.bindingId!==definition.normal.bindingId||
    d.expected.motionSHA256!==definition.normal.motionSHA256)throw Error('Verified normal display directory required');
 const live=()=>{if(current()!==true)throw Error('Normal display world expired');};
 live();const bytes=await loadBytes(pin.url);live();
 if(!(bytes instanceof Uint8Array)||bytes.length!==pin.bytes||hex(await crypto.subtle.digest('SHA-256',bytes))!==pin.sha256)throw Error('Normal display compressed bytes differ');
 const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
 const raw=new Uint8Array(await new Response(stream).arrayBuffer());live();
 if(raw.length!==pin.uncompressedBytes||hex(await crypto.subtle.digest('SHA-256',raw))!==pin.uncompressedSHA256)throw Error('Normal display source bytes differ');
 const bank=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
 // The current normal producer uses the proven direct scalar compositor.
 // Cached full-model composition remains a separate verified capability.
 const sampler=createNormalPoseSampler({bank,expected:d.expected,math:{...properties,...layers},composition:d.composition});
 const propertyOrder=Object.freeze(bank.propertyOrder.map(p=>Object.freeze({...p})));
 return Object.freeze({propertyOrder,expected:Object.freeze({...d.expected}),
  sample:input=>{live();return sampler.sample(input);},dispose:()=>sampler.dispose(),inspect:sampler.inspect});
}

export function createSourceNormalPoseWriter({body,input,library,characterAnimationState,current}){
 if(!body||!input?.binding||typeof characterAnimationState!=='function'||typeof current!=='function')throw Error('Actual loaded normal body and owner required');
 const binding=input.binding,bones=characterAnimationState(body)?.bones,order=library.propertyOrder;
 if(!Array.isArray(bones)||!Array.isArray(binding.propertyOrder)||order.length!==binding.propertyOrder.length||
    binding.bindingId!==library.expected.bindingId)throw Error('Normal display rig binding differs');
 const targets=order.map((p,i)=>{
  const r=binding.propertyOrder[i],bone=bones[r.node];
  if(!bone?.isBone||r.sourceType!==p.sourceType||r.sourceNode!==p.sourceNode||
     ![1,5,10].includes(p.sourceType))throw Error('Normal display property targets differ');
  return {bone,type:p.sourceType,node:p.sourceNode};
 });
 let disposed=false,writes=0;
 return Object.freeze({apply(values){
  if(disposed||current()!==true)throw Error('Normal display actor expired');
  if(!Array.isArray(values)||values.length!==targets.length)throw Error('Complete normal property span required');
  // Validate the whole property cut before mutating the actual scene tree.
  for(let i=0;i<values.length;i++){
   const p=values[i],t=targets[i];
   if(p.node!==t.node||p.type!==t.type||!Array.isArray(p.value)||p.value.length!==(t.type===5?4:3)||
      p.value.some(v=>!Number.isFinite(v)||!Object.is(v,Math.fround(v))))throw Error('Normal display property cut differs');
  }
  for(let i=0;i<values.length;i++){
   const {bone,type}=targets[i],v=values[i].value;
   if(type===1)bone.position.set(...v);else if(type===5)bone.quaternion.set(...v);else bone.scale.set(...v);
  }
  body.updateMatrixWorld(true);writes++;return true;
 },dispose(){disposed=true;},inspect:()=>({disposed,writes,properties:targets.length,providesNativeReady:false})});
}
