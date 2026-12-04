"""Publish actual normal state at a completed operation and native queue lease.

This module owns only Web presentation lifetimes and serial DTO publication.
The existing worker owns Native, resource loading, gameplay, markers and RNG.
No imported JSON, lifetime id or serialized callback grants native readiness.
"""
import secrets
import struct
from types import MethodType, SimpleNamespace

from .lifetimes import ModelQueueLifetimes, observe_scope_ports
from .operation import HumanFemaleNormalObserver, with_normal_operation_observer
from source_normal_marker_projection import projection as marker_projection

FORMAT = 'oc2-source-normal-display-v1'
FINISH = (0x32b210, 0x32b24c)
FORWARD = (0x32b290, 0x32b2e0)
FALLBACK_VPTR = 0x2466c78
MARKER_VPTR = 0x2450ed8
_HF = {}


def _hex(value):
    return hex(value) if value else None


class _CutMemory:
    """One synchronous observation only; every unique span is rechecked."""
    def __init__(self, uc):
        self.uc, self.reads = uc, {}

    def __call__(self, at, size):
        key = (at, size)
        if key not in self.reads:
            raw = bytes(self.uc.mem_read(at, size))
            if len(raw) != size:
                raise ValueError('Short native callback binding observation')
            self.reads[key] = raw
        return self.reads[key]

    def verify(self):
        for (at, size), raw in self.reads.items():
            if bytes(self.uc.mem_read(at, size)) != raw:
                raise ValueError('Native callback/queue bytes changed while reading')


class NormalDisplayPublisher:
    def __init__(self, *, native_for, read_scope, cut, scope_provider,
                 bind_method, invalidate_method, on_fault):
        self.cut = cut
        self.fault = on_fault
        self.nonce = secrets.token_hex(16)  # Web lifetime only; never native RNG.
        self.serial = 0
        self.entries = {}
        self.closed = False
        self.ledger = ModelQueueLifetimes(native_for=native_for, read_scope=read_scope,
            read_completed_tick=cut.completed, on_retire=self._retire)
        self.detach = observe_scope_ports(scope_provider, ledger=self.ledger,
            bind_method=bind_method, invalidate_method=invalidate_method)

    def _retire(self, lease):
        self.entries.pop(id(lease), None)

    def _entry(self, lease):
        key = id(lease)
        row = self.entries.get(key)
        if row is None:
            self.serial += 1
            row = {'lease': lease, 'lifetimeId': self.nonce + ':' + str(self.serial),
                   'sequence': 0, 'completedTick': None}
            self.entries[key] = row
        if row['lease'] is not lease:
            raise ValueError('Presentation lease identity changed')
        return row

    def read(self, identity, packet):
        if self.closed:
            raise ValueError('Normal presentation publisher closed')
        receipt = self.cut.completed(identity)
        lease = self.ledger.for_completed_tick(identity, receipt)
        state = self.cut.read(identity, packet)
        engine, q = receipt.engine, receipt.queue
        memory = _CutMemory(engine.uc)
        queue_at = q['engine']
        queue_flags = memory(queue_at + 0x10, 13)
        selected_flags = [struct.unpack('<I', memory(queue_at + at, 4))[0]
                          for at in (0x78, 0xd0)]
        queue = {'channelCountRawByte': queue_flags[0xc],
                 'requestFlagsBytes': [queue_flags[0], queue_flags[4]],
                 'selectedFlagsU32': selected_flags}
        bindings, unsupported = [], []
        for channel, layer in enumerate(q['layers']):
            row = {'channel': channel}
            for kind in ('current', 'previous'):
                slot = layer[kind]
                if slot is None:
                    row[kind] = None
                    continue
                raw = memory(slot['control'], 0x60)
                vptr, = struct.unpack_from('<Q', raw)
                fn, argument = struct.unpack_from('<QQ', raw, 0x10)
                marker, notify, notify_field = struct.unpack_from('<QQQ', raw, 0x48)
                finish = {'function': _hex(fn), 'sameQueue': argument == queue_at,
                          'channel': channel,
                          'covered': fn == 0 or fn == FINISH[channel] and argument == queue_at}
                marker_binding = None
                if marker or notify:
                    obj = memory(marker, 0x40) if marker else None
                    marker_vptr = struct.unpack_from('<Q', obj)[0] if obj else 0
                    provider_fn, provider_arg = struct.unpack_from('<QQ', obj, 0x30) if obj else (0, 0)
                    marker_binding = {'objectPresent': bool(marker),
                        'objectKind': 'original-marker-interval' if marker_vptr == MARKER_VPTR else 'unsupported',
                        'notifyFunction': _hex(notify), 'sameQueue': notify_field == queue_at,
                        'providerFunction': _hex(provider_fn), 'providerSameQueue': provider_arg == queue_at,
                        'covered': False, 'serverOwned': True}
                    if marker:
                        proof = marker_projection(engine, receipt, channel, kind, marker,
                            marker_binding, state['layers'][channel][kind]['clock'], memory)
                        if proof is not None:
                            marker_binding['covered'] = True
                            marker_binding['projection'] = proof
                finished = raw[0x44]
                row[kind] = {'finishedByte': finished, 'finishBinding': finish,
                             'markerBinding': marker_binding}
                reasons = []
                if vptr != FALLBACK_VPTR:
                    reasons.append('unsupported-clock-type')
                if not finish['covered']:
                    reasons.append('unsupported-finish-binding')
                if marker_binding is not None and not marker_binding['covered']:
                    # Uncovered event kinds still require the original complete
                    # server operation. Inert display proofs do not replay it.
                    known = (marker_vptr == MARKER_VPTR and
                             provider_fn == FORWARD[channel] and provider_arg == queue_at and
                             notify == FORWARD[channel] and notify_field == queue_at)
                    reasons.append('server-marker-provider' if known else 'unsupported-marker-binding')
                if finished not in (0, 1):
                    reasons.append('unsupported-finished-byte')
                observed_clock = state['layers'][channel][kind]['clock']
                if observed_clock['rangeCount'] != 1 or observed_clock['rangeIndex'] != 0:
                    reasons.append('unsupported-range-table')
                unsupported.extend({'channel': channel, 'slot': kind, 'reason': reason}
                                   for reason in reasons)
            bindings.append(row)
        if self.ledger.for_completed_tick(identity, receipt) is not lease:
            raise ValueError('Native model queue changed while observing bindings')
        memory.verify()
        entry = self._entry(lease)
        if entry['completedTick'] is not receipt:
            entry['completedTick'] = receipt
            entry['sequence'] += 1
        return {'format': FORMAT, 'state': state, 'lifetimeId': entry['lifetimeId'],
                'operationSequence': entry['sequence'], 'queue': queue, 'bindings': bindings,
                'capabilities': {'clockProjection': not unsupported,
                    'serverPoseRequired': bool(unsupported), 'unsupportedCallbacks': unsupported}}

    def attach(self, identity, result):
        try:
            if not isinstance(result, dict) or 'sourceNormalDisplay' in result:
                raise ValueError('Original result without a previous display publication required')
            display = self.read(identity, result['sourceAnimation'])
            return {**result, 'sourceNormalDisplay': display}
        except Exception as error:
            # The original result remains authoritative even if observation fails.
            self.cut.note(error)
            return result

    def close(self):
        if self.closed:
            return False
        self.ledger.close()
        self.detach()
        self.entries.clear()
        self.closed = True
        return True


