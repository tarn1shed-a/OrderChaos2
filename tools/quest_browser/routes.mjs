import {createQuestCatalog} from './catalog.mjs';
import {createSessionStore} from './session.mjs';
import {runAcceptance} from './acceptance.mjs';
export function createQuestRoutes({indexPath,directory}){
 const load=createQuestCatalog(indexPath);let store;
 const sandbox=async()=>{const c=await load();return store??=createSessionStore({directory,profile:c.profile,collection:c.collection,indexSHA256:c.summary.indexSHA256});};
 return async function route(req,res,url,json){
  const path=url.pathname;if(!path.startsWith('/api/tasks/'))return false;
  if(!['GET','POST'].includes(req.method)){json(res,405,{error:'任务工作台不支持此操作'});return true;}
  let body;
  if(req.method==='POST'){
   if(req.headers.origin!==`http://${req.headers.host}`||req.headers['content-type']?.split(';')[0]!=='application/json'){json(res,403,{error:'隔离测试需要本页同源请求'});return true;}
   const buffers=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>65536)throw Error('测试请求过大');buffers.push(chunk);}body=JSON.parse(Buffer.concat(buffers));
  }
  if(path==='/api/tasks/catalog'&&req.method==='GET'){
   try{json(res,200,(await load()).summary);}catch(e){if(e.code==='ENOENT')json(res,200,{available:false,reason:'本机尚未准备原任务目录；请按工作台文档准备',tasks:[],npcs:[],edges:[]});else throw e;}return true;
  }
  const detail=/^\/api\/tasks\/(quests|npcs)\/([1-9][0-9]*)$/.exec(path);
  if(detail&&req.method==='GET'){const c=await load();json(res,200,detail[1]==='quests'?c.detail(Number(detail[2])):c.npc(Number(detail[2])));return true;}
  if(path==='/api/tasks/sessions'&&req.method==='POST'){json(res,201,(await sandbox()).create(body.questId));return true;}
  if(path==='/api/tasks/sessions'&&req.method==='GET'){json(res,200,(await sandbox()).list(Number(url.searchParams.get('quest'))));return true;}
  if(path==='/api/tasks/acceptance'&&req.method==='POST'){json(res,200,runAcceptance(await sandbox(),body.questId));return true;}
  const session=/^\/api\/tasks\/sessions\/([a-f0-9-]{36})(?:\/(events|replay))?$/.exec(path);
  if(session){const s=await sandbox(),[,id,action]=session;
   if(!action&&req.method==='GET')json(res,200,s.view(id));
   else if(action==='events'&&req.method==='POST')json(res,200,s.event(id,body));
   else if(action==='replay'&&req.method==='POST')json(res,200,s.replay(id));
   else json(res,405,{error:'测试会话操作不符'});return true;
  }
  json(res,404,{error:'没有此任务工作台接口'});return true;
 };
}
