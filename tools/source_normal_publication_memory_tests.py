"""Read-only completed-cut controls; no native engine or player is created."""
import unittest
from source_normal_display_v1.publish import _CutMemory


class Memory:
    def __init__(self):
        self.raw = bytearray(range(64))
        self.calls = []

    def mem_read(self, at, size):
        self.calls.append((at, size))
        return self.raw[at:at + size]

    def mem_write(self, *args):
        raise AssertionError('Observation cannot write')


class Tests(unittest.TestCase):
    def test_each_exact_span_is_read_once_then_independently_verified(self):
        uc = Memory()
        read = _CutMemory(uc)
        for _ in range(3):
            self.assertEqual(read(8, 4), bytes(range(8, 12)))
        self.assertEqual(read(8, 8), bytes(range(8, 16)))
        self.assertEqual(uc.calls, [(8, 4), (8, 8)])
        read.verify()
        self.assertEqual(uc.calls, [(8, 4), (8, 8), (8, 4), (8, 8)])

    def test_changed_native_bytes_still_reject_the_cut(self):
        uc = Memory()
        read = _CutMemory(uc)
        before = read(8, 4)
        uc.raw[9] = 99
        self.assertEqual(read(8, 4), before)
        with self.assertRaisesRegex(ValueError, 'changed while reading'):
            read.verify()

    def test_another_operation_reads_new_bytes_and_never_borrows_the_old_cache(self):
        uc = Memory()
        first = _CutMemory(uc)
        before = first(8, 4)
        first.verify()
        uc.raw[9] = 99
        second = _CutMemory(uc)
        self.assertNotEqual(second(8, 4), before)
        second.verify()
        self.assertEqual(len(uc.calls), 4)

    def test_short_read_is_not_retained_as_a_valid_span(self):
        uc = Memory()
        read = _CutMemory(uc)
        for _ in range(2):
            with self.assertRaisesRegex(ValueError, 'Short native'):
                read(63, 2)
        self.assertEqual(uc.calls, [(63, 2), (63, 2)])


if __name__ == '__main__':
    unittest.main()
