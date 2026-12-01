"""Project bounded original-CPU pose records for local, read-only inspection.

No transition, clock, interpolation, trajectory or gameplay authority is created.
The tool replays the exact captured local float32 properties at their timestamps.
"""
import argparse
import base64
import hashlib
import json
import math
import struct
from pathlib import Path

TYPES = {1: ('position', 3), 5: ('quaternion', 4), 10: ('scale', 3)}

def sha(data):
    return hashlib.sha256(data).hexdigest()

def prepare(capture_path, binding_path, config_path, index_path, output):
    raw = capture_path.read_bytes()
    capture = json.loads(raw)
    binding = json.loads(binding_path.read_bytes())
    index = json.loads(index_path.read_text())
    config_raw = config_path.read_bytes()
    config = json.loads(config_raw)
    if capture['nativeSHA256'] != binding['nativeSHA256']:
        raise ValueError('Original pose producer and binding differ')
    body, = [b for b in index['bodies'] if b['sourceModelId'] == binding['sourceMotion']['sourceModelId']]
    inputs = config['sourceFemaleComposition']
    if config['nativeSHA256'] != capture['nativeSHA256'] or inputs['binding']['sha256'] != sha(binding_path.read_bytes()) or inputs['bodyData']['sha256'] != binding['sourceBodyDataSHA256']:
        raise ValueError('Actual source configuration and binding differ')
    for pin in inputs.values():
        if sha(Path(pin['path']).read_bytes()) != pin['sha256']:
            raise ValueError('Original capture input changed')
    if inputs['body']['sha256'] != body['sourceSHA256'] or inputs['animation']['sha256'] != body['animation']['sha256']:
        raise ValueError('Capture and preview use different original body or animation bytes')
    targets = {(b['sourceNode'], b['type']): b for b in body['bindings']}
    properties = []
    for source in binding['propertyOrder']:
        kind, width = TYPES[source['sourceType']]
        target = targets[(source['sourceNode'], kind)]
        properties.append({**target, 'components': width})
    if sum(p['components'] for p in properties)*4 != binding['valueBytes']:
        raise ValueError('Original complete property span differs')
    output.mkdir(parents=True, exist_ok=False)
    receipts = []
    for case in capture['cases']:
        if case['start']['sourceModelId'] != body['sourceModelId']:
            raise ValueError('Capture actor belongs to another body')
        frames = []
        for frame in case['frames']:
            result = frame['result']
            packet = result['sourceFemalePose']
            evidence = result['qaOriginalPoseEvidence']
            if packet['bindingId'] != binding['bindingId'] or packet['valueBytes'] != binding['valueBytes']:
                raise ValueError('Captured original pose binding differs')
            values = []
            for prop, target in zip(evidence['properties'], properties, strict=True):
                if prop['node'] != target['sourceNode'] or TYPES[prop['type']][0] != target['type'] or len(prop['value']) != target['components']:
                    raise ValueError('Captured native property order differs')
                values.extend(prop['value'])
            if not all(math.isfinite(v) for v in values):
                raise ValueError('Nonfinite captured property')
            packed = struct.pack('<'+'f'*len(values), *values)
            if packed != base64.b64decode(packet['values'], validate=True) or packed != base64.b64decode(evidence['nativeFloat32LE']['values'], validate=True):
                raise ValueError('Original native property bytes disagree')
            frames.append({'timeMs':frame['timeMs'],'values':packet['values'],
                           'layers':result['sourceAnimation']['layers'],
                           'grounded':result['grounded'],'posture':result['lastPosture'],
                           'states':frame['states']['actualStates'],
                           'requests':frame['requests'],'requestCalls':frame['requestCalls']})
        times = [f['timeMs'] for f in frames]
        if not times or any(a >= b for a,b in zip(times,times[1:])):
            raise ValueError('Explicit ordered capture times required')
        descriptor = {'key':body['key'],'id':case['name'],'label':case.get('label',case['name']),
                      'modelSHA256':body['modelSHA256'],'animationSHA256':body['animation']['sha256'],
                      'nativeSHA256':capture['nativeSHA256'],'captureSHA256':sha(raw),
                      'configurationSHA256':sha(config_raw),
                      'startMs':times[0],'endMs':times[-1],'duration':(times[-1]-times[0])/1000,
                      'frames':len(frames),'frameIntervalsMs':sorted({b-a for a,b in zip(times,times[1:])})}
        payload = {'format':'oc2-character-native-pose-replay-v1','descriptor':descriptor,
                   'propertyOrder':properties,'valueEncoding':'float32-le-base64','valueBytes':binding['valueBytes'],
                   'frames':frames,'scope':'Captured original pose/state only; no interpolation or gameplay authority'}
        data = (json.dumps(payload,separators=(',',':'),allow_nan=False)+'\n').encode()
        path = output/(case['name']+'.json')
        path.write_bytes(data)
        receipts.append({**descriptor,'path':str(path.resolve()),'sha256':sha(data),'bytes':len(data)})
    current = index.get('replays', [])
    if {(p['key'],p['id']) for p in current} & {(p['key'],p['id']) for p in receipts}:
        raise ValueError('A replay with this identity already exists')
    index['replays'] = current+receipts
    temp = index_path.with_suffix('.tmp')
    temp.write_text(json.dumps(index,separators=(',',':'),allow_nan=False)+'\n')
    temp.replace(index_path)
    return receipts

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--capture', type=Path, required=True)
    cli.add_argument('--binding', type=Path, required=True)
    cli.add_argument('--source-config', type=Path, required=True)
    cli.add_argument('--index', type=Path, required=True)
    cli.add_argument('--output', type=Path, required=True)
    args = cli.parse_args()
    receipts = prepare(args.capture,args.binding,args.source_config,args.index,args.output)
    print(json.dumps({'replays':len(receipts),'frames':sum(r['frames'] for r in receipts),'interpolated':False,'playerStoreAccess':False}))

if __name__ == '__main__':
    main()
