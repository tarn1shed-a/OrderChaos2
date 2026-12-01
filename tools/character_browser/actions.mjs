import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {hash} from '../map_browser/catalog.mjs';
const execute=promisify(execFile),helper=fileURLToPath(new URL('./action_source.py',import.meta.url));
const CACHE_BYTES=16*1024*1024;
export function createActionProvider(indexPath){
 let loaded,tail=Promise.resolve(),pending=0,retainedBytes=0;
 const cache=new Map(),inflight=new Map();
 const index=()=>loaded??=(async()=>{
  const bytes=await readFile(indexPath),value=JSON.parse(bytes);
  if(value.format!=='oc2-character-actions-index-v1'||typeof value.pythonExecutable!=='string'||!Array.isArray(value.bodies))throw Error('原动作目录格式不匹配');
  return {...value,indexSHA256:hash(bytes)};
 })().catch(e=>{loaded=null;throw e;});
 return {
  async catalog(){
   try{const data=await index();return {format:'oc2-character-actions-catalog-v1',available:true,indexSHA256:data.indexSHA256,
    bodies:data.bodies.map(({key,bodyKey,sourceModelId,source,sourceSHA256,modelSHA256,animation,actions,missing,unboundChannels})=>({key,bodyKey,sourceModelId,source,sourceSHA256,modelSHA256,animationSHA256:animation.sha256,actions,missing,unboundChannels,
     replays:(data.replays??[]).filter(r=>r.key===key).map(({path,...publicFields})=>publicFields)})),scope:data.scope};
   }catch(e){if(e.code==='ENOENT')return {format:'oc2-character-actions-catalog-v1',available:false,bodies:[],reason:'本机尚未准备原动作目录'};throw e;}
  },
  async replay(key,id){
   const data=await index(),pin=(data.replays??[]).find(r=>r.key===key&&r.id===id);
   if(!pin)throw Error('当前体型没有这段原执行记录');
   const bytes=await readFile(pin.path);if(bytes.length!==pin.bytes||hash(bytes)!==pin.sha256)throw Error('原执行记录已发生变化');
   const descriptor=JSON.parse(bytes).descriptor;
   if(descriptor.key!==key||descriptor.id!==id||descriptor.modelSHA256!==pin.modelSHA256||descriptor.animationSHA256!==pin.animationSHA256)throw Error('原执行记录身份不匹配');
   return bytes;
  },
  async clip(key,id){
   const data=await index(),body=data.bodies.find(b=>b.key===key);
   if(!body||!body.actions.some(a=>a.id===id))throw Error('当前体型没有这条原动作');
   const cacheKey=key+'/'+id;
   if(cache.has(cacheKey)){const bytes=cache.get(cacheKey);cache.delete(cacheKey);cache.set(cacheKey,bytes);return bytes;}
   if(inflight.has(cacheKey))return inflight.get(cacheKey);
   if(pending>=8)throw Error('动作准备繁忙，请稍后重试');pending++;
   const job=tail.catch(()=>{}).then(async()=>{
    const {stdout}=await execute(data.pythonExecutable,[helper,'--index',indexPath,'--body',key,'--clip',String(id)],{maxBuffer:32*1024*1024,timeout:30000});
    const result=JSON.parse(stdout);
    if(result.format!=='oc2-character-source-clip-v1'||result.key!==key||result.action.id!==id||result.modelSHA256!==body.modelSHA256||result.animationSHA256!==body.animation.sha256)throw Error('原动作输出身份不匹配');
    const bytes=Buffer.from(stdout);
    if(bytes.length<=CACHE_BYTES){
     while(retainedBytes+bytes.length>CACHE_BYTES&&cache.size){const oldest=cache.keys().next().value;retainedBytes-=cache.get(oldest).length;cache.delete(oldest);}
     cache.set(cacheKey,bytes);retainedBytes+=bytes.length;
    }return bytes;
   }).finally(()=>{pending--;inflight.delete(cacheKey);});
   tail=job.then(()=>{},()=>{});inflight.set(cacheKey,job);return job;
  },
  inspect:()=>({retainedBytes,cacheEntries:cache.size,pending,maximumCacheBytes:CACHE_BYTES}),
 };
}
