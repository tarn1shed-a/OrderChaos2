import * as THREE from '/vendor/three.module.js';
import * as source from '/character_creation_race_preview_v2.mjs';
import {loadSourceCharacterPrograms,createSourceCharacterMaterial} from '/adapters/attribute_preview.mjs';

const attributes=[['Vertex','position'],['Normal','normal'],['TexCoord0','uv'],['Tangent','sourceTangent'],['Binormal','sourceBinormal'],['SkinWeights','skinWeight'],['SkinIndices','skinIndex']];
async function json(url,signal){const r=await fetch(url,{signal});if(!r.ok)throw Error('人物资源读取失败：'+url);return r.json();}
async function verifiedJSON(url,sha,signal){
 const r=await fetch(url,{signal});if(!r.ok)throw Error('人物资源读取失败');const bytes=await r.arrayBuffer();
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 if(digest!==sha)throw Error('人物资源在目录读取后发生变化');return JSON.parse(new TextDecoder().decode(bytes));
}
export async function loadCharacterPreview(entry,{signal}={}){
 const url=path=>source.creationPreviewResourceURL(entry.baseURL,path);
 const manifest=await verifiedJSON(url('manifest.json'),entry.manifestSHA256,signal);
 source.checkedCreationPreview(manifest,entry);
 const data=await verifiedJSON(url(manifest.model),entry.modelSHA256,signal);source.checkedCreationModel(manifest,data,entry);
 const [stage,environment,programs]=await Promise.all([json('/assets/source-creation-stage/stage.json',signal),json('/assets/source-creation-stage/environment.json',signal),loadSourceCharacterPrograms()]);
 const policy=entry.conditional?source.checkedElfConditionalPolicy(manifest):null;
 const retained=new Map(Object.entries(policy?.samplers??{}).map(([slot,v])=>[v.url,slot]));
 const paths=[...new Set(manifest.materials.flatMap(m=>Object.values(m.samplers)))],textures=new Map(),loader=new THREE.TextureLoader();
 const materials=[],maps=[];let actor=null;
 const dispose=()=>{actor?.dispose();for(const x of materials)x.dispose();for(const x of maps)x.dispose();for(const t of textures.values())t.dispose();};
 try{
  const results=await Promise.allSettled(paths.map(async path=>{
   const t=retained.has(path)?await source.loadElfConditionalTexture(THREE,url(path),retained.get(path)):await loader.loadAsync(url(path));
   t.flipY=false;t.colorSpace=THREE.NoColorSpace;textures.set(path,t);
  }));
  if(results.some(r=>r.status==='rejected'))throw results.find(r=>r.status==='rejected').reason;
  if(signal?.aborted)throw new DOMException('人物切换已取消','AbortError');
  actor=source.buildCreationRacePreview({THREE,manifest,data,textures,race:entry.race,gender:entry.gender,createMaterial:()=>new THREE.MeshBasicMaterial()});
  const rows=new Map(manifest.materials.map(m=>[m.index,m])),colors={...manifest.colors,eye:stage.transform.freshModelEyeColor};
  const lighting={uniforms:Object.fromEntries(Object.entries(environment.uniformInputs).map(([k,v])=>[k,{value:Array.isArray(v)?(v.length===2?new THREE.Vector2(...v):new THREE.Vector3(...v)):v}]))};
  for(let i=0;i<actor.meshes.length;i++){
   const object=actor.meshes[i];if(!object.visible)continue;
   for(const[to,from]of attributes)object.geometry.setAttribute(to,object.geometry.getAttribute(from));
   const list=[];
   for(const index of new Set(data.meshes[i].groups.map(g=>g.material))){
    const row=rows.get(index),states=row?.sourceEffectProfiles?.profiles?.map(p=>p.state);
    if(states?.length!==2||JSON.stringify(states[0])!==JSON.stringify(states[1])||states[0].blendEnabled||!states[0].depthTestEnabled||!states[0].depthWriteEnabled||states[0].depthFunctionGL!==515)throw Error('人物材质状态尚未核对');
    const samplers=new Map();for(const[slot,path]of Object.entries(row.samplers)){
     const t=textures.get(path).clone(),a=row.addressing[slot];maps.push(t);if(entry.conditional)source.inheritElfTextureReceipt(textures.get(path),t);
     t.wrapS=source.creationSourceWrap(THREE,a.addressU);t.wrapT=source.creationSourceWrap(THREE,a.addressV);t.needsUpdate=true;samplers.set(path,t);
    }
    const material=createSourceCharacterMaterial(THREE,row,samplers,programs,object,colors,environment.sourceCharacterLight,lighting,stage.sourceControllerLight.direction);
    list[index]=material;materials.push(material);
   }object.material=list;
  }
  const conditionalReady=entry.conditional?source.completeElfConditionalPreview(THREE,{manifest,data,preview:actor}):null;
  actor.root.updateMatrixWorld(true);
  return {...actor,data,entry,conditionalReady,dispose,defaultVisible:actor.meshes.map(m=>m.visible),
   previewBounds(){
    actor.root.updateMatrixWorld(true);const box=new THREE.Box3();
    for(let i=0;i<actor.meshes.length;i++)if(manifest.visibleMeshIndices.includes(i)){
     const mesh=actor.meshes[i];mesh.computeBoundingBox();box.union(mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
    }return box;
   },
   resetIdle(){
    // Returning from a direct source-property preview must invalidate Three's
    // previous idle write cache before the same original idle is sampled again.
    actor.mixer.stopAllAction();
    for(let i=0;i<actor.nodes.length;i++){const n=data.rig.nodes[i],node=actor.nodes[i];node.position.fromArray(n.position);node.quaternion.fromArray(n.quaternion);node.scale.fromArray(n.scale);}
    actor.action.reset().play();actor.mixer.setTime(0);actor.root.updateMatrixWorld(true);
   },
   sample(seconds){actor.mixer.setTime(seconds);actor.root.updateMatrixWorld(true);},
   bindPose(){for(let i=0;i<actor.nodes.length;i++){const node=actor.nodes[i],n=data.rig.nodes[i];node.position.fromArray(n.position);node.quaternion.fromArray(n.quaternion);node.scale.fromArray(n.scale);}actor.root.updateMatrixWorld(true);},
  };
 }catch(e){dispose();throw e;}
}
