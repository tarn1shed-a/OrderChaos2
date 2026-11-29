"""Read an existing normal queue after its successful tick; never advance it.

This is an observation port, not a display clock or an admission capability.
The caller must publish CompletedNormalTick only after the original normal
operation and any enclosing carrier pull have succeeded, and retire it before
another op. A domain without a carrier does not acquire an invented pull step.
No worker is installed or patched by this module. Importing it imports no Uc.
"""
from collections.abc import Mapping
from dataclasses import dataclass
import copy
import math
import re
import struct
import threading

MOTION_FIELDS = ('format', 'sha256', 'key', 'race', 'gender', 'sourceModelId')
FORMAT = 'oc2-normal-display-state-v1'


@dataclass(frozen=True, eq=False)
class CompletedNormalTick:
    """Private same-reference receipt from the successful whole-tick callback.

    Constructing this host object does not prove native success. The trusted
    read_completed_tick port must independently return THIS object as current.
    It must not return receipts for failed operations, reset, forget or rejoin.
    None of the opaque objects or native references is serialized in the DTO.
    """
    __slots__ = ('engine', 'identity', 'actor', 'queue', 'source_animation',
                 'token', 'owner', 'epoch', 'milliseconds', 'timeval')
    engine: object
    identity: str
    actor: object
    queue: object
    source_animation: object
    token: object
    owner: object
    epoch: int
    milliseconds: int
    timeval: tuple


def _opaque(value):
    return not isinstance(value, (type(None), str, int, float, bool, bytes,
                                  bytearray, list, dict, tuple, set))


def _uint(value, label, maximum=0xffffffff):
    if type(value) is not int or not 0 <= value <= maximum:
        raise ValueError(label + ' must be an actual unsigned integer')
    return value


def _pointer(value):
    if type(value) is not int or not 0 < value <= 0xffffffffffffffff:
        raise ValueError('Actual non-null native object required')
    return value


def _f32_bytes(value):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError('Finite explicit clock value required')
    try:
        raw = struct.pack('<f', value)
    except (OverflowError, struct.error) as error:
        raise ValueError('Finite float32 required') from error
    if not math.isfinite(struct.unpack('<f', raw)[0]):
        raise ValueError('Finite float32 required')
    return raw


def _float(raw, offset):
    value = struct.unpack_from('<f', raw, offset)[0]
    if not math.isfinite(value):
        raise ValueError('Non-finite native clock/weight')
    return value, format(struct.unpack_from('<I', raw, offset)[0], '08x')


