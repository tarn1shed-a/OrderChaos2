import {spawn} from 'node:child_process';
import {createMapBrowserServer,DEFAULT_OPTIONS} from './server.mjs';
const url=`http://127.0.0.1:${DEFAULT_OPTIONS.port}`,page=process.argv.includes('--tasks')?'/tasks/':process.argv.includes('--characters')?'/characters/':'/';
let existing=false;
try{const r=await fetch(url+'/api/catalog',{signal:AbortSignal.timeout(800)});existing=r.ok&&(await r.json()).format==='oc2-map-browser-catalog-v1';}catch{}
let app;
if(!existing){app=await createMapBrowserServer(DEFAULT_OPTIONS);console.log('地图工作台已启动：'+app.url+'\n关闭此终端即可停止。');}
if(!process.argv.includes('--no-open')&&process.platform==='darwin'){const opener=spawn('open',[url+page],{stdio:'ignore'});opener.on('error',()=>{});opener.unref();}
if(existing)console.log('地图工作台已运行：'+url);
if(app)for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close().then(()=>process.exit(0)));
