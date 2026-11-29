// Trusted worker result to public actor identity. This is display data only;
// it cannot manufacture native readiness, callbacks or gameplay approval.
const fields=['format','sha256','key','race','gender','sourceModelId'];
export function sourceNormalDisplay(value,{sourceIdentity,actorKey,profile,bindingId,sourceAnimation}){
 const s=value?.state;
 if(value?.format!=='oc2-source-normal-display-v1'||s?.format!=='oc2-normal-display-state-v1'||
    s.actorKey!==sourceIdentity||s.bodyKey!==profile?.key||s.bindingId!==bindingId||
    fields.some(k=>s.sourceMotion?.[k]!==profile[k])||fields.some(k=>sourceAnimation?.sourceMotion?.[k]!==profile[k])||
    s.observation?.cut!=='after-successful-normal-operation'||typeof value.lifetimeId!=='string'||!value.lifetimeId||
    !Number.isSafeInteger(value.operationSequence)||value.operationSequence<1||
    !Array.isArray(s.layers)||s.layers.length!==2||s.layers.some((l,i)=>l.channel!==i||l.sequence!==sourceAnimation.layers?.[i]?.sequence)||
    typeof actorKey!=='string'||!actorKey)throw Error('Same completed normal operation and selected source actor required');
 const projected=structuredClone(value);projected.state.actorKey=actorKey;return projected;
}
