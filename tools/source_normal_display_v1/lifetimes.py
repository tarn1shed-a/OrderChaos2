"""Observe existing successful native scope changes; never cause a reconnect.

An internal lease tracks the actual model queue in this host. It is not an
original CharacterLogin message, readiness grant, display clock or snapshot.
Only the existing completed-operation port can authorize reading a live cut.
No native code, world state, RNG, clock or resource constructor is called here.
"""
from dataclasses import dataclass
import inspect
import threading
from types import MethodType
from source_normal_display_state import CompletedNormalTick


def opaque(value):
    return not isinstance(value, (type(None), str, int, float, bool, bytes,
                                  bytearray, list, dict, tuple, set))


@dataclass(frozen=True, eq=False, slots=True)
class ModelQueueLease:
    identity: str
    engine: object
    actor: object
    queue: object
    owner: object
    epoch: int


class ModelQueueLifetimes:
    def __init__(self, *, native_for, read_scope, read_completed_tick, on_retire):
        if not all(callable(f) for f in (native_for, read_scope, read_completed_tick, on_retire)):
            raise ValueError('Actual native, scope, completed-cut and display-retirement ports required')
        self._native, self._scope, self._completed, self._retire = native_for, read_scope, read_completed_tick, on_retire
        self._thread = threading.get_ident()
        self._leases = {}
        self._closed = False

    def _check_thread(self):
        if self._closed or threading.get_ident() != self._thread:
            raise ValueError('Current serial model/queue observation owner required')

    def _actual(self, identity):
        if not isinstance(identity, str) or not identity:
            raise ValueError('Actual native identity required')
        scope = self._scope(identity)
        if (not isinstance(scope, dict) or set(scope) != {'owner', 'epoch', 'active'}
                or scope['active'] is not True or not opaque(scope['owner'])
                or type(scope['epoch']) is not int or not 0 <= scope['epoch'] < 1 << 64):
            raise ValueError('Actual live read scope required')
        engine = self._native(identity)
        human = engine.humans.get(identity)
        if (not isinstance(human, dict) or not isinstance(human.get('actor'), dict)
                or not isinstance(human.get('q'), dict)
                or engine.actors.get(identity) is not human['actor']):
            raise ValueError('Actual bound actor and model queue required')
        return engine, human['actor'], human['q'], scope

    def bound_after_reset(self, identity):
        """Call from the existing successful scope-bind port, not WS/login JSON."""
        self._check_thread()
        engine, actor, queue, scope = self._actual(identity)
        old = self._leases.get(identity)
        if old is not None:
            if (old.engine is engine and old.actor is actor and old.queue is queue
                    and old.owner is scope['owner'] and old.epoch == scope['epoch']):
                return old
            self.invalidate(identity)
        lease = ModelQueueLease(identity, engine, actor, queue, scope['owner'], scope['epoch'])
        self._leases[identity] = lease
        return lease

    def invalidate(self, identity):
        """Retire only local display state; native lifetime is owned elsewhere."""
        self._check_thread()
        lease = self._leases.pop(identity, None)
        if lease is None:
            return False
        self._retire(lease)
        return True

    def for_completed_tick(self, identity, completed_tick):
        self._check_thread()
        lease = self._leases.get(identity)
        if lease is None or type(completed_tick) is not CompletedNormalTick:
            raise ValueError('Bound model queue and actual completed tick required')
        if self._completed(identity) is not completed_tick:
            raise ValueError('Current same-reference completed operation required')
        engine, actor, queue, scope = self._actual(identity)
        if (lease.engine is not engine or lease.actor is not actor or lease.queue is not queue
                or lease.owner is not scope['owner'] or lease.epoch != scope['epoch']
                or completed_tick.engine is not engine or completed_tick.identity != identity
                or completed_tick.actor is not actor or completed_tick.queue is not queue
                or completed_tick.owner is not scope['owner'] or completed_tick.epoch != scope['epoch']):
            raise ValueError('Actual native model/queue lifetime changed')
        return lease

    def close(self):
        if self._closed:
            return False
        self._check_thread()
        try:
            for identity in list(self._leases):
                self.invalidate(identity)
        finally:
            self._closed = True
        return True


def observe_scope_ports(provider, *, ledger, bind_method, invalidate_method):
    """Watch existing own8 or HF scope methods without replacing their bodies.

    own8: bind_read / invalidate_read; HF: bound_after_reset / invalidate.
    Install before the first actual reset. The returned detach function restores
    only these instance methods; it does not clear native actors or resources.
    Existing scope operations run first. Their failures do not mint new leases.
    """
    if not isinstance(ledger, ModelQueueLifetimes) or bind_method == invalidate_method:
        raise ValueError('One model queue ledger and distinct actual scope ports required')
    originals, installed = {}, {}
    for name in (bind_method, invalidate_method):
        original = getattr(provider, name)
        if not callable(original) or 'identity' not in inspect.signature(original).parameters:
            raise ValueError('Existing scope method with explicit identity required')
        originals[name] = original
    for name, original in originals.items():
        signature = inspect.signature(original)
        def wrapper(current, *args, _name=name, _original=original, _signature=signature, **kwargs):
            identity = _signature.bind(*args, **kwargs).arguments['identity']
            result = _original(*args, **kwargs)
            if _name == bind_method:
                ledger.bound_after_reset(identity)
            else:
                ledger.invalidate(identity)
            return result
        installed[name] = MethodType(wrapper, provider)
        setattr(provider, name, installed[name])
    detached = False
    def detach():
        nonlocal detached
        if detached:
            return False
        if any(getattr(provider, name) is not replacement for name, replacement in installed.items()):
            raise ValueError('Observed scope port changed by another owner')
        for name, original in originals.items():
            setattr(provider, name, original)
        detached = True
        return True
    return detach
