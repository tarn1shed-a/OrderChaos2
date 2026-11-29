// Explicit-time property evaluation only. No clock advancement, queue selection,
// events, networking, actor admission, or inference from a clip name.
const F=Math.fround;
const typeNames=Object.freeze({1:'position',5:'quaternion',10:'scale'});
const fail=message=>{throw Error('Normal property sampling: '+message);};
const plain=v=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const keys=(v,names)=>plain(v)&&Object.keys(v).sort().join(',')===[...names].sort().join(',');
const finiteF32=v=>typeof v==='number'&&Number.isFinite(v)&&Object.is(F(v),v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function frozenCopy(v){
 if(Array.isArray(v))return Object.freeze(v.map(frozenCopy));
 if(plain(v))return Object.freeze(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,frozenCopy(x)])));
 if(v===null||['number','string','boolean'].includes(typeof v))return v;
 fail('plain source data required');
}

/**
 * The caller supplies independently verified source identity and the existing
 * shared original math module. This returns property DATA, never native-ready
 * or GL-ready authority. Copy/validation occurs once; sample reads no files.
 * Complete identical key windows are shared across clips, preserving every bit.
 */
export function createNormalPoseSampler({bank,expected,math,composition}={}){
 if(!keys(expected,['bodyKey','bindingId','motionSHA256','animationSHA256','maskSemanticSHA256'])||
    typeof expected.bodyKey!=='string'||!['bindingId','motionSHA256','animationSHA256','maskSemanticSHA256'].every(k=>digest(expected[k])))fail('explicit independently verified normal identity required');
 if(!plain(bank)||bank.format!=='oc2-normal-original-track-bank-v1'||bank.bodyKey!==expected.bodyKey||bank.bindingId!==expected.bindingId||
    bank.sourceMotion?.sha256!==expected.motionSHA256||bank.sourceMotion?.key!==expected.bodyKey||
    bank.provenance?.animationSHA256!==expected.animationSHA256||bank.provenance?.maskSemanticSHA256!==expected.maskSemanticSHA256)fail('own normal body, binding, motion and bank required');
 if(!math||!['sampleTrack','mixProperty','composeWorldLayers'].every(k=>typeof math[k]==='function'))fail('shared source property and layer math required');
 if(!keys(composition,['specialParents','specialBlendWeights'])||composition.specialParents?.join(',')!=='-1,0,1,2'||
    composition.specialBlendWeights?.length!==4||composition.specialBlendWeights.some((v,i)=>!Object.is(v,[0,F(.33),F(.67),1][i])))fail('original special parent and F32 weight evidence required');
 const order=bank.propertyOrder,weights=bank.propertyWeights,special=bank.specialIndices;
 if(!Array.isArray(order)||!order.length||!Array.isArray(weights)||weights.length!==order.length||weights.some(v=>![0,.5,1].includes(v))||
    !Array.isArray(special)||special.length!==8||new Set(special).size!==8||special.some((n,i)=>!Number.isInteger(n)||n<0||n>=order.length||order[n]?.sourceType!==(i%2?1:5)))fail('complete own property order and original mask required');
 const properties=new Set();
 for(const p of order){
  if(!plain(p)||typeof p.sourceNode!=='string'||!typeNames[p.sourceType])fail('known original property type required');
  const key=JSON.stringify([p.sourceNode,p.sourceType]);if(properties.has(key))fail('duplicate source property');properties.add(key);
 }
 if(!Array.isArray(bank.clocks)||!bank.clocks.length||!Array.isArray(bank.clips)||!bank.clips.length)fail('complete original clips and clocks required');
 const clocks=bank.clocks.map(c=>{
  if(!plain(c)||c.timeType!==3||![3,4].includes(c.components)||c.msPerFrameBits!=='0x42055555'||c.framesPerMsBits!=='0x3cf5c290'||
     !Array.isArray(c.frames)||!c.frames.length||!Array.isArray(c.values)||c.values.length!==c.frames.length*c.components||
     c.frames.some((v,i)=>!Number.isInteger(v)||v<0||v>65535||Object.is(v,-0)||i>0&&v<=c.frames[i-1])||c.values.some(v=>!finiteF32(v)))fail('complete exact original F32 key window required');
  return frozenCopy(c);
 });
 const completeKeyWindows=clocks.length,byName=new Map();
 for(const c of bank.clips){
  if(!keys(c,['name','rangeMs','clockIndices'])||typeof c.name!=='string'||!c.name||byName.has(c.name)||
     !Array.isArray(c.rangeMs)||c.rangeMs.length!==2||c.rangeMs.some(v=>!finiteF32(v))||c.rangeMs[1]<=c.rangeMs[0]||
     !Array.isArray(c.clockIndices)||c.clockIndices.length!==order.length)fail('unique original clip and absolute range required');
  const tracks=c.clockIndices.map((at,i)=>{
   if(!Number.isInteger(at)||!clocks[at]||clocks[at].components!==(order[i].sourceType===5?4:3))fail('own complete property/clock binding required');
   return Object.freeze({node:order[i].sourceNode,type:typeNames[order[i].sourceType],nativeClock:clocks[at]});
  });
  byName.set(c.name,Object.freeze({range:Object.freeze([...c.rangeMs]),tracks:Object.freeze(tracks)}));
 }
 const ownedOrder=frozenCopy(order),ownedWeights=frozenCopy(weights),ownedSpecial=frozenCopy(special),ownedComposition=frozenCopy(composition),identity=frozenCopy(expected);
 let alive=true;
 function slot(input){
  if(!keys(input,['clip','absoluteTimeMs'])||typeof input.clip!=='string'||!finiteF32(input.absoluteTimeMs))fail('explicit actual F32 absolute clock required; no elapsed-time inference');
  const c=byName.get(input.clip),time=input.absoluteTimeMs;
  if(!c||time<c.range[0]||time>c.range[1])fail('loaded own clip and bounded actual clock required; no auto-loop or alias');
  return c.tracks.map(t=>math.sampleTrack(t,time));
 }
 return Object.freeze({
  sample(input){
   if(!alive)fail('sampler disposed');
   if(!keys(input,['bodyKey','bindingId','motionSHA256','layers'])||input.bodyKey!==identity.bodyKey||input.bindingId!==identity.bindingId||
      input.motionSHA256!==identity.motionSHA256||!Array.isArray(input.layers)||input.layers.length!==2)fail('same normal source identity and two explicit layers required');
   const layers=input.layers.map(layer=>{
    if(!keys(layer,['current','previous','weights'])||!Array.isArray(layer.weights)||layer.weights.length!==2||
       layer.weights.some(v=>!finiteF32(v)||v<0||v>1)||F(layer.weights[0]+layer.weights[1])!==1)fail('actual original two-child weights required');
    const current=slot(layer.current);
    if(layer.previous===null){if(layer.weights[0]!==1||layer.weights[1]!==0)fail('null previous child cannot have weight');return current;}
    const previous=slot(layer.previous);
    return current.map((v,i)=>math.mixProperty(ownedOrder[i].sourceType,v,previous[i],layer.weights));
   });
   const values=math.composeWorldLayers({layers,propertyOrder:ownedOrder,propertyWeights:ownedWeights,specialIndices:ownedSpecial,...ownedComposition});
   return values.map((value,i)=>({node:ownedOrder[i].sourceNode,type:ownedOrder[i].sourceType,value}));
  },
  inspect(){return Object.freeze({bodyKey:identity.bodyKey,clips:byName.size,properties:ownedOrder.length,completeKeyWindows,alive,providesClock:false,providesActorAdmission:false});},
  dispose(){alive=false;byName.clear();},
 });
}
