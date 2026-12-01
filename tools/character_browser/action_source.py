"""Read original per-body clip ranges for the local inspection tool only.

No native process, player state, inferred skill approval, retargeting or resampling.
The existing BDAE reader owns the binary layout; the shared browser source math
owns interpolation. Keep the original keys bracketing the selected range.
"""
import argparse
import bisect
import hashlib
import json
import math
import struct
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
from bdae_animation import BDAEAnimation
from character_world_motion_probe import source_frame_milliseconds

def digest(data):
    return hashlib.sha256(data).hexdigest()

def read_pinned(pin):
    data = Path(pin['path']).read_bytes()
    if len(data) != pin['bytes'] or digest(data) != pin['sha256']:
        raise ValueError('Original action input differs from its verified pin')
    return data

def f32(value):
    return struct.unpack('<f', struct.pack('<f', value))[0]

def extract_clip(body, action_id, *, audit=False, reader=None):
    if reader is None:
        read_pinned(body['animation'])
        reader = BDAEAnimation(body['animation']['path'])
    actions = {a['id']: a for a in body['actions']}
    if action_id not in actions:
        raise ValueError('Action is not in the prepared body directory')
    action = actions[action_id]
    row = reader.ranges()[action_id]
    if any(action[k] != row[k] for k in ('name', 'sourceName', 'startMs', 'endMs', 'originMs')):
        raise ValueError('Original clip range changed')
    selected = [s for s in reader.segments() if s['startMs'] <= row['endMs'] and s['endMs'] >= row['startMs']]
    covered = row['startMs']
    for segment in selected:
        if segment['startMs'] > covered:
            raise ValueError('Source segments leave a gap')
        covered = max(covered, segment['endMs'])
    if covered < row['endMs']:
        raise ValueError('Source segments do not cover this clip')
    bindings = {(b['sourceNode'], b['type']): b for b in body['bindings']}
    tracks, discarded, original_keys, retained_keys = [], [], 0, 0
    for channel in reader.channels():
        key = channel['node'], channel['type']
        binding = bindings.get(key)
        if binding is None:
            if [*key] not in body['unboundChannels']:
                raise ValueError('Unregistered unbound source channel')
            discarded.append(list(key))
            continue
        merged, width = {}, channel['components']
        for segment in selected:
            nt, at = reader._source(segment, channel['timeIndex'])
            nv, av = reader._source(segment, channel['valueIndex'])
            if nt % 2 or nv % (width * 4) or nt // 2 != nv // (width * 4) or nt == 0:
                raise ValueError('Original key source lengths differ')
            frames = reader.unpack('H' * (nt // 2), at)
            values = reader.unpack('f' * (nv // 4), av)
            if any(a >= b for a, b in zip(frames, frames[1:])):
                raise ValueError('Original key order differs')
            for i, frame in enumerate(frames):
                value = list(values[i * width:(i + 1) * width])
                if not all(math.isfinite(v) for v in value):
                    raise ValueError('Non-finite original value')
                if frame in merged and merged[frame] != value:
                    raise ValueError('Overlapping source segments disagree')
                merged[frame] = value
        frames = sorted(merged)
        # These are precisely the source sampler's float32 lookup coordinates.
        first = max(0, bisect.bisect_right(frames, f32(row['startMs'] * f32(.030000001192092896))) - 1)
        last = min(len(frames), bisect.bisect_right(frames, f32(row['endMs'] * f32(.030000001192092896))) + 1)
        if source_frame_milliseconds(frames[0]) > row['startMs'] or source_frame_milliseconds(frames[-1]) < row['endMs']:
            raise ValueError('Original keys do not cover the full range')
        full = {'timeType': 3, 'components': width, 'frames': frames,
                'values': [v for f in frames for v in merged[f]],
                'msPerFrameBits': '0x42055555', 'framesPerMsBits': '0x3cf5c290'}
        chosen = frames[first:last]
        clock = {**full, 'frames': chosen, 'values': [v for f in chosen for v in merged[f]]}
        track = {**binding, 'nativeClock': clock}
        if audit:
            track['originalClock'] = full
        tracks.append(track)
        original_keys += len(frames)
        retained_keys += len(chosen)
    return {'format': 'oc2-character-source-clip-v1', 'key': body['key'],
            'modelSHA256': body['modelSHA256'], 'animationSHA256': body['animation']['sha256'],
            'action': action, 'tracks': tracks, 'unboundChannels': discarded,
            'keyRetention': {'originalKeys': original_keys, 'retainedKeys': retained_keys,
                             'resampled': False, 'quantized': False}}

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--index', type=Path, required=True)
    cli.add_argument('--body', required=True)
    cli.add_argument('--clip', type=int, required=True)
    cli.add_argument('--audit', action='store_true')
    args = cli.parse_args()
    index = json.loads(args.index.read_text())
    body = next(b for b in index['bodies'] if b['key'] == args.body)
    print(json.dumps(extract_clip(body, args.clip, audit=args.audit), separators=(',', ':'), allow_nan=False))

if __name__ == '__main__':
    main()
