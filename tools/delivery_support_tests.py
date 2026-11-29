"""Canonical build/delivery support controls only; no Native or real saves."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import shutil
import tarfile
import tempfile
import unittest
from unittest import mock

import package_deployment as package

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('support_bootstrap_test', ROOT/'deploy/bootstrap.py')
bootstrap = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bootstrap)


def pin(raw):
    return {'sha256': hashlib.sha256(raw).hexdigest(), 'bytes': len(raw)}


class DeliverySupportTests(unittest.TestCase):
    def fixture(self, root):
        name = 'tools/ui/helper.mjs'
        path = root/name
        path.parent.mkdir(parents=True)
        path.write_bytes(b'export const helper=1;\n')
        return {'format': 'oc2-source-world-python-closure-v1', 'files': {},
                'content': {'format': 'oc2-source-world-content-v2'},
                'deliverySupport': {name: pin(path.read_bytes())}}

    def test_bootstrap_and_packager_use_the_same_map_without_adding_legacy_members(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder); data = self.fixture(root)
            self.assertEqual(bootstrap.verify_delivery_support(root, data), data['deliverySupport'])
            self.assertEqual(package.delivery_support_sources(data, root), ['tools/ui/helper.mjs'])
            self.assertNotIn('tools/preview/map-runtime-inside-overlay.mjs', package.delivery_support_sources(data, root))

    def test_missing_tampered_wrong_size_and_symlink_support_fail_closed(self):
        for kind in ['missing', 'tampered', 'size', 'symlink']:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as folder:
                root=Path(folder);data=self.fixture(root);file=root/'tools/ui/helper.mjs'
                if kind == 'missing': file.unlink()
                elif kind == 'tampered': file.write_bytes(b'export const helper=2;\n')
                elif kind == 'size': data['deliverySupport']['tools/ui/helper.mjs']['bytes'] += 1
                else:
                    file.rename(file.with_name('actual.mjs'));file.symlink_to('actual.mjs')
                with self.assertRaises(ValueError): bootstrap.verify_delivery_support(root, data)
                with self.assertRaises(ValueError): package.delivery_support_sources(data, root)

    def test_path_and_metadata_controls_are_checked_before_file_reads(self):
        bad = ['../outside.mjs', '/data/saves/characters.json', 'tools/../outside.mjs',
               'tools/.env', 'tools/ui//helper.mjs', 'tools/source_world_python.json']
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            for name in bad:
                with self.subTest(name=name), self.assertRaises(ValueError):
                    bootstrap.verify_delivery_support(root, {'deliverySupport': {name: pin(b'')}})
            for row in [{'bytes': True, 'sha256': '0'*64}, {'bytes': 1, 'sha256': 'F'*64},
                        {'bytes': 1, 'sha256': '0'*64, 'extra': True}]:
                with self.assertRaises(ValueError):
                    bootstrap.verify_delivery_support(root, {'deliverySupport': {'tools/ui/helper.mjs': row}})
            for value in [None, [], {}]:
                with self.assertRaises(ValueError):
                    bootstrap.verify_delivery_support(root, {'content': {'format': 'oc2-source-world-content-v2'}, 'deliverySupport': value})

    def test_legacy_without_source_world_keeps_its_existing_support_contract(self):
        prior=package.legacy_delivery_support_sources()
        self.assertEqual(package.delivery_support_sources(None), prior)
        self.assertEqual(package.delivery_support_sources({'content': {}}), prior)
        self.assertIn('tools/creation_control/source_pose_writer_v1.mjs', prior)
        self.assertIn('deploy/creation_control/race_actor_pose_v1.mjs', prior)

    def test_actual_context_copy_consumes_only_the_verified_map_for_support(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder).resolve();data=self.fixture(root);(root/'deploy').mkdir()
            (root/'tools/source_world_python.json').write_text(json.dumps(data))
            archive=root/'private.tar.gz'
            with tarfile.open(archive, 'w:gz') as tar:
                raw=json.dumps({'pythonFiles': {}}).encode();info=tarfile.TarInfo('bundle-manifest.json');info.size=len(raw);tar.addfile(info,io.BytesIO(raw))
            digest=hashlib.sha256(archive.read_bytes()).hexdigest()
            archive.with_suffix('.gz.receipt.json').write_text(json.dumps({'sha256':digest}))
            destination=root/'backups/deployment/context'
            real_copy=shutil.copyfile
            def copy(source, target):
                relative=Path(source).relative_to(root).as_posix()
                if relative.startswith('tools/'):
                    self.assertIn(relative, {'tools/source_world_python.json', 'tools/ui/helper.mjs'})
                if Path(source).is_file(): return real_copy(source,target)
                Path(target).write_bytes(b'fixture host file\n')
            with mock.patch.object(package,'ROOT',root), mock.patch.object(package,'python_closure',return_value=[]), mock.patch.object(package.shutil,'copyfile',side_effect=copy):
                result=package.build_context(archive,destination)
            self.assertEqual((destination/'tools/ui/helper.mjs').read_bytes(),(root/'tools/ui/helper.mjs').read_bytes())
            self.assertEqual(result['fileSHA256']['tools/ui/helper.mjs'],data['deliverySupport']['tools/ui/helper.mjs']['sha256'])
            self.assertFalse((destination/'tools/preview').exists())


if __name__ == '__main__': unittest.main()
