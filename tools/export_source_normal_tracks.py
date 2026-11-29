"""Offline projection of original normal clips through the existing BDAE reader.

No meshes, textures, new clocks, native execution, or playable-actor admission.
Identical complete original key windows are interned; no keys are resampled.
"""
import argparse
import gc
import gzip
import hashlib
import json
import math
import sys
from pathlib import Path


def sha(path):
    with path.open('rb') as stream:
        h = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def read_pin(row):
    path = Path(row['path'])
    if sha(path) != row['sha256']:
        raise ValueError('Original input SHA differs: ' + str(path))
    return path


def project_body(row, mask_row, identity, reader_type, parse_clock):
    animation = read_pin(row['sourceAnimation'])
    binding = json.loads(read_pin(identity['currentNormalBindingJSONPin']).read_text())
    mask = json.loads(read_pin(mask_row['maskFilePin']).read_text())
    order = binding['propertyOrder']
    wanted = [(p['sourceNode'], p['sourceType']) for p in order]
    if (binding['sourceMaskSHA256'] != mask_row['sourceMaskSHA256Semantic'] or
            mask['sha256'] != mask_row['sourceMaskSHA256Semantic'] or
            row['currentNormalMotion'] != identity['currentNormalMotion'] or
            not identity['propertyOrderExactlySameAsPreviouslyAuditedBase']):
        raise ValueError('Own normal binding, mask and motion differ')
    reader = reader_type(animation)
    names = [r['name'] for r in row['sourceRecordChecks']]
    decoded = parse_clock(reader, names)
    ranges = {r['name']: r for r in reader.ranges() if r['name'] in names}
    if len(ranges) != len(names) or len(set(names)) != len(names):
        raise ValueError('Unique original normal ranges required')
    clocks, intern, clips = [], {}, []
    scalar_count = original_count = 0
    types = {'position': 1, 'quaternion': 5, 'scale': 10}
    for clip in decoded['clips']:
        own = ranges[clip['name']]
        if clip['sourceRangeMs'] != [own['startMs'], own['endMs']]:
            raise ValueError('Original range changed')
        tracks = {(t['node'], types[t['type']]): t for t in clip['tracks']}
        if len(tracks) != len(wanted) or set(tracks) != set(wanted):
            raise ValueError('Complete own normal property set required')
        references = []
        for key in wanted:
            clock = tracks[key]['nativeClock']
            width = 4 if key[1] == 5 else 3
            frames, values = clock['frames'], clock['values']
            if (clock['timeType'] != 3 or clock['components'] != width or
                    clock['msPerFrameBits'] != '0x42055555' or
                    clock['framesPerMsBits'] != '0x3cf5c290' or not frames or
                    any(type(v) is not int or not 0 <= v <= 65535 for v in frames) or
                    any(a >= b for a, b in zip(frames, frames[1:])) or
                    len(values) != width * len(frames) or
                    any(not math.isfinite(v) for v in values)):
                raise ValueError('Original complete timeType3 key window required')
            # Full exact JSON, rather than a hash alone, is the interning key.
            canonical = json.dumps(clock, sort_keys=True, separators=(',', ':'), allow_nan=False)
            index = intern.get(canonical)
            if index is None:
                index = len(clocks)
                intern[canonical] = index
                clocks.append(clock)
                scalar_count += len(frames) + len(values)
            references.append(index)
            original_count += len(frames) + len(values)
        clips.append({'name': clip['name'], 'rangeMs': clip['sourceRangeMs'], 'clockIndices': references})
    return {
        'format': 'oc2-normal-original-track-bank-v1', 'bodyKey': row['bodyKey'],
        'bindingId': identity['currentNormalBindingId'], 'sourceMotion': row['currentNormalMotion'],
        'provenance': {'animationSHA256': row['sourceAnimation']['sha256'],
                       'bindingFileSHA256': identity['currentNormalBindingJSONPin']['sha256'],
                       'maskFileSHA256': mask_row['maskFilePin']['sha256'],
                       'maskSemanticSHA256': mask_row['sourceMaskSHA256Semantic']},
        'propertyOrder': order, 'propertyWeights': mask['compatible']['sourcePropertyWeights'],
        'specialIndices': mask['compatible']['cachedSpecialIndices'],
        'clips': clips, 'clocks': clocks,
        'retention': {'originalScalars': original_count, 'retainedScalars': scalar_count,
                      'policy': 'identical complete key windows only; no union, pruning or quantization'},
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--evidence', type=Path, required=True)
    cli.add_argument('--source-tools', type=Path, required=True)
    cli.add_argument('--output', type=Path, required=True)
    args = cli.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    if any(args.output.iterdir()):
        raise ValueError('Fresh private output directory required')
    sys.path.insert(0, str(args.source_tools.resolve()))
    from bdae_animation import BDAEAnimation
    from character_world_motion_probe import parse_source_clock
    if any(n == 'unicorn' or n.startswith('unicorn.') for n in sys.modules):
        raise ValueError('Pure source reader must not import emulator')
    availability = json.loads((args.evidence/'original-source-availability.json').read_text())
    masks = {r['bodyKey']: r for r in json.loads((args.evidence/'static-mask-current-normal-v2.json').read_text())['bodies']}
    identities = {r['bodyKey']: r for r in json.loads((args.evidence/'current-normal-binding-checks.json').read_text())['checks']}
    summary = []
    for row in availability['bodies']:
        bank = project_body(row, masks[row['bodyKey']], identities[row['bodyKey']], BDAEAnimation, parse_source_clock)
        raw = json.dumps(bank, separators=(',', ':'), allow_nan=False).encode()
        packed = gzip.compress(raw, mtime=0)
        path = args.output/(row['bodyKey']+'.json.gz')
        path.write_bytes(packed)
        item = {'bodyKey': row['bodyKey'], 'file': path.name, 'sha256': hashlib.sha256(packed).hexdigest(),
                'uncompressedSHA256': hashlib.sha256(raw).hexdigest(), 'bytes': len(packed),
                'uncompressedBytes': len(raw), 'clips': len(bank['clips']),
                'properties': len(bank['propertyOrder']), 'uniqueCompleteClocks': len(bank['clocks']),
                'retention': bank['retention']}
        summary.append(item)
        print(json.dumps(item), flush=True)
        del bank, raw, packed
        gc.collect()
    if any(n == 'unicorn' or n.startswith('unicorn.') for n in sys.modules):
        raise ValueError('Projection unexpectedly imported native runtime')
    (args.output/'index.json').write_text(json.dumps({'format': 'oc2-normal-original-banks-index-v1',
        'bodies': summary, 'nativeExecuted': False, 'sourceReader': str(args.source_tools.resolve()),
        'sourceReaderSHA256': sha(args.source_tools/'bdae_animation.py'),
        'clockReaderSHA256': sha(args.source_tools/'character_world_motion_probe.py'),
        'notActorOrClockAdmission': True}, indent=2)+'\n')


if __name__ == '__main__':
    main()
