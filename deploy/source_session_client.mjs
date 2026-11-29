// One host connection-attempt deadline. It never advances game/display time,
// authorizes an actor or replays an input. The caller owns the existing retry.
// A current server snapshot permits one movement update. Credits do not
// accumulate across stalled/batched snapshots; discrete jump edges still pass.
export function createSourceSessionInputFlow({readCurrent,transmit}={}){
 if(typeof readCurrent!=='function'||typeof transmit!=='function')throw Error('Actual current connection and transport required');
 let credit=null;
 return Object.freeze({
  observeState(socket,generation){
   const current=readCurrent();if(current?.socket!==socket||current.generation!==generation||socket?.readyState!==1)return false;
   credit={socket,generation};return true;
  },
  send(data){
   const current=readCurrent(),socket=current?.socket;
   if(socket?.readyState!==1)return false;
   if(data.type==='input'){
    if(!credit||credit.socket!==socket||credit.generation!==current.generation)return false;
    credit=null;
   }
   transmit(socket,data);return true;
  },
  clear(){credit=null;},
 });
}

export function createSourceSessionAttemptDeadline({readCurrent,timeoutMs=45000,setTimer=setTimeout,clearTimer=clearTimeout}={}){
 if(typeof readCurrent!=='function'||typeof setTimer!=='function'||typeof clearTimer!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>2147483647)throw Error('Explicit current connection and bounded attempt deadline required');
 let pending=null;
 const current=row=>{const value=readCurrent();return value?.socket===row.socket&&value.generation===row.generation;};
 function clear(){const old=pending;pending=null;if(old?.timer!==null&&old?.timer!==undefined)clearTimer(old.timer);return !!old;}
 return Object.freeze({
  begin({socket,generation,onTimeout}){
   if(!socket||typeof socket!=='object'||!Number.isSafeInteger(generation)||generation<0||typeof onTimeout!=='function')throw Error('Actual connection attempt required');
   const row={socket,generation,onTimeout,timer:null};
   if(!current(row))throw Error('Only the current connection can begin an attempt');
   clear();pending=row;
   row.timer=setTimer(()=>{
    if(pending!==row)return;
    pending=null;row.timer=null;
    if(current(row))row.onTimeout({socket:row.socket,generation:row.generation});
   },timeoutMs);
  },
  welcome(socket,generation){const row=pending;if(!row||row.socket!==socket||row.generation!==generation||!current(row))return false;clear();return true;},
  clear,
  inspect:()=>({pending:!!pending,generation:pending?.generation??null,timeoutMs}),
 });
}
