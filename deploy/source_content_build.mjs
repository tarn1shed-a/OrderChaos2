// Derived host-module pins and Docker allowlist; no original resource rewrite.
import {readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {resolve,dirname,posix} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

export function verifyDeliverySupport(root,data){
  const support=Object.hasOwn(data,'deliverySupport')?data.deliverySupport:{},required=data.content?.format==='oc2-source-world-content-v2';
  if(!support||typeof support!=='object'||Array.isArray(support)||required&&!Object.keys(support).length)throw Error('Delivery support declaration differs');
  const base=realpathSync(root);
  for(const [name,row]of Object.entries(support)){
    if(!/^(?:tools|deploy)\/[A-Za-z0-9_./-]+\.(?:py|mjs|js|json|txt)$/.test(name)||posix.normalize(name)!==name||name.split('/').some(p=>p.startsWith('.'))||name==='tools/source_world_python.json'||
      !row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).sort().join(',')!=='bytes,sha256'||!/^[0-9a-f]{64}$/.test(row.sha256)||!Number.isSafeInteger(row.bytes)||row.bytes<0)throw Error('Invalid delivery support member: '+name);
    const file=resolve(base,name);
    if(realpathSync(file)!==file)throw Error('Delivery support path differs: '+name);
    const bytes=readFileSync(file);
    if(bytes.length!==row.bytes||createHash('sha256').update(bytes).digest('hex')!==row.sha256)throw Error('Delivery support bytes differ: '+name);
  }
  return support;
}

export function synchronizeSourceContent(root,{write=false,docker=true}={}){
  const manifest=resolve(root,'tools/source_world_python.json'),source=readFileSync(manifest,'utf8'),data=JSON.parse(source);
  if(data.format!=='oc2-source-world-python-closure-v1'||!Array.isArray(data.content?.browserModules))throw Error('Canonical source content declaration required');
  const support=verifyDeliverySupport(root,data);
  for(const row of data.content.browserModules){
    if(!/^deploy\/[a-z0-9_-]+\.mjs$/.test(row.path)||row.url!=='/__delivery/'+posix.basename(row.path))throw Error('Explicit browser module identity required');
    const bytes=readFileSync(resolve(root,row.path));row.bytes=bytes.length;row.sha256=createHash('sha256').update(bytes).digest('hex');
  }
  const expected=JSON.stringify(data,null,2)+'\n',changed=[];
  if(source!==expected){changed.push('tools/source_world_python.json');if(write)writeFileSync(manifest,expected);}
  if(docker){
    const path=resolve(root,'.dockerignore'),text=readFileSync(path,'utf8'),start='# BEGIN REVIEWED SOURCE WORLD',end='# END REVIEWED SOURCE WORLD';
    if(text.split(start).length!==2||text.split(end).length!==2)throw Error('Reviewed Docker closure anchor differs');
    const block=text.split(start)[1].split(end)[0],generatedStart='# BEGIN DECLARED ROOT FILES',generatedEnd='# END DECLARED ROOT FILES';
    let previous=block;
    if(block.includes(generatedStart)||block.includes(generatedEnd)){
      if(block.split(generatedStart).length!==2||block.split(generatedEnd).length!==2)throw Error('Declared root closure anchor differs');
      previous=block.split(generatedStart)[0]+block.split(generatedEnd)[1];
    }
    const retained=previous.split('\n').filter(line=>line&&line!=='!deploy/'&&!line.startsWith('!tools/')&&!line.startsWith('!deploy/normal-display-assets/'));
    const assets=data.content.format==='oc2-source-world-content-v2'?data.content.normalDisplay.banks.map(r=>r.target):[];
    const paths=[...new Set(['tools/source_world_python.json',...Object.keys(data.files),...Object.keys(support),...assets])].sort(),parents=new Set(['tools/']);
    for(const path of paths){if(!/^(?:tools|deploy)\/[a-zA-Z0-9_./-]+$/.test(path)||path.split('/').includes('..'))throw Error('Unsafe declared runtime member');let parent=posix.dirname(path);while(parent!=='.'){parents.add(parent+'/');parent=posix.dirname(parent);}}
    const generated='\n'+[...retained,generatedStart,...[...parents].sort().map(p=>'!'+p),...paths.map(p=>'!'+p),generatedEnd].join('\n')+'\n';
    const ownedRules=new Set(paths.map(p=>'!'+p));
    if(block.includes(generatedStart))for(const line of block.split(generatedStart)[1].split(generatedEnd)[0].split('\n'))if(line.startsWith('!')&&!line.endsWith('/'))ownedRules.add(line);
    const prune=part=>part.split('\n').filter(line=>!ownedRules.has(line)).join('\n');
    const next=prune(text.split(start)[0])+start+generated+end+prune(text.split(end)[1]);
    if(text!==next){changed.push('.dockerignore');if(write)writeFileSync(path,next);}
  }
  if(changed.length&&!write)throw Error('Derived source content is stale: '+changed.join(', ')+'; run node deploy/source_content_build.mjs --write');
  return {modules:data.content.browserModules.length,nativeFiles:Object.keys(data.files).length,deliverySupportFiles:Object.keys(support).length,changed};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);if(args.some(a=>!['--write','--check','--modules-only'].includes(a)))throw Error('Unknown content build option');
  console.log(JSON.stringify(synchronizeSourceContent(resolve(dirname(fileURLToPath(import.meta.url)),'..'),{write:args.includes('--write'),docker:!args.includes('--modules-only')})));
}
