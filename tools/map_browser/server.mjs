import http from 'node:http';
import {readFile,writeFile,mkdir,rename,open,lstat,realpath} from 'node:fs/promises';
import {resolve,dirname,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import {createCatalog,safePath,hash} from './catalog.mjs';
import {emptyDraft,validateDraft} from './model.mjs';
import {createCharacterCatalog} from '../character_browser/catalog.mjs';
import {createActionProvider} from '../character_browser/actions.mjs';
import {createQuestRoutes} from '../quest_browser/routes.mjs';
const HERE=dirname(fileURLToPath(import.meta.url)),ROOT=resolve(HERE,'../..');
export const DEFAULT_OPTIONS=Object.freeze({runtime:resolve(ROOT,'analysis/raw/map-browser-20261202-v1/runtime'),draftDir:resolve(ROOT,'analysis/raw/map-browser-20261202-v1/drafts'),actionIndex:resolve(ROOT,'analysis/raw/character-actions-20261202-v1/index.json'),questIndex:resolve(ROOT,'analysis/raw/quest-workbench-20261203-v1/catalog.json'),sandboxDir:resolve(ROOT,'analysis/raw/quest-workbench-20261203-v1/sessions'),port:8940});
const types={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.wasm':'application/wasm'};
export async function createMapBrowserServer({runtime,draftDir,actionIndex=DEFAULT_OPTIONS.actionIndex,questIndex=DEFAULT_OPTIONS.questIndex,sandboxDir=DEFAULT_OPTIONS.sandboxDir,port=8940}={}){
 runtime=await realpath(runtime);
 const catalog=await createCatalog(runtime),publicRoot=resolve(runtime,'prototype/public'),actions=createActionProvider(actionIndex);let characterCatalog;
 const questRoutes=createQuestRoutes({indexPath:questIndex,directory:sandboxDir});
 await mkdir(draftDir,{recursive:true,mode:0o700});if((await lstat(draftDir)).isSymbolicLink())throw Error('草稿目录不能是符号链接');
 const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
 const server=http.createServer(async(req,res)=>{
  try{
   if(req.headers.host!==`127.0.0.1:${server.address().port}`&&req.headers.host!==`localhost:${server.address().port}`){json(res,403,{error:'仅接受本机访问'});return;}
   const url=new URL(req.url,'http://127.0.0.1'),path=decodeURIComponent(url.pathname);
   if(await questRoutes(req,res,url,json))return;
   if(path==='/favicon.ico'&&req.method==='GET'){res.writeHead(204);res.end();return;}
   if(path==='/api/catalog'&&req.method==='GET'){
    json(res,200,{format:catalog.format,summary:catalog.summary,maps:catalog.maps.map(({objects,...m})=>({...m,objectCount:objects.length}))});return;
   }
   if(path==='/api/characters'&&req.method==='GET'){
    if(!characterCatalog)characterCatalog=createCharacterCatalog(runtime).catch(e=>{characterCatalog=null;throw e;});
    json(res,200,await characterCatalog);return;
   }
   if(path==='/api/character-actions'&&req.method==='GET'){json(res,200,await actions.catalog());return;}
   const replayRoute=/^\/api\/character-replays\/(\d:\d)\/([a-z0-9-]+)$/.exec(path);
   if(replayRoute&&req.method==='GET'){
    const bytes=await actions.replay(replayRoute[1],replayRoute[2]);res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(bytes);return;
   }
   const actionRoute=/^\/api\/character-actions\/(\d:\d)\/(\d+)$/.exec(path);
   if(actionRoute&&req.method==='GET'){
    const bytes=await actions.clip(actionRoute[1],Number(actionRoute[2]));res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(bytes);return;
   }
   if(path==='/api/assets'&&req.method==='GET'){
    const q=(url.searchParams.get('q')??'').toLowerCase(),kind=url.searchParams.get('kind'),rows=catalog.assets.filter(a=>(!kind||a.kind===kind)&&a.name.toLowerCase().includes(q));json(res,200,{total:rows.length,assets:rows.slice(0,200)});return;
   }
   const mapRoute=/^\/api\/(map|draft)\/([a-z]+)$/.exec(path);
   if(mapRoute){
    const [,kind,world]=mapRoute,map=catalog.maps.find(m=>m.world===world);if(!map){json(res,404,{error:'地图不存在'});return;}
    if(kind==='map'&&req.method==='GET'){json(res,200,map);return;}
    const target=resolve(draftDir,world+'.json');
    if(kind==='draft'&&req.method==='GET'){
     try{json(res,200,validateDraft(JSON.parse(await readFile(target,'utf8')),map));}catch(e){if(e.code==='ENOENT')json(res,200,emptyDraft(map));else throw e;}return;
    }
    if(kind==='draft'&&req.method==='PUT'){
     if(req.headers.origin!==`http://${req.headers.host}`||req.headers['content-type']?.split(';')[0]!=='application/json'){json(res,403,{error:'草稿写入需要本页同源请求'});return;}
     let size=0,buffers=[];for await(const b of req){size+=b.length;if(size>2e6)throw Error('草稿过大');buffers.push(b);}
     const value=validateDraft(JSON.parse(Buffer.concat(buffers)),map),tmp=resolve(draftDir,world+'-'+randomBytes(8).toString('hex')+'.tmp');
     const handle=await open(tmp,'wx',0o600);try{await handle.writeFile(JSON.stringify(value,null,2)+'\n');await handle.sync();}finally{await handle.close();}await rename(tmp,target);
     json(res,200,{saved:true,changes:value.changes.length});return;
    }
    json(res,405,{error:'不支持的操作'});return;
   }
   if(!['GET','HEAD'].includes(req.method)){json(res,405,{error:'没有游戏写入接口'});return;}
   let file;
   if(path==='/')file=resolve(HERE,'index.html');
   else if(path==='/tasks/'||path==='/tasks')file=resolve(ROOT,'tools/quest_browser/index.html');
   else if(/^\/tasks\/(?:app\.mjs|graph\.mjs|style\.css)$/.test(path))file=resolve(ROOT,'tools/quest_browser',path.slice(7));
   else if(path==='/characters/'||path==='/characters')file=resolve(ROOT,'tools/character_browser/index.html');
   else if(/^\/characters\/(?:app\.mjs|actor\.mjs|motion\.mjs|motion_controls\.mjs|pose_replay\.mjs|style\.css)$/.test(path))file=resolve(ROOT,'tools/character_browser',path.slice(12));
   else if(/^\/adapters\/(?:attribute_preview|attribute_state|source-property-math-v1)\.mjs$/.test(path))file=resolve(ROOT,'deploy',path.slice(10));
   else if(['/app.mjs','/style.css','/scene.mjs','/camera.mjs','/model.mjs','/tutorial-template.mjs'].includes(path))file=resolve(HERE,path.slice(1));
   else if(path.startsWith('/assets/'))file=safePath(catalog.converted,path.slice(8));
   else if(path.startsWith('/vendor/'))file=safePath(resolve(ROOT,'deploy/node_modules/three/build'),path.slice(8));
   else if(path==='/shared/tutorial-core.mjs'){
    const source=await readFile(resolve(publicRoot,'explore-map.js'),'utf8'),pin=JSON.parse(await readFile(resolve(ROOT,'tools/local_mvp_runtime.json'),'utf8')).files['prototype/public/explore-map.js'];
    if(hash(source)!==pin)throw Error('原地图构造代码校验不匹配');
    const start=source.indexOf('function geometry(data) {'),end=source.indexOf('\nasync function init()',start);if(start<0||end<=start)throw Error('原地图构造边界缺失');
    const template=await readFile(resolve(HERE,'tutorial-template.mjs'),'utf8');res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});res.end(template.replace('/* ORIGINAL_MODEL_FUNCTIONS */',source.slice(start,end)));return;
   }else if(/^\/(?:shared\/)?[a-zA-Z0-9_-]+\.(?:js|mjs)$/.test(path))file=safePath(publicRoot,path.replace(/^\/(shared\/)?/,''));
   else{json(res,404,{error:'没有该资源'});return;}
   const absolute=await realpath(file);if(absolute!==file)throw Error('不提供符号链接资源');
   const bytes=await readFile(file);res.writeHead(200,{'Content-Type':(types[extname(file)]??'application/octet-stream')+'; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'"});res.end(req.method==='HEAD'?undefined:bytes);
  }catch(error){if(!res.headersSent)json(res,error.code==='ENOENT'?404:400,{error:error.message});else res.destroy(error);}
 });
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
 return {server,catalog,actionProvider:actions,url:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(ok=>server.close(ok))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const args=process.argv.slice(2),arg=(n,d)=>{const i=args.indexOf(n);return i<0?d:args[i+1];},runtime=arg('--runtime',DEFAULT_OPTIONS.runtime),draftDir=arg('--draft-dir',DEFAULT_OPTIONS.draftDir),actionIndex=arg('--action-index',DEFAULT_OPTIONS.actionIndex);
 const app=await createMapBrowserServer({runtime,draftDir,actionIndex,questIndex:arg('--quest-index',DEFAULT_OPTIONS.questIndex),sandboxDir:arg('--sandbox-dir',DEFAULT_OPTIONS.sandboxDir),port:Number(arg('--port',DEFAULT_OPTIONS.port))});console.log(JSON.stringify({url:app.url,maps:app.catalog.maps.length,draftDir,gameServerStarted:false}));
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close().then(()=>process.exit(0)));
}
