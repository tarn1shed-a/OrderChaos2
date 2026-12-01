import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {safePath,hash} from '../map_browser/catalog.mjs';

// The existing recovered race-stage delivery owns the body list and identity.
// This index is a read-only projection, not character creation authorization.
export async function createCharacterCatalog(runtime){
 const root=resolve(runtime,'game-data/converted');
 const read=async url=>{
  if(!url.startsWith('/assets/'))throw Error('人物资源不在现有目录内');
  const bytes=await readFile(safePath(root,url.slice(8)));return {data:JSON.parse(bytes),sha256:hash(bytes)};
 };
 const delivery=await read('/assets/source-creation-stage/manifest-conditional-v1.json'),bodies=[];
 for(const[key,entry]of Object.entries(delivery.data.previews)){
  const [race,gender]=key.split(':').map(Number),baseURL=entry.baseURL;
  if(!/^\/assets\/[A-Za-z0-9_/-]+\/$/.test(baseURL)||baseURL.includes('..'))throw Error('人物目录越界');
  const manifest=await read(baseURL+'manifest.json'),m=manifest.data;
  if(m.race!==race||m.gender!==gender||m.createdRole!==false||m.initialServerAttributes!==null)throw Error('人物预览身份不匹配');
  if(!/^\/?[A-Za-z0-9_./-]+$/.test(m.model)||m.model.includes('..'))throw Error('人物模型路径无效');
  const model=await read(baseURL+m.model.replace(/^\//,'')),d=model.data,s=d.sourceCreation;
  if(d.format!=='bdae946-character-v1'||s?.race!==race||s.gender!==gender||s.displayId!==m.originalDisplayId||s.createdRole!==false)throw Error('人物骨架身份不匹配');
  if(!d.rig?.nodes?.length||!d.rig.skins?.length||!Array.isArray(d.clips))throw Error('人物骨架资料缺失');
  const nodes=d.rig.nodes;
  for(let i=0;i<nodes.length;i++)if(!Number.isInteger(nodes[i].parent)||nodes[i].parent>=i||nodes[i].parent< -1)throw Error('骨架父节点不合法');
  const skinned=new Set(d.rig.skins.flatMap(s=>s.boneNodes));
  if([...skinned].some(i=>!Number.isInteger(i)||!nodes[i]))throw Error('蒙皮引用了不存在的骨架节点');
  bodies.push({key,race,gender,baseURL,source:d.source,sourceSHA256:d.sourceSHA256,manifestSHA256:manifest.sha256,modelSHA256:model.sha256,
   displayId:m.originalDisplayId,modelId:m.sourceModelId??s.sourceModelId??null,nodes:nodes.length,skinBones:skinned.size,meshes:d.meshes.length,
   clips:d.clips.map(c=>({name:c.name,duration:c.duration,tracks:c.tracks.length})),
   appearanceComplete:m.appearanceComplete!==false,conditional:m.format==='oc2-elf-male-conditional-creation-candidate-v1'});
 }
 return {format:'oc2-character-browser-catalog-v1',deliverySHA256:delivery.sha256,bodies,scope:'原种族展示资源；独立本地查看，不连接玩家存档'};
}
