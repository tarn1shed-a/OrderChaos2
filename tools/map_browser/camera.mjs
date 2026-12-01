import * as THREE from '/vendor/three.module.js';
export function createCameraNavigation(canvas,camera,{onPick=()=>{},framePitch=.65,fitPadding=null}={}){
 const target=new THREE.Vector3(),keys=new Set();let yaw=.65,pitch=.65,distance=150,pointer=null;
 const update=()=>{camera.position.copy(target).add(new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)).multiplyScalar(distance));camera.lookAt(target);camera.updateMatrixWorld();};
 canvas.addEventListener('contextmenu',e=>e.preventDefault());
 canvas.addEventListener('pointerdown',e=>{canvas.focus();canvas.setPointerCapture(e.pointerId);pointer={x:e.clientX,y:e.clientY,button:e.button,moved:0};});
 canvas.addEventListener('pointermove',e=>{if(!pointer)return;const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;pointer.moved+=Math.abs(dx)+Math.abs(dy);pointer.x=e.clientX;pointer.y=e.clientY;
  if(pointer.button===2){yaw-=dx*.005;pitch=Math.max(-1.5,Math.min(1.56,pitch+dy*.005));}
  else if(pointer.button===1){const k=distance*.0015;target.x-=dx*Math.cos(yaw)*k;target.z+=dx*Math.sin(yaw)*k;target.y+=dy*k;}update();});
 canvas.addEventListener('pointerup',e=>{if(pointer?.button===0&&pointer.moved<6)onPick(e);pointer=null;});
 canvas.addEventListener('pointercancel',()=>pointer=null);
 canvas.addEventListener('wheel',e=>{e.preventDefault();distance=Math.max(.2,Math.min(20000,distance*Math.exp(Math.max(-600,Math.min(600,e.deltaY))*.001)));update();},{passive:false});
 canvas.addEventListener('keydown',e=>{if(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ShiftLeft','ShiftRight'].includes(e.code)){e.preventDefault();keys.add(e.code);}});
 canvas.addEventListener('keyup',e=>keys.delete(e.code));canvas.addEventListener('blur',()=>keys.clear());
 return {target,update,
  tick(dt){if(!keys.size)return;const s=Math.max(2,distance*.45)*dt*(keys.has('ShiftLeft')||keys.has('ShiftRight')?3:1),x=Number(keys.has('KeyD'))-Number(keys.has('KeyA')),z=Number(keys.has('KeyS'))-Number(keys.has('KeyW'));
   target.x+=(x*Math.cos(yaw)+z*Math.sin(yaw))*s;target.z+=(-x*Math.sin(yaw)+z*Math.cos(yaw))*s;target.y+=(Number(keys.has('KeyE'))-Number(keys.has('KeyQ')))*s;update();},
  frame(box){const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());target.copy(center);
   if(fitPadding!==null){const halfAngle=Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*Math.min(1,camera.aspect));distance=Math.max(.2,size.length()*.5/Math.sin(halfAngle)*fitPadding);}
   else distance=Math.max(4,Math.max(size.x,size.y,size.z)*1.15);pitch=framePitch;update();},
  focus(box){const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());target.copy(center);distance=Math.max(3,Math.max(size.x,size.y,size.z)*1.8);update();},
  top(){pitch=1.56;yaw=0;update();},
 };
}
