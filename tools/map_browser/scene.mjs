import * as THREE from '/vendor/three.module.js';
import {createOrdinaryScene} from '/shared/ordinary-quest-scene.mjs';
import {createSelectionScene} from '/shared/source-selection-scene.js';
import {objectKey} from './model.mjs';
const selectionExtensions={
 inside:['selection_scene_inside_material.js','createSelectionInsideAppend'],
 stones:['selection_scene_stones_material.js','createSelectionStonesAppend'],
 dry:['selection_scene_water_material.js','createSelectionWaterDryAppend'],
 flowers:['selection_scene_flowers_material.js','createSelectionFlowersAppend'],
 grass:['selection_scene_grass_material.js','createSelectionGrassAppend'],
 waterfalls:['selection_scene_waterfalls_material.js','createSelectionWaterfallsAppend'],
 waterSurface:['selection_scene_water_surface.js','createSelectionWaterSurfaceAppend'],
 wetFloor:['selection_scene_water_floor.js','createSelectionWaterFloorAppend'],
};
export async function loadMapScene(map,{renderer,scene,canvas,onProgress=()=>{}}){
 const textures=new Map(),jsonCache=new Map(),loader=new THREE.TextureLoader(),parts=[];
 const json=url=>{if(!jsonCache.has(url))jsonCache.set(url,fetch(url).then(async r=>{if(!r.ok)throw Error(`原资源未就绪：${url}`);return r.json();}));return jsonCache.get(url);};
 const texture=url=>{if(!textures.has(url))textures.set(url,loader.loadAsync(url).then(t=>{t.colorSpace=THREE.NoColorSpace;t.flipY=false;t.needsUpdate=true;return t;}));return textures.get(url);};
 let origin=new THREE.Vector3();
 try{
  if(map.renderer==='ordinary')parts.push(await createOrdinaryScene(THREE,{scene,renderer,json,texture,origin,manifest:map.manifest}));
  else if(map.renderer==='tutorial'){
   const {createTutorialScene}=await import('/shared/tutorial-core.mjs');parts.push(await createTutorialScene({scene,renderer,canvas,json,onProgress}));
  }else if(map.renderer==='selection'){
   const p=await json(map.creation),fresh=await json(p.environment);
   if(fresh.format!=='oc2-selection-environment-fresh-inputs-v1'||fresh.sourceSelectionRegion!==211)throw Error('原选角环境不匹配');
   const uniforms=Object.fromEntries(Object.entries(fresh.uniformInputs).map(([k,v])=>[k,{value:Array.isArray(v)?(v.length===2?new THREE.Vector2(...v):new THREE.Vector3(...v)):v}]));
   const lighting={sourceSelectionRegion:211,uniforms},start=performance.now(),clock={value:()=>Math.fround((performance.now()-start)/1000)};
   scene.background=new THREE.Color(0x000000);
   parts.push(await createSelectionScene(THREE,await json(p.scene),{origin,lighting,json,texture}));
   const extra=[{kind:'inside',url:p.inside},{kind:'stones',url:p.stones},...(p.extensions??[])];
   for(const row of extra){const [file,name]=selectionExtensions[row.kind],api=await import('/shared/'+file);onProgress(`正在加载 ${row.kind}`);const part=await api[name](THREE,await json(row.url),{origin,lighting,json,texture,clock,text:async url=>(await fetch(url)).text()});part.root.userData.mapBrowserLayer=['waterSurface','wetFloor'].includes(row.kind)?'water':row.kind==='dry'?'terrain':'scenery';parts.push(part);}
   for(const part of parts)scene.add(part.root);
  }else throw Error('该原格式尚未接入浏览器');
  const root=new THREE.Group();root.name='map-browser-owned-world';for(const p of parts)root.add(p.root);scene.add(root);
  const instances=new Map();
  root.traverse(node=>{
   const identity=node.userData.originalMapInstance??node.userData.sourceSelectionInstance;
   if(identity){const key=objectKey(map.world,identity);if(instances.has(key))throw Error('绘制实例身份重复');node.userData.browserObjectKey=key;node.userData.mapBrowserLayer='scenery';instances.set(key,node);}
   else if(node.isMesh&&node.userData.sourceTile)node.userData.mapBrowserLayer='terrain';
  });
  const missing=map.objects.filter(o=>!instances.has(o.key));if(missing.length)throw Error(`有 ${missing.length} 个已索引摆放未进入绘制树`);
  return {root,origin,instances,update(){for(const p of parts)p.update?.();},dispose(){
   const geometries=new Set(),materials=new Set(),maps=new Set();root.traverse(n=>{if(n.geometry)geometries.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[]){materials.add(m);for(const v of Object.values(m))if(v?.isTexture)maps.add(v);for(const u of Object.values(m.uniforms??{}))if(u.value?.isTexture)maps.add(u.value);}});
   for(const p of parts)p.dispose?.();root.removeFromParent();for(const g of geometries)g.dispose();for(const m of materials)m.dispose();for(const t of maps)t.dispose();for(const p of textures.values())p.then(t=>t.dispose()).catch(()=>{});
  }};
 }catch(error){for(const p of parts)p.dispose?.();for(const p of textures.values())p.then(t=>t.dispose()).catch(()=>{});throw error;}
}
