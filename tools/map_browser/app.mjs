import * as THREE from '/vendor/three.module.js';
import {loadMapScene} from './scene.mjs';
import {createCameraNavigation} from './camera.mjs';
import {createDraftHistory} from './model.mjs';
const $=id=>document.getElementById(id),canvas=$('scene'),minimap=$('minimap'),renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=THREE.LinearSRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;
const camera=new THREE.PerspectiveCamera(52,1,.1,30000),raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2();
let scene=new THREE.Scene(),view=null,map=null,history=null,selected=null,selectionBox=null,generation=0,catalog=null,tab='objects',compare=false,isolate=false,wireframe=false,last=performance.now(),frames=0,statAt=last,lastSaved='';
const layers={terrain:true,scenery:true,water:true};
const draftsByMap=new Map();
const status=(text,error=false)=>{$('status').textContent=text;$('status-dot').style.background=error?'#d89280':'#6ec5b9';};
const request=async(url,options)=>{const r=await fetch(url,options),v=await r.json();if(!r.ok)throw Error(v.error??'请求失败');return v;};
const nav=createCameraNavigation(canvas,camera,{onPick:e=>{
 if(!view)return;const rect=canvas.getBoundingClientRect();pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);raycaster.setFromCamera(pointer,camera);
 for(const hit of raycaster.intersectObject(view.root,true)){let node=hit.object;while(node&&!node.userData.browserObjectKey)node=node.parent;if(node){select(node.userData.browserObjectKey);return;}}
}});
new ResizeObserver(()=>{const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;renderer.setSize(r.width,r.height,false);camera.aspect=r.width/r.height;camera.updateProjectionMatrix();}).observe(canvas.parentElement);
const sourceFor=key=>map?.objects.find(o=>o.key===key),currentFor=key=>history?.get(key)??sourceFor(key);
function updateDirty(){if(!history)return;const s=history.state();$('undo').disabled=!s.undo;$('redo').disabled=!s.redo;$('save').disabled=false;$('export').disabled=false;$('draft-count').textContent=s.count?`${s.count} 项草稿`:'未修改';}
function applyView(){
 if(!view||!map)return;
 for(const source of map.objects){const node=view.instances.get(source.key),row=compare?source:currentFor(source.key);node.position.set(row.position[0]-view.origin.x,row.position[1]-view.origin.y,row.position[2]-view.origin.z);node.quaternion.fromArray(row.quaternion);node.scale.fromArray(row.scale);node.visible=layers.scenery&&(row.visible!==false)&&(!isolate||source.key===selected);}
 view.root.traverse(node=>{if(node.userData.mapBrowserLayer==='terrain')node.visible=layers.terrain;if(node.userData.mapBrowserLayer==='water')node.visible=layers.water;if(node.userData.mapBrowserLayer==='scenery'&&!node.userData.browserObjectKey)node.visible=layers.scenery&&!isolate;
  if(node.isMesh)for(const m of Array.isArray(node.material)?node.material:[node.material])if(m.wireframe!==wireframe){m.wireframe=wireframe;m.needsUpdate=true;}
 });view.root.updateMatrixWorld(true);selectionBox?.update();updateDirty();
}
function makeFields(){
 const root=$('transform-fields');for(const [key,title,axes]of [['position','位置',['X','Y','Z']],['quaternion','旋转 · 四元数',['X','Y','Z','W']],['scale','缩放',['X','Y','Z']]]){
  const label=document.createElement('div');label.className='transform-label';label.textContent=title;root.append(label);
  const group=document.createElement('div');group.className='vector'+(key==='quaternion'?' quaternion':'');root.append(group);
  for(const [i,axis]of axes.entries()){const l=document.createElement('label'),n=document.createElement('input');l.append(document.createTextNode(axis));n.id=key+'-'+i;n.type='number';n.step=key==='position'?'.1':'.01';n.setAttribute('aria-label',title+' '+axis);l.append(n);group.append(l);}
 }
}makeFields();
function select(key,{focus=false}={}){
 const source=sourceFor(key);if(!source)return;selected=key;isolate=false;$('isolate').classList.remove('active');
 selectionBox?.removeFromParent();selectionBox?.geometry.dispose();selectionBox?.material.dispose();selectionBox=new THREE.BoxHelper(view.instances.get(key),0x87fff0);selectionBox.material.depthTest=false;selectionBox.renderOrder=10000;scene.add(selectionBox);
 $('selection-empty').hidden=true;$('selection').hidden=false;$('focus').disabled=false;$('isolate').disabled=false;
 $('object-name').textContent=source.model.split('/').pop();$('object-path').textContent=source.model;$('object-id').textContent=String(source.id);$('object-tile').textContent=source.tile.join(', ');$('object-url').textContent=source.modelURL;$('object-sha').textContent=source.sourceSHA256??'该索引未提供；导出来源保持';
 fillFields();applyView();renderObjects();if(focus)focusSelected();
}
function fillFields(){
 if(!selected)return;const row=currentFor(selected);for(const key of ['position','quaternion','scale'])row[key].forEach((n,i)=>{$(key+'-'+i).value=String(n);$(key+'-'+i).title=String(n);});$('object-visible').checked=row.visible!==false;$('object-note').value=row.note??'';
}
function focusSelected(){if(selected&&view){nav.focus(new THREE.Box3().setFromObject(view.instances.get(selected)));canvas.focus();}}
function renderObjects(){
 const q=$('search').value.trim().toLowerCase(),rows=map?.objects.filter(o=>(o.model+' '+o.id+' '+o.tile.join(',')).toLowerCase().includes(q))??[],list=$('object-list');list.replaceChildren();$('list-title').textContent='摆放记录';$('list-count').textContent=rows.length;
 for(const row of rows){const b=document.createElement('button');b.className='object-row'+(row.key===selected?' active':'');b.setAttribute('role','option');b.setAttribute('aria-selected',String(row.key===selected));b.dataset.objectKey=row.key;
  const title=document.createElement('strong'),sub=document.createElement('small');title.textContent='◇ '+row.model.split('/').pop();sub.textContent=`${row.id}  ·  区块 ${row.tile.join(', ')}${history?.get(row.key)?'  · 已修改':''}`;b.append(title,sub);b.onclick=()=>select(row.key);b.ondblclick=()=>select(row.key,{focus:true});list.append(b);
 }
 if(!rows.length){const p=document.createElement('p');p.className='empty-list';p.textContent='没有匹配的摆放记录';list.append(p);}
}
let searchToken=0;
async function renderAssets(){
 const token=++searchToken,rows=await request('/api/assets?'+new URLSearchParams({q:$('search').value,kind:$('asset-kind').value}));if(tab!=='assets'||token!==searchToken)return;
 $('list-title').textContent='已导出文件';$('list-count').textContent=rows.total;$('asset-summary').textContent=catalog.summary.scope+'；模型内嵌内容未单列，最多显示前 200 项。';const list=$('object-list');list.replaceChildren();
 for(const row of rows.assets){const b=document.createElement('button');b.className='object-row';const title=document.createElement('strong'),sub=document.createElement('small');title.textContent=row.name.split('/').pop();sub.textContent=row.name+' · '+Math.round(row.bytes/1024)+' KB';b.title=row.name;b.append(title,sub);b.onclick=()=>status(row.name+' · '+row.bytes.toLocaleString()+' 字节');list.append(b);}
}
function renderList(){if(tab==='objects')renderObjects();else renderAssets().catch(e=>status(e.message,true));}
function drawMinimap(){
 if(!map)return;const c=minimap.getContext('2d'),w=minimap.width,h=minimap.height,b=map.bounds,min=b.min,max=b.max,pad=10,scale=Math.min((w-2*pad)/(max[0]-min[0]),(h-2*pad)/(max[2]-min[2])),ox=(w-(max[0]-min[0])*scale)/2,oy=(h-(max[2]-min[2])*scale)/2;
 const project=(x,z)=>[ox+(x-min[0])*scale,oy+(z-min[2])*scale];c.fillStyle='#0d1721';c.fillRect(0,0,w,h);
 for(const t of map.tiles){const [x,y]=project(t[0]*64,t[1]*64);c.fillStyle='#244648';c.fillRect(x,y,64*scale-1,64*scale-1);c.strokeStyle='#426364';c.strokeRect(x,y,64*scale-1,64*scale-1);}
 for(const row of map.objects){const[x,y]=project(row.position[0],row.position[2]);c.fillStyle=row.key===selected?'#dcfcaa':'#6e9697';c.fillRect(x-1,y-1,row.key===selected?4:2,row.key===selected?4:2);}
 const[x,y]=project(nav.target.x+(view?.origin.x??0),nav.target.z+(view?.origin.z??0));c.strokeStyle='#b6fff2';c.beginPath();c.arc(x,y,4,0,Math.PI*2);c.stroke();
 minimap.onclick=e=>{const rect=minimap.getBoundingClientRect(),x=(e.clientX-rect.left)*w/rect.width,y=(e.clientY-rect.top)*h/rect.height;nav.target.x=min[0]+(x-ox)/scale-(view?.origin.x??0);nav.target.z=min[2]+(y-oy)/scale-(view?.origin.z??0);nav.update();};
}
async function loadMap(world){
 if(map&&history)draftsByMap.set(map.world,{manifestSHA256:map.manifestSHA256,history,lastSaved});
 const token=++generation;$('loading').hidden=false;$('viewport-error').hidden=true;$('map').disabled=true;$('save').disabled=true;$('export').disabled=true;status('正在读取 '+world+' 的原资源');
 let next;
 try{
  const data=await request('/api/map/'+world),nextScene=new THREE.Scene();next=await loadMapScene(data,{renderer,scene:nextScene,canvas,onProgress:text=>$('loading-text').textContent=text});if(token!==generation){next.dispose();return;}
  const cached=draftsByMap.get(world),saved=await request('/api/draft/'+world);if(token!==generation){next.dispose();return;}
  const nextHistory=cached?.manifestSHA256===data.manifestSHA256?cached.history:createDraftHistory(data);if(nextHistory!==cached?.history)nextHistory.load(saved);view?.dispose();selectionBox?.removeFromParent();selectionBox?.geometry.dispose();selectionBox?.material.dispose();selectionBox=null;
  view=next;scene=nextScene;map=data;history=nextHistory;selected=null;compare=false;isolate=false;$('compare').classList.remove('active');$('isolate').classList.remove('active');$('focus').disabled=true;$('isolate').disabled=true;$('selection').hidden=true;$('selection-empty').hidden=false;
  $('header-world').textContent=`${data.world} / map ${data.mapId}`;$('scene-title').textContent=data.world;$('scene-detail').textContent=`地图 ${data.mapId} · ${data.tiles.length} 块已导出地形 · ${data.objects.length} 个摆放`;$('map-summary').textContent=`${data.modelCount} 个模型引用 / ${data.objects.length} 个可编辑摆放`;
  $('coverage').textContent=`原世界：world/${data.world}.wld。当前仅展示已导出资源，不表示完整地图已恢复。未补齐项：${JSON.stringify(data.gaps)}。碰撞、原服动态状态与NPC资格不由本工具补造。`;
  $('water-state').textContent=data.renderer==='selection'?'已接原构造':'未包含完整水面';$('layer-water').disabled=data.renderer!=='selection';
  applyView();renderList();nav.frame(new THREE.Box3().setFromObject(view.root));$('loading').hidden=true;$('map').disabled=false;lastSaved=cached?.manifestSHA256===data.manifestSHA256?cached.lastSaved:JSON.stringify(history.export());status('地图已就绪 · 双击左侧对象定位，F 聚焦');
  const u=new URL(location.href);u.searchParams.set('world',world);window.history.replaceState(null,'',u);
 }catch(error){next?.dispose();if(token!==generation)return;$('loading').hidden=true;$('map').disabled=false;$('viewport-error').hidden=false;$('viewport-error').textContent=error.message;status(error.message,true);}
}
async function save(){if(!history)return;try{const v=history.export();await request('/api/draft/'+map.world,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(v)});lastSaved=JSON.stringify(v);status(`草稿已保存 · ${v.changes.length} 项修改 · 原文件未写入`);}catch(e){status(e.message,true);}}
$('save').onclick=save;$('export').onclick=()=>{if(!history)return;const b=new Blob([JSON.stringify(history.export(),null,2)+'\n'],{type:'application/json'}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=map.world+'-correction-draft.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
$('map').onchange=()=>loadMap($('map').value);$('search').oninput=renderList;$('asset-kind').onchange=renderList;
for(const [id,kind]of [['objects-tab','objects'],['assets-tab','assets']])$(id).onclick=()=>{tab=kind;searchToken++;$('objects-tab').classList.toggle('active',tab==='objects');$('assets-tab').classList.toggle('active',tab==='assets');$('assets-filter').hidden=tab!=='assets';$('search').placeholder=tab==='assets'?'搜索已导出文件路径':'搜索模型、编号或区块';renderList();};
$('apply-transform').onclick=()=>{if(!selected)return;try{const patch={};for(const [k,n]of [['position',3],['quaternion',4],['scale',3]])patch[k]=Array.from({length:n},(_,i)=>Number($(k+'-'+i).value));patch.visible=$('object-visible').checked;patch.note=$('object-note').value;history.edit(selected,patch);applyView();fillFields();renderList();status('已应用到预览 · 保存草稿后保留');}catch(e){status(e.message,true);}};
$('reset-object').onclick=()=>{history.reset(selected);applyView();fillFields();renderList();status('已恢复该对象原始值');};
function undo(){history?.undo();applyView();if(selected)fillFields();renderList();}function redo(){history?.redo();applyView();if(selected)fillFields();renderList();}
$('undo').onclick=undo;$('redo').onclick=redo;$('home').onclick=()=>view&&nav.frame(new THREE.Box3().setFromObject(view.root));$('top').onclick=()=>nav.top();$('focus').onclick=focusSelected;
for(const id of ['wireframe','compare','isolate'])$(id).onclick=()=>{if(id==='wireframe')wireframe=!wireframe;if(id==='compare')compare=!compare;if(id==='isolate')isolate=!isolate;$(id).classList.toggle('active',id==='wireframe'?wireframe:id==='compare'?compare:isolate);applyView();};
for(const name of Object.keys(layers))$('layer-'+name).onchange=()=>{layers[name]=$('layer-'+name).checked;applyView();};
window.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.code==='KeyS'){e.preventDefault();save();return;}if(['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName))return;if(e.code==='KeyF'){e.preventDefault();focusSelected();}if((e.metaKey||e.ctrlKey)&&e.code==='KeyZ'){e.preventDefault();e.shiftKey?redo():undo();}});
window.addEventListener('beforeunload',e=>{const dirty=history&&JSON.stringify(history.export())!==lastSaved||[...draftsByMap].some(([world,row])=>world!==map?.world&&JSON.stringify(row.history.export())!==row.lastSaved);if(dirty){e.preventDefault();e.returnValue='';}});
function draw(now){const dt=Math.min(.1,(now-last)/1000);last=now;nav.tick(dt);view?.update();selectionBox?.update();renderer.render(scene,camera);frames++;
 if(now-statAt>1000){$('render-stats').textContent=`${Math.round(frames*1000/(now-statAt))} FPS · ${renderer.info.render.calls} draw`;$('coordinates').textContent=`X ${(camera.position.x+(view?.origin.x??0)).toFixed(1)}  Y ${(camera.position.y+(view?.origin.y??0)).toFixed(1)}  Z ${(camera.position.z+(view?.origin.z??0)).toFixed(1)}`;frames=0;statAt=now;drawMinimap();}requestAnimationFrame(draw);
}requestAnimationFrame(draw);
try{catalog=await request('/api/catalog');$('map-count').textContent=catalog.maps.length+' 组';if(!catalog.summary.byKind.animation){const option=$('asset-kind').querySelector('[value="animation"]');option.disabled=true;option.textContent='动画（当前目录未单列）';}for(const map of catalog.maps){const o=document.createElement('option');o.value=map.world;o.textContent=`${map.world} · 地图 ${map.mapId}`;$('map').append(o);}const chosen=new URL(location.href).searchParams.get('world')??'dawnwatch';$('map').value=catalog.maps.some(m=>m.world===chosen)?chosen:'dawnwatch';await loadMap($('map').value);}catch(e){status(e.message,true);$('loading-text').textContent=e.message;}
