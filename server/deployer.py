"""Publish allowlisted snapshots behind a private Vercel access gateway, without Git."""
import json
import logging
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import socket
import tempfile
import time
import threading
import urllib.parse
import urllib.request
import urllib.error

try:
    from server import workspace
except ImportError:
    import workspace

logger = logging.getLogger('readify.deployer')
_publish_lock = threading.RLock()
EMPTY_DATA = {'projects': [], 'activeProjectId': None, 'activePageId': None}


def share_payload(file):
    text = Path(file).read_text(encoding='utf-8')
    match = re.search(r'window\.__READIFY_SHARE__\s*=\s*', text)
    if match:
        # HTML escapes the slash in closing tags to prevent script injection.
        return json.JSONDecoder().raw_decode(text[match.end():].replace('\\/', '/'))[0]
    match = re.search(r'<script[^>]*id="shareData"[^>]*>(.*?)</script>', text, re.S)
    if match:
        return json.loads(match.group(1))
    raise ValueError(f'分享元数据无法识别，请重新生成：{Path(file).name}')


def share_zip_filenames(payload):
    pages = (payload.get('pages') or []) if payload.get('mode') == 'folder' else [payload]
    return {page['zipFilename'] for page in [payload, *pages] if page.get('zipFilename')}


def withdraw_snapshot(static, filenames):
    """Remove both link layouts, downloads and page resources no remaining share uses."""
    static = Path(static)
    removed, remaining = [], []
    for file in (static / 'shares').glob('*.html'):
        payload = share_payload(file)
        (removed if file.name in filenames else remaining).append(payload)
    def pages(payloads):
        result = set()
        for payload in payloads:
            for page in (payload.get('pages') or []) if payload.get('mode') == 'folder' else [payload]:
                project = payload.get('projectId')
                page_id = page.get('pageId') or page.get('id')
                version = page.get('version')
                if not all(isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_-]+', value) for value in [project, page_id]) or not re.fullmatch(r'v\d+', str(version)):
                    raise ValueError('历史分享页面标识无效，请先修复再撤回。')
                result.add(f'src/pages/{project}/{page_id}/{version}')
        return result
    kept = pages(remaining)
    for relative in pages(removed) - kept:
        shutil.rmtree(static / relative, ignore_errors=True)
        page_dir = relative.rsplit('/', 1)[0]
        if not any(path.startswith(page_dir + '/') for path in kept):
            shutil.rmtree(static / page_dir / 'docs', ignore_errors=True)
    kept_zips = set().union(*(share_zip_filenames(item) for item in remaining))
    for filename in filenames:
        if Path(filename).name != filename or not filename.endswith('.html'):
            raise ValueError('分享文件名无效。')
        for relative in [filename, 'shares/' + filename]:
            (static / relative).unlink(missing_ok=True)
        shutil.rmtree(static / '.mcp' / filename, ignore_errors=True)
    for payload in removed:
        for zipped in share_zip_filenames(payload) - kept_zips:
            if Path(zipped).name == zipped:
                for relative in [zipped, 'shares/' + zipped]:
                    (static / relative).unlink(missing_ok=True)
    from server.canvas_runtime_package import HASH, SNAPSHOT_PATH
    def canvas_refs(payloads):
        runtimes, snapshots = set(), set()
        for payload in payloads:
            for page in payload.get('pages', []) if payload.get('mode') == 'folder' else [payload]:
                runtime_hash = page.get('canvasRuntimeHash', '')
                entry = page.get('canvasEntryPath', '')
                if HASH.fullmatch(str(runtime_hash)):
                    runtimes.add(runtime_hash)
                match = SNAPSHOT_PATH.fullmatch(str(entry))
                if match:
                    snapshots.add(match[1])
        return runtimes, snapshots
    old_runtimes, old_snapshots = canvas_refs(removed)
    kept_runtimes, kept_snapshots = canvas_refs(remaining)
    for runtime_hash in old_runtimes - kept_runtimes:
        shutil.rmtree(static / '__prota_runtime' / runtime_hash, ignore_errors=True)
    for snapshot_hash in old_snapshots - kept_snapshots:
        shutil.rmtree(static / '__prota_canvas' / snapshot_hash, ignore_errors=True)
    from server.mcp_context import prune_private
    prune_private(static)


def safe_relative(value):
    value = urllib.parse.unquote(str(value).split('?', 1)[0].split('#', 1)[0]).lstrip('/')
    p = PurePosixPath(value)
    if not value or '\\' in value or any(part in {'.', '..'} or part.startswith('.') for part in p.parts):
        raise ValueError('发布资源路径无效。')
    return p.as_posix()


