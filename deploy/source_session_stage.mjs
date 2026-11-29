// Apply after the reviewed entry/player/ordinary/source/fixed-step stages.
// This moves the existing close body into one callable cleanup; it never emits
// a synthetic socket event or rewrites original calculations/save formats.
export function stageSourceSessionServer(source){
 if(typeof source!=='string'||source.includes('createSourceSessionLifecycle'))throw Error('Session server was already staged or is invalid');
 const replace=(from,to)=>{if(source.split(from).length!==2)throw Error('Session server anchor differs: '+from.slice(0,80));source=source.replace(from,to);};
 replace('  const activeCharacters = new Map();','  const activeCharacters = new Map();\n  const sessionLeases=createSourceSessionLifecycle({readRecord:id=>store.records.get(id)});\n  const claimSourceSession=(ws,record,from)=>{try{sessionLeases.claimAuthenticated(ws,record,from);}catch(error){if(error instanceof SourceSessionCleanupError)storageFailure(error.cause);throw error;}};');
 const rejection="  const reject = (ws, message) => { send(ws, { type: 'error', message }); ws.close(1008, message); };";
 replace(rejection,rejection+"\n  const rejectSession=(ws,error)=>{if(!(error instanceof SourceSessionError))return reject(ws,error.message);send(ws,{type:'error',message:error.message,code:error.code,retryable:error.retryable});ws.close(1008,error.message);};");
 const roomLines=source.match(/^        const roomKey = [^\n]+;\n/gm);
 if(roomLines?.length!==1)throw Error('One reviewed room selection required');
 replace(roomLines[0],roomLines[0]+`        let resumedIdentity=null;
        if(msg.resumeFromSession!==undefined||sessionLeases.hasOwner(msg.characterId)){
          if(typeof msg.characterId!=='string'||!/^[0-9a-f-]{36}$/.test(msg.characterId)||typeof msg.resumeToken!=='string'||!/^[a-f0-9]{64}$/.test(msg.resumeToken)||!store.records.has(msg.characterId))return reject(ws,'连接恢复需要既有角色凭据');
          try{resumedIdentity=store.resolveCharacter(name,msg.characterId,msg.resumeToken,msg.profession);claimSourceSession(ws,resumedIdentity.record,msg.resumeFromSession);}catch(error){return rejectSession(ws,error);}
        }
`);
 replace('try { identity = store.resolveCharacter(name, msg.characterId, msg.resumeToken, msg.profession); }','try { identity = resumedIdentity||store.resolveCharacter(name, msg.characterId, msg.resumeToken, msg.profession); }');
 const before="        if (activeCharacters.has(identity.record.id)) return reject(ws, '这个角色已在另一个窗口在线，请先退出原窗口');";
 replace(before,"        if(!resumedIdentity)try{claimSourceSession(ws,identity.record);}catch(error){return rejectSession(ws,error);}\n"+before);
 replace("      if (binary) return reject(ws, '仅支持 JSON 消息');","      if(sessionLeases.isRetired(ws)||ws.player&&!sessionLeases.isCurrent(ws))return;\n      if (binary) return reject(ws, '仅支持 JSON 消息');");
 replace("send(ws, { type: 'welcome',","send(ws, { type: 'welcome', ...sessionLeases.credentials(ws),");
 const start="    ws.on('close', () => {\n",end='\n    });\n  });\n  let tick = 0;';
 if(source.split(start).length!==2||source.split(end).length!==2)throw Error('Single reviewed socket close body required');
 const first=source.indexOf(start),last=source.indexOf(end,first);
 if(last<0)throw Error('Reviewed socket close boundary differs');
 const body=source.slice(first+start.length,last);
 // Guard the room entry as well as the active map. This preserves the current
 // close behavior while refusing deletion of another generation's entry.
 const room='      if (room) {';
 if(body.split(room).length!==2)throw Error('Reviewed close room owner anchor differs');
 const cleanup=body.replace(room,'      if (room&&room.get(ws.player?.id)===ws) {')+"\n      return !storageError&&(typeof runtimeError==='undefined'||!runtimeError);";
 source=source.slice(0,first)+'    const releaseSessionOwner=()=>{\n'+cleanup+'\n    };\n    sessionLeases.attach(ws,releaseSessionOwner);\n    ws.on(\'close\',()=>sessionLeases.close(ws));'+source.slice(last+'\n    });'.length);
 return 'import {createSourceSessionLifecycle,SourceSessionError,SourceSessionCleanupError} from '+JSON.stringify(new URL('./source_session_lifecycle.mjs',import.meta.url).href)+';\n'+source;
}
