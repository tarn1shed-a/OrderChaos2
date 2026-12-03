import assert from 'node:assert/strict';
// Exercise the real shared APIs with explicitly labelled test positions/time.
export function runAcceptance(store,questId){
 const q=store.profile.quests.find(q=>q.id===questId);if(!q)throw Error('没有此任务的已授权执行层');
 const run=store.create(questId),checks=[];let state=run;
 const event=request=>(state=store.event(run.id,request));
 const last=()=>state.events.at(-1);
 function check(name,fn){try{fn();checks.push({name,ok:true});}catch(error){checks.push({name,ok:false,error:error.message});throw error;}}
 function reject(action){const before=structuredClone(state.snapshot);event(action);assert.equal(last().outcome,'rejected');assert.deepEqual(state.snapshot,before);}
 try{
  check('查看不接取、不发奖',()=>{event({action:'query'});assert.equal(last().result.phase,'available');assert.equal(state.snapshot.revision,0);});
  check('原NPC测试点接取',()=>{event({action:'accept'});assert.equal(last().outcome,'applied');assert.equal(state.snapshot.quests[0].current,0);});
  check('未完成目标不能交回',()=>reject({action:'complete'}));
  check('错误地图拒绝采集',()=>{event({action:'target',targetId:q.collect.objectIds[0]});event({action:'context',patch:{mapId:store.profile.mapId+1}});reject({action:'collect-start',objectId:q.collect.objectIds[0]});event({action:'context',patch:{mapId:store.profile.mapId}});});
  check('远距离输入拒绝采集',()=>{const far=state.context.position.map(v=>v+1000);event({action:'context',patch:{position:far}});reject({action:'collect-start',objectId:q.collect.objectIds[0]});event({action:'target',targetId:q.collect.objectIds[0]});});
  check('采集时长不足不增加物品',()=>{event({action:'collect-start',objectId:q.collect.objectIds[0]});const before=structuredClone(state.snapshot);event({action:'collect-finish'});assert.equal(last().outcome,'pending');assert.deepEqual(state.snapshot,before);});
  check('取消后旧采集不能完成',()=>{event({action:'collect-cancel'});reject({action:'collect-finish'});});
  check('重连丢弃未提交采集',()=>{event({action:'collect-start',objectId:q.collect.objectIds[0]});event({action:'reconnect'});reject({action:'collect-finish'});});
  const collect=id=>{event({action:'target',targetId:id});event({action:'collect-start',objectId:id});assert.equal(last().outcome,'applied');event({action:'advance',milliseconds:store.collection.skillChannelTime});event({action:'collect-finish'});assert.equal(last().outcome,'applied');};
  check('执行现有采集层后取得首件',()=>{collect(q.collect.objectIds[0]);assert.equal(state.snapshot.quests[0].current,1);});
  check('同一原摆放不能重复收集',()=>reject({action:'collect-start',objectId:q.collect.objectIds[0]}));
  check('重建账本恢复已提交进度',()=>{const before=structuredClone(state.snapshot);event({action:'reconnect'});assert.deepEqual(state.snapshot,before);});
  check('原数量收集完进入可交回',()=>{for(const id of q.collect.objectIds.slice(1,q.collect.count))collect(id);assert.equal(state.snapshot.quests[0].status,9);assert.equal(state.snapshot.quests[0].current,q.collect.count);});
  const beforeComplete=state.snapshot.revision;
  check('原NPC交回扣物品、核对一次原奖励',()=>{event({action:'target',targetId:q.finishActor});event({action:'query'});assert.equal(last().result.HasCollectedTbItem,true);event({action:'complete'});assert.equal(last().outcome,'applied');assert.deepEqual(state.snapshot.inventory,{});assert.deepEqual(state.snapshot.completedQuestIds,[questId]);assert.equal(state.snapshot.rewards.xp,q.reward.xp);assert.equal(state.snapshot.rewards.money,q.reward.money);assert.equal(state.snapshot.rewards.favor,q.reward.favor);for(const item of q.reward.items)assert.equal(state.snapshot.rewards.items[item.id],item.count);});
  check('旧revision不能重复交回',()=>reject({action:'complete',revision:beforeComplete}));
  check('最新revision也不能重复领奖',()=>reject({action:'complete'}));
  check('完成后重连奖励保持',()=>{const before=structuredClone(state.snapshot);event({action:'reconnect'});assert.deepEqual(state.snapshot,before);});
  let replay;
  check('相同输入隔离重放逐项一致',()=>{replay=store.replay(run.id);assert.equal(replay.ok,true);});
  return {format:'oc2-quest-workbench-acceptance-v1',ok:true,questId,sessionId:run.id,replayId:replay.replayId,checks,
   eventCount:state.events.length,scope:'测试坐标及逻辑时钟驱动现有账本/采集执行层；不包含实际地图行走、原生物理或线上验收'};
 }catch(error){return {format:'oc2-quest-workbench-acceptance-v1',ok:false,questId,sessionId:run.id,checks,error:error.message};}
}
