"""Prepare a private action directory from existing original banks and rigs."""
import argparse
import collections
import gzip
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from action_source import BDAEAnimation, digest, read_pinned

MOVEMENT = ('walk_forward', 'run_normal_front', 'run_idle', 'swim_idle', 'swim_forward')
JUMP = ('jump_start', 'jump_start_01', 'jump_air', 'jump_air_drop', 'jump_land', 'jumplandrun')

def category_for(name):
    if name in MOVEMENT:
        return 'movement'
    if name.startswith('jump_') or name == 'jumplandrun':
        return 'jump'
    if name.startswith('skill_'):
        return 'skill'
    if name.startswith('combat_'):
        return 'combat'
    return None

def prepare(runtime, availability, declaration, source_root, normal_banks):
    from map_loading_evidence import Sources
    from skill_attachments import decode_ftable
    sources = Sources(source_root)
    table = {r['ID']: r for r in decode_ftable(sources.read('tables/creaturemodeldata.tbl'), 'ID')['rows']}
    available = json.loads(availability.read_text())['bodies']
    pins = {p['bodyKey']: p for p in json.loads(declaration.read_text())['content']['normalDisplay']['banks']}
    converted = runtime/'game-data/converted'
    delivery = json.loads((converted/'source-creation-stage/manifest-conditional-v1.json').read_text())
    bodies = []
    for key, preview in delivery['previews'].items():
        base = converted/preview['baseURL'].removeprefix('/assets/')
        manifest = json.loads((base/'manifest.json').read_text())
        raw_model = (base/manifest['model'].lstrip('/')).read_bytes()
        model = json.loads(raw_model)
        matches = [r for r in available if table[r['currentNormalMotion']['sourceModelId']]['ModelPath'] == model['source']]
        if len(matches) != 1:
            raise ValueError('One original model row must identify its own animation bank')
        row, = matches
        read_pinned(row['sourceAnimation'])
        bank_path = normal_banks/(row['bodyKey']+'.json.gz')
        packed = bank_path.read_bytes()
        if digest(packed) != pins[row['bodyKey']]['sha256']:
            raise ValueError('Previously verified normal binding bank differs')
        normal = json.loads(gzip.decompress(packed))
        used = {(p['sourceNode'], {1:'position',5:'quaternion',10:'scale'}[p['sourceType']]) for p in normal['propertyOrder']}
        aliases = collections.defaultdict(set)
        for i, node in enumerate(model['rig']['nodes']):
            for name in [node['name'], *node.get('aliases', [])]:
                aliases[name].add(i)
        reader = BDAEAnimation(row['sourceAnimation']['path'])
        bindings, unbound = [], []
        for ch in reader.channels():
            found = aliases[ch['node']]
            if len(found) > 1:
                raise ValueError('Ambiguous original node binding')
            if not found:
                if (ch['node'], ch['type']) in used:
                    raise ValueError('Original used property has no target in the preview rig')
                unbound.append([ch['node'], ch['type']])
            else:
                bindings.append({'sourceNode':ch['node'],'node':next(iter(found)),'type':ch['type']})
        ranges = reader.ranges()
        if len({r['sourceName'] for r in ranges}) != len(ranges):
            raise ValueError('Full original clip names are not unique')
        actions = []
        for i, clip in enumerate(ranges):
            n = clip['name']
            category = category_for(n)
            if category:
                actions.append({'id':i, **clip, 'category':category, 'duration':(clip['endMs']-clip['startMs'])/1000})
        bodies.append({'key':key,'bodyKey':row['bodyKey'],'sourceModelId':row['currentNormalMotion']['sourceModelId'],
                       'source':model['source'],'sourceSHA256':model['sourceSHA256'],'modelSHA256':digest(raw_model),
                       'animation':row['sourceAnimation'],'bindings':bindings,'unboundChannels':unbound,
                       'unboundProof':{'normalBankSHA256':pins[row['bodyKey']]['sha256'],'allAbsentFromOriginalBoundProperties':True},
                       'actions':actions,'missing':[n for n in (*MOVEMENT,*JUMP) if n not in {r['name'] for r in ranges}]})
    return {'format':'oc2-character-actions-index-v1','pythonExecutable':sys.executable,'originalModelTableSHA256':sources.proofs['tables/creaturemodeldata.tbl']['sha256'],
            'availabilitySHA256':digest(availability.read_bytes()),'bodies':bodies,
            'scope':'Single original clip inspection only; no gameplay states, jump trajectory, skill grants or effects'}

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--runtime', type=Path, required=True)
    cli.add_argument('--availability', type=Path, required=True)
    cli.add_argument('--declaration', type=Path, required=True)
    cli.add_argument('--source-root', type=Path, required=True)
    cli.add_argument('--normal-banks', type=Path, required=True)
    cli.add_argument('--output', type=Path, required=True)
    args = cli.parse_args()
    result = prepare(args.runtime, args.availability, args.declaration, args.source_root, args.normal_banks)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('x') as target:
        target.write(json.dumps(result, separators=(',', ':'), allow_nan=False)+'\n')
    print(json.dumps({'bodies':len(result['bodies']),'actions':sum(len(b['actions']) for b in result['bodies']),
                      'missing':{b['key']:b['missing'] for b in result['bodies'] if b['missing']},'sourceCopies':0}))

if __name__ == '__main__':
    main()