def with_normal_display_publication(base, *, on_fault):
    observed = with_normal_operation_observer(base, on_fault=on_fault)
    class Published(observed):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.normal_display_publisher = NormalDisplayPublisher(
                native_for=lambda identity: self.engines[self.owners[identity]],
                read_scope=self.read_scope, cut=self.normal_operation_cut,
                scope_provider=self, bind_method='bind_read',
                invalidate_method='invalidate_read', on_fault=on_fault)
        def request(self, operation, data):
            result = super().request(operation, data)
            if (operation == 'withOwnSourceTimeval' and isinstance(data, dict)
                    and data.get('operation') == 'tick'):
                result = self.normal_display_publisher.attach(data['data']['identity'], result)
            return result
        def dispose(self):
            self.normal_display_publisher.close()
            return super().dispose()
    return Published


def normal_module_with_publication(normal, *, on_fault):
    """Change only the class constructed by the existing composed stdin loop."""
    def readable(original):
        return with_normal_display_publication(normal.readable_runtime_type(original), on_fault=on_fault)
    return SimpleNamespace(NormalSyncRPC=normal.NormalSyncRPC, start=normal.start,
                           readable_runtime_type=readable)


class HumanFemaleDisplayPublication:
    def __init__(self, engine, lifetime, *, on_fault):
        if id(engine) in _HF:
            raise ValueError('One presentation publisher per existing HumanF engine')
        self.engine = engine
        self.observer = HumanFemaleNormalObserver(engine, read_owner=lifetime.scope, on_fault=on_fault)
        self.publisher = NormalDisplayPublisher(native_for=lambda identity: engine,
            read_scope=lifetime.scope, cut=self.observer.cut, scope_provider=lifetime,
            bind_method='bound_after_reset', invalidate_method='invalidate', on_fault=on_fault)
        self.original = engine.tick_own
        def tick(current, data):
            result = self.original(data)
            return self.publisher.attach(data['identity'], result)
        self.installed = MethodType(tick, engine)
        engine.tick_own = self.installed
        _HF[id(engine)] = self
    def before_request(self):
        self.observer.before_request()
    def close(self):
        if self.engine is None:
            return False
        self.publisher.close()
        if self.engine.tick_own is self.installed:
            self.engine.tick_own = self.original
        self.observer.close()
        _HF.pop(id(self.engine), None)
        self.engine = None
        return True


def human_female_before_request(engine):
    port = _HF.get(id(engine))
    if port is None or port.engine is not engine:
        raise ValueError('Actual attached HumanF presentation observer required')
    port.before_request()
