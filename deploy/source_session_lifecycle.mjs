// Web connection leases only. Authentication remains the existing character
// store's responsibility; native world/program state never belongs to a lease.
import {randomBytes,timingSafeEqual} from 'node:crypto';

const bound=new WeakMap(),token=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const equal=(a,b)=>token(a)&&token(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const proof=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).sort().join(',')==='resumeSessionToken,sessionId'&&token(value.sessionId)&&token(value.resumeSessionToken);
export class SourceSessionError extends Error{
 constructor(message,code,{retryable=false,cause}={}){super(message,{cause});this.name='SourceSessionError';this.code=code;this.retryable=retryable;}
}
export class SourceSessionCleanupError extends SourceSessionError{
 constructor(cause){super('旧连接释放失败，请等待服务恢复','SESSION_CLEANUP_FAILED',{cause});this.name='SourceSessionCleanupError';}
}

// HTTP calls use the actual active socket and this private lease association.
// A string copied onto an unrelated socket is not an authenticated generation.
export function matchesSourceSession(ws,sessionId){
 const lease=bound.get(ws);return !!lease&&lease.current()&&equal(lease.sessionId,sessionId);
}

export function createSourceSessionLifecycle({readRecord,nonce=()=>randomBytes(32).toString('hex')}={}){
 if(typeof readRecord!=='function'||typeof nonce!=='function')throw Error('Current authenticated store and session nonce required');
 const sockets=new WeakMap(),owners=new Map();
 function live(row){return !row.released&&!!row.record&&row.ws.readyState===1&&
  readRecord(row.record.id)===row.record&&owners.get(row.record.id)===row;}
 function release(row){
  if(row.released)return false;
  // Retire before cleanup: a synchronous close or late callback cannot run the
  // real host cleanup twice or acquire the retiring generation's credentials.
  row.released=true;
  if(row.record&&owners.get(row.record.id)===row)owners.delete(row.record.id);
  row.cleanupResult=row.cleanup();
  if(row.cleanupResult?.then)throw Error('Session cleanup must complete synchronously');
  return true;
 }
 function attached(ws){const row=sockets.get(ws);if(!row)throw Error('Actual attached socket required');return row;}
 return Object.freeze({
  attach(ws,cleanup){
   if(!ws||typeof ws!=='object'||typeof ws.close!=='function'||typeof cleanup!=='function'||sockets.has(ws)||bound.has(ws))throw Error('One actual socket cleanup required');
   sockets.set(ws,{ws,cleanup,record:null,sessionId:null,resumeSessionToken:null,released:false});
  },
  claimAuthenticated(ws,record,resumeFromSession){
   const row=attached(ws);
   if(row.released||row.record||ws.readyState!==1||typeof record?.id!=='string'||!record.id||readRecord(record.id)!==record)throw new SourceSessionError('Current authenticated character required','SESSION_OWNER_CHANGED');
   if(resumeFromSession!==undefined&&!proof(resumeFromSession))throw new SourceSessionError('连接恢复凭据无效','SESSION_PROOF_INVALID');
   const old=owners.get(record.id);
   if(old){
    if(resumeFromSession===undefined)throw new SourceSessionError('这个角色已在另一个窗口在线，请先退出原窗口','SESSION_BUSY',{retryable:true});
    if(old.record!==record||!equal(old.sessionId,resumeFromSession.sessionId)||!equal(old.resumeSessionToken,resumeFromSession.resumeSessionToken))throw new SourceSessionError('连接恢复凭据无效','SESSION_PROOF_INVALID');
   }
   const sessionId=nonce(),resumeSessionToken=nonce();
   if(!token(sessionId)||!token(resumeSessionToken)||equal(sessionId,resumeSessionToken)||
    [...owners.values()].some(r=>equal(r.sessionId,sessionId)||equal(r.resumeSessionToken,resumeSessionToken)))throw Error('Fresh session credentials required');
   if(old){
    try{release(old);if(old.cleanupResult===false)throw Error('Host cleanup reported a runtime or storage failure');}
    catch(error){throw new SourceSessionCleanupError(error);}
    finally{old.ws.close(4001,'Session replaced');}
   }
   // The caller authenticated this exact record before asking for a handoff.
   // A failed cleanup never publishes a successor lease.
   if(readRecord(record.id)!==record||ws.readyState!==1)throw new SourceSessionError('角色连接已变更','SESSION_OWNER_CHANGED');
   Object.assign(row,{record,sessionId,resumeSessionToken});owners.set(record.id,row);
   bound.set(ws,Object.freeze({sessionId,current:()=>live(row)}));
  },
  credentials(ws){const row=attached(ws);if(!live(row))throw Error('Current session required');return Object.freeze({sessionId:row.sessionId,resumeSessionToken:row.resumeSessionToken});},
  isCurrent:ws=>{const row=sockets.get(ws);return !!row&&live(row);},
  hasOwner:characterId=>owners.has(characterId),
  isRetired:ws=>sockets.get(ws)?.released===true,
  close(ws){return release(attached(ws));},
  inspect:()=>({activeLeases:owners.size,newTimer:false,newClock:false,persistentState:false}),
 });
}
