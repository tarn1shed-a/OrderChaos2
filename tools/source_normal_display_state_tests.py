"""Host-only memory/lease controls. These do not execute or construct a Uc."""
import ast
import copy
from dataclasses import replace
import json
import math
import struct
import sys
import threading
from pathlib import Path
from types import MappingProxyType, SimpleNamespace
import unittest

from source_normal_display_state import CompletedNormalTick, prepare_normal_display_state


class Memory:
    def __init__(self):
        self.raw = bytearray(0x10000)
        self.reads = []
        self.after_read = None

    def mem_read(self, address, size):
        if not 0 < address <= len(self.raw) - size:
            raise ValueError('Unmapped host fixture memory')
        result = bytes(self.raw[address:address+size])
        self.reads.append((address, size))
        if self.after_read:
            self.after_read(address, size)
        return result

    def mem_write(self, *unused):
        raise AssertionError('Observer must never write')

    def put(self, address, fmt, *values):
        struct.pack_into('<' + fmt, self.raw, address, *values)


class Fixture:
    def __init__(self, body='human-male'):
        self.memory = m = Memory()
        self.motion = {'format': 'oc2-species-world-motion-v1', 'sha256': 'a'*64,
                       'key': body, 'race': 1, 'gender': 1, 'sourceModelId': 1}
        self.profile = {**self.motion, 'ranges': {
            'run_normal_front': {'startMs': 1000, 'endMs': 2000},
            'shuffle_right': {'startMs': 3000, 'endMs': 3500}}}
        self.actor = {'address': 0x8000}
        self.q = {'engine': 0x100, 'layers': []}
        self.h = {'actor': self.actor, 'q': self.q}
        self.e = SimpleNamespace(profile=self.profile,
                                 human_pose=(SimpleNamespace(bound_motion=MappingProxyType(dict(self.motion))),
                                             SimpleNamespace(binding_id='b'*64)),
                                 humans={'actor-A': self.h}, actors={'actor-A': self.actor},
                                 species_actors={'actor-A': body}, source_timeval=(1790000000, 200000), uc=m)
        def forbidden(*args, **kwargs):
            raise AssertionError('Observer called native code/getter/clock/allocator')
        for name in ('call', 'r', 'w', 'select_queue', 'blend_tick', 'describe', 'get', 'set_timeval', 'alloc'):
            setattr(self.e, name, forbidden)
        m.put(0x118, 'I', 3)
        for channel in range(2):
            # The actual first layer IS q, matching the common live structure.
            layer = self.q if channel == 0 else {}
            node, weights = 0x1000 + channel*0x200, 0x1800 + channel*0x10
            layer.update(sequence=9+channel, completions=2+channel,
                         blendNode=node, weights=weights)
            layer['current'] = self.slot(channel*2, 'run_normal_front', 1250.0+channel*100,
                                         speed=.625+channel, actual_loop=1, record_loop=False)
            layer['previous'] = (self.slot(1, 'shuffle_right', 3200.0, speed=-1.25,
                                          actual_loop=0, record_loop=True) if channel == 0 else None)
            self.q['layers'].append(layer)
            valid_count = 2 if layer['previous'] else 1
            m.put(node+0x48, '2Q', weights, weights+valid_count*4)
            m.put(weights, '2f', .75 if valid_count == 2 else 1.0,
                  .25 if valid_count == 2 else math.nan)  # spare capacity is NOT a child
            m.put(node+0xb4, '2I', 83 if channel == 0 else 0, 27 if channel == 0 else 0)
        self.animation = {'sourceMotion': dict(self.motion), 'nativeQueueCPU': True,
                          'nativeTimedCompletionCPU': True, 'nativeBlendCPU': True,
                          'available': False, 'layers': []}  # distinct layers are still valid observations
        self.sync_packet()
        self.owner = object()
        self.scope = {'owner': self.owner, 'epoch': 4, 'active': True}
        self.receipt = CompletedNormalTick(self.e, 'actor-A', self.actor, self.q, self.animation,
                                           object(), self.owner, 4, 50, self.e.source_timeval)
        self.latest = self.receipt
        self.reader = prepare_normal_display_state(self.e, read_owner=lambda identity: self.scope,
                                                   read_completed_tick=lambda identity: self.latest)

    def slot(self, index, name, current, *, speed, actual_loop, record_loop):
        control, table = 0x2000+index*0x100, 0x3000+index*0x40
        row = self.profile['ranges'][name]
        self.memory.put(control+8, 'f', current)
        self.memory.put(control+0x20, '2f', row['startMs'], row['endMs'])
        self.memory.put(control+0x29, 'B', actual_loop)
        self.memory.put(control+0x30, '2f', 0, speed)
        self.memory.put(control+0x38, 'QI', table, 0)
        self.memory.put(table, 'I', 1)
        return {'clip': name, 'ageMs': current-row['startMs'], 'loop': record_loop,
                'control': control, 'startMs': row['startMs']}

    def sync_packet(self):
        def clean(slot):
            return None if slot is None else {k: v for k, v in slot.items() if k not in ('control', 'startMs')}
        self.animation['layers'] = [
            {'channel': i, 'current': clean(layer['current']), 'previous': clean(layer['previous']),
             'sequence': layer['sequence'], 'completionCount': layer['completions'],
             'remainingMs': 27 if i == 0 else 0, 'weights': [.75, .25] if i == 0 else [1.0, 0.0]}
            for i, layer in enumerate(self.q['layers'])]

    def read(self, receipt=None, packet=None):
        return self.reader.read('actor-A', self.animation if packet is None else packet,
                                completed_tick=self.receipt if receipt is None else receipt)


