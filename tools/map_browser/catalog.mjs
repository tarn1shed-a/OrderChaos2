import {readFile,readdir,stat} from 'node:fs/promises';
import {resolve,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {objectKey} from './model.mjs';
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function safePath(root,name){
 if(typeof name!=='string'||!name||name.includes('\\')||name.includes('\0')||name.split('/').some(s=>s==='..'||s.startsWith('.')))throw Error('无效资源路径');
 const p=resolve(root,name);if(!p.startsWith(resolve(root)+sep))throw Error('资源路径超出范围');return p;
}
export async function createCatalog(runtime){
 const converted=resolve(runtime,'game-data/converted'),read=async url=>JSON.parse(await readFile(safePath(converted,url.replace(/^\/assets\//,'')),'utf8'));
 const definitions=[
  {world:'dawnwatch',mapId:1,renderer:'ordinary',manifest:'/assets/source-ordinary-quest-map1/manifest.json'},
  {world:'tutorial',mapId:5,renderer:'tutorial',manifest:'/assets/source-temple-sampling/manifest.json'},
  {world:'selection',mapId:7,renderer:'selection',manifest:'/assets/source-selection-scene/manifest.json',creation:'/assets/source-creation-stage/manifest-v3.json'},
 ];
 const maps=[];
 for(const definition of definitions){
  const bytes=await readFile(safePath(converted,definition.manifest.replace('/assets/',''))),p=JSON.parse(bytes),models=p.scenery??p.models,terrainURL=p.terrain??p.mapWindow?.url,terrain=await read(terrainURL),objects=[];
  for(const model of models)for(const row of model.instances){
   const key=objectKey(definition.world,row);
   objects.push({key,id:row.id,tile:row.tile,model:row.model,modelURL:model.url,sourceType:row.sourceType,sourceSHA256:model.sourceSHA256??null,position:row.position,quaternion:row.quaternion,scale:row.scale,layer:'scenery'});
  }
  if(new Set(objects.map(o=>o.key)).size!==objects.length)throw Error('地图摆放身份重复');
  let bounds=terrain.bounds;
  if(!bounds){
   const source='prototype/public/source-map-geometry.js',file=resolve(runtime,source),pins=JSON.parse(await readFile(new URL('../local_mvp_runtime.json',import.meta.url),'utf8'));
   if(hash(await readFile(file))!==pins.files[source])throw Error('原地形坐标读取器校验不匹配');
   const {sourceTileVertex}=await import(pathToFileURL(file).href);
   const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
   for(const tile of terrain.sourceTiles)for(let z=0;z<=64;z++)for(let x=0;x<=64;x++){
    const p=sourceTileVertex(tile,x,z).position;for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}
   }bounds={min,max};
  }
  maps.push({...definition,manifestSHA256:hash(bytes),objects,bounds,terrainURL,tiles:terrain.sourceTiles?.map(t=>t.tile)??[],modelCount:models.length,
   gaps:{models:p.gaps??[],effects:p.pendingEffects??[],water:p.pendingWaterChunks??[],terrain:p.missingTerrainChunks??[]},wholeMapRestored:false});
 }
 const assets=[];
 async function walk(dir){
  for(const row of await readdir(dir,{withFileTypes:true})){
   const p=resolve(dir,row.name);if(row.isSymbolicLink())continue;if(row.isDirectory()){await walk(p);continue;}
   const name=relative(converted,p).split(sep).join('/'),type=/\.(?:png|jpg|webp|dds|pvr)$/i.test(name)?(name.startsWith('ui/')?'ui':'texture'):/\.(?:bdae|mesh)$/i.test(name)?'model':/\.(?:anim|bani)$/i.test(name)?'animation':name.includes('terrain')||name.startsWith('maps/')?'terrain':name.startsWith('effects/')?'effect':/\/(?:models|geometry)\//.test('/'+name)?'model':'data';
   const s=await stat(p);assets.push({url:'/assets/'+name,name,kind:type,bytes:s.size});
  }
 }
 await walk(converted);
 const byKind={};for(const a of assets)byKind[a.kind]=(byKind[a.kind]??0)+1;
 return {format:'oc2-map-browser-catalog-v1',runtime,converted,maps,assets,summary:{exportedFiles:assets.length,byKind,scope:'当前已校验导出包；不代表原版全部美术已恢复'},read};
}
