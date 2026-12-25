import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import citius
from graph import Fuseki, sync_graph, RESOURCE


def triple(word):
    return b'<' + RESOURCE + word + b'> <https://w3id.org/def/emolex#affects> <urn:entry> .\n'


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.temp = self.enterContext(tempfile.TemporaryDirectory())
        self.state = Path(self.temp)
        self.archive = self.state / 'emo.zip'
        with ZipFile(self.archive, 'w') as archive:
            archive.writestr('knowledge-graph.nt', triple(b'a') + triple(b'b'))
        self.live = triple(b'b') + triple(b'a')
        self.count = self.enterContext(patch.object(Fuseki, 'count', return_value=2))
        self.put = self.enterContext(patch.object(Fuseki, 'replace'))
        self.get = self.enterContext(patch.object(Fuseki, 'request', side_effect=self.export))

    def export(self, *args):
        Path(args[-1]).write_bytes(self.live)

    def test_equal_and_repeat(self):
        sync_graph(self.archive, self.state)
        sync_graph(self.archive, self.state)
        self.put.assert_not_called()
        self.get.assert_called_once()

    def test_changed_same_count(self):
        self.live = triple(b'c') + triple(b'a')
        sync_graph(self.archive, self.state, check=True)
        self.put.assert_not_called()
        sync_graph(self.archive, self.state)
        self.put.assert_called_once()
        self.assertTrue((self.state / 'graph.json').exists())

    def test_failed_load_not_marked(self):
        self.live = triple(b'c') + triple(b'a')
        self.put.side_effect = OSError
        with self.assertRaises(OSError):
            sync_graph(self.archive, self.state)
        self.assertFalse((self.state / 'graph.json').exists())

    def test_wrong_count_restores_previous(self):
        self.live = triple(b'c') + triple(b'a')
        self.count.side_effect = [2, 1, 2]
        with self.assertRaises(SystemExit):
            sync_graph(self.archive, self.state)
        self.assertEqual(self.put.call_count, 2)
        self.assertEqual(self.put.call_args.args[0].name, 'live.nt')
        self.assertFalse((self.state / 'graph.json').exists())

    def test_guard_other_project(self):
        labels = {citius.LABEL + 'project': 'other', citius.LABEL + 'project.working_dir': '/tmp',
                  citius.LABEL + 'project.config_files': '/tmp/docker-compose.yml'}
        found = {role: (role, role, labels) for role in ['frontend', 'backend']}
        with self.assertRaises(SystemExit):
            citius.compose_args(found)

    def test_credential_permissions(self):
        original = os.umask(0o077)
        try:
            path = self.state / 'settings'
            citius.write_private(path, 'test')
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        finally:
            os.umask(original)

    def test_verify_only_skips_deploy(self):
        with patch('sys.argv', ['citius.py', '--verify']), patch.object(citius, 'probe', return_value=None) as probe, \
                patch.object(citius, 'discover') as discover, patch.object(citius, 'sync_graph') as sync:
            citius.main()
            discover.assert_not_called()
            sync.assert_not_called()
            self.assertEqual(probe.call_count, 4)

    def test_public_failure_is_distinct(self):
        def probe(url):
            return 'timed out' if url.startswith('https:') else None
        with patch.object(citius, 'probe', side_effect=probe), patch.object(citius.time, 'sleep'):
            citius.verify(strict=False)
            with self.assertRaisesRegex(SystemExit, 'Local checks passed'):
                citius.verify()

    def test_probe_reports_cause(self):
        with patch.object(citius, 'urlopen', side_effect=TimeoutError('timed out')):
            self.assertIn('timed out', citius.probe(citius.PUBLIC))

    def test_public_http_error_still_fails_deployment(self):
        def probe(url):
            return 'HTTP 502' if url.startswith('https:') else None
        with patch.object(citius, 'probe', side_effect=probe), patch.object(citius.time, 'sleep'):
            with self.assertRaises(SystemExit):
                citius.verify(strict=False)

    def test_wrapped_timeout(self):
        with patch.object(citius, 'urlopen', side_effect=citius.URLError(TimeoutError())):
            self.assertEqual(citius.probe(citius.PUBLIC), 'timed out')