def read_vercel_auth():
    token = os.environ.get('VERCEL_TOKEN')
    team = os.environ.get('VERCEL_ORG_ID')
    candidates = [Path.home() / 'Library/Application Support/com.vercel.cli',
                  Path.home() / '.local/share/com.vercel.cli', Path.home() / '.config/com.vercel.cli']
    if os.name == 'nt':
        appdata = Path(os.environ.get('APPDATA', str(Path.home() / 'AppData/Roaming')))
        candidates.insert(0, Path(os.environ.get('XDG_DATA_HOME', str(appdata / 'xdg.data'))) / 'com.vercel.cli')
        candidates.insert(1, Path(os.environ.get('XDG_CONFIG_HOME', str(appdata / 'xdg.config'))) / 'com.vercel.cli')
    for directory in candidates:
        if not token and (directory / 'auth.json').is_file():
            token = json.loads((directory / 'auth.json').read_text()).get('token')
        if not team and (directory / 'config.json').is_file():
            team = json.loads((directory / 'config.json').read_text()).get('currentTeam')
    if not token:
        raise ValueError('请在产品的「设置 → 分享配置」中连接 Vercel，然后重新发布。')
    return token, team


def _node_is_usable(candidate):
    if not candidate:
        return False
    # Allow unit tests to pass mocked/synthetic paths without spawning a probe.
    if not os.path.isfile(candidate):
        return True
    try:
        probe = subprocess.run([candidate, '--version'], capture_output=True, text=True, timeout=5,
                               creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        return probe.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def resolve_node_executable():
    primary = shutil.which('node')
    if primary and _node_is_usable(primary):
        return primary
    exe = 'node.exe' if os.name == 'nt' else 'node'
    candidates = []
    for entry in os.environ.get('PATH', '').split(os.pathsep):
        if entry:
            candidates.append(os.path.join(entry, exe))
    if os.name != 'nt':
        candidates.extend([
            str(workspace.APP_ROOT / 'runtime/node/bin/node'),
            str(workspace.CONFIG_DIR / 'runtime/node/bin/node'),
            '/opt/homebrew/bin/node',
            '/usr/local/bin/node',
        ])
    seen = {primary} if primary else set()
    for candidate in candidates:
        if not candidate or candidate in seen:
            continue
        seen.add(candidate)
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK) and _node_is_usable(candidate):
            if primary:
                logger.warning('检测到失效的 Node 运行时 %s，已自动切换至 %s', primary, candidate)
            return candidate
    return None


def with_node_on_path(env, node):
    updated = dict(env)
    if not node:
        return updated
    node_dir = os.path.dirname(node)
    if not node_dir:
        return updated
    parts = [p for p in updated.get('PATH', '').split(os.pathsep) if p and p != node_dir]
    updated['PATH'] = os.pathsep.join([node_dir, *parts])
    return updated


def deployment_environment():
    env = dict(os.environ)
    # Match the system network configuration used by the authenticated API.
    system = getattr(urllib.request, 'getproxies_macosx_sysconf', lambda: {})()
    proxies = system or urllib.request.getproxies()
    for protocol in ['http', 'https']:
        proxy = proxies.get(protocol)
        if not proxy:
            continue
        current = env.get(protocol.upper() + '_PROXY') or env.get(protocol + '_proxy')
        usable = True
        if current:
            parsed = urllib.parse.urlsplit(current)
            if parsed.hostname in {'localhost', '127.0.0.1', '::1'}:
                try:
                    with socket.create_connection((parsed.hostname, parsed.port), timeout=1):
                        pass
                except OSError:
                    usable = False
        if not current or not usable:
            env[protocol.upper() + '_PROXY'] = env[protocol + '_proxy'] = proxy
    return env


