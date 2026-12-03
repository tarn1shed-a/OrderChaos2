import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createQuestCatalog} from './catalog.mjs';
import {createQuestRoutes} from './routes.mjs';
import {createSessionStore} from './session.mjs';
import {taskGraph} from './graph.mjs';
import {runAcceptance} from './acceptance.mjs';
const ROOT=fileURLToPath(new URL('../../',import.meta.url)),sha=b=>createHash('sha256').update(b).digest('hex');
// Authored structural fixtures only. No original rows, text, assets or saves.
async function fixture(t){
 const root=await mkdtemp(resolve(tmpdir(),'oc2-task-lab-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const profile={format:'oc2-compatible-ordinary-quests-v1',originalServerRecovered:false,mapId:1,
  actors:[{id:'npc:10',entry:10,mapId:1,position:[0,0,0],range:3}],objects:[1,2,3,4].map(n=>({id:'object:'+n,entry:467,mapId:1,position:[n*10,0,0],range:2})),
  quests:[{id:461,sourceScript:'',minLevel:1,title:'Authored fixture',detail:'Fixture detail',objectiveText:'Fixture goal',incomplete:'Fixture pending',completion:'Fixture complete',startActor:'npc:10',finishActor:'npc:10',prerequisites:[],removeQuests:[],finishSourceType:6,takeBackAll:true,
   collect:{itemId:30,count:4,sourceType:2,sourceIndex:1,text:'Fixture collection',objectIds:[1,2,3,4].map(n=>'object:'+n)},reward:{xp:3,money:2,favor:4,items:[{id:40,count:1,guaranteed:true}]}}]};
 const collection={format:'oc2-compatible-461-channel-v1',originalServerRecovered:false,questId:461,mapId:1,objectEntry:467,skillProtoId:15,skillChannelTime:1500,isChannel:false,
  programSHA256:'4aed22d400be720600dfa91a4030b6dd7ef3cd43b04728f07f5898d46b134be2',visualSHA256:'8b47d8cf5395ae2f60beacc81564b559f1f5f2fe287d262b4f59c07609a1fc0c',artSHA256:'6f3f2ae104dc1eb5d659b30136a5137ef2d718a8e7833514490d3218e69e10b3'};
 async function pin(name,value){const bytes=Buffer.from(JSON.stringify(value)),path=resolve(root,name);await writeFile(path,bytes);return {path,bytes:bytes.length,sha256:sha(bytes)};}
 const execution={profile:await pin('fixture-profile.json',profile),collection:await pin('fixture-channel.json',collection),cores:{}};
 for(const name of ['deploy/ordinary_quests.mjs','deploy/quest_collection.mjs'])execution.cores[name]=sha(await readFile(resolve(ROOT,name)));
 const tasks=[461,208].map(id=>({id,raw:{ZoneId:1,MinLevel:1,Type:1,QuestArea:'Fixture',script:'',RequiredQuest:'',RequiredOneOfQuest:'',RemoveQuests:''},text:{Title:{id:1,value:'Fixture '+id},Details:{id:2,value:'Fixture details'}},npcs:[],steps:[],orphanLogic:[],rewardItems:[],logicItems:[],interactions:[],zones:[]}));
 const data={format:'oc2-quest-workbench-catalog-v1',tasks,npcs:[],edges:[],execution,nameGaps:[],sourceProofs:{},scope:{staticReferencesAreNotEligibility:true}},index=resolve(root,'catalog.json');await writeFile(index,JSON.stringify(data));
 const store=()=>createSessionStore({directory:resolve(root,'sessions'),profile,collection,indexSHA256:sha(Buffer.from(JSON.stringify(data)))});
 return {root,profile,collection,data,index,store};
}
test('graph preserves typed original fields, bounds cycles and retains missing references',()=>{
 const edges=[{from:1,to:2,sourceField:'RequiredQuest'},{from:2,to:3,sourceField:'RequiredOneOfQuest'},{from:3,to:1,sourceField:'RequiredQuest'},{from:3,to:99,sourceField:'RequiredQuest'}];
 const g=taskGraph(edges,1);assert.equal(g.nodes.length,4);assert.deepEqual(g.edges,edges);assert.ok(g.nodes.some(n=>n.id===99));assert.equal(taskGraph(edges,1,{maxNodes:2}).truncated,true);
 assert.throws(()=>taskGraph(edges,'1'),/编号/);assert.throws(()=>taskGraph([{from:1,to:2,sourceField:'RemoveQuests'}],1),/编号/);
});
test('catalog admission comes from pinned reviewed profile, not static quests or absent scripts',async t=>{
 const f=await fixture(t),c=await createQuestCatalog(f.index)();assert.equal(c.detail(461).executable,true);assert.equal(c.detail(208).executable,false);assert.equal(c.summary.counts.executable,1);
 await writeFile(f.data.execution.profile.path,'{}');await assert.rejects(createQuestCatalog(f.index)(),/校验/);
});
test('wrong shared core declaration refuses to run',async t=>{
 const f=await fixture(t);f.data.execution.cores['deploy/ordinary_quests.mjs']='0'.repeat(64);await writeFile(f.index,JSON.stringify(f.data));await assert.rejects(createQuestCatalog(f.index)(),/共用任务执行层/);
});
test('real ledger and collection APIs pass isolated full flow, rejections and replay',async t=>{
 const f=await fixture(t),store=f.store(),result=runAcceptance(store,461);assert.equal(result.ok,true);assert.equal(result.checks.length,17);assert.equal(result.eventCount,41);
 assert.throws(()=>store.create(208),/没有获准/);const before=store.view(result.sessionId).snapshot,other=store.create(461);assert.equal(other.snapshot.revision,0);assert.notEqual(other.characterId,store.view(result.sessionId).characterId);assert.deepEqual(store.view(result.sessionId).snapshot,before);
});
test('process recreation records ownership loss; unfinished collection is not resumed',async t=>{
 const f=await fixture(t);let store=f.store();const run=store.create(461);store.event(run.id,{action:'accept'});store.event(run.id,{action:'target',targetId:'object:1'});store.event(run.id,{action:'collect-start',objectId:'object:1'});store.event(run.id,{action:'advance',milliseconds:1500});
 store=f.store();const restored=store.view(run.id);assert.equal(restored.pending,null);assert.equal(restored.events.at(-1).request.action,'reconnect');const result=store.event(run.id,{action:'collect-finish'});assert.equal(result.events.at(-1).outcome,'rejected');assert.equal(result.snapshot.quests[0].current,0);assert.equal(store.replay(run.id).ok,true);
});
test('existing non-tool directory and inconsistent ledger are preserved',async t=>{
 const f=await fixture(t),old=resolve(f.root,'old');await mkdir(old);await writeFile(resolve(old,'do-not-touch.txt'),'fixture');const store=createSessionStore({directory:old,profile:f.profile,collection:f.collection,indexSHA256:'fixture'});assert.throws(()=>store.create(461),/非工作台目录/);assert.equal(await readFile(resolve(old,'do-not-touch.txt'),'utf8'),'fixture');
 const a=f.store(),run=a.create(461);a.event(run.id,{action:'accept'});const path=resolve(f.root,'sessions',run.id,'ledger.json'),bytes=await readFile(path),corrupt=JSON.parse(bytes);corrupt.roles[run.characterId].rewards.xp=100;await writeFile(path,JSON.stringify(corrupt));const changed=await readFile(path);assert.throws(()=>f.store().view(run.id),/奖励总计/);assert.deepEqual(await readFile(path),changed);
});
test('replay detects changed query output even when task state has not changed',async t=>{
 const f=await fixture(t),store=f.store(),run=store.create(461);store.event(run.id,{action:'query'});const path=resolve(f.root,'sessions',run.id,'trace.json'),data=JSON.parse(await readFile(path));data.events[0].result.Title='changed fixture result';await writeFile(path,JSON.stringify(data));const result=f.store().replay(run.id);assert.equal(result.ok,false);assert.equal(result.checks[0].fields.result,false);assert.equal(result.checks[0].fields.after,true);
});
test('HTTP requires same origin and has no production/account or arbitrary-file operation',async t=>{
 const f=await fixture(t),route=createQuestRoutes({indexPath:f.index,directory:resolve(f.root,'http-sessions')}),json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
 const server=http.createServer(async(req,res)=>{try{if(!await route(req,res,new URL(req.url,'http://127.0.0.1'),json))json(res,404,{error:'No route'});}catch(e){json(res,400,{error:e.message});}});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(()=>new Promise(ok=>server.close(ok)));const url='http://127.0.0.1:'+server.address().port;
 const request={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({questId:461})};assert.equal((await fetch(url+'/api/tasks/sessions',request)).status,403);request.headers.Origin=url;const created=await fetch(url+'/api/tasks/sessions',request);assert.equal(created.status,201);const run=await created.json();
 const changed=await(await fetch(url+'/api/tasks/sessions/'+run.id+'/events',{...request,body:JSON.stringify({action:'accept'})})).json();assert.equal(changed.snapshot.revision,1);assert.equal((await fetch(url+'/api/tasks/sessions/'+run.id)).status,200);
 const history=await(await fetch(url+'/api/tasks/sessions?quest=461')).json();assert.equal(history.sessions[0].id,run.id);assert.equal(history.sessions[0].events,1);assert.equal(history.sessions[0].stale,false);
 assert.equal((await fetch(url+'/api/tasks/sessions',{...request,body:JSON.stringify({questId:208})})).status,400);
 for(const path of ['/api/tasks/../../data/saves/characters.json','/api/tasks/sessions/%2e%2e/ledger.json','/__entry/create','/data/saves/characters.json'])assert.notEqual((await fetch(url+path)).status,200);
});
