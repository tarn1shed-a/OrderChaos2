// Isolated tool inputs drive the SAME ledger and collection executor as the game.
// No character account, network player, source physics or production save is used.
import {randomUUID} from 'node:crypto';
import {mkdirSync,existsSync,readdirSync,readFileSync,writeFileSync,renameSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {OrdinaryQuestLedger} from '../../deploy/ordinary_quests.mjs';
import {createQuestCollection} from '../../deploy/quest_collection.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const clone=x=>structuredClone(x),equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function atomic(path,value){const temp=path+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});renameSync(temp,path);}
export function createSessionStore({directory,profile,collection,indexSHA256}){
 const root=resolve(directory),sessions=new Map();let prepared=false;
 function prepare(){
  if(prepared)return;
  if(existsSync(root)&&(lstatSync(root).isSymbolicLink()||!lstatSync(root).isDirectory()))throw Error('隔离目录不是实际目录');
  mkdirSync(root,{recursive:true,mode:0o700});
  const marker=resolve(root,'.quest-workbench.json');
  if(!existsSync(marker)){
   if(readdirSync(root).length)throw Error('拒绝将现有非工作台目录作为隔离账本');
   atomic(marker,{format:'oc2-quest-workbench-storage-v1',productionSavesImported:false});
  }else if(JSON.parse(readFileSync(marker)).format!=='oc2-quest-workbench-storage-v1')throw Error('隔离目录标记不符');
  prepared=true;
 }
 function files(id){if(!UUID.test(id))throw Error('测试会话编号不符');return {dir:resolve(root,id),meta:resolve(root,id,'trace.json'),ledger:resolve(root,id,'ledger.json')};}
 function wire(s){
  for(const file of [files(s.id).meta,files(s.id).ledger])if(existsSync(file)&&lstatSync(file).isSymbolicLink())throw Error('拒绝符号链接测试文件');
  s.ledger=new OrdinaryQuestLedger(profile,{saveFile:files(s.id).ledger,clock:()=>s.clockMs});
  s.channel=createQuestCollection({ledger:s.ledger,profile:collection,clock:()=>s.clockMs});
  s.owner={};s.pending=null;
 }
 function snapshot(s){return s.ledger.snapshot(s.characterId);}
 function save(s){atomic(files(s.id).meta,{format:'oc2-quest-workbench-trace-v1',indexSHA256,id:s.id,characterId:s.characterId,
  questId:s.questId,context:s.context,clockMs:s.clockMs,generation:s.generation,events:s.events,createdAt:s.createdAt});}
 function get(id){
  prepare();if(sessions.has(id))return sessions.get(id);
  const f=files(id);if(lstatSync(f.dir).isSymbolicLink())throw Error('拒绝符号链接隔离会话');
  const s=JSON.parse(readFileSync(f.meta));
  if(s.format!=='oc2-quest-workbench-trace-v1'||s.id!==id||s.indexSHA256!==indexSHA256||!UUID.test(s.characterId)||!profile.quests.some(q=>q.id===s.questId)||!Array.isArray(s.events)||s.events.length>2000||!Number.isSafeInteger(s.clockMs)||s.clockMs<0)throw Error('旧测试会话与当前目录不一致');
  wire(s);
  if(s.events.length&&!equal(s.events.at(-1).after,snapshot(s)))throw Error('隔离账本与流程记录不一致，原文件保持');
  sessions.set(id,s);event(id,{action:'reconnect'});return s;
 }
 function view(id){const s=get(id);return {id:s.id,questId:s.questId,characterId:s.characterId,clockMs:s.clockMs,generation:s.generation,
  context:clone(s.context),snapshot:snapshot(s),pending:clone(s.pending),events:clone(s.events),scope:'隔离测试输入；不是在线角色或原服消息'};}
 function create(questId){
  prepare();const q=profile.quests.find(q=>q.id===questId&&q.id===collection.questId);if(!q)throw Error('此任务没有获准的现有执行层；仅可查原资料');
  const s={id:randomUUID(),characterId:randomUUID(),questId,clockMs:0,generation:1,createdAt:Date.now(),events:[],
   context:{mapId:profile.mapId,position:clone(profile.actors.find(a=>a.id===q.startActor).position),level:Math.max(1,q.minLevel),alive:true,inspector:false}};
  mkdirSync(files(s.id).dir,{mode:0o700});wire(s);sessions.set(s.id,s);save(s);return view(s.id);
 }
 function event(id,request){
  const s=get(id),before=snapshot(s),start=performance.now();let outcome='applied',result=null,error=null;
  if(s.events.length>=2000)throw Error('本测试会话已到2000条事件，请导出并新建会话');
  if(!request||typeof request.action!=='string')throw Error('缺少测试事件');
  const context=()=>({...clone(s.context),characterId:s.characterId}),q=profile.quests.find(q=>q.id===s.questId);
  const command=type=>({type,questId:s.questId,revision:request.revision??before.revision,...(request.objectId?{objectId:request.objectId}:{})});
  const handlers={
   query(){return s.ledger.query(context(),s.questId);},
   target(){const target=[...profile.actors,...profile.objects].find(a=>a.id===request.targetId);if(!target)throw Error('没有此原测试目标');s.context.position=clone(target.position);return {targetId:target.id,position:clone(target.position),fixture:true};},
   context(){const patch=request.patch;
    if(!patch||Object.keys(patch).some(k=>!['mapId','position','level','alive','inspector'].includes(k)))throw Error('测试输入字段不符');
    const ctx={...s.context,...clone(patch)};
    if(!Number.isSafeInteger(ctx.mapId)||!Number.isSafeInteger(ctx.level)||ctx.level<0||ctx.level>1000||!Array.isArray(ctx.position)||ctx.position.length!==3||!ctx.position.every(Number.isFinite)||typeof ctx.alive!=='boolean'||typeof ctx.inspector!=='boolean')throw Error('测试输入无效');
    s.context=ctx;return clone(ctx);},
   accept(){return s.ledger.act(context(),command('accept'));},
   complete(){return s.ledger.act(context(),command('complete'));},
   abandon(){return s.ledger.act(context(),command('abandon'));},
   'collect-start'(){const cast=s.channel.begin(context(),s.owner,command('collect-start'));s.pending={...cast,objectId:request.objectId};return cast;},
   'collect-finish'(){const r=s.channel.finish(context(),s.owner,s.pending?.id);if(r.pending)outcome='pending';else s.pending=null;return r;},
   'collect-cancel'(){const r=s.channel.cancel(context(),s.owner,s.pending?.id);s.pending=null;return r;},
   advance(){if(!Number.isSafeInteger(request.milliseconds)||request.milliseconds<0||request.milliseconds>60000)throw Error('测试时钟推进须为0–60000ms');s.clockMs+=request.milliseconds;return {clockMs:s.clockMs,fixture:true};},
   reconnect(){s.generation++;wire(s);return {restored:snapshot(s),pendingDiscarded:true};},
  };
  try{if(!Object.hasOwn(handlers,request.action))throw Error('没有此隔离测试事件');result=handlers[request.action]();}
  catch(e){outcome='rejected';error=e.message;}
  const row={sequence:s.events.length+1,request:clone(request),clockMs:s.clockMs,generation:s.generation,context:context(),
   before,after:snapshot(s),outcome,error,result,durationMs:performance.now()-start};
  s.events.push(row);save(s);return view(id);
 }
 function replay(id){
  const source=get(id),original=clone(source.events),fresh=create(source.questId),checks=[];
  for(const expected of original){const current=event(fresh.id,expected.request).events.at(-1);
   const context=e=>{const {characterId,...rest}=e.context;return rest;};
   const output=e=>{const value=clone(e.result);if(e.request.action==='collect-start'&&value)delete value.id;return value;};
   // Fresh tool actor/collection UUIDs differ by design. All remaining context,
   // query results, before/after state, decisions and test clock must match.
   const fields={before:equal(expected.before,current.before),after:equal(expected.after,current.after),
    context:equal(context(expected),context(current)),result:equal(output(expected),output(current)),
    outcome:expected.outcome===current.outcome,error:expected.error===current.error,
    clock:expected.clockMs===current.clockMs,generation:expected.generation===current.generation};
   checks.push({sequence:expected.sequence,ok:Object.values(fields).every(Boolean),fields});}
  return {sourceId:id,replayId:fresh.id,ok:checks.every(c=>c.ok),checks,scope:'相同隔离输入重放共用执行层；不代表原服消息重放'};
 }
 function list(questId){
  prepare();if(!Number.isSafeInteger(questId)||questId<=0)throw Error('历史会话需要明确任务编号');
  const rows=[],problems=[];
  for(const name of readdirSync(root)){
   if(!UUID.test(name))continue;
   try{const f=files(name);if(lstatSync(f.dir).isSymbolicLink()||lstatSync(f.meta).isSymbolicLink())throw Error('不是实际隔离文件');
    const data=JSON.parse(readFileSync(f.meta));if(data.format!=='oc2-quest-workbench-trace-v1'||data.id!==name||!Array.isArray(data.events))throw Error('流程记录格式不符');
    if(data.questId===questId)rows.push({id:name,questId,createdAt:data.createdAt,events:data.events.length,stale:data.indexSHA256!==indexSHA256});
   }catch(e){problems.push({id:name,error:e.message});}
  }
  return {sessions:rows.sort((a,b)=>b.createdAt-a.createdAt).slice(0,100),problems};
 }
 return {create,view,event,replay,list,profile,collection,inspect:()=>({directory:root,loadedSessions:sessions.size,productionSavesImported:false})};
}
