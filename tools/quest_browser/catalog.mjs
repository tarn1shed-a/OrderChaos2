import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash} from '../map_browser/catalog.mjs';
import {checkOrdinaryQuestProfile} from '../../deploy/ordinary_quests.mjs';
import {checkCollectionProfile} from '../../deploy/quest_collection.mjs';
const ROOT=fileURLToPath(new URL('../../',import.meta.url));
export function createQuestCatalog(indexPath){
 let cached;
 return async()=>cached??=(async()=>{
  const bytes=await readFile(indexPath),data=JSON.parse(bytes);
  if(data.format!=='oc2-quest-workbench-catalog-v1'||!Array.isArray(data.tasks)||!Array.isArray(data.npcs)||!Array.isArray(data.edges))throw Error('任务工作台目录格式不符');
  for(const name of ['deploy/ordinary_quests.mjs','deploy/quest_collection.mjs']){
   if(hash(await readFile(resolve(ROOT,name)))!==data.execution.cores[name])throw Error('共用任务执行层已变化，请重新核对目录');
  }
  const pinned=async pin=>{const raw=await readFile(pin.path);if(raw.length!==pin.bytes||hash(raw)!==pin.sha256)throw Error('任务执行资料校验不符');return JSON.parse(raw);};
  const profile=checkOrdinaryQuestProfile(await pinned(data.execution.profile)).profile,collection=checkCollectionProfile(await pinned(data.execution.collection));
  const tasks=new Map(data.tasks.map(q=>[q.id,q])),npcs=new Map(data.npcs.map(n=>[n.id,n]));
  if(tasks.size!==data.tasks.length||npcs.size!==data.npcs.length)throw Error('原任务或NPC身份重复');
  const supported=new Set(profile.quests.filter(q=>q.id===collection.questId).map(q=>q.id));
  for(const id of supported)if(!tasks.has(id))throw Error('执行任务缺少原目录记录');
  const title=q=>q.text.Title.value??('原任务 #'+q.id);
  function gaps(q){
   const result=[];
   if(!supported.has(q.id))result.push('尚无获准并接通的执行适配；不能从静态表推定接取或完成。');
   if(q.raw.script)result.push('原脚本引用：'+q.raw.script+'；工作台不执行未知脚本。');
   if(q.orphanLogic.length)result.push(q.orphanLogic.length+' 条原逻辑行未匹配目标索引，保留原行。');
   for(const ref of q.npcs){const n=npcs.get(ref.entry);if(!n?.prototype||!n?.appearance)result.push('NPC #'+ref.entry+' 的原模板或外观引用缺失。');}
   if(Object.values(q.text).some(t=>t.missing)||q.steps.some(s=>s.text.missing))result.push('有正文或目标文字ID未取得内容。');
   const placeholders=q.npcs.flatMap(ref=>npcs.get(ref.entry)?.dialogues??[]).flatMap(d=>d.unavailableTextReferences);
   if(placeholders.length)result.push('静态推荐菜单有 '+placeholders.length+' 条缺失或 test 占位；不替换原消息。');
   return result;
  }
  const summaries=data.tasks.map(q=>({id:q.id,title:title(q),mapId:q.raw.ZoneId,level:q.raw.MinLevel,type:q.raw.Type,area:q.raw.QuestArea,
   executable:supported.has(q.id),gapCount:gaps(q).length,npcIds:q.npcs.map(n=>n.entry)}));
  const summary={format:data.format,available:true,indexSHA256:hash(bytes),tasks:summaries,edges:data.edges,
   npcs:data.npcs.map(n=>({id:n.id,name:n.name.value,questCount:new Set(n.quests.map(q=>q.questId)).size})),
   counts:{quests:tasks.size,npcs:npcs.size,edges:data.edges.length,executable:supported.size},
   sourceProofs:data.sourceProofs,nameGaps:data.nameGaps,execution:{questIds:[...supported],profileSHA256:data.execution.profile.sha256,cores:data.execution.cores},scope:data.scope};
  return {summary,profile,collection,
   detail(id){const q=tasks.get(id);if(!q)throw Error('原任务编号不存在');return {...q,title:title(q),executable:supported.has(id),gaps:gaps(q),
    npcDetails:q.npcs.map(ref=>({relation:ref.relation,...npcs.get(ref.entry)})),
    edges:data.edges.filter(e=>e.from===id||e.to===id),
    execution:supported.has(id)?{quest:profile.quests.find(p=>p.id===id),actors:profile.actors,objects:profile.objects,collection,compatibility:profile.compatibility}:null};},
   npc(id){const n=npcs.get(id);if(!n)throw Error('原NPC关联不存在');return n;},
  };
 })().catch(error=>{cached=null;throw error;});
}
