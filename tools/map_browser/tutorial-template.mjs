// The server inserts the exact, SHA-checked original geometry/texture/model
// functions from the frozen game entry. This host never starts a game session.
import * as THREE from '/vendor/three.module.js';
import {sourceWolfTexture} from '/shared/source-wolf-texture.js';
import {sourceCharacterTexture} from '/shared/source-character-textures.js';
import {createCharacterFactory} from '/shared/character-animation.js';
import {createCharacterMaterial} from '/shared/character-materials.js';
import {createSourceTerrain} from '/shared/terrain-materials-expanded.js';
import {sceneDiffuseTexture} from '/shared/scene-sampling.js';
import {createSceneMaterial} from '/shared/scene-alpha.js';
import {applySceneCulling,guardSceneOrientation} from '/shared/scene-culling.js';
import {BAKED_FORMAT,createBakedLighting} from '/shared/scene-baked-lighting.js';
import {createBakedSceneMaterial,prepareDynamicWind,bindDynamicWind,createWindClock} from '/shared/source-dynamic-wind.js';
import {createZeroPlaneMaterial,bindZeroPlaneInstance,ZERO_PLANE_FORMAT} from '/shared/source-zero-planes.js';
import {prepareFlagModel,bindFlagInstance,updateFlags} from '/shared/source-flag-motion.js';
import {createMixedWallMaterial,bindMixedWallInstance} from '/shared/source-mixed-walls.js';
import {preparePaletteSource,createPaletteMaterial,preparePaletteModel,bindPaletteInstance} from '/shared/source-scene-palette.js';
import {createMissingRecordContext} from '/shared/source-missing-records.js';
import {createPartLightmapContext} from '/shared/source-part-lightmaps.js';
import {createTempleSampling} from '/shared/source-temple-sampling.js';
import {createSceneEnvironment} from '/shared/scene-environment.js';
import {createOriginalDefaultEnvironment} from '/shared/original-default-environment-v1.js';

export async function createTutorialScene({scene,renderer,canvas,json,onProgress=()=>{}}){
 const assets=await json('/assets/source-temple-sampling/manifest.json'),terrainData=await json(assets.mapWindow.url);
 const origin=new THREE.Vector3(),bakedAtlases=new Map(),textureCache=new Map(),modelFactories=new WeakMap(),sourceFlags=[];
 const windClock=createWindClock(Math.floor(performance.now()*1000));let playerLookProfile;const SKILLS={};
 const partLightmaps=createPartLightmapContext(await json(assets.sourcePartLightmaps.url),canvas);
 const bindInstanceLightmap=(...args)=>partLightmaps.bind(...args);
 const templeSampling=await createTempleSampling(THREE,renderer,canvas,await json(assets.sourceTempleSampling.url),async url=>{
  const r=await fetch(url);if(!r.ok)throw Error('原mip资源缺失');return r.arrayBuffer();
 });
 let environment=createSceneEnvironment(THREE,await json(assets.rendering.url));
 const bakedLighting=createBakedLighting(THREE,await json(assets.sceneBakedLighting.url),environment.fogUniforms);
 environment=createOriginalDefaultEnvironment(THREE,await json(assets.defaultEnvironment),bakedLighting,environment);
 /* ORIGINAL_MODEL_FUNCTIONS */
 const root=new THREE.Group();root.name='original-tutorial-map';scene.add(root);
 for(const atlas of bakedLighting.profile.atlases){
  const raw=await texture(atlas.url,THREE.NoColorSpace);
  if(raw.image.width!==atlas.width||raw.image.height!==atlas.height)throw Error('原光照图页尺寸不匹配');
  const tex=raw.clone();tex.flipY=false;tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.needsUpdate=true;bakedAtlases.set(atlas.sourcePath,tex);
 }
 const terrain=await createSourceTerrain(THREE,terrainData,await json(assets.map.materials.url),origin,texture,{profile:await json(assets.terrainLighting.url),context:bakedLighting});
 terrain.forEach(mesh=>{mesh.userData.mapBrowserLayer='terrain';root.add(mesh);});
 const missingRecords=await createMissingRecordContext(THREE,await json(assets.sourceMissingRecords.url),texture,bakedLighting,canvas),templates=new Map();
 let count=0;
 for(const item of assets.scenery){
  onProgress(`正在加载原建筑 ${++count} / ${assets.scenery.length}`);
  if(!templates.has(item.model))templates.set(item.model,await loadModel(item));
  for(const inst of item.instances){
   const model=guardSceneOrientation(templates.get(item.model).clone(true));
   if(missingRecords.bind(model,inst)){}else if(model.userData.sourceZeroPlane)bindZeroPlaneInstance(model,inst,canvas);else if(!model.userData.sourcePalette)bindInstanceLightmap(THREE,model,inst,bakedLighting,bakedAtlases);
   templeSampling.bindAtlases(model,inst,bakedAtlases);bindDynamicWind(THREE,model,origin,windClock,canvas);
   bindFlagInstance(model,inst,canvas,sourceFlags,performance.now());bindMixedWallInstance(model,inst,canvas);bindPaletteInstance(THREE,model,inst,bakedLighting,origin,canvas);
   model.children[0].position.set(0,0,0);
   model.position.fromArray(inst.position);model.quaternion.fromArray(inst.quaternion);model.scale.fromArray(inst.scale);
   model.userData.originalMapInstance={id:inst.id,tile:inst.tile,model:inst.model};root.add(model);
  }
  await new Promise(ok=>setTimeout(ok,0));
 }
 environment.update((terrainData.bounds.min[0]+terrainData.bounds.max[0])/2,(terrainData.bounds.min[2]+terrainData.bounds.max[2])/2,scene);
 return {root,origin,update(){updateFlags(sourceFlags,performance.now(),canvas);},dispose(){root.removeFromParent();}};
}
