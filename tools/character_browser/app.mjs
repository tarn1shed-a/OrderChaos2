import * as THREE from '/vendor/three.module.js';
import {createCameraNavigation} from '/camera.mjs';
import {loadCharacterPreview} from './actor.mjs';
import {createMotionControls} from './motion_controls.mjs';
const $=id=>document.getElementById(id),canvas=$('scene');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=THREE.LinearSRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(42,1,.01,1000),nav=createCameraNavigation(canvas,camera,{framePitch:.08,fitPadding:1.12});
const marker=new THREE.Mesh(new THREE.SphereGeometry(.025,12,8),new THREE.MeshBasicMaterial({color:0xffd58a,depthTest:false}));marker.renderOrder=12;marker.visible=false;scene.add(marker);
let catalog,actor=null,helper=null,selected=null,serial=0,controller,time=0,playing=true,pose='idle',last=performance.now(),lastInfo=0,lastStats=0;
let showSkeleton=true,showModel=true,wireframe=false,previewBox=null;
const raceNames=['人类','Mendel','精灵','兽人','Kartan'];
const label=e=>raceNames[e.race]+(e.race===4?'':e.gender===0?' · 男':' · 女');
const vector=a=>a.map(v=>Number(v).toFixed(6)).join('  ');
const fail=e=>{$('error').textContent=e.message;$('error').hidden=false;$('loading').hidden=true;$('status').textContent='加载未完成';};
const motionOption=new Option('当前动作 / 原记录','motion');motionOption.disabled=true;$('pose').append(motionOption);
const motions=createMotionControls({container:document.querySelector('.timeline'),readActor:()=>actor,onError:e=>{playing=false;fail(e);},onSelect:active=>{
 if(active){$('error').hidden=true;$('status').textContent='人物已就绪 · 原资源只读';}
 motionOption.disabled=!active;pose=active?'motion':'idle';$('pose').value=pose;time=0;playing=true;if(!active)actor?.resetIdle();sample();
 if(actor){
  previewBox=new THREE.Box3();
  if(active){for(const fraction of [0,.25,.5,.75,1]){active.sample(active.duration*fraction);previewBox.union(actor.previewBounds());}active.sample(time);}
  else previewBox.copy(actor.previewBounds());
  nav.frame(previewBox);
 }
}});
const duration=()=>pose==='motion'&&motions.active?motions.active.duration:actor?.data.clips[0].duration??1;
function resize(){const {width,height}=canvas.getBoundingClientRect();if(width&&height){renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();}}
new ResizeObserver(resize).observe(canvas);
function controls(ready){for(const id of ['export','play','step','scrub','pose'])$(id).disabled=!ready;$('focus').disabled=!ready||selected===null;}
function updateView(){
 if(!actor)return;
 for(let i=0;i<actor.meshes.length;i++){const mesh=actor.meshes[i];mesh.visible=showModel&&actor.defaultVisible[i]&&($('mesh-'+i)?.checked??true);for(const m of mesh.material)if(m)m.wireframe=wireframe;}
 if(helper)helper.visible=showSkeleton;marker.visible=showSkeleton&&selected!==null;
}
function inspect(){
 if(!actor||selected===null)return;const n=actor.nodes[selected],original=actor.data.rig.nodes[selected];
 marker.position.copy(n.getWorldPosition(new THREE.Vector3()));
 $('node-name').textContent=original.name;$('node-id').textContent=selected+' / '+original.parent;
 $('node-alias').textContent=(original.aliases??[]).join(', ')||'—';$('node-position').textContent=vector(n.position.toArray());$('node-world').textContent=vector(marker.position.toArray());
 $('node-quaternion').textContent=vector(n.quaternion.toArray());$('node-scale').textContent=vector(n.scale.toArray());
 $('node-refs').textContent=(original.attachments??[]).map(a=>a.kind+' : '+a.reference).join('\n')||'—';
}
function selectNode(index){selected=index;$('node-detail').hidden=false;$('selection-empty').hidden=true;$('focus').disabled=false;for(const b of $('tree').children)b.classList.toggle('selected',Number(b.dataset.index)===index);inspect();updateView();}
function tree(){
 $('tree').replaceChildren();if(!actor)return;const query=$('search').value.trim().toLowerCase(),used=new Set(actor.data.rig.skins.flatMap(s=>s.boneNodes));
 actor.data.rig.nodes.forEach((n,i)=>{
  if($('used-only').checked&&!used.has(i))return;if(query&&!`${i} ${n.name} ${(n.aliases??[]).join(' ')}`.toLowerCase().includes(query))return;
  let depth=0,p=n.parent;while(p>=0){depth++;p=actor.data.rig.nodes[p].parent;}
  const b=document.createElement('button');b.className='node';b.classList.toggle('selected',i===selected);b.dataset.index=i;b.setAttribute('role','treeitem');b.setAttribute('aria-level',depth+1);b.style.paddingLeft=(14+depth*10)+'px';b.title=(n.aliases??[]).join(', ');
  const id=document.createElement('small');id.textContent=String(i).padStart(3,'0');b.append(id,document.createTextNode(n.name));b.onclick=()=>selectNode(i);$('tree').append(b);
 });
}
function timeline(){const seconds=duration();$('scrub').max=String(seconds);$('scrub').value=String(time);$('time').textContent=time.toFixed(3)+' / '+seconds.toFixed(3)+' 秒';$('play').textContent=playing?'暂停':'播放';$('play').disabled=!actor||pose==='bind';$('step').disabled=!actor||pose==='bind';$('step').textContent=pose==='motion'?motions.active.stepLabel:'前进 1/30 秒';$('scrub').disabled=!actor||pose==='bind';if(pose==='motion')motions.refreshDescription();}
function sample(){if(!actor)return;if(pose==='bind')actor.bindPose();else if(pose==='motion')motions.active.sample(time);else actor.sample(time);inspect();timeline();}
async function loadBody(key){
 const entry=catalog.bodies.find(e=>e.key===key);if(!entry)return;const generation=++serial;controller?.abort();controller=new AbortController();
 motions.setActor(null);motionOption.disabled=true;actor?.dispose();actor=null;if(helper){scene.remove(helper);helper.dispose();helper=null;}selected=null;marker.visible=false;controls(false);$('tree').replaceChildren();$('meshes').replaceChildren();$('node-detail').hidden=true;$('selection-empty').hidden=false;
 $('loading').hidden=false;$('error').hidden=true;$('appearance').hidden=true;$('title').textContent=label(entry);$('status').textContent='载入骨架与原材质';
 for(const b of $('bodies').children)b.classList.toggle('active',b.dataset.key===key);
 try{
  const next=await loadCharacterPreview(entry,{signal:controller.signal});if(generation!==serial){next.dispose();return;}actor=next;scene.add(actor.root);
  helper=new THREE.SkeletonHelper(actor.root);helper.material.depthTest=false;helper.material.transparent=true;helper.material.opacity=.8;helper.renderOrder=10;scene.add(helper);
  time=0;playing=true;pose='idle';$('pose').value=pose;sample();
  previewBox=actor.previewBounds();nav.frame(previewBox);resize();
  await motions.setActor(actor);if(generation!==serial)return;
  $('summary').textContent=`${entry.nodes} 个骨架节点 · ${entry.skinBones} 个蒙皮使用节点 · ${motions.definition?.actions.length??entry.clips.length} 个原动作`+(motions.definition?.replays.length?' · '+motions.definition.replays.length+' 段原记录':'');
  $('node-count').textContent=String(entry.nodes);$('source').textContent=entry.source;$('display-id').textContent=String(entry.displayId);$('source-hash').textContent=entry.sourceSHA256;
  actor.meshes.forEach((m,i)=>{if(!actor.defaultVisible[i])return;const row=document.createElement('label');row.className='mesh';const input=document.createElement('input');input.type='checkbox';input.checked=true;input.id='mesh-'+i;input.onchange=updateView;row.append(input,document.createTextNode(m.name));$('meshes').append(row);});
  tree();updateView();controls(true);selectNode(0);$('loading').hidden=true;$('appearance').hidden=!entry.conditional;$('status').textContent='人物已就绪 · 原资源只读';
  history.replaceState(null,'','/characters/?body='+encodeURIComponent(key));
 }catch(e){if(generation===serial&&e.name!=='AbortError')fail(e);}
}
$('search').oninput=tree;$('used-only').onchange=tree;
$('home').onclick=()=>{if(actor)nav.frame(previewBox??actor.previewBounds());};
$('focus').onclick=()=>{if(actor&&selected!==null){const p=actor.nodes[selected].getWorldPosition(new THREE.Vector3()),box=new THREE.Box3().setFromCenterAndSize(p,new THREE.Vector3(.3,.3,.3));nav.focus(box);}};
for(const[id,get,set]of [['skeleton',()=>showSkeleton,v=>showSkeleton=v],['model',()=>showModel,v=>showModel=v],['wireframe',()=>wireframe,v=>wireframe=v]])$(id).onclick=()=>{const value=!get();set(value);$(id).classList.toggle('active',value);$(id).setAttribute('aria-pressed',String(value));updateView();};
$('play').onclick=()=>{if(time>=duration())time=0;playing=!playing;timeline();};$('step').onclick=()=>{playing=false;time=pose==='motion'?motions.active.nextTime(time):Math.min(duration(),time+1/30);sample();};
$('scrub').oninput=()=>{playing=false;time=Number($('scrub').value);sample();};
$('pose').onchange=()=>{pose=$('pose').value;playing=pose!=='bind';time=0;if(pose==='idle')actor.resetIdle();else actor.bindPose();sample();};
$('export').onclick=()=>{
 const record={format:'oc2-character-inspection-v1',source:actor.entry,pose,motion:motions.inspect(),time,selected,nodes:actor.data.rig.nodes.map((n,i)=>({...n,current:{position:actor.nodes[i].position.toArray(),quaternion:actor.nodes[i].quaternion.toArray(),scale:actor.nodes[i].scale.toArray()}})),scope:'本地查看记录；未修改原资源或角色存档'};
 const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='character-'+actor.entry.key.replace(':','-')+'-inspection.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
function frame(now){
 const dt=Math.min((now-last)/1000,.1);last=now;nav.tick(dt);
 if(actor&&pose!=='bind'&&playing){
  const seconds=duration();time+=dt;
  if(time>=seconds){if(pose==='idle'||motions.loop)time%=seconds;else{time=seconds;playing=false;}}
  try{if(pose==='motion')motions.active.sample(time);else actor.sample(time);}catch(e){playing=false;fail(e);}
 }
 if(actor&&now-lastInfo>120){inspect();timeline();lastInfo=now;}
 renderer.render(scene,camera);
 if(now-lastStats>500){$('stats').textContent=renderer.info.render.calls+' draw calls · '+renderer.info.memory.geometries+' geometries';lastStats=now;}
 requestAnimationFrame(frame);
}resize();requestAnimationFrame(frame);
try{
 const r=await fetch('/api/characters');if(!r.ok)throw Error('人物目录读取失败');catalog=await r.json();$('body-count').textContent=catalog.bodies.length;
 for(const entry of catalog.bodies){const b=document.createElement('button');b.textContent=label(entry);b.dataset.key=entry.key;b.onclick=()=>loadBody(entry.key);$('bodies').append(b);}
 const initial=new URLSearchParams(location.search).get('body');await loadBody(catalog.bodies.some(e=>e.key===initial)?initial:catalog.bodies[0].key);
}catch(e){fail(e);}