def vercel_api(endpoint, token, team=None, method='GET', data=None, timeout=30):
    suffix = ('&' if '?' in endpoint else '?') + urllib.parse.urlencode({'teamId': team}) if team else ''
    request = urllib.request.Request('https://api.vercel.com' + endpoint + suffix,
                                    data=json.dumps(data).encode() if data is not None else None,
                                    headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'}, method=method)
    try:
        env = deployment_environment()
        proxies = {protocol: env[protocol + '_proxy'] for protocol in ['http', 'https'] if env.get(protocol + '_proxy')}
        opener = urllib.request.build_opener(urllib.request.ProxyHandler(proxies)) if proxies else urllib.request.build_opener()
        with opener.open(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        if exc.code in {401, 403}:
            try:
                body = exc.read().decode('utf-8', 'replace').replace(' ', '')
            except Exception:
                body = ''
            # Vercel returns 403 invalidToken for expired OAuth access tokens,
            # which must trigger the same CLI refresh path as 401.
            if exc.code == 401 or '"invalidToken":true' in body:
                raise ValueError('Vercel 登录已失效，请在「设置 → 分享配置」中重新连接。') from None
            raise ValueError('当前 Vercel 账号没有访问权限，请检查账号、团队及项目权限。') from None
        raise ValueError(f'Vercel 请求失败（HTTP {exc.code}），请检查项目配置。') from None


def configure_vercel(domain, project_id=None):
    """Read-only discovery, then persist a link outside both source and business data."""
    token, team = read_vercel_auth()
    selected = None
    pagination = None
    while True:
        query = '/v9/projects?limit=100' + (f'&until={pagination}' if pagination else '')
        result = vercel_api(query, token, team)
        for project in result.get('projects', []):
            if project_id and project['id'] != project_id and project['name'] != project_id:
                continue
            domains = vercel_api('/v9/projects/' + project['id'] + '/domains?limit=100', token, team)
            if domain in [entry['name'] for entry in domains.get('domains', [])]:
                selected = project
                break
        if selected or not result.get('pagination', {}).get('next'):
            break
        pagination = result['pagination']['next']
    if not selected:
        raise ValueError('当前 Vercel 账号下没有绑定该分享域名的项目，请检查登录账号和团队。')
    config = {'projectId': selected['id'], 'orgId': selected['accountId'],
              'projectName': selected['name'], 'staticDomain': domain}
    workspace.atomic_json(workspace.CONFIG_DIR / 'vercel.json', config)
    return config


def opt_in_large_functions():
    """Raise Vercel's 250mb function ceiling; gateway content grows with every share."""
    try:
        token, team = read_vercel_auth()
        config = json.loads((workspace.CONFIG_DIR / 'vercel.json').read_text())
        vercel_api(f"/v10/projects/{config['projectId']}/env?upsert=true", token, team, method='POST',
                   data={'key': 'VERCEL_SUPPORT_LARGE_FUNCTIONS', 'value': '1', 'type': 'plain',
                         'target': ['production', 'preview']})
    except Exception as error:
        logger.warning('未能开启 Vercel 大函数支持，整体分享内容超过 250mb 时部署将失败：%s', error)


def run_upload(command, env, report):
    # Follow the CLI's stderr without exposing project URLs or secrets to the UI.
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / 'upload.log'
        stop = threading.Event()

        def follow():
            with path.open('r', errors='replace') as log:
                while not stop.wait(0.4):
                    for line in log:
                        if 'Uploading [' in line:
                            bar = re.search(r'Uploading \[([=]+)(-*)\]', line)
                            if bar:
                                report(60 + 25 * len(bar[1]) // (len(bar[1]) + len(bar[2])), '正在上传')
                        elif 'Building' in line or 'Queued' in line:
                            report(88, '云端构建中')
                        elif 'Aliased:' in line:
                            report(92, '确认分享地址')

        with path.open('wb') as output:
            watcher = threading.Thread(target=follow, daemon=True)
            watcher.start()
            try:
                result = subprocess.run(command, env=env, stdout=subprocess.PIPE, stderr=output,
                                        text=True, errors='replace', timeout=300,
                                        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            finally:
                stop.set()
                watcher.join()
        if getattr(result, 'stderr', None) is None:
            result.stderr = path.read_text(errors='replace')
        return result


def upload_release(command, env, report):
    """Retry only transport failures before Vercel acknowledges a deployment."""
    for attempt in range(3):
        report(60, '正在发布' if not attempt else f'正在重传（{attempt}/2）')
        try:
            result = run_upload(command, env, report)
        except subprocess.TimeoutExpired:
            raise RuntimeError('发布超时，暂时无法确认结果。请检查分享链接后再重试。') from None
        log = result.stderr or ''
        if (not result.returncode or attempt == 2 or getattr(result, 'stdout', '') or
                re.search(r'Inspect:|Production:|Building|Queued|401|403|429|unauthorized|forbidden|invalid token|size limit', log, re.I) or
                not re.search(r'fetch failed|operation was aborted|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up', log, re.I)):
            return result
        report(60, '网络中断，准备重传')
        time.sleep(2 ** attempt)


class VercelDeployer:
    report = staticmethod(lambda percent, stage: None)

    def __init__(self, project_root, application_root=None):
        self.root = Path(project_root).resolve()
        self.app = Path(application_root or workspace.APP_ROOT).resolve()
        settings = self.root / 'data/settings.json'
        self.settings = json.loads(settings.read_text()) if settings.is_file() else {}

    def _copy(self, source_root, relative, static):
        relative = safe_relative(relative)
        source = source_root / relative
        if not source.exists() and source_root == self.root:
            archived = self.root / 'data/share-archive'
            if (archived / relative).exists():
                return self._copy(archived, relative, static)
        if not source.exists():
            raise ValueError(f'发布资源缺失：{relative}')
        if source.is_symlink() or source_root not in source.resolve().parents or any(
                parent.is_symlink() for parent in source.parents if parent != source_root and source_root in parent.parents):
            raise ValueError(f'发布资源不能包含符号链接：{relative}')
        destination = static / relative
        if source.is_dir():
            for file in source.rglob('*'):
                if file.is_symlink():
                    raise ValueError(f'发布资源不能包含符号链接：{relative}')
                if file.is_file() and not any(p.startswith('.') or p in {'node_modules', '__pycache__'} for p in file.relative_to(source).parts):
                    self._copy(source_root, file.relative_to(source_root).as_posix(), static)
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, destination)

    def restore_published_canvases(self, static):
        from server.canvas_runtime_package import stage_web_runtime, verify_canvas_snapshot
        for file in sorted((static / 'shares').glob('*-static.html')):
            payload = share_payload(file)
            manifest_file = static / '.mcp' / file.name / 'manifest.json'
            missing = set()
            if manifest_file.is_file():
                manifest = json.loads(manifest_file.read_text())
                missing = {resource['relativePath'] for resource in manifest['resources'].values()
                           if resource['source'] == 'content' and not (static / resource['relativePath']).is_file()}
            pages = payload.get('pages', []) if payload.get('mode') == 'folder' else [payload]
            for page in pages:
                entry = page.get('canvasEntryPath')
                if not entry:
                    continue
                entry = safe_relative(entry)
                version_dir = Path(entry).parent
                docs_dir = version_dir.parent / 'docs'
                missing_docs = any(path.startswith(docs_dir.as_posix() + '/') for path in missing)
                if (static / entry).is_file() and not missing_docs and not any(
                        path.startswith(version_dir.as_posix() + '/') for path in missing):
                    continue
                parts = [payload['projectId'], page.get('pageId') or page.get('id'), page['version']]
                try:
                    source = verify_canvas_snapshot(self.root, entry, parts, page.get('canvasRuntimeHash'))
                    source_root = self.root if source == self.root / version_dir else self.root / 'data/share-archive'
                    self._copy(source_root, version_dir.as_posix(), static)
                    if (source_root / docs_dir).is_dir() and (missing_docs or any(
                            page.get(key) for key in ('documents', 'prdContent', 'diagrams', 'mindmaps'))):
                        self._copy(source_root, docs_dir.as_posix(), static)
                    stage_web_runtime(self.root, static, static / version_dir, page, self.app)
                except (OSError, ValueError) as error:
                    raise ValueError(f'无法恢复历史分享 {file.name} 的画布快照：{entry}（{error}）') from error
                logger.warning('已从归档恢复历史分享 %s 的画布快照：%s', file.name, entry)

    def prepare(self, directory, share_files, *, revoke_files=None):
        """Build Output API v3. Only explicitly shared pages enter this snapshot."""
        directory = Path(directory).resolve()
        static = directory / '.vercel/output/static'
        static.mkdir(parents=True)
        previous = self.root / 'data/published-static'
        if previous.is_dir():
            if previous.is_symlink() or any(path.is_symlink() for path in previous.rglob('*')):
                raise ValueError('已发布快照不能包含符号链接。')
            shutil.copytree(previous, static, dirs_exist_ok=True)
        self._copy(self.app, 'portal', static)
        # Product frontend defaults must never disclose the local project index.
        shell = static / 'portal/shell.js'
        shell.write_text(re.sub(r'(?<=/\* __READIFY_DATA_START__ \*/).*?(?=/\* __READIFY_DATA_END__ \*/)',
                               json.dumps(EMPTY_DATA) + ' ', shell.read_text(), flags=re.S))
        pending_file = self.root / 'data/share-access.json'
        pending = json.loads(pending_file.read_text()) if pending_file.is_file() else {}
        shared = []
        cached = set()
        for file in share_files:
            file = Path(file).resolve()
            relative = file.relative_to(self.root).as_posix()
            if not relative.startswith('shares/') or not file.name.endswith('-static.html'):
                raise ValueError('只能部署明确生成的静态分享文件。')
            policy = pending.get(file.name, {})
            token_hash = policy.get('mcpTokenHash')
            draft = self.root / 'data/share-mcp-drafts' / token_hash if token_hash else None
            if draft and (draft / 'policy.json').is_file():
                if draft.is_symlink() or any(path.is_symlink() for path in draft.rglob('*')):
                    raise ValueError('MCP 草稿不能包含符号链接。')
                saved_policy = json.loads((draft / 'policy.json').read_text())
                if saved_policy.get('mcpTokenHash') != token_hash or not (draft / 'content/shares' / file.name).is_file():
                    raise ValueError('MCP 重试草稿校验失败。')
                if saved_policy.get('mcpDomain', self.settings.get('staticDomain')) != self.settings.get('staticDomain'):
                    raise ValueError('分享域名已变化，请恢复原域名重试，或重新创建分享。')
                frozen = share_payload(draft / 'content/shares' / file.name)
                for page in frozen.get('pages', []) if frozen.get('mode') == 'folder' else [frozen]:
                    page_id = page.get('pageId') or page.get('id')
                    relative_page = safe_relative(f"src/pages/{frozen['projectId']}/{page_id}/{page['version']}")
                    if not page.get('canvasEntryPath'):
                        shutil.rmtree(static / relative_page, ignore_errors=True)
                shutil.copytree(draft / 'content', static, dirs_exist_ok=True)
                cached.add(file.name)
                shared.append(relative)
                continue
            payload = share_payload(file)
            from server.canvas_runtime_package import pin_share_pages
            pin_share_pages(self.root, payload, self.app)
            self._copy(self.root, relative, static)
            # Support both historical URL layouts without changing filenames.
            shutil.copy2(static / relative, static / file.name)
            pages = payload.get('pages') if payload.get('mode') == 'folder' else [payload]
            for page in pages or []:
                project = payload.get('projectId')
                page_id = page.get('pageId') or page.get('id')
                version = page.get('version')
                if not all(isinstance(s, str) and re.fullmatch(r'[A-Za-z0-9_-]+', s) for s in [project, page_id]) or not re.fullmatch(r'v\d+', str(version)):
                    raise ValueError(f'分享页面标识无效：{file.name}')
                relative_page = f'src/pages/{project}/{page_id}/{version}'
                if page.get('canvasEntryPath'):
                    frozen_page = str(Path(page['canvasEntryPath']).parent).replace('\\', '/')
                    self._copy(self.root, frozen_page, static)
                    from server.canvas_runtime_package import stage_web_runtime
                    stage_web_runtime(self.root, static, static / frozen_page, page, self.app)
                else:
                    shutil.rmtree(static / relative_page, ignore_errors=True)
                    self._copy(self.root, relative_page, static)
                page_prefix = str(Path(page['canvasEntryPath']).parents[1]).replace('\\', '/') if page.get('canvasEntryPath') else f'src/pages/{project}/{page_id}'
                documents = page.get('documents') or []
                for document in documents:
                    doc_path = safe_relative(document.get('path', ''))
                    if not doc_path.startswith(page_prefix + '/'):
                        raise ValueError('分享文档不属于选定页面。')
                    if (self.root / doc_path).is_file() or (self.root / 'data/share-archive' / doc_path).is_file():
                        self._copy(self.root, doc_path, static)
                    else:
                        logger.warning('历史分享引用了已缺失的文档：%s', doc_path)
                # PRD images and diagrams are page-scoped, never project-wide.
                docs = self.root / page_prefix / 'docs'
                if not docs.is_dir() and (self.root / 'data/share-archive' / page_prefix / 'docs').is_dir():
                    docs = self.root / 'data/share-archive' / page_prefix / 'docs'
                if docs.is_dir() and (documents or page.get('prdContent') or page.get('diagrams') or page.get('mindmaps')):
                    self._copy(self.root, page_prefix + '/docs', static)
            if any(page.get('canvasRuntimeHash') for page in pages or []):
                from server.bridge import build_share_page_html
                for target in [static / relative, static / file.name]:
                    target.write_text(build_share_page_html(payload), encoding='utf-8')
            for zip_name in share_zip_filenames(payload):
                if Path(zip_name).name != zip_name or not zip_name.endswith('.zip'):
                    raise ValueError('下载包路径无效。')
                self._copy(self.root, 'shares/' + zip_name, static)
                shutil.copy2(static / 'shares' / zip_name, static / zip_name)
            shared.append(relative)
        # Follow referenced local assets/templates instead of copying the workspace.
        scanned = set()
        while True:
            pending = [p for p in static.rglob('*') if p.is_file() and '.mcp' not in p.relative_to(static).parts and p.suffix in {'.html', '.css', '.js', '.mjs', '.md'} and p not in scanned]
            if not pending:
                break
            for file in pending:
                scanned.add(file)
                text = file.read_text(encoding='utf-8', errors='replace')
                for ref in re.findall(r'''(?:["'(])((?:/|(?:\.\./)+)(?:[^\s"'<>`)]+))''', text):
                    parsed = urllib.parse.urlsplit(ref)
                    if parsed.netloc:
                        continue
                    path_text = parsed.path
                    relative = os.path.normpath(path_text.lstrip('/') if path_text.startswith('/') else str(file.parent.relative_to(static) / path_text)).replace(os.sep, '/')
                    if relative.startswith(('assets/', 'src/templates/')) and not (static / relative).exists():
                        source = self.root if relative.startswith('assets/') else self.app
                        if (source / relative).is_file():
                            self._copy(source, relative, static)
        (static / 'index.html').write_text('<!doctype html><meta charset="utf-8"><title>Prota Share</title><p>请使用收到的分享链接访问。</p>')
        from server.mcp_context import preserve_previous, build_context, prune_private
        pending_file = self.root / 'data/share-access.json'
        pending = json.loads(pending_file.read_text()) if pending_file.is_file() else {}
        for file in share_files:
            name = Path(file).name
            policy = pending.get(name, {})
            if policy.get('mcpTokenHash') and name not in cached:
                payload = share_payload(static / 'shares' / name)
                manifest = build_context(self.root, static, name, payload, self.app)
                self.freeze_draft(static, name, payload, manifest, policy)
            elif not policy.get('mcpTokenHash'):
                shutil.rmtree(static / '.mcp' / name, ignore_errors=True)
        if revoke_files:
            withdraw_snapshot(static, revoke_files)
        if previous.is_dir():
            self.restore_published_canvases(static)
        preserve_previous(previous, static)
        prune_private(static)
        workspace.atomic_json(directory / '.vercel/output/config.json', {'version': 3})
        # A private manifest remains outside the deployable output.
        workspace.atomic_json(directory / 'share-manifest.json', {'shares': shared})
        return static

    def freeze_draft(self, static, name, payload, manifest, policy):
        # Owner-local retry bytes; never deployed, and never re-read from working files.
        destination = self.root / 'data/share-mcp-drafts' / policy['mcpTokenHash']
        temporary = destination.with_name(destination.name + '-next')
        shutil.rmtree(temporary, ignore_errors=True)
        content = temporary / 'content'
        content.mkdir(parents=True)
        paths = {'shares/' + name, name}
        for page in payload.get('pages', []) if payload.get('mode') == 'folder' else [payload]:
            page_id = page.get('pageId') or page.get('id')
            prefix = str(Path(page['canvasEntryPath']).parents[1]).replace('\\', '/') + '/' if page.get('canvasEntryPath') else f"src/pages/{payload['projectId']}/{page_id}/"
            paths.add(prefix + page['version'])
            if page.get('canvasRuntimeHash'):
                paths.add('__prota_runtime/' + page['canvasRuntimeHash'])
                paths.add(str(Path(page['canvasEntryPath']).parent).replace('\\', '/'))
            if (static / prefix / 'docs').is_dir():
                paths.add(prefix + 'docs')
            paths.update(d['path'].lstrip('/') for d in page.get('documents', []))
        for zipped in share_zip_filenames(payload):
            paths.update([zipped, 'shares/' + zipped])
        paths.update(r['relativePath'] for r in manifest['resources'].values() if r['source'] == 'content')
        for relative in sorted(paths):
            if (static / relative).exists():
                self._copy(static, relative, content)
        shutil.copytree(static / '.mcp' / name, content / '.mcp' / name)
        workspace.atomic_json(temporary / 'policy.json', {**policy, 'mcpDomain': self.settings.get('staticDomain')})
        shutil.rmtree(destination, ignore_errors=True)
        temporary.rename(destination)

    def prepare_gateway(self, directory, static, selected_files):
        """Keep all published bytes private; emit exact resource grants per link."""
        try:
            from server.share_security import create_policy
        except ImportError:
            from share_security import create_policy
        directory, static = Path(directory), Path(static)
        policy_file = static / '.share-access.json'
        policies = json.loads(policy_file.read_text()) if policy_file.is_file() else {}
        pending_file = self.root / 'data/share-access.json'
        pending = json.loads(pending_file.read_text()) if pending_file.is_file() else {}
        for file in selected_files:
            name = Path(file).name
            if name in pending:
                policy = pending[name]
                token_hash = policy.get('mcpTokenHash')
                cached_policy = self.root / 'data/share-mcp-drafts' / str(token_hash) / 'policy.json'
                policies[name] = json.loads(cached_policy.read_text()) if token_hash and cached_policy.is_file() else policy
        function = directory / '.vercel/output/functions/share.func'
        function.mkdir(parents=True)
        shutil.copy2(Path(__file__).with_name('share_gateway.mjs'), function / 'handler.mjs')
        shutil.copy2(Path(__file__).with_name('share_gate_page.mjs'), function / 'share_gate_page.mjs')
        brand = function / 'brand'
        for relative in ['prota-logo-light.svg', 'pet/share-guardian.webp', 'pet/disconnected.webp', 'pet/failed.webp']:
            source = workspace.APP_ROOT / 'portal/assets/prota' / relative
            destination = brand / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, destination)
        if (static / '.mcp').is_dir():
            shutil.copytree(static / '.mcp', function / 'mcp-context')
        shutil.copytree(static, function / 'content', ignore=shutil.ignore_patterns('.share-access.json', '.mcp'))
        grants = []
        # Rebuild each allowlist from the published snapshot, never unpublished edits.
        for file in sorted((static / 'shares').glob('*-static.html')):
            if file.name not in policies:
                policies[file.name] = create_policy({'expiresInDays': 0})
            policy = policies[file.name]
            if policy.get('mcpTokenHash'):
                if not (function / 'mcp-context' / file.name / 'manifest.json').is_file():
                    raise ValueError('MCP 已发布快照缺失，请重新分享。')
                policy = {**policy, 'mcpSnapshot': file.name}
            with tempfile.TemporaryDirectory(prefix='share-grant-', dir=directory) as temporary:
                isolated = VercelDeployer(static, self.app).prepare(temporary, [file])
                files = sorted('/' + path.relative_to(isolated).as_posix()
                               for path in isolated.rglob('*') if path.is_file())
            grants.append({**policy, 'entries': ['/shares/' + file.name, '/' + file.name], 'files': files})
        # Assets may live outside page directories. Keep only the union needed by
        # remaining links, so expired covers/documents cannot accumulate forever.
        allowed = {path for grant in grants for path in grant['files']}
        for grant in grants:
            if grant.get('mcpSnapshot'):
                manifest_file = function / 'mcp-context' / grant['mcpSnapshot'] / 'manifest.json'
                manifest = json.loads(manifest_file.read_text())
                allowed.update('/' + resource['relativePath'] for resource in manifest['resources'].values()
                               if resource['source'] == 'content')
        content = function / 'content'
        for file in content.rglob('*'):
            if file.is_file() and '/' + file.relative_to(content).as_posix() not in allowed:
                file.unlink()
        for folder in sorted((path for path in content.rglob('*') if path.is_dir()),
                             key=lambda path: len(path.parts), reverse=True):
            if not any(folder.iterdir()):
                folder.rmdir()
        hashes = [grant['mcpTokenHash'] for grant in grants if grant.get('mcpTokenHash')]
        if len(hashes) != len(set(hashes)):
            raise ValueError('MCP 凭证不能用于多条分享，请重新创建分享。')
        workspace.atomic_json(function / 'access.json', {'shares': grants})
        policies = {file.name: policies[file.name] for file in (static / 'shares').glob('*-static.html')}
        if any(grant.get('mcpTokenHash') for grant in grants):
            node = resolve_node_executable()
            result = subprocess.run([node or 'node', str(self.app / 'scripts/build-share-mcp.mjs'), str(function / 'share_mcp.bundle.mjs')],
                                    env=with_node_on_path(os.environ, node), capture_output=True, text=True, timeout=60,
                                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            if result.returncode:
                detail = (result.stderr or result.stdout or '').strip()
                if detail:
                    logger.error('MCP 运行时构建失败（exit %s）: %s', result.returncode, detail[-1000:])
                if 'Library not loaded' in detail or 'dyld' in detail:
                    raise ValueError('本机 Node 运行时已损坏（可能刚升级过 Node），请关闭后重新打开 Prota 再重试。')
                raise ValueError('MCP 运行时构建失败，请运行 npm ci 后重试。')
        workspace.atomic_json(function / '.vc-config.json', {
            'runtime': 'nodejs22.x', 'handler': 'handler.mjs', 'launcherType': 'Nodejs',
            'supportsResponseStreaming': True, 'maxDuration': 60})
        workspace.atomic_json(directory / '.vercel/output/config.json', {
            'version': 3, 'routes': [{'src': '/(.*)', 'dest': '/share'}]})
        # Retained only in the local snapshot, never in public static output.
        workspace.atomic_json(directory / 'published-access.json', policies)
        shutil.rmtree(static)
        static.mkdir()
        return function / 'content'

    def deploy(self, file_path=None, project_id=None, page_id=None, version=None, page_versions=None, extra_files=None, revoke_files=None):
        if not self.settings.get('vercelAutoDeploy', True):
            raise ValueError('自动部署已关闭，文件已保存在本地；开启 Vercel 自动部署后再发布。')
        with _publish_lock:
            config_file = workspace.CONFIG_DIR / 'vercel.json'
            if not config_file.is_file():
                configure_vercel(self.settings.get('staticDomain', ''))
            config = json.loads(config_file.read_text())
            domain = self.settings.get('staticDomain', '')
            if config.get('staticDomain') != domain:
                raise ValueError('分享域名已变化，请重新配置 Vercel 项目后发布。')
            root = workspace.CONFIG_DIR / 'vercel-publish'
            root.mkdir(parents=True, exist_ok=True)
            # Previously shared static pages remain available on each deployment.
            previous = self.root / 'data/published-static'
            share_files = [] if revoke_files else ([Path(file_path)] if file_path else ([] if previous.is_dir() else sorted((self.root / 'shares').glob('*-static.html'))))
            if file_path and not revoke_files:
                name = Path(file_path).name
                pending_file = self.root / 'data/share-access.json'
                pending = json.loads(pending_file.read_text()) if pending_file.is_file() else {}
                published_file = previous / '.share-access.json'
                published = json.loads(published_file.read_text()) if published_file.is_file() else {}
                token_hash = pending.get(name, {}).get('mcpTokenHash')
                if token_hash and token_hash == published.get(name, {}).get('mcpTokenHash') and (previous / '.mcp' / name / 'manifest.json').is_file():
                    if published[name].get('mcpDomain', domain) != domain:
                        raise ValueError('分享域名已变化，请重新创建分享。')
                    # Response loss after a successful upload is an idempotent retry.
                    pending[name] = published[name]
                    workspace.atomic_json(pending_file, pending)
                    return 'https://' + domain
            with tempfile.TemporaryDirectory(prefix='release-', dir=root) as temporary:
                directory = Path(temporary)
                self.report(25, "整理分享文件")
                static = self.prepare(directory, share_files, revoke_files=revoke_files)
                self.report(40, "打包访问服务")
                static = self.prepare_gateway(directory, static, share_files)
                workspace.atomic_json(directory / '.vercel/project.json', {k: config[k] for k in ['projectId', 'orgId']})
                node = resolve_node_executable()
                if not node:
                    raise ValueError('运行环境尚未准备好，请关闭后重新双击 Prota，等待自动准备完成。')
                command = [node, str(self.app / 'scripts/vercel-cli.mjs')]
                env = with_node_on_path({**deployment_environment(), 'NO_COLOR': '1', 'VERCEL_ORG_ID': config['orgId'], 'VERCEL_PROJECT_ID': config['projectId'], 'VERCEL_SUPPORT_LARGE_FUNCTIONS': '1'}, node)
                self.report(50, "检查发布环境")
                dependency = subprocess.run([*command, '--prota-check'], env=env,
                                            capture_output=True, text=True, timeout=15,
                                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
                if dependency.returncode:
                    raise ValueError('分享工具尚未准备好，请关闭后重新双击 Prota，等待自动准备完成。')
                opt_in_large_functions()
                result = upload_release([*command, 'deploy', '--prebuilt', '--prod', '--yes', '--cwd', str(directory)], env, self.report)
                if result.returncode:
                    # CLI output may contain private project details: keep it local.
                    workspace.atomic_json(root / 'last-error.json', {'message': result.stderr[-8000:]})
                    if 'exceeds the maximum uncompressed size limit' in result.stderr:
                        raise RuntimeError('分享内容超过 Vercel 函数体积限制：大函数支持未开启成功，请在 Vercel 项目的环境变量设置中添加 VERCEL_SUPPORT_LARGE_FUNCTIONS=1 后重试。')
                    if re.search(r'401|invalid token|not logged in', result.stderr, re.I):
                        raise RuntimeError('Vercel 登录失效，请在设置中的分享配置重新连接。')
                    if re.search(r'429|rate limit', result.stderr, re.I):
                        raise RuntimeError('Vercel 请求过于频繁，请稍后重试。')
                    if re.search(r'fetch failed|operation was aborted|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up', result.stderr, re.I):
                        raise RuntimeError('连接 Vercel 时网络中断，请检查网络或代理后重试。')
                    raise RuntimeError('Vercel 部署失败，请检查本机登录和项目权限；本地数据未改变。诊断见本机配置目录 vercel-publish/last-error.json。')
                self.report(95, "保存发布记录")
                saved = self.root / 'data/published-static-next'
                if saved.exists():
                    shutil.rmtree(saved)
                shutil.copytree(static, saved)
                private = directory / '.vercel/output/functions/share.func/mcp-context'
                if private.is_dir():
                    shutil.copytree(private, saved / '.mcp')
                shutil.copy2(directory / 'published-access.json', saved / '.share-access.json')
                old = self.root / 'data/published-static-old'
                if old.exists():
                    shutil.rmtree(old)
                if previous.exists():
                    previous.rename(old)
                saved.rename(previous)
                if revoke_files:
                    # Durable retry: rollback deployments still contain the withdrawn bytes.
                    workspace.atomic_json(self.root / 'data/share-retention-pending.json', config)
                if old.exists():
                    shutil.rmtree(old)
                for file in share_files:
                    policy = json.loads((previous / '.share-access.json').read_text()).get(Path(file).name, {})
                    token_hash = policy.get('mcpTokenHash')
                    if token_hash:
                        shutil.rmtree(self.root / 'data/share-mcp-drafts' / token_hash, ignore_errors=True)
                url = (result.stdout.strip() or 'https://' + domain).splitlines()[-1]
                workspace.atomic_json(root / 'last-deployment.json', {'url': url, 'staticDomain': domain, 'shares': len(share_files)})
                try:
                    from server.deployment_retention import schedule_cleanup
                    schedule_cleanup(config, url, self.root)
                except Exception:
                    logger.warning('分享历史部署自动清理未启动，将在下次成功发布后重试。')
                return url


# Backwards-compatible import for integrations; this alias never invokes Git.
GitDeployer = VercelDeployer
