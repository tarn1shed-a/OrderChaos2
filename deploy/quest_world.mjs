// Ordinary-quest compatible world. Original map/models/UI are retained;
// camera, mouse input, HTTP DTO binding and visibility are web host adapters.
import * as THREE from '/vendor/three.module.js';
import {createSourceSessionAttemptDeadline,createSourceSessionInputFlow} from '/__delivery/source_session_client.mjs';
import {createSourceEntry} from '/__delivery/entry_ui.mjs';
import {createQuestUI} from '/__delivery/quest_ui.mjs';
import {createQuestTracking} from '/__delivery/quest_tracking.mjs';
import {createMissionProgramRuntime} from '/__delivery/mission_program.mjs';
import {createOrdinaryScene} from '/ordinary-quest-scene.mjs';
import {loadOrdinaryQuestActorAssets} from '/source-ordinary-quest-actors.mjs';
import {createCharacterFactory,updateCharacterAnimation,disposeCharacterAnimation,snapshotMotion,syncCharacterCombat,setCharacterEquipment,setCharacterLook,characterAnimationState} from '/character-animation.js';
import {createCharacterMaterial} from '/character-materials.js';
import {sourceCharacterTexture} from '/source-character-textures.js';
import {createMobileHUD} from '/mobile-hud.js';
import {createTouchJoystick} from '/touch-joystick.js';
import {createPressControl} from '/press-control.js';
import {mountSourceProgress} from '/hud-progress.js';
import {createCharacterChoiceSkills} from '/__delivery/character_choice_skills.mjs';
import {SOURCE_DISPLAY_MAX_FRAME_MS} from '/__delivery/source_display_schedule.mjs';

