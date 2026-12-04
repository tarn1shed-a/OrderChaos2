"""Read the proven clock-inert subset of an existing original marker binding.

Only display arithmetic is admitted. Original marker dispatch, audio, RNG and
queue selection still run in the complete server operation. This reader never
calls native code, writes memory, or creates an actor/admission capability.
"""
import bisect
import math
import re
import struct

FORMAT = 'oc2-clock-inert-marker-v1'
FORWARD = ('0x32b290', '0x32b2e0')


def projection(engine, receipt, channel, kind, marker, binding, clock, memory):
    """Return a same-cut display proof, or None for an uncovered binding."""
    base = {'format': FORMAT, 'motionSHA256': engine.profile['sha256'],
            'rangeStartBits': clock['rangeStartBits'], 'rangeEndBits': clock['rangeEndBits']}
    if binding['objectKind'] != 'original-marker-interval':
        return None
    # 11265cc returns before cursor/refcount work when marker+30 is null.
    if (binding['notifyFunction'] is None and binding['providerFunction'] is None
            and not binding['sameQueue'] and not binding['providerSameQueue']):
        return {**base, 'policy': 'cleared-original-marker', 'eventCount': 0}
    if (kind != 'current' or binding['notifyFunction'] != FORWARD[channel]
            or binding['providerFunction'] != FORWARD[channel]
            or not binding['sameQueue'] or not binding['providerSameQueue']):
        return None
    # Actual selected-record callback/actor, not a name or a JSON capability.
    provider, = struct.unpack('<Q', memory(receipt.queue['engine'] + (0x88, 0xe0)[channel], 8))
    if not provider:
        return None
    vptr, _, function, actor, deleter = struct.unpack('<5Q', memory(provider, 40))
    if (vptr, function, actor, deleter) != (0x240db50, 0x9188dc, receipt.actor['address'], 0):
        return None
    source, = struct.unpack('<Q', memory(marker + 0x48, 8))
    loaded = getattr(engine, 'own_marker_load', {})
    if (loaded.get('nativeReader') != '148daa8' or source != loaded.get('markerSource')
            or source != getattr(engine, 'own_marker_source', None)):
        return None
    if not source:  # The other early return in original 11265cc.
        return {**base, 'policy': 'empty-original-marker-source', 'eventCount': 0}
    header = memory(source, 24)
    storage, components, count, time_rel, _, values_rel = struct.unpack('<3IiIi', header)
    if storage not in (1, 3, 4) or components != 1 or not 0 <= count <= 4096:
        return None
    width, code = {1: (1, 'B'), 3: (2, 'H'), 4: (4, 'i')}[storage]
    times = struct.unpack('<' + str(count) + code, memory(source + 12 + time_rel, count * width))
    if any(t < 0 or i and t < times[i - 1] for i, t in enumerate(times)):
        return None
    # Same quantization as 114c080/114c1ac. Include both endpoints: this
    # deliberately covers a superset of the original (old,new] interval.
    scale = struct.unpack('<d', memory(0x1f2e9e8, 8))[0] if storage in (1, 3) else 1.0
    if storage in (1, 3) and scale != 0.030000001144409223:
        return None
    start, end = clock['rangeStartMs'], clock['rangeEndMs']
    if not 0 <= start <= end or not math.isfinite(end):
        return None
    low, high = (math.trunc((v + .5) * scale) for v in (start, end))
    if high > 0x7fffffff:
        return None
    first, stop = bisect.bisect_left(times, low), bisect.bisect_right(times, high)
    values = source + 20 + values_rel
    names = []
    for index in range(first, stop):
        descriptor = values + index * 8
        size, relative = struct.unpack('<Ii', memory(descriptor, 8))
        if size > 32:
            return None
        pointers = struct.unpack('<' + str(size) + 'Q', memory(descriptor + 4 + relative, size * 8))
        for pointer in pointers:
            raw = memory(pointer, 160)
            terminator = raw.find(b'\0')
            if terminator < 0:
                return None
            name = raw[:terminator]
            # Scope is the original locomotion/audio branch, not arbitrary
            # strings, camera markers, combat impacts or script notifications.
            if not re.fullmatch(rb'audio-[012]-[A-Za-z0-9_%]+', name):
                return None
            names.append(bytes(name))
    application, = struct.unpack('<Q', memory(0x2528e08, 8))
    if (not application or application != getattr(engine, 'application_port', {}).get('address')
            or struct.unpack('<Q', memory(application + 0x5580, 8))[0] != 0):
        return None
    return {**base, 'policy': 'original-audio-unregistered-bank', 'eventCount': len(names)}