class NormalDisplayStateTests(unittest.TestCase):
    def test_module_imports_stdlib_only_and_cannot_construct_uc(self):
        source = Path(__file__).with_name('source_normal_display_state.py').read_text()
        tree = ast.parse(source)
        allowed = {'collections', 'dataclasses', 'copy', 'math', 're', 'struct', 'threading'}
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imports.update(name.name.split('.')[0] for name in node.names)
            elif isinstance(node, ast.ImportFrom):
                imports.add(node.module.split('.')[0])
        self.assertLessEqual(imports, allowed)
        self.assertFalse(any(isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                             and node.func.id in ('Uc', 'eval', 'exec', '__import__')
                             for node in ast.walk(tree)))

    def test_actual_values_record_vs_clock_and_no_side_effects(self):
        f = Fixture()
        before_memory = bytes(f.memory.raw)
        before_animation = copy.deepcopy(f.animation)
        result = f.read()
        self.assertEqual(result['bindingId'], 'b'*64)
        self.assertEqual(result['observation']['timeval'], [1790000000, 200000])
        a = result['layers'][0]
        self.assertEqual(a['blend'], {'durationMs': 83, 'remainingMs': 27, 'validWeightCount': 2,
                                     'weights': [.75, .25], 'weightBits': ['3f400000', '3e800000']})
        self.assertFalse(a['current']['recordLoop'])
        self.assertTrue(a['current']['clock']['loop'])
        self.assertEqual(a['current']['clock']['speed'], .625)
        self.assertTrue(a['previous']['recordLoop'])
        self.assertFalse(a['previous']['clock']['loop'])
        self.assertEqual(a['previous']['clock']['speed'], -1.25)
        self.assertEqual(a['current']['clock']['currentMs'], 1250)
        self.assertEqual(a['current']['clock']['currentBits'], '449c4000')
        self.assertEqual(a['current']['clock']['carryBits'], '00000000')
        self.assertIsNone(result['layers'][1]['previous'])
        self.assertNotIn((0x1810, 8), f.memory.reads)  # invalid spare NaN was never consumed
        self.assertEqual(bytes(f.memory.raw), before_memory)
        self.assertEqual(f.animation, before_animation)
        self.assertIs(f.e.actors['actor-A'], f.actor)
        encoded = json.dumps(result, allow_nan=False)
        self.assertNotIn('control', encoded)
        self.assertNotIn('token', encoded)
        self.assertNotIn('0x', encoded)

    def test_same_layout_no_body_switch_and_no_unicorn_import(self):
        before = {x for x in sys.modules if x == 'unicorn' or x.startswith('unicorn.')}
        for body in ('human-male', 'human-female', 'elf-female'):
            f = Fixture(body)
            self.assertEqual(f.read()['bodyKey'], body)
        self.assertEqual(before, {x for x in sys.modules if x == 'unicorn' or x.startswith('unicorn.')})

    def test_owned_output_cannot_mutate_native_or_next_output(self):
        f = Fixture()
        first = f.read()
        first['layers'][0]['blend']['weights'][0] = .125
        first['sourceMotion']['key'] = 'other'
        self.assertEqual(f.read()['layers'][0]['blend']['weights'], [.75, .25])

    def test_signed_zero_bits_are_preserved(self):
        f = Fixture()
        f.profile['ranges']['zero'] = {'startMs': 0, 'endMs': 1}
        f.q['layers'][1]['current'] = f.slot(3, 'zero', -0.0, speed=-0.0,
                                          actual_loop=0, record_loop=True)
        f.sync_packet()
        # A new prepared reader is required after extending its static ranges.
        f.reader = prepare_normal_display_state(f.e, read_owner=lambda i: f.scope,
                                                read_completed_tick=lambda i: f.latest)
        clock = f.read()['layers'][1]['current']['clock']
        self.assertEqual(clock['currentBits'], '80000000')
        self.assertEqual(clock['speedBits'], '80000000')

    def test_missing_current_remains_null(self):
        f = Fixture()
        f.q['layers'][1]['current'] = None
        f.sync_packet()
        self.assertIsNone(f.read()['layers'][1]['current'])

    def test_real_previous_is_not_deleted_when_its_weight_is_zero(self):
        f = Fixture()
        f.memory.put(0x1800, '2f', 1, 0)
        f.animation['layers'][0]['weights'] = [1.0, 0.0]
        layer = f.read()['layers'][0]
        self.assertEqual(layer['blend']['validWeightCount'], 2)
        self.assertEqual(layer['previous']['clip'], 'shuffle_right')
        self.assertEqual(layer['previous']['clock']['speed'], -1.25)

    def test_nonzero_carry_is_wrong_cut_not_default_zero(self):
        f = Fixture()
        f.memory.put(0x2030, 'f', 2.0)
        with self.assertRaisesRegex(ValueError, 'full-return carry cut'):
            f.read()

    def test_receipt_boolean_json_clone_and_stale_operation_refused(self):
        f = Fixture()
        for invalid in (True, {}, {'ok': True}, replace(f.receipt)):
            with self.subTest(invalid=type(invalid).__name__), self.assertRaises(ValueError):
                f.read(invalid)
        with self.assertRaises(ValueError):
            f.read(packet=copy.deepcopy(f.animation))
        f.latest = None
        with self.assertRaises(ValueError):
            f.read()
        self.assertEqual(f.memory.reads, [])

    def test_reset_forget_rejoin_owner_and_time_refused(self):
        mutations = [lambda f: f.scope.update(epoch=5),
                     lambda f: f.scope.update(owner=object()),
                     lambda f: f.scope.update(active=False),
                     lambda f: f.e.actors.pop('actor-A'),
                     lambda f: f.e.humans.pop('actor-A'),
                     lambda f: setattr(f.e, 'source_timeval', (1790000000, 250000)),
                     lambda f: f.e.species_actors.update({'actor-A': 'other-body'}),
                     lambda f: f.e.humans.update({'actor-A': {'actor': f.actor, 'q': dict(f.q)}})]
        for mutate in mutations:
            f = Fixture()
            mutate(f)
            with self.subTest(mutation=mutate), self.assertRaises(ValueError):
                f.read()

    def test_missing_unknown_and_changed_binding_range_refused(self):
        mutations = [lambda f: f.animation['layers'][0].pop('remainingMs'),
                     lambda f: f.q['layers'][0]['current'].pop('control'),
                     lambda f: setattr(f.e.human_pose[1], 'binding_id', 'c'*64),
                     lambda f: f.profile.update(sha256='d'*64),
                     lambda f: f.profile['ranges']['run_normal_front'].update(startMs=999),
                     lambda f: f.animation['layers'][0].update(sequence=999),
                     lambda f: f.animation['layers'][0]['current'].update(loop=1),
                     lambda f: f.memory.put(0x2029, 'B', 2),
                     lambda f: f.memory.put(0x2034, 'f', math.nan),
                     lambda f: f.memory.put(0x2040, 'I', 1)]
        for mutate in mutations:
            f = Fixture()
            mutate(f)
            with self.subTest(mutation=mutate), self.assertRaises((ValueError, KeyError)):
                f.read()

    def test_native_vector_and_remaining_conflicts_refused(self):
        for at, fmt, value in ((0x1050, 'Q', 0x180c), (0x1000+0xb8, 'I', 84),
                               (0x1800, 'f', .5), (0x113, 'B', 1), (0x118, 'I', 1)):
            f = Fixture()
            f.memory.put(at, fmt, value)
            # +13 is padding, deliberately not interpreted as a queue flag.
            if at == 0x113:
                f.read()
            else:
                with self.subTest(address=hex(at)), self.assertRaises(ValueError):
                    f.read()

    def test_mid_read_native_owner_or_slot_change_refused(self):
        for kind in ('native', 'owner', 'slot', 'layer'):
            f = Fixture()
            def change(address, size):
                if address == 0x2000:
                    f.memory.after_read = None
                    if kind == 'native':
                        f.memory.put(0x2008, 'f', 1300)
                    elif kind == 'owner':
                        f.scope['epoch'] += 1
                    elif kind == 'slot':
                        f.q['layers'][0]['current']['ageMs'] += 1
                    else:
                        f.q['layers'][1] = dict(f.q['layers'][1])
            f.memory.after_read = change
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                f.read()

    def test_close_and_wrong_thread_do_not_touch_native_memory(self):
        f = Fixture()
        errors = []
        def run():
            try:
                f.read()
            except ValueError as error:
                errors.append(str(error))
        thread = threading.Thread(target=run)
        thread.start()
        thread.join()
        self.assertEqual(len(errors), 1)
        f.reader.close()
        self.assertIsNone(f.reader._vm)
        self.assertIsNone(f.reader._owner)
        with self.assertRaises(ValueError):
            f.read()
        self.assertEqual(f.memory.reads, [])

    def test_owner_retired_during_final_verification_read_is_refused(self):
        f = Fixture()
        count = 0
        def change(address, size):
            nonlocal count
            if address == 0x2000:
                count += 1
                if count == 2:
                    f.latest = None
        f.memory.after_read = change
        with self.assertRaisesRegex(ValueError, 'completed normal tick'):
            f.read()

    def test_no_field_defaults_on_missing_actual_native_metadata(self):
        for key in ('startMs', 'control', 'loop'):
            f = Fixture()
            del f.q['layers'][0]['current'][key]
            with self.subTest(key=key), self.assertRaises((ValueError, KeyError)):
                f.read()
        for ms in (0, True, 1001):
            f = Fixture()
            f.receipt = replace(f.receipt, milliseconds=ms)
            f.latest = f.receipt
            with self.subTest(milliseconds=ms), self.assertRaises(ValueError):
                f.read()


if __name__ == '__main__':
    unittest.main()
