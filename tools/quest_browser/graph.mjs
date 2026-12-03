// Display original references only. No topological order implies quest approval.
export function taskGraph(edges,selected,{depth=3,maxNodes=55}={}){
 const id=v=>Number.isSafeInteger(v)&&v>0;
 if(!id(selected)||!Number.isSafeInteger(depth)||depth<0||!Number.isSafeInteger(maxNodes)||maxNodes<1||edges.some(e=>!id(e.from)||!id(e.to)||!['RequiredQuest','RequiredOneOfQuest'].includes(e.sourceField)))throw Error('任务引用的编号或字段不符');
 const nodes=new Map([[selected,0]]),queue=[[selected,0]],selectedEdges=[];let truncated=false;
 for(let at=0;at<queue.length;at++){
  const [id,d]=queue[at];if(d>=depth)continue;
  for(const e of edges){
   if(e.from!==id&&e.to!==id)continue;
   const next=e.from===id?e.to:e.from;
   if(nodes.has(next))continue;
   if(nodes.size>=maxNodes){truncated=true;continue;}
   nodes.set(next,nodes.get(id)+(e.from===id?1:-1));queue.push([next,d+1]);
  }
 }
 const groups=new Map();for(const [id,level]of nodes){if(!groups.has(level))groups.set(level,[]);groups.get(level).push(id);}
 const min=Math.min(...groups.keys()),positions=new Map();let height=190;
 for(const [level,ids]of groups){ids.sort((a,b)=>a-b);ids.forEach((id,i)=>positions.set(id,{id,level,x:35+(level-min)*250,y:45+i*90}));height=Math.max(height,ids.length*90+75);}
 for(const e of edges)if(nodes.has(e.from)&&nodes.has(e.to))selectedEdges.push(e);
 return {nodes:[...positions.values()],edges:selectedEdges,width:(Math.max(...groups.keys())-min+1)*250+20,height,truncated};
}
