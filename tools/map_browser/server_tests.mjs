import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {get as rawGet} from 'node:http';
import {createMapBrowserServer} from './server.mjs';
import {createDraftHistory} from './model.mjs';
async function fixture(t){
 const root=await mkdtemp(resolve(tmpdir(),'oc2-map-browser-')),runtime=resolve(root,'runtime'),converted=resolve(runtime,'game-data/converted'),draftDir=resolve(root,'drafts');
 for(const [world,folder,type]of [['dawnwatch','source-ordinary-quest-map1','scenery'],['tutorial','source-temple-sampling','scenery'],['selection','source-selection-scene','models']]){
  const dir=resolve(converted,folder);await mkdir(dir,{recursive:true});const terrain='/assets/'+folder+'/terrain.json',rows=[{id:4,tile:[0,0],model:'model/wall.bdae',sourceType:2,position:[1,2,3],quaternion:[0,0,0,1],scale:[1,1,1]}];
  await writeFile(resolve(dir,'manifest.json'),JSON.stringify({world,terrain,[type]:[{url:'/assets/'+folder+'/model.json',model:'model/wall.bdae',instances:rows}]}));
  await writeFile(resolve(dir,'terrain.json'),JSON.stringify({bounds:{min:[0,0,0],max:[64,10,64]},sourceTiles:[{tile:[0,0]}]}));
 }
 const app=await createMapBrowserServer({runtime,draftDir,port:0,actionIndex:resolve(root,'missing-actions.json')});t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true});});return {...app,root,runtime,converted,draftDir};
}
test('tool HTTP has no game account/save routes; draft write requires current source and same origin',async t=>{
 const f=await fixture(t),catalog=await(await fetch(f.url+'/api/catalog')).json();assert.equal(catalog.maps.length,3);
 const map=await(await fetch(f.url+'/api/map/dawnwatch')).json(),history=createDraftHistory(map),source=await readFile(resolve(f.converted,'source-ordinary-quest-map1/manifest.json'));history.edit(map.objects[0].key,{position:[2,2,3]});
 assert.equal((await fetch(f.url+'/assets/source-ordinary-quest-map1/manifest.json')).status,200);
 const options={method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(history.export())};
 assert.equal((await fetch(f.url+'/api/draft/dawnwatch',options)).status,403);
 options.headers.Origin=f.url;assert.equal((await fetch(f.url+'/api/draft/dawnwatch',options)).status,200);
 assert.deepEqual(await(await fetch(f.url+'/api/draft/dawnwatch')).json(),history.export());
 options.body=JSON.stringify({...history.export(),manifestSHA256:'b'.repeat(64)});assert.equal((await fetch(f.url+'/api/draft/dawnwatch',options)).status,400);
 assert.deepEqual(await readFile(resolve(f.converted,'source-ordinary-quest-map1/manifest.json')),source);assert.deepEqual(await readdir(f.draftDir),['dawnwatch.json']);
 assert.equal((await fetch(f.url+'/__entry/create',{method:'POST',body:'{}'})).status,405);assert.equal((await fetch(f.url+'/data/saves/characters.json')).status,404);
 assert.equal((await fetch(f.url+'/characters/')).status,200);assert.equal((await fetch(f.url+'/characters/actor.mjs')).status,200);
 assert.equal((await fetch(f.url+'/adapters/attribute_preview.mjs')).status,200);
 assert.equal((await fetch(f.url+'/api/characters',{method:'POST',body:'{}'})).status,405);
 const actions=await(await fetch(f.url+'/api/character-actions')).json();assert.equal(actions.available,false);assert.deepEqual(actions.bodies,[]);
 assert.equal((await fetch(f.url+'/characters/motion.mjs')).status,200);assert.equal((await fetch(f.url+'/adapters/source-property-math-v1.mjs')).status,200);
 assert.equal((await fetch(f.url+'/api/character-actions/0%3A0/1',{method:'POST'})).status,405);
});
test('resource traversal, symlink escape and a foreign Host cannot read local files',async t=>{
 const f=await fixture(t);await writeFile(resolve(f.root,'private.txt'),'private fixture');await symlink(resolve(f.root,'private.txt'),resolve(f.converted,'escape.json'));
 for(const path of ['/assets/escape.json','/assets/..%5cprivate.txt','/assets/%00.txt','/assets/%2e%2e%2fprivate.txt']){const r=await fetch(f.url+path);assert.notEqual(r.status,200);assert.doesNotMatch(await r.text(),/private fixture/);}
 const status=await new Promise((ok,fail)=>{rawGet(f.url+'/api/catalog',{headers:{Host:'evil.invalid'}},r=>{r.resume();ok(r.statusCode);}).on('error',fail);});assert.equal(status,403);
});
