import json
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from server import share_expiry, share_manager
from server.deployer import VercelDeployer


class ShareExpiryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.config = self.root / 'config'
        self.app = self.root / 'app'
        self.write('app/portal/shell.js', '/* __READIFY_DATA_START__ */{}/* __READIFY_DATA_END__ */')
        self.write('app/portal/index.html', 'portal')
        self.write('config/vercel.json', json.dumps({'projectId': 'test', 'orgId': 'team', 'staticDomain': 'share.example.com'}))
        self.write('data/settings.json', json.dumps({'staticDomain': 'share.example.com'}))
        for name in ['expired', 'active', 'permanent']:
            payload = {'projectId': 'demo', 'pageId': name, 'version': 'v1', 'shareType': 'static', 'zipFilename': name + '.zip'}
            for prefix in ['shares/', 'data/published-static/shares/']:
                self.write(prefix + name + '-static.html', '<script>window.__READIFY_SHARE__ = ' + json.dumps(payload) + ';</script>')
                self.write(prefix + name + '.zip', name)
            self.write('data/published-static/src/pages/demo/' + name + '/v1/index.html', '<img src="/assets/' + name + '.svg"><img src="/assets/shared.svg">')
            self.write('data/published-static/assets/' + name + '.svg', name)
        self.write('data/published-static/assets/shared.svg', 'shared')
        self.write('data/published-static/.share-access.json', json.dumps({
            'expired-static.html': {'expiresAt': 1},
            'active-static.html': {'expiresAt': 9999999999999},
            'permanent-static.html': {'expiresAt': None}}))

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def test_sweep_removes_expired_cloud_resources_preserves_shared_assets_and_history(self):
        uploads = []

        def run(command, **kwargs):
            if command[-1] != '--prota-check':
                content = Path(command[-1]) / '.vercel/output/functions/share.func/content'
                uploads.append(content)
                self.assertFalse((content / 'assets/expired.svg').exists())
                self.assertFalse((content / 'shares/expired.zip').exists())
                self.assertFalse((content / 'src/pages/demo/expired').exists())
                for name in ['active', 'permanent']:
                    self.assertTrue((content / ('shares/' + name + '-static.html')).is_file())
                    self.assertTrue((content / ('assets/' + name + '.svg')).is_file())
                self.assertTrue((content / 'assets/shared.svg').is_file())
            return SimpleNamespace(returncode=0, stdout='https://current.vercel.app', stderr='')

        with patch('server.deployer.workspace.CONFIG_DIR', self.config), \
                patch('server.deployer.shutil.which', return_value='/fixture/node'), \
                patch('server.deployer.opt_in_large_functions'), \
                patch('server.deployer.subprocess.run', side_effect=run), \
                patch('server.deployment_retention.schedule_cleanup'), \
                patch.object(share_manager, 'VercelDeployer', side_effect=lambda root: VercelDeployer(root, self.app)):
            self.assertEqual(share_expiry.sweep(self.root), 1)
            self.assertEqual(share_expiry.sweep(self.root), 0)
        self.assertEqual(len(uploads), 1)
        records = {r['id']: r for r in share_manager.inventory(self.root)}
        self.assertEqual(records['expired-static.html']['status'], 'expired')
        self.assertIn('cleanedAt', records['expired-static.html'])
        self.assertTrue((self.root / 'data/share-retention-pending.json').is_file())

    def test_failed_publish_preserves_snapshot_and_retries(self):
        before = (self.root / 'data/published-static/.share-access.json').read_bytes()
        with patch.object(share_manager.VercelDeployer, 'deploy', side_effect=OSError('offline')) as deploy:
            for _ in range(2):
                with self.assertRaises(OSError):
                    share_expiry.sweep(self.root)
            self.assertEqual(deploy.call_count, 2)
        self.assertEqual((self.root / 'data/published-static/.share-access.json').read_bytes(), before)
        self.assertTrue((self.root / 'shares/expired-static.html').is_file())

    def test_last_share_expiry_leaves_no_business_content_or_access_grants(self):
        policies = json.loads((self.root / 'data/published-static/.share-access.json').read_text())
        for policy in policies.values():
            policy['expiresAt'] = 1
        self.write('data/published-static/.share-access.json', json.dumps(policies))

        def run(command, **kwargs):
            if command[-1] != '--prota-check':
                function = Path(command[-1]) / '.vercel/output/functions/share.func'
                self.assertEqual(list((function / 'content').iterdir()), [])
                self.assertEqual(json.loads((function / 'access.json').read_text())['shares'], [])
            return SimpleNamespace(returncode=0, stdout='https://current.vercel.app', stderr='')

        with patch('server.deployer.workspace.CONFIG_DIR', self.config), \
                patch('server.deployer.shutil.which', return_value='/fixture/node'), \
                patch('server.deployer.opt_in_large_functions'), \
                patch('server.deployer.subprocess.run', side_effect=run), \
                patch('server.deployment_retention.schedule_cleanup'), \
                patch.object(share_manager, 'VercelDeployer', side_effect=lambda root: VercelDeployer(root, self.app)):
            self.assertEqual(share_expiry.sweep(self.root), 3)
        self.assertTrue(all(r['status'] == 'expired' for r in share_manager.inventory(self.root)))

    def test_cleanup_retry_survives_restart_without_republishing(self):
        self.write('data/published-static/.share-access.json', '{}')
        config = json.loads((self.config / 'vercel.json').read_text())
        self.write('data/share-retention-pending.json', json.dumps(config))
        with patch('server.deployer.workspace.CONFIG_DIR', self.config), \
                patch('server.deployment_retention.schedule_cleanup') as schedule, \
                patch.object(share_manager.VercelDeployer, 'deploy') as deploy:
            self.assertEqual(share_expiry.sweep(self.root), 0)
            schedule.assert_called_once_with(config, '', self.root)
            deploy.assert_not_called()

    def test_worker_sweeps_on_start_and_retries_after_failure(self):
        stop = threading.Event()
        calls = []

        def sweep(root):
            calls.append(root)
            if len(calls) == 1:
                raise OSError('offline')
            stop.set()

        with patch.object(share_expiry, 'sweep', side_effect=sweep):
            worker = share_expiry.start_worker(lambda: self.root, interval=0.001, stop=stop)
            worker.join(timeout=2)
        stop.set()
        self.assertFalse(worker.is_alive())
        self.assertEqual(calls, [self.root, self.root])


if __name__ == '__main__':
    unittest.main()
