"""Remove expired published shares, then retry deletion of obsolete deployments.

Runs on bridge startup and every minute while the local service is available.
The cloud gateway enforces expiry independently, including while Prota is closed.
"""
import logging
from pathlib import Path
import threading
import time

from server import workspace
from server.deployer import _publish_lock
from server.share_manager import _lock, manage, read_json

logger = logging.getLogger('readify.share_expiry')


def sweep(root):
    root = Path(root)
    with _lock, _publish_lock:
        policies = read_json(root / 'data/published-static/.share-access.json')
        now = time.time() * 1000
        expired = [name for name, policy in policies.items()
                   if Path(name).name == name and name.endswith('-static.html')
                   and isinstance(policy.get('expiresAt'), (int, float))
                   and policy['expiresAt'] <= now
                   and (root / 'data/published-static/shares' / name).is_file()]
        # The management transaction preserves history and shared resources; a failed
        # deployment leaves the local snapshot untouched for the next attempt.
        for offset in range(0, len(expired), 500):
            manage(root, {'action': 'revoke', 'ids': expired[offset:offset + 500]}, expired=True)
        pending = root / 'data/share-retention-pending.json'
        if not expired and pending.is_file():
            config = read_json(workspace.CONFIG_DIR / 'vercel.json')
            if config and read_json(pending) == config:
                from server.deployment_retention import schedule_cleanup
                schedule_cleanup(config, '', root)
        return len(expired)


def start_worker(root_provider, locked=lambda: False, *, interval=60, stop=None):
    stop = stop or threading.Event()

    def work():
        while not stop.is_set():
            try:
                if not locked():
                    sweep(root_provider())
            except Exception:
                # Never include credentials or remote response bodies in logs.
                logger.warning('过期分享自动清理未完成，将在下一次巡检时重试。')
            stop.wait(interval)

    worker = threading.Thread(target=work, name='share-expiry', daemon=True)
    worker.start()
    return worker
