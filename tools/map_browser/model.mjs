// Tool-only correction drafts. Source records and game saves are never targets.
export const DRAFT_FORMAT='oc2-map-browser-draft-v1';
export const objectKey=(world,row)=>JSON.stringify([world,...row.tile,row.id,row.model]);
const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x));
const only=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
export function emptyDraft(map){return {format:DRAFT_FORMAT,world:map.world,manifestSHA256:map.manifestSHA256,changes:[]};}
export function validateDraft(value,map){
 if(!only(value,['format','world','manifestSHA256','changes'])||value.format!==DRAFT_FORMAT||value.world!==map.world||value.manifestSHA256!==map.manifestSHA256||!Array.isArray(value.changes)||value.changes.length>map.objects.length)throw Error('草稿与当前地图来源不匹配');
 const available=new Map(map.objects.map(o=>[o.key,o])),seen=new Set();
 for(const row of value.changes){
  if(!only(row,['key','position','quaternion','scale','visible','note'])||!available.has(row.key)||seen.has(row.key)||!vector(row.position,3)||!vector(row.quaternion,4)||!vector(row.scale,3)||typeof row.visible!=='boolean'||typeof row.note!=='string'||row.note.length>500)throw Error('草稿包含无效的对象或变换');
  if(row.position.some(x=>Math.abs(x)>1e7)||row.scale.some(x=>Math.abs(x)<1e-6||Math.abs(x)>1e5)||Math.abs(Math.hypot(...row.quaternion)-1)>.001)throw Error('坐标、比例或四元数无效');
  seen.add(row.key);
 }
 return structuredClone(value);
}
export function createDraftHistory(map){
 let changes=new Map(),past=[],future=[];
 const snapshot=()=>structuredClone([...changes]);
 const changed=()=>({undo:past.length,redo:future.length,count:changes.size});
 return {
  get:key=>structuredClone(changes.get(key)??null),
  state:changed,
  edit(key,patch){
   const source=map.objects.find(o=>o.key===key);if(!source)throw Error('未知地图对象');
   const row={key,position:[...source.position],quaternion:[...source.quaternion],scale:[...source.scale],visible:true,note:'',...changes.get(key),...patch};
   validateDraft({...emptyDraft(map),changes:[row]},map);past.push(snapshot());future=[];
   if(JSON.stringify(row)===JSON.stringify({key,position:source.position,quaternion:source.quaternion,scale:source.scale,visible:true,note:''}))changes.delete(key);else changes.set(key,structuredClone(row));
   return changed();
  },
  reset(key){if(changes.has(key)){past.push(snapshot());future=[];changes.delete(key);}return changed();},
  undo(){if(past.length){future.push(snapshot());changes=new Map(past.pop());}return changed();},
  redo(){if(future.length){past.push(snapshot());changes=new Map(future.pop());}return changed();},
  export:()=>({...emptyDraft(map),changes:structuredClone([...changes.values()])}),
  load(value){const checked=validateDraft(value,map);changes=new Map(checked.changes.map(r=>[r.key,r]));past=[];future=[];return changed();},
 };
}