const $=id=>document.getElementById(id),canvas=$('scene'),viewport=$('viewport');
const jsonCache=new Map(),textureCache=new Map(),textureLoader=new THREE.TextureLoader();
async function json(url){if(!jsonCache.has(url))jsonCache.set(url,fetch(url).then(async r=>{if(!r.ok)throw Error('原资源未就绪');return r.json();}));return jsonCache.get(url);}
async function texture(url){if(!textureCache.has(url))textureCache.set(url,textureLoader.loadAsync(url).then(t=>{t.colorSpace=THREE.NoColorSpace;t.flipY=false;t.needsUpdate=true;return t;}));return textureCache.get(url);}
let renderer,scene,camera,origin,bounds,world,sourceMap,actorAssets,playerFactory,profile,questUI,questTracking,entry,skills;
let npcProjection,npcMarkerSession=null,npcMarkerAttempt=-1,npcMarkerPending=null,npcPageLive=true,npcPageEpoch=0;
let socket,identity,selfId,connected=false,ready=false,generation=0,players=[],questState=null,character=null;
let sessionId=null,resumeSession=null,connectionRequest=null,lastStateAt=0,handoffUnconfirmedUntil=0;
const attemptDeadline=createSourceSessionAttemptDeadline({readCurrent:()=>({socket,generation}),timeoutMs:45000});
const inputFlow=createSourceSessionInputFlow({readCurrent:()=>({socket,generation}),transmit:(ws,data)=>ws.send(JSON.stringify(data))});
let cameraYaw=.65,cameraPitch=.58,cameraDistance=12,lastFrame=performance.now(),serverOffset=0;
const focus=new THREE.Vector3(),avatars=new Map(),actors=new Map(),objects=new Map(),keys=new Set();
const playerDisplayTimes=new WeakMap();
const raycaster=new THREE.Raycaster(),pointerNDC=new THREE.Vector2();let pointer=null,destination=null,interactionBusy=false;
let joystick,joystickInput={active:false,x:0,y:0},jumpControl,mobileHUD,healthProgress,retryTimer=null;
let gatherUI=null,gatherPresenter=null,gatherIntent=null,gatherRoomKey=null,playerDataText=null,legacyResourceIdentity=null,actorEpoch=0,collectionAttempt=null,interactionEpoch=0;
let sourcePlayers=null,sourcePlayerRegistry=null,sourceWorldContext=0,sourceWorldFailed=false,playerPlayable=false;
const sourceWorldOwner={};
const room=new URLSearchParams(location.search).get('room')?.slice(0,16)||'QUEST-01';
const note=message=>{if($('load-note')){$('load-note').textContent=String(message||'');$('load-note').hidden=!message;}};
const send=data=>inputFlow.send(data);
const me=()=>players.find(p=>p.id===selfId);
const blocked=()=>!connected||skills?.isOpen||!playerPlayable||!!document.querySelector('.source-entry:not([hidden]),.compatible-source-mission:not([hidden])')||
  ['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName);
function stop(){keys.clear();destination=null;joystick?.reset();jumpControl?.reset();joystickInput={active:false,x:0,y:0};if(connected)send({type:'input',x:0,y:0});}
function openEntry(){skills?.disconnect();entry?.open();}
function sourcePosition(p){
  if(!bounds||!world||!Number.isFinite(p?.x)||!Number.isFinite(p?.y)||!Number.isFinite(p?.worldY))return null;
  return new THREE.Vector3(bounds.min[0]+p.x/world.width*(bounds.max[0]-bounds.min[0]),p.worldY,bounds.min[2]+p.y/world.height*(bounds.max[2]-bounds.min[2]));
}
function localPosition(p){const point=sourcePosition(p);return point?.sub(origin);}
function logicalPosition(point){return {x:(point.x-bounds.min[0])/(bounds.max[0]-bounds.min[0])*world.width,y:(point.z-bounds.min[2])/(bounds.max[2]-bounds.min[2])*world.height};}
async function api(path,data={}){
  if(!identity||!sessionId)throw Error('请先选择角色');
  const caller=identity.characterId,connection=generation,session=sessionId;
  const r=await fetch('/__quests/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identity,...data,sessionId:session}),cache:'no-store'});
  const v=await r.json();
  if(!connected||identity?.characterId!==caller||generation!==connection||sessionId!==session)throw Error('角色连接已变更，请重新打开任务。');
  if(!r.ok)throw Error(v.error||'任务请求失败');
  if(v.state)applyQuestState(v.state);
  if(path==='query'&&v.info?.questId===461&&npcMarkerSession)npcProjection?.receiveQuery(npcMarkerSession,{...v,info:compatibleInfo(v.info)});
  return v;
}
function refreshNPCMarker(){
  if(!connected||!npcProjection||!npcMarkerSession||!questState||npcMarkerPending||npcMarkerAttempt===questState.revision)return;
  const receiver=npcMarkerSession; npcMarkerAttempt=questState.revision;
  const pending={receiver};npcMarkerPending=pending;
  api('query',{questId:461}).catch(()=>{if(receiver===npcMarkerSession){npcMarkerSession=npcProjection.beginSession();if(questState)npcProjection.receiveState(npcMarkerSession,questState);}}).finally(()=>{
    if(npcMarkerPending===pending){npcMarkerPending=null;refreshNPCMarker();}
  });
}
async function initNPCMarker(){
  if(document.documentElement.dataset.sourceNpcQuestMarker!=='1')return;
  const {createOrdinaryNPCQuestProjection}=await import('/__delivery/ordinary_npc_projection.mjs');
  const page=npcPageEpoch;if(!npcPageLive)return;
  const host=actors.get('npc:6598');if(!host)return;
  const assets=await json('/assets/source-ordinary-npc-head/profile.json');
  const request=async url=>{const r=await fetch(url);if(!r.ok)throw Error('Original NPC icon unavailable');return r;};
  const projection=await createOrdinaryNPCQuestProjection({THREE,actor:host.instance,data:await json(actorAssets.profile.npc.model),
    camera,scene,sceneOrigin:origin.toArray(),assets,bytes:async url=>new Uint8Array(await(await request(url)).arrayBuffer()),text:async url=>(await request(url)).text(),
    readHost:()=>({mapId:profile.mapId,sourceID:'npc:6598',entry:host.target.entry,displayed:host.instance.root.visible&&host.instance.root.parent===scene&&!host.instance.disposed})});
  if(!npcPageLive||page!==npcPageEpoch||host.instance.disposed){projection.dispose();return;}
  npcProjection=projection;
  if(connected){npcMarkerSession=npcProjection.beginSession();npcMarkerAttempt=-1;refreshNPCMarker();}
}
function applyQuestState(state){
  if(!state||state.origin!=='compatible-quest-layer'||questState&&state.revision<questState.revision)return;questState=state;
  const active=new Set(state.quests?.map(q=>q.id)||[]),collected=new Set(state.collectedObjectIds||[]),completed=new Set(state.completedQuestIds||[]);
  for(const [id,view]of objects){const quest=profile.quests.find(q=>q.collect.objectIds.includes(id)),progress=state.quests?.find(q=>q.id===quest?.id);
    view.instance.root.visible=!!quest&&active.has(quest.id)&&progress?.status===4&&!collected.has(id);}
  for(const view of actors.values())view.target.disabled=completed.has(view.target.questId);
  $('field-quests').disabled=!playerPlayable||profile.quests.every(q=>completed.has(q.id));
  questTracking?.update(state);
  if(npcMarkerSession)npcProjection?.receiveState(npcMarkerSession,state);refreshNPCMarker();
}
function compatibleInfo(info){
  // Explicit plain-item display adaptation; no native ActionID is fabricated.
  return {...info,fixedItems:info.fixedItems.map(v=>({...v,hasPromo:false,restricted:false})),
    returnItems:info.returnItems.map(v=>({...v,hasPromo:false,restricted:false}))};
}
async function openQuest(id=profile?.quests[0]?.id){
  if(!playerPlayable||!id||questState?.completedQuestIds?.includes(id))return;skills?.close();stop();
  try{await questUI.open(id);}catch(error){note(error.message);}
}
async function interact(target){
  if(interactionBusy||!playerPlayable)return;interactionBusy=true;const own=++interactionEpoch;stop();
  try{
    if(target.kind==='npc')await openQuest(target.questId);
    else{
      await api('state');
      if(gatherUI)await collectWithChannel(target);
      else await api('action',{command:{type:'collect',questId:target.questId,revision:questState.revision,objectId:target.id}});
      if(own===interactionEpoch)note('');
    }
  }catch(error){if(own===interactionEpoch)note(error.message);}finally{if(own===interactionEpoch)interactionBusy=false;}
}
function invalidateCollection(){
  gatherIntent?.cancel();
  const old=collectionAttempt;collectionAttempt=null;if(old){clearTimeout(old.timer);old.wake?.();}
  gatherUI?.invalidate();
}
async function collectWithChannel(target){
  const attempt={generation,characterId:identity.characterId,id:null,timer:null,wake:null};collectionAttempt=attempt;
  const live=()=>connected&&!attempt.cancelled&&collectionAttempt===attempt&&generation===attempt.generation&&identity?.characterId===attempt.characterId&&npcPageLive;
  const wait=milliseconds=>new Promise(resolve=>{attempt.wake=resolve;attempt.timer=setTimeout(()=>{attempt.wake=null;resolve();},milliseconds);});
  try{
    if(character?.sourceAvatar&&gatherIntent){
      const candidate=await gatherIntent.wait();if(!live())return;
      if(!candidate){if(gatherIntent.inspect().state==='rejected')throw Error('收集操作已失效，请重新操作');return;}
    }
    const started=await api('action',{command:{type:'collect-start',questId:target.questId,revision:questState.revision,objectId:target.id}});
    if(!live())return;attempt.id=started.channel?.id;gatherUI.begin(started.channel);
    await wait(started.channel.skillChannelTime);
    while(live()){
      const done=await api('action',{command:{type:'collect-finish',channelId:attempt.id}});if(!live())return;
      if(done.pending===true){await wait(done.retryAfterMs);continue;}
      if(done.pending!==false)throw Error('收集回执无效，请重新操作');
      gatherUI.end(attempt.id,'success');return;
    }
  }catch(error){if(live())gatherUI.invalidate();throw error;}
  finally{if(collectionAttempt===attempt)collectionAttempt=null;clearTimeout(attempt.timer);}
}
function approach(target){
  if(blocked()||target.disabled)return;const position=sourcePosition(me());if(!position)return;
  const point=new THREE.Vector3(...target.position);
  if(position.distanceTo(point)<=target.range*.85){interact(target);return;}
  destination={...logicalPosition(point),source:point,stopDistance:target.range*.75,interaction:target};keys.clear();
}
function updateHUD(p){
  if(!p)return;$('field-hud').hidden=false;$('field-level').textContent=String(p.level??character?.level??1);
  $('field-name').textContent=p.name||character?.name||'';$('field-hp').max=p.maxHp;$('field-hp').value=p.hp;
  $('field-stats').textContent=`${p.hp} / ${p.maxHp}`;healthProgress?.set(p.maxHp>0?p.hp/p.maxHp:0);
  // Independent task rewards are not fed into the retired XP%60 formula.
  $('field-experience').hidden=true;$('target-hud').hidden=true;
}
function syncPlayers(at){
  // Packet arrival uses this browser's monotonic clock. The separate `at`
  // remains server wall time for original movement/combat compatibility.
  for(const p of players)playerDisplayTimes.set(p,lastStateAt);
  if(sourcePlayers){const connection=socket,epoch=generation;void sourcePlayers.sync(players,at,{connection,current:()=>connected&&socket===connection&&epoch===generation&&npcPageLive});updateHUD(me());syncPlayerReadiness();gatherIntent?.changed();return;}
  const ids=new Set(players.map(p=>p.id));
  for(const [id,a]of avatars)if(!a.source&&!ids.has(id)){gatherPresenter?.remove(id);disposeCharacterAnimation(a.body);a.root.removeFromParent();avatars.delete(id);}
  for(const p of players){
    if(p.sourceAvatar)continue;
    const point=localPosition(p);if(!point)continue;
    let a=avatars.get(p.id);
    if(!a){const root=new THREE.Group(),body=playerFactory();root.add(body);root.position.copy(point);scene.add(root);
      a={root,body,epoch:++actorEpoch,profession:p.profession,target:point.clone(),previous:null,lastAt:at,latest:p,motion:{moving:false,speed:0}};avatars.set(p.id,a);
      void gatherPresenter?.register(p.id,body,p.profession,a.epoch);}
    const motionPoint={...p,x:point.x,y:point.z};
    a.target.copy(point);a.motion=snapshotMotion(a.previous,motionPoint,(at-a.lastAt)/1000,1);
    if(a.previous){const dx=motionPoint.x-a.previous.x,dy=motionPoint.y-a.previous.y;if(Math.hypot(dx,dy)>.0001)a.body.rotation.y=Math.atan2(dx,dy);}
    a.previous={x:motionPoint.x,y:motionPoint.y};a.lastAt=at;a.latest=p;setCharacterEquipment(a.body,p.equipment);setCharacterLook(a.body,p.look);
    syncCharacterCombat(a.body,p,at,.7);
  }
  updateHUD(me());syncPlayerReadiness();gatherIntent?.changed();
}
function syncPlayerReadiness(){
  const next=connected&&(sourcePlayers?sourcePlayers.isPlayable(selfId)===true:avatars.has(selfId));
  if(next===playerPlayable)return;playerPlayable=next;
  $('field-actions').hidden=!next;$('touch-controls').hidden=!next;$('field-interaction').disabled=!next;$('field-quests').disabled=!next||profile.quests.every(q=>questState?.completedQuestIds?.includes(q.id));
  if(next){note('');skills?.sync();}else stop();
}
function clearConnection(){inputFlow.clear();attemptDeadline.clear();sessionId=null;playerPlayable=false;invalidateCollection();gatherPresenter?.invalidate();gatherRoomKey=null;interactionEpoch++;interactionBusy=false;npcProjection?.invalidate();npcMarkerSession=null;npcMarkerAttempt=-1;npcMarkerPending=null;connected=false;selfId=null;players=[];questState=null;skills?.disconnect();stop();questUI?.invalidate();
  questTracking?.clear();
  sourcePlayers?.clear();
  for(const a of avatars.values()){disposeCharacterAnimation(a.body);a.root.removeFromParent();}avatars.clear();
  for(const view of objects.values())view.instance.root.visible=false;
  $('field-hud').hidden=true;$('field-actions').hidden=true;$('touch-controls').hidden=true;$('field-quests').disabled=true;
}
function connect(name,credentials,profession,recovery=null){
  if(!ready)return;clearTimeout(retryTimer);const token=++generation;socket?.close();clearConnection();
  const previous=resumeSession?.characterId===credentials.characterId?{sessionId:resumeSession.sessionId,resumeSessionToken:resumeSession.resumeSessionToken}:undefined;
  if(resumeSession?.characterId!==credentials.characterId){resumeSession=null;handoffUnconfirmedUntil=0;}
  connectionRequest={name,credentials:{...credentials},profession};
  identity={characterId:credentials.characterId,resumeToken:credentials.resumeToken};note('正在连接…');
  const ws=new WebSocket(new URL('/ws',location.href).href.replace(/^http/,'ws'));socket=ws;let denied=false;
  attemptDeadline.begin({socket:ws,generation:token,onTimeout:()=>{
    if(token!==generation||socket!==ws||denied)return;
    const next=recovery??{startedAt:performance.now()};
    if(previous)handoffUnconfirmedUntil=performance.now()+35000;
    generation++;clearConnection();ws.close();note('连接中断，正在重连…');
    clearTimeout(retryTimer);retryTimer=setTimeout(()=>connect(name,credentials,profession,next),300);
  }});
  ws.addEventListener('open',()=>{if(token===generation)send({type:'join',scene:'resources',mapWindow:'heaven-landing',room,name,profession,...identity,...(previous?{resumeFromSession:previous}:{})});});
  ws.addEventListener('message',async event=>{
    if(token!==generation||socket!==ws)return;let msg;try{msg=JSON.parse(event.data);}catch{return;}
    if(msg.type==='welcome'){
      attemptDeadline.welcome(ws,token);
      if(!/^[a-f0-9]{64}$/.test(msg.sessionId)||!/^[a-f0-9]{64}$/.test(msg.resumeSessionToken)){denied=true;ws.close();entry.error('连接资料未就绪，请刷新后重试。');return;}
      const admitted=sourcePlayers?!sourceWorldFailed&&sourcePlayers.accepts(msg.character):!msg.character?.sourceAvatar&&(!msg.character?.appearance||msg.character.appearance.race===2&&msg.character.appearance.gender===1);
      if(!admitted){
        denied=true;ws.close();entry.error('这个角色的原模型尚未接入当前地图，请选择已支持的角色。');openEntry();return;
      }
      sessionId=msg.sessionId;resumeSession={characterId:msg.character.id,sessionId:msg.sessionId,resumeSessionToken:msg.resumeSessionToken};handoffUnconfirmedUntil=0;lastStateAt=performance.now();
      selfId=msg.id;world=msg.world;character=msg.character;identity={characterId:msg.character.id,resumeToken:msg.resumeToken};gatherRoomKey='resources:ordinary-map:'+msg.room;connected=true;if(npcProjection){npcMarkerSession=npcProjection.beginSession();npcMarkerAttempt=-1;}entry.hide();skills?.sync();
      $('session-open').hidden=true;syncPlayerReadiness();
      note('正在加载角色…');canvas.focus({preventScroll:true});try{await api('state');}catch(error){if(token===generation&&socket===ws)note(error.message);}
    }else if(msg.type==='state'){
      inputFlow.observeState(ws,token);
      lastStateAt=performance.now();
      players=msg.players||[];if(msg.serverTime)serverOffset=msg.serverTime-Date.now();syncPlayers(msg.serverTime||Date.now());
      gatherPresenter?.receive(msg.questGather);
      if(collectionAttempt?.id)for(const row of msg.questGather?.records||[]){const e=row.kind==='event'?row.event:null;
        if(e?.actorKey===selfId&&e.scope===collectionAttempt.id&&e.operation==='interrupt'){
          gatherUI?.end(e.scope,'interrupt');collectionAttempt.cancelled=true;clearTimeout(collectionAttempt.timer);collectionAttempt.wake?.();
        }}
      if(msg.questState)applyQuestState(msg.questState);
    }else if(msg.type==='error'){
      const unconfirmed=msg.code==='SESSION_PROOF_INVALID'&&previous&&recovery&&performance.now()<handoffUnconfirmedUntil;
      if(unconfirmed||msg.code==='SESSION_BUSY'&&msg.retryable===true&&recovery&&!previous&&performance.now()-recovery.startedAt<35000){note('正在恢复连接…');ws.close();}
      else{denied=true;note(msg.message);entry.error(msg.message);openEntry();}
    }
    else if(msg.type==='notice')note(msg.message);
  });
  ws.addEventListener('close',event=>{if(token!==generation||socket!==ws)return;if(event.code===4001)denied=true;clearConnection();
    if(!denied&&!(sourceWorldFailed&&character?.sourceAvatar)){note('连接中断，正在重连…');const next=recovery??{startedAt:performance.now()};retryTimer=setTimeout(()=>connect(name,credentials,profession,next),300);}else openEntry();});
}
async function loadSourcePlayers(){
  if(document.documentElement.dataset.sourceHumanFemaleWorld!=='1')return;
  const readScope=()=>({owner:sourceWorldOwner,active:npcPageLive,mapGeneration:npcPageEpoch,contextGeneration:sourceWorldContext,scene,renderer,sourceMap});
  const loadBytes=async(url,{signal}={})=>{
    try{const r=await fetch(url,{signal});if(!r.ok)throw Object.assign(Error('角色资源未就绪'),{retryable:r.status===408||r.status===429||r.status>=500});return new Uint8Array(await r.arrayBuffer());}
    catch(error){if(error.name==='AbortError'||Object.hasOwn(error,'retryable'))throw error;throw Object.assign(Error('角色资源连接中断',{cause:error}),{retryable:true});}
  };
  const data=document.documentElement.dataset,url=data.sourceContentCatalog,expected=data.sourceContentSha256,expectedBytes=Number(data.sourceContentBytes);
  if(!url?.startsWith('/__delivery/')||!/^[a-f0-9]{64}$/.test(expected)||!Number.isSafeInteger(expectedBytes)||expectedBytes<=0)throw Error('角色资源目录未就绪');
  const bytes=await loadBytes(url),digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
  if(bytes.length!==expectedBytes||digest!==expected)throw Error('角色资源目录不匹配');
  const [{createQuestSourcePlayers},{createPlayerChoiceRegistry},{readSourceContentCatalogProjection},{createLegacyQuestPlayers}]=await Promise.all([import('/__delivery/quest_source_players.mjs'),import('/__delivery/player_choice_registry.mjs'),import('/__delivery/source_content_catalog.mjs'),import('/__delivery/quest_legacy_players.mjs')]);
  const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  sourcePlayerRegistry=createPlayerChoiceRegistry(parsed.registry);
  const catalog=readSourceContentCatalogProjection(parsed,{registry:sourcePlayerRegistry});
  if(!data.sourcePlayerWorldBodies)throw Error('当前地图角色目录未就绪');
  const made=await createQuestSourcePlayers({THREE,renderer,scene,camera,sourceMap,origin,readScope,readDisplayTime:p=>playerDisplayTimes.get(p),loadBytes,
    registry:sourcePlayerRegistry,catalog,enabledBodyKeys:data.sourcePlayerWorldBodies.split(',').filter(Boolean),
    decodeTexture:async({bytes})=>{const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}),{imageOrientation:'none',premultiplyAlpha:'none',colorSpaceConversion:'none'});
      const t=new THREE.Texture(bitmap),dispose=t.dispose.bind(t);let released=false;t.dispose=()=>{if(released)return;released=true;dispose();bitmap.close();};return t;},
    createCharacterFactory,characterAnimationState,disposeCharacterAnimation,
    legacy:createLegacyQuestPlayers({factory:playerFactory,resourceIdentity:legacyResourceIdentity,position:localPosition,wallClock:()=>Date.now()+serverOffset,snapshotMotion,syncCharacterCombat,setCharacterEquipment,setCharacterLook,updateCharacterAnimation,characterAnimationState,disposeCharacterAnimation}),
    install(view,p,at){const point=localPosition(p);if(!point||avatars.has(p.id))throw Error('Current source actor position required');
      const root=new THREE.Group();root.add(view.body);root.position.copy(point);scene.add(root);
      const a={root,body:view.body,source:!!p.sourceAvatar,managed:true,view,epoch:++actorEpoch,profession:p.profession,target:point.clone(),previous:null,lastAt:at,latest:p};avatars.set(p.id,a);
      void gatherPresenter?.register(p.id,a.body,p.profession,a.epoch);return a;},
    update(a,p,at){const point=localPosition(p);if(!point)throw Error('Current source actor position required');
      a.view.apply(p,at);a.target.copy(point);
      // Existing web movement-facing adaptation, independent of native pose time.
      if(a.previous){const dx=point.x-a.previous.x,dz=point.z-a.previous.z;if(Math.hypot(dx,dz)>.0001)a.body.rotation.y=Math.atan2(dx,dz);}
      a.previous={x:point.x,z:point.z};a.lastAt=at;a.latest=p;},
    remove(a){gatherPresenter?.remove(a.latest.id);a.root.removeFromParent();if(avatars.get(a.latest.id)===a)avatars.delete(a.latest.id);},
    onError(error,{retryable=false}={}){if(retryable){if(character&&!playerPlayable)note('角色资源加载失败，正在重试…');return;}sourceWorldFailed=true;console.error('Source character world unavailable:',error);if(character){socket?.close();entry.error('角色画面加载失败，请刷新后重试。');openEntry();}},
  });
  if(!npcPageLive){made.dispose();return;}sourcePlayers=made;
}
async function loadPlayer(entry){
  const response=await fetch(entry.url);if(!response.ok)throw Error('原玩家资源不完整');playerDataText=await response.text();
  legacyResourceIdentity=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(playerDataText)))].map(v=>v.toString(16).padStart(2,'0')).join('');
  const data=JSON.parse(playerDataText);if(data.format!=='bdae946-character-v1'||data.characterMaterials?.format!=='oc2-character-materials-v1')throw Error('原玩家资源不完整');
  const p=data.characterMaterials,maps=new Map();await Promise.all([...new Set(p.materials.flatMap(m=>Object.values(m.samplers)))].map(async url=>maps.set(url,sourceCharacterTexture(THREE,await texture(url)))));
  for(const material of p.materials)for(const key of ['diffusePal','specularPal','specularPalBack']){const t=maps.get(material.samplers[key]);t.generateMipmaps=false;t.minFilter=t.magFilter=THREE.LinearFilter;t.needsUpdate=true;}
  return createCharacterFactory(THREE,data,p.materials.map(m=>createCharacterMaterial(THREE,m,maps,p.colors)));
}
async function mountHUD(ui){
  for(const [key,asset]of Object.entries(ui.assets))if(asset.url)document.documentElement.style.setProperty('--oc2-'+key,`url("${asset.url}")`);
  for(const [key,asset]of Object.entries(ui.hud.assets))document.documentElement.style.setProperty('--hud-'+key,`url("${asset.url}")`);
  document.body.classList.add('original-skin','recovered-hud');mobileHUD=createMobileHUD(ui.hud);
  healthProgress=mountSourceProgress($('field-health-mask'),ui.hud.progress.healthGreen,ui.hud.assets);
  for(const el of document.querySelectorAll('.hotbar-slot')){el.hidden=true;el.style.display='none';}
  document.querySelector('.hotbar-core').hidden=true;document.querySelector('.hotbar-core').style.display='none';$('field-attack').hidden=true;$('field-attack').style.display='none';
  const image=$('field-interaction').querySelector('.control-icon'),b=ui.controls.iconPlacements.interaction.boundsFraction;
  image.src=ui.controls.icons.jump.url;Object.assign(image.style,{left:b[0]*100+'%',top:b[1]*100+'%',width:b[2]*100+'%',height:b[3]*100+'%'});
  jumpControl=createPressControl($('field-interaction'),{enabled:()=>!blocked(),change:pressed=>{if(pressed)gatherIntent?.cancel();send({type:'jump',pressed});}});
  joystick=createTouchJoystick($('touch-controls'),{stage:viewport,profile:ui.controls.joystick,scale:()=>mobileHUD.scale,enabled:()=>!blocked(),change:value=>{joystickInput=value;if(value.active){destination=null;keys.clear();}}});
}
async function init(){
  for(const id of ['field-inventory','hotbar-settings','field-attack']){$(id).hidden=true;$(id).style.display='none';}
  $('field-skills').hidden=true;$('field-skills').style.display='none';
  if(document.documentElement.dataset.sourceCharacterSkills==='1')skills=createCharacterChoiceSkills({
    readSession:()=>({connected:connected&&playerPlayable,character,epoch:generation}),button:$('field-skills'),stop,
    beforeOpen:()=>{pointer=null;questUI?.close().catch(error=>note(error.message));},
    focusGame:()=>canvas.focus({preventScroll:true}),onError:error=>note(error.message),
  });
  $('field-quests').disabled=true;$('session-open').hidden=true;entry=createSourceEntry({connect});openEntry();
  renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
  renderer.outputColorSpace=THREE.LinearSRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(45,1,.1,900);
  profile=await json('/assets/ordinary-quests/profile.json');
  const manifest=await json('/assets/source-ordinary-quest-map1/manifest.json'),terrain=await json(manifest.terrain);bounds=terrain.bounds;
  origin=new THREE.Vector3((bounds.min[0]+bounds.max[0])/2,0,(bounds.min[2]+bounds.max[2])/2);
  const playerManifest=await json('/assets/source-temple-sampling/manifest.json');
  [sourceMap,actorAssets,playerFactory]=await Promise.all([createOrdinaryScene(THREE,{scene,renderer,json,texture,origin,manifest}),
    loadOrdinaryQuestActorAssets(THREE,{json,texture}),loadPlayer(playerManifest.player)]);
  await loadSourcePlayers().catch(error=>{sourceWorldFailed=true;console.error('Source character resources unavailable:',error);});
  const npcRows=actorAssets.profile.npc.sourceSpawns,objectRows=actorAssets.profile.object.sourcePhase0Phasing0Manual0Candidates;
  if(!Array.isArray(npcRows)||!Array.isArray(objectRows))throw Error('原人物与齿轮摆放资料未就绪');
  for(const actor of profile.actors){const row=npcRows.find(r=>'npc:'+r.id===actor.id);if(!row)throw Error('原人物摆放缺失');
    const instance=actorAssets.createNPC2079();instance.root.position.fromArray(actor.position).sub(origin);instance.root.rotation.y=row.orientation;scene.add(instance.root);
    const target={...actor,kind:'npc',questId:profile.quests.find(q=>q.startActor===actor.id||q.finishActor===actor.id)?.id};instance.root.userData.questInteraction=target;actors.set(actor.id,{instance,target});}
  for(const object of profile.objects){const row=objectRows.find(r=>'object:'+r.id===object.id);if(!row)throw Error('原齿轮摆放缺失');
    const instance=actorAssets.createObject467({lighting:sourceMap.lighting});instance.root.position.fromArray(object.position).sub(origin);
    instance.root.rotation.set(row.rotate_x,row.rotate_y,row.rotate_z);instance.root.scale.set(row.scale_x,row.scale_y,row.scale_z);instance.root.visible=false;scene.add(instance.root);
    const target={...object,kind:'collect',questId:profile.quests.find(q=>q.collect.objectIds.includes(object.id))?.id};instance.root.userData.questInteraction=target;objects.set(object.id,{instance,target});}
  const [uiProfile,questProfile,optionalProfile,program,itemAssets,qualityFrames]=await Promise.all([
    json(playerManifest.ui.url),json('/assets/source-quest/quest-ui.json'),json('/assets/source-mission-optional/optional-assets.json'),
    json('/assets/ordinary-quests/program-v1.json'),json('/assets/ordinary-quests/item-assets.json'),json('/assets/ordinary-quests/quality-frames.json')]);
  await mountHUD(uiProfile);
  if(document.documentElement.dataset.sourceQuestChannel==='1'){
    const seeded=document.documentElement.dataset.sourceNativeGather==='1';
    if(seeded&&!sourcePlayerRegistry)throw Error('Current source body registry required');
    let lookup=null;
    if(seeded){
      const [input,sourceLookup]=await Promise.all([import('/__delivery/source_gather_intent.mjs'),import('/world-latest-v1/transport_contracts.mjs')]);
      lookup=Object.freeze({getNormalContract:sourceLookup.getNormalContract,getGatherContract:sourceLookup.getGatherContract});
      const readGatherCapability=input.createGatherCapabilityReader({readRoute:record=>lookup.getGatherContract(record.sourceAvatar?.key),readLibrary:(_route,record)=>gatherPresenter?.readInputLibrary(record)});
      gatherIntent=input.createSourceGatherIntent({readOwner:()=>({connected:connected&&!blocked(),connection:socket,epoch:generation,actorKey:identity?.characterId}),readPlayer:me,readPoseContract:record=>sourcePlayers?.readNormalPoseContract(record),readGatherCapability});
    }
    const page=npcPageEpoch,[uiModule,poseModule]=await Promise.all([import('/__delivery/quest_channel_ui.mjs'),seeded?import('/assets/quest461-world-gather-v2/modules/presenter-v2.mjs'):import('/__delivery/quest_gather_presenter.mjs')]);
    const sourceText=async url=>{const response=await fetch(url);if(!response.ok)throw Error('采集角色资源未就绪');return response.text();};
    const readPinnedGatherBytes=async pin=>{
      if(!pin?.url?.startsWith('/assets/')||/[?#\\]/.test(pin.url)||pin.url.split('/').includes('..')||!Number.isSafeInteger(pin.bytes)||! /^[a-f0-9]{64}$/.test(pin.sha256))throw Error('采集角色资源未就绪');
      const response=await fetch(pin.url);if(!response.ok)throw Error('采集角色资源未就绪');const bytes=new Uint8Array(await response.arrayBuffer());
      if(bytes.length!==pin.bytes||[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('')!==pin.sha256)throw Error('采集角色资源未就绪');return bytes;
    };
    const femaleDataText=seeded?await sourceText('/assets/player-human-female-actions-v1/4fd90d01d71da29585bf421bf1289ad0dbce1b464bfed31278f543c8500ce62d.json'):null;
    const bodyCatalog=seeded?await json('/world-character-common-v1/catalog.json'):null,ownBodyText=new Map();
    const makePresenter=seeded?poseModule.createCommonQuestGatherPresenter:poseModule.createQuestGatherPresenter;
    const made=await Promise.allSettled([uiModule.createQuestChannelUI(),makePresenter({enabled:seeded,registry:sourcePlayerRegistry,lookup,legacyDataText:playerDataText,femaleDataText,ownDataText:key=>ownBodyText.get(key),characterAnimationState,
      loadBody:async(routeId,route)=>{
        const bodyKey=route?.bodyKey??routeId;
        if(route?.seeded){
          const data=bodyCatalog?.packs?.[bodyKey]?.data;
          if(!data?.url)throw Error('采集角色原模型资料未就绪');
          const pins=lookup.getGatherContract(routeId),normal=lookup.getNormalContract(bodyKey);
          if(pins!==route||pins.bodyKey!==bodyKey||pins.normalBinding!==normal?.policy.bindingId)throw Error('采集角色类型未接入');
          const [originalSource,originalBinding,clipAppendBytes,dataText]=await Promise.all([readPinnedGatherBytes(pins.source),readPinnedGatherBytes(pins.binding),readPinnedGatherBytes(pins.clipAppend),sourceText(data.url)]);
          // The common target checks these exact original JSON bytes and its
          // own presentation binding before touching the current normal rig.
          if(!npcPageLive||page!==npcPageEpoch)throw Error('采集角色连接已改变');
          ownBodyText.set(bodyKey,dataText);
          return {sourceBytes:originalSource,bindingBytes:originalBinding,clipAppendBytes};
        }
        if(!['elf-female','human-female'].includes(bodyKey))throw Error('采集角色类型未接入');
        const prefix='/assets/quest461-world-gather-v2/data/';
        const urls=[prefix+bodyKey+(bodyKey==='human-female'?'-seeded-source-v1.json':'-source.json'),prefix+bodyKey+'-binding.json'];
        const [sourceBytes,bindingBytes]=await Promise.all(urls.map(async url=>new TextEncoder().encode(await sourceText(url))));return {sourceBytes,bindingBytes};},
      readHost:()=>({connected,connection:socket,epoch:generation,characterId:identity?.characterId,roomKey:gatherRoomKey}),
      readActor:actorKey=>{const a=avatars.get(actorKey);return a&&(seeded||!a.source)?{actorKey,body:a.body,epoch:a.epoch,profession:a.profession,snapshot:a.latest,displayed:a.root.parent===scene&&a.root.visible}:null;},
      queryReplay:()=>api('presentation'),onFault:error=>console.error('Gather presentation unavailable:',error)})]);
    if(made.some(r=>r.status==='rejected')||!npcPageLive||page!==npcPageEpoch){for(const r of made)if(r.status==='fulfilled')r.value.dispose();if(!npcPageLive||page!==npcPageEpoch)return;throw made.find(r=>r.status==='rejected').reason;}
    [gatherUI,gatherPresenter]=made.map(r=>r.value);
  }
  if(document.documentElement.dataset.sourceQuestTracking==='1')questTracking=await createQuestTracking({profile:await json('/assets/source-quest-tracking/tracking.json')});
  questUI=await createQuestUI({profile:questProfile,optionalProfile,program,programFactory:createMissionProgramRuntime,
    assetBaseURL:location.href,optionalBaseURL:new URL('/assets/source-mission-optional/',location.href),itemAssets,qualityFrames,
    query:async id=>{const v=await api('query',{questId:id});if(v.info.Status===0)throw Error('当前任务已完成');return compatibleInfo(v.info);},
    action:command=>api('action',{command}),onError:error=>note(error.message)});
  focus.fromArray(profile.actors[0].position).sub(origin).add(new THREE.Vector3(0,1,0));
  $('field-quests').addEventListener('click',()=>openQuest());$('session-open').addEventListener('click',()=>{stop();openEntry();});
  $('reset-view').addEventListener('click',()=>{cameraYaw=.65;cameraPitch=.58;cameraDistance=12;});
  ready=true;entry.ready();note('');void initNPCMarker().catch(error=>console.error('NPC task icon presentation unavailable:',error));requestAnimationFrame(draw);
}
function draw(now){
  const dt=Math.min(SOURCE_DISPLAY_MAX_FRAME_MS/1000,(now-lastFrame)/1000);lastFrame=now;
  const w=viewport.clientWidth,h=viewport.clientHeight,pixel=renderer.getPixelRatio();
  if(canvas.width!==Math.round(w*pixel)||canvas.height!==Math.round(h*pixel)){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
  for(const a of avatars.values()){a.root.position.lerp(a.target,1-Math.exp(-dt*16));if(a.managed)continue;updateCharacterAnimation(a.body,dt,a.motion,Date.now()+serverOffset);
    const pose=characterAnimationState(a.body);a.body.position.y=pose?.jumpWorldMotion?0:pose?.jumpHeight||0;}
  // Our display scheduler advances source properties before the existing
  // Gather override. No original gameplay callback is replayed in the browser.
  sourcePlayers?.advanceFrame(dt*1000,now);
  gatherPresenter?.afterBaseUpdate();
  for(const view of actors.values())view.instance.update(dt);
  const self=avatars.get(selfId);if(self)focus.lerp(self.root.position.clone().add(new THREE.Vector3(0,1,0)),1-Math.exp(-dt*10));
  camera.position.copy(focus).add(new THREE.Vector3(Math.sin(cameraYaw)*Math.cos(cameraPitch)*cameraDistance,Math.sin(cameraPitch)*cameraDistance,Math.cos(cameraYaw)*Math.cos(cameraPitch)*cameraDistance));camera.lookAt(focus);
  sourceMap?.update();npcProjection?.update();
  const renderToken={};const sourcePrepared=sourcePlayers?.beforeRender(renderToken);
  renderer.render(scene,camera);if(sourcePrepared)sourcePlayers.afterRender(renderToken);syncPlayerReadiness();requestAnimationFrame(draw);
}
function pick(event){
  if(blocked())return;const r=canvas.getBoundingClientRect();pointerNDC.set((event.clientX-r.left)/r.width*2-1,1-(event.clientY-r.top)/r.height*2);raycaster.setFromCamera(pointerNDC,camera);
  const roots=[sourceMap.root,...[...actors.values(),...objects.values()].filter(v=>v.instance.root.visible).map(v=>v.instance.root)];
  const hit=raycaster.intersectObjects(roots,true)[0];if(!hit)return;
  let parent=hit.object;while(parent&&!parent.userData.questInteraction)parent=parent.parent;
  if(parent){approach(parent.userData.questInteraction);return;}
  const point=hit.point.clone().add(origin);destination={...logicalPosition(point),source:point,stopDistance:.35};keys.clear();
}
const moveKeys=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
window.addEventListener('keydown',e=>{
  if(e.code==='KeyK'&&skills&&connected&&!e.isComposing&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&
    !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)&&!document.querySelector('.source-entry:not([hidden])')){
    e.preventDefault();if(!e.repeat){if(skills.isOpen)skills.close();else if(!blocked()){stop();void skills.open();}}return;
  }
  if(blocked()||e.isComposing||e.metaKey||e.ctrlKey||e.altKey)return;
  if(moveKeys.has(e.code)){e.preventDefault();keys.add(e.code);destination=null;}
  if(e.code==='Space'){e.preventDefault();if(!e.repeat){gatherIntent?.cancel();send({type:'jump',pressed:true});}}});
window.addEventListener('keyup',e=>{keys.delete(e.code);if(e.code==='Space'&&connected)send({type:'jump',pressed:false});});
window.addEventListener('blur',stop);document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
canvas.addEventListener('contextmenu',e=>e.preventDefault());canvas.addEventListener('pointerdown',e=>{if(blocked())return;canvas.focus({preventScroll:true});pointer={id:e.pointerId,x:e.clientX,y:e.clientY,button:e.button,moved:false};canvas.setPointerCapture(e.pointerId);});
canvas.addEventListener('pointermove',e=>{if(!pointer||pointer.id!==e.pointerId)return;const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
  if(Math.hypot(dx,dy)>2)pointer.moved=true;if(pointer.moved){cameraYaw-=dx*.005;cameraPitch=Math.max(.12,Math.min(1.3,cameraPitch+dy*.004));pointer.x=e.clientX;pointer.y=e.clientY;}});
canvas.addEventListener('pointerup',e=>{if(pointer?.id!==e.pointerId)return;if(!pointer.moved&&pointer.button===0)pick(e);pointer=null;});
canvas.addEventListener('pointercancel',()=>{pointer=null;});canvas.addEventListener('wheel',e=>{if(blocked())return;e.preventDefault();cameraDistance=Math.max(3,Math.min(36,cameraDistance*Math.exp(e.deltaY*.001)));},{passive:false});
setInterval(()=>{
  if(!connected||document.hidden)return;
  if(connectionRequest&&performance.now()-lastStateAt>3000){const r=connectionRequest;connect(r.name,r.credentials,r.profession,{startedAt:performance.now()});return;}
  const player=me();if(blocked()||!player||player.hp<=0){send({type:'input',x:0,y:0});return;}
  const right=joystickInput.active?joystickInput.x:Number(keys.has('KeyD')||keys.has('ArrowRight'))-Number(keys.has('KeyA')||keys.has('ArrowLeft'));
  const back=joystickInput.active?joystickInput.y:Number(keys.has('KeyS')||keys.has('ArrowDown'))-Number(keys.has('KeyW')||keys.has('ArrowUp'));
  let x=right*Math.cos(cameraYaw)+back*Math.sin(cameraYaw),y=-right*Math.sin(cameraYaw)+back*Math.cos(cameraYaw);
  if(destination){const point=sourcePosition(player);if(point&&Math.hypot(point.x-destination.source.x,point.z-destination.source.z)<=destination.stopDistance){
      const target=destination.interaction;destination=null;x=y=0;if(target)interact(target);
    }else if(point){const dx=destination.source.x-point.x,dy=destination.source.z-point.z,d=Math.hypot(dx,dy);if(d>0){x=dx/d;y=dy/d;}}
    else{x=y=0;}}
  const n=Math.hypot(x,y);if(n>0)gatherIntent?.cancel();if(n>1){x/=n;y/=n;}send({type:'input',x,y});
},50);
setInterval(()=>{if(connected&&!document.hidden)api('state').catch(()=>{});},1000);
canvas.addEventListener('webglcontextlost',()=>{sourceWorldContext++;sourcePlayers?.dispose();sourcePlayers=null;sourceWorldFailed=true;stop();if(character?.sourceAvatar)socket?.close();});
window.addEventListener('pagehide',()=>{npcPageLive=false;npcPageEpoch++;sourcePlayers?.dispose();sourcePlayers=null;invalidateCollection();gatherIntent?.dispose();gatherPresenter?.dispose();gatherUI?.dispose();npcProjection?.dispose();npcProjection=null;npcMarkerSession=null;npcMarkerPending=null;generation++;clearTimeout(retryTimer);stop();skills?.dispose();socket?.close();questUI?.dispose();questTracking?.dispose();actorAssets?.dispose();sourceMap?.dispose();renderer?.dispose();});
init().catch(error=>{console.error(error);note(error.message);entry?.error(error.message);openEntry();});