class NormalDisplayStateReader:
    def __init__(self, engine, *, read_owner, read_completed_tick):
        if not callable(read_owner) or not callable(read_completed_tick):
            raise ValueError('Trusted actual owner and completed-operation ports required')
        profile = engine.profile
        vm, transport = engine.human_pose
        motion = {key: profile[key] for key in MOTION_FIELDS}
        if (dict(vm.bound_motion) != motion
                or not re.fullmatch('[0-9a-f]{64}', motion['sha256'])
                or not re.fullmatch('[0-9a-f]{64}', transport.binding_id)
                or not isinstance(profile['ranges'], Mapping)):
            raise ValueError('Same actual prepared normal motion/binding required')
        ranges = {}
        for name, row in profile['ranges'].items():
            if not isinstance(name, str) or not name:
                raise ValueError('Own named normal range required')
            start, end = _f32_bytes(row['startMs']), _f32_bytes(row['endMs'])
            if struct.unpack('<f', end)[0] < struct.unpack('<f', start)[0]:
                raise ValueError('Original range end precedes start')
            ranges[name] = (start, end)
        self._engine, self._profile, self._vm, self._transport = engine, profile, vm, transport
        self._motion, self._ranges, self._binding = motion, ranges, transport.binding_id
        self._owner, self._completed = read_owner, read_completed_tick
        self._thread = threading.get_ident()

    def close(self):
        """Release this reader only; never dispose an engine/clock/native mapping."""
        self._engine = None
        self._profile = self._vm = self._transport = None
        self._owner = self._completed = None
        self._motion, self._ranges = {}, {}

    def _scope(self, identity):
        row = self._owner(identity)
        if (not isinstance(row, dict) or set(row) != {'owner', 'epoch', 'active'}
                or row['active'] is not True or not _opaque(row['owner'])):
            raise ValueError('Actual live normal actor owner required')
        _uint(row['epoch'], 'Owner epoch', 0xffffffffffffffff)
        return row['owner'], row['epoch']

    def _context(self, identity, packet, receipt):
        e = self._engine
        if e is None or threading.get_ident() != self._thread:
            raise ValueError('Reader closed or used outside its serial owner thread')
        if (type(receipt) is not CompletedNormalTick
                or self._completed(identity) is not receipt
                or receipt.engine is not e or receipt.identity != identity
                or receipt.source_animation is not packet
                or not _opaque(receipt.token) or not _opaque(receipt.owner)):
            raise ValueError('Current same-reference completed normal tick required')
        if not isinstance(identity, str) or not identity:
            raise ValueError('Actual native actor identity required')
        _uint(receipt.epoch, 'Completed owner epoch', 0xffffffffffffffff)
        if type(receipt.milliseconds) is not int or not 1 <= receipt.milliseconds <= 1000:
            raise ValueError('Original explicit tick milliseconds required')
        tv = receipt.timeval
        if (type(tv) is not tuple or len(tv) != 2 or type(tv[0]) is not int
                or not -(1 << 63) <= tv[0] < (1 << 63)
                or type(tv[1]) is not int or not 0 <= tv[1] < 1000000
                or list(e.source_timeval) != list(tv)):
            raise ValueError('Actual same-operation source timeval required')
        owner, epoch = self._scope(identity)
        h = e.humans.get(identity)
        if (owner is not receipt.owner or epoch != receipt.epoch
                or not isinstance(h, dict) or e.actors.get(identity) is not h['actor']
                or receipt.actor is not h['actor'] or receipt.queue is not h['q']
                or e.species_actors.get(identity) != self._motion['key']
                or e.profile is not self._profile or e.human_pose[0] is not self._vm
                or e.human_pose[1] is not self._transport
                or self._transport.binding_id != self._binding
                or dict(self._vm.bound_motion) != self._motion
                or {k: e.profile[k] for k in MOTION_FIELDS} != self._motion):
            raise ValueError('Prepared body, binding, actor, queue or owner changed')
        return h, h['q']

    def read(self, identity, source_animation, *, completed_tick):
        """Return actual values at this cut, or raise; there are no defaults.

        Missing slots stay null. currentBits etc. encode the exact raw F32
        uint32 in eight lower-case hexadecimal digits (including signed zero).
        timeval is an observation anchor, NOT a browser display target time.
        """
        e = self._engine
        h, q = self._context(identity, source_animation, completed_tick)
        packet = copy.deepcopy(source_animation)
        if (not isinstance(packet, dict) or packet.get('sourceMotion') != self._motion
                or any(packet.get(k) is not True for k in
                       ('nativeQueueCPU', 'nativeTimedCompletionCPU', 'nativeBlendCPU'))
                or not isinstance(packet.get('layers'), list) or len(packet['layers']) != 2
                or not isinstance(q['layers'], list) or len(q['layers']) != 2):
            raise ValueError('Actual two-layer normal sourceAnimation required')
        reads = []
        layers_object, initial_layers = q['layers'], tuple(q['layers'])
        def memory(at, size):
            _pointer(at)
            raw = bytes(e.uc.mem_read(at, size))
            if len(raw) != size:
                raise ValueError('Short native observation')
            reads.append((at, raw))
            return raw
        engine_at = _pointer(q['engine'])
        flags = memory(engine_at + 0x10, 12)
        if struct.unpack_from('<I', flags, 8)[0] != 3:
            raise ValueError('Actual normal two-layer flags3 required')
        fingerprints = []
        def clock(slot, observed):
            if slot is None:
                if observed is not None:
                    raise ValueError('Packet has a stale native child')
                return None
            if not isinstance(slot, dict) or not isinstance(observed, dict):
                raise ValueError('Actual bound normal child required')
            name = slot['clip']
            if name not in self._ranges or type(slot['loop']) is not bool:
                raise ValueError('Own actual slot/range required')
            row = self._profile['ranges'][name]
            ranges = (_f32_bytes(row['startMs']), _f32_bytes(row['endMs']))
            if ranges != self._ranges[name] or _f32_bytes(slot['startMs']) != ranges[0]:
                raise ValueError('Prepared normal range changed')
            # Read the actual common clock layout, never invoke 11962c0/getters.
            raw = memory(_pointer(slot['control']), 0x44)
            current, current_bits = _float(raw, 8)
            start, start_bits = _float(raw, 0x20)
            end, end_bits = _float(raw, 0x24)
            carry, carry_bits = _float(raw, 0x30)
            speed, speed_bits = _float(raw, 0x34)
            if carry_bits != '00000000':
                # Full 11962c0 return executes 1196500: STR WZR,[clock+30].
                # A nonzero value belongs to a different (unproven) cut.
                raise ValueError('Clock has not reached the proven full-return carry cut')
            loop = raw[0x29]
            table = struct.unpack_from('<Q', raw, 0x38)[0]
            index = struct.unpack_from('<I', raw, 0x40)[0]
            if raw[0x20:0x28] != b''.join(ranges) or not start <= current <= end or loop not in (0, 1):
                raise ValueError('Actual clock is outside its own loaded normal range')
            if not table:
                raise ValueError('Actual bound normal range table required')
            count = struct.unpack('<I', memory(table, 4))[0]
            if not count or index >= count:
                raise ValueError('Actual range index/table differs')
            clean = {k: v for k, v in slot.items() if k not in ('control', 'startMs')}
            if (clean != observed or type(observed['loop']) is not bool
                    or observed['ageMs'] != current - slot['startMs']
                    or _f32_bytes(observed['ageMs']) != _f32_bytes(current - slot['startMs'])):
                raise ValueError('Packet child is not this post-clock native child')
            return {'clip': name, 'ageMs': observed['ageMs'], 'recordLoop': slot['loop'],
                    'clock': {'currentMs': current, 'currentBits': current_bits,
                              'rangeStartMs': start, 'rangeStartBits': start_bits,
                              'rangeEndMs': end, 'rangeEndBits': end_bits,
                              'rangeIndex': index, 'rangeCount': count, 'loop': bool(loop),
                              'speed': speed, 'speedBits': speed_bits,
                              'carryMs': carry, 'carryBits': carry_bits}}
        layers = []
        for channel, (layer, observed) in enumerate(zip(initial_layers, packet['layers'])):
            if not isinstance(layer, dict) or not isinstance(observed, dict) or observed['channel'] != channel:
                raise ValueError('Original ordered layer identity required')
            sequence = _uint(layer['sequence'], 'Layer selection sequence', 0xffffffffffffffff)
            completions = _uint(layer['completions'], 'Layer completion count', 0xffffffffffffffff)
            if observed['sequence'] != sequence or observed['completionCount'] != completions:
                raise ValueError('Packet selection/completion no longer matches')
            node, weights_at = _pointer(layer['blendNode']), _pointer(layer['weights'])
            vector = memory(node + 0x48, 16)
            begin, end = struct.unpack('<2Q', vector)
            # Source vector capacity is 2. Its END, not capacity, chooses reads.
            if begin != weights_at or end - begin not in (4, 8):
                raise ValueError('Actual one/two-child blend vector required')
            weights_raw = memory(begin, end - begin)
            values = [_float(weights_raw, i)[0] for i in range(0, len(weights_raw), 4)]
            weights = observed['weights']
            if (not isinstance(weights, list) or len(weights) != 2
                    or any(_f32_bytes(weights[i]) != weights_raw[i*4:i*4+4] for i in range(len(values)))
                    or len(values) == 1 and _f32_bytes(weights[1]) != b'\0'*4):
                raise ValueError('Packet weights differ from the actual effective native vector')
            blend = memory(node + 0xb4, 8)
            duration, remaining = struct.unpack('<2I', blend)
            if observed['remainingMs'] != remaining or remaining > duration:
                raise ValueError('Actual blend duration/remaining differs')
            current_slot, previous_slot = layer['current'], layer['previous']
            fingerprints.append((layer, current_slot, previous_slot,
                                 copy.copy(current_slot), copy.copy(previous_slot),
                                 sequence, completions, node, weights_at))
            current = clock(current_slot, observed['current'])
            previous = clock(previous_slot, observed['previous'])
            if len(values) == 2 and (current is None or previous is None):
                raise ValueError('Effective second blend child has no bound native slot')
            layers.append({'channel': channel, 'sequence': sequence, 'completionCount': completions,
                           'rawQueueFlags': flags[channel*4], 'current': current, 'previous': previous,
                           'blend': {'durationMs': duration, 'remainingMs': remaining,
                                     'validWeightCount': len(values), 'weights': list(weights),
                                     'weightBits': [format(struct.unpack('<I', _f32_bytes(v))[0], '08x') for v in weights]}})
        # No locks, writes or guest calls: a serial port detects an invalidated
        # owner/operation/reference or concurrent mutation and publishes nothing.
        after_h, after_q = self._context(identity, source_animation, completed_tick)
        if (after_h is not h or after_q is not q or source_animation != packet
                or q['layers'] is not layers_object):
            raise ValueError('Normal observation changed during read')
        for channel, (layer, current, previous, current_fields, previous_fields, seq, count, node, weights_at) in enumerate(fingerprints):
            if (q['layers'][channel] is not layer or layer['current'] is not current
                    or layer['previous'] is not previous or current != current_fields
                    or previous != previous_fields or layer['sequence'] != seq
                    or layer['completions'] != count or layer['blendNode'] != node or layer['weights'] != weights_at):
                raise ValueError('Normal child lifetime changed during read')
        for at, raw in reads:
            if bytes(e.uc.mem_read(at, len(raw))) != raw:
                raise ValueError('Native clock/queue changed during read')
        self._context(identity, source_animation, completed_tick)
        return {'format': FORMAT, 'actorKey': identity, 'bodyKey': self._motion['key'],
                'bindingId': self._binding, 'sourceMotion': dict(self._motion),
                'observation': {'cut': 'after-successful-normal-operation',
                                'nativeEpoch': completed_tick.epoch,
                                'milliseconds': completed_tick.milliseconds,
                                'timeval': list(completed_tick.timeval)},
                'layers': layers}


def prepare_normal_display_state(engine, *, read_owner, read_completed_tick):
    return NormalDisplayStateReader(engine, read_owner=read_owner, read_completed_tick=read_completed_tick)
