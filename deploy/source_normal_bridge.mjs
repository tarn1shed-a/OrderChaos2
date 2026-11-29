// Observe the existing input bridge's actual synchronous RPC result. Original
// bridges, scopes, calculations and native readiness checks remain in charge.
import {sourceNormalDisplay} from './source_normal_transport.mjs';

export function createSourceNormalDisplayBridge(createBridge,ports,{registry,getContract}){
 if(typeof createBridge!=='function'||typeof ports?.rpc?.request!=='function'||typeof registry?.check!=='function'||typeof getContract!=='function')throw Error('Actual source bridge and normal directory required');
 let active=null;
 // The actual RPC is a frozen capability. A separate forwarding facade
 // preserves its receiver without overriding a non-configurable own method.
 const rpc=new Proxy(Object.create(null),{get(_facade,key){
  const target=ports.rpc;
  if(key==='request')return(operation,data)=>{
   const out=target.request(operation,data);
   if(active?.kind==='tick'&&out?.sourceNormalDisplay){
    if(active.result!==null)throw Error('One actual normal result per source bridge tick required');
    active.result=out;
   }
   return out;
  };
  const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
 }});
 const base=createBridge({...ports,rpc});
 if(['reset','tick','forget'].some(k=>typeof base?.[k]!=='function'))throw Error('Existing source bridge interfaces required');
 const invoke=(kind,p,id,args)=>{
  if(active)throw Error('Nested source bridge operation');
  const call={kind,p,id,result:null};active=call;
  try{
   const out=base[kind](p,id,...args);
   if(kind!=='tick')return out;
   const avatar=registry.check(p.sourceAvatar,p.profession),contract=getContract(avatar.key);
   if(!contract||!out?.sourceFields||out.sourceFields[contract.poseField]?.actorKey!==p.id)throw Error('Actual selected source result required');
   const normal=call.result?sourceNormalDisplay(call.result.sourceNormalDisplay,{sourceIdentity:id,actorKey:p.id,
    profile:contract.sourceMotion,bindingId:contract.policy.bindingId,sourceAnimation:call.result.sourceAnimation}):null;
   return {...out,sourceFields:{...out.sourceFields,sourceNormalDisplay:normal}};
  }finally{active=null;}
 };
 return Object.freeze({...base,reset:(p,id,...args)=>invoke('reset',p,id,args),tick:(p,id,...args)=>invoke('tick',p,id,args),
  forget:(p,id,...args)=>invoke('forget',p,id,args),
  ...(typeof base.press==='function'?{press:(p,id,...args)=>invoke('press',p,id,args)}:{})});
}
