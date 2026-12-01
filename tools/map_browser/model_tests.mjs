import test from 'node:test';
import assert from 'node:assert/strict';
import {createDraftHistory,emptyDraft,validateDraft,objectKey} from './model.mjs';
const source={id:7,tile:[0,-4],model:'model/wall.bdae',position:[21.292936325073242,1,-190],quaternion:[0,0,0,1],scale:[1,1,1]};
const map={world:'fixture',manifestSHA256:'a'.repeat(64),objects:[{...source,key:objectKey('fixture',source)}]};
test('same numeric record ID on another tile or world has a different identity',()=>{
 assert.notEqual(objectKey('fixture',source),objectKey('fixture',{...source,tile:[1,-4]}));
 assert.notEqual(objectKey('fixture',source),objectKey('other',source));
});
test('editing a note preserves original coordinate precision; history never mutates source',()=>{
 const before=structuredClone(map),h=createDraftHistory(map),key=map.objects[0].key;h.edit(key,{note:'inspect'});
 assert.equal(h.export().changes[0].position[0],21.292936325073242);h.undo();assert.deepEqual(h.export(),emptyDraft(map));h.redo();assert.equal(h.export().changes[0].note,'inspect');h.reset(key);assert.deepEqual(h.export(),emptyDraft(map));assert.deepEqual(map,before);
});
test('a foreign map, stale source manifest, unknown identity or malformed transform fails closed',()=>{
 const h=createDraftHistory(map),key=map.objects[0].key;h.edit(key,{position:[22,1,-190]});const good=h.export();
 for(const bad of [{...good,world:'other'},{...good,manifestSHA256:'b'.repeat(64)},{...good,changes:[{...good.changes[0],key:'7'}]},{...good,changes:[{...good.changes[0],scale:[0,1,1]}]},{...good,changes:[{...good.changes[0],scale:[-1,1,1]}]},{...good,changes:[{...good.changes[0],quaternion:[0,0,0,2]}]},{...good,changes:[{...good.changes[0],position:[NaN,0,0]}]},{...good,unexpected:true}])assert.throws(()=>validateDraft(bad,map));
 assert.deepEqual(validateDraft(good,map),good);
});
test('export, load and returned snapshots cannot change internal draft ownership',()=>{
 const a=createDraftHistory(map),key=map.objects[0].key;a.edit(key,{position:[22,1,-190]});const exported=a.export(),b=createDraftHistory(map);b.load(exported);exported.changes[0].position[0]=99;assert.equal(b.get(key).position[0],22);const returned=b.get(key);returned.position[0]=101;assert.equal(b.get(key).position[0],22);
});
