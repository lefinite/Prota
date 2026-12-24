"""Workspace location and copy/verify/switch operations, shared by the bridge.

Application files and credentials never move with a workspace. Nothing switches
until the complete asset copy has been verified; the source is never deleted.
"""
import hashlib
from contextlib import closing
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import urllib.error
import uuid

APP_ROOT = Path(__file__).resolve().parent.parent
CONFIG_DIR = Path(os.environ.get('READIFY_CONFIG_DIR', str(Path.home() / '.config' / 'prota'))).expanduser()
CONFIG_PATH = CONFIG_DIR / 'workspace.json'
LOCK_PATH = CONFIG_DIR / 'workspace.lock'
ASSET_PATHS = ('src/pages', 'src/template-library', 'assets', 'shares', 'data/projects.json', 'data/settings.json',
               'data/agent-sessions', 'data/agent-uploads', 'data/agent-checkpoints', 'data/active-prd-context.json',
               'data/share-archive', 'data/published-static', 'data/share-management.json', 'data/share-retention-pending.json',
               'data/share-access.json', 'data/share-passwords.json', 'data/share-mcp-tokens.json', 'data/share-mcp-drafts',
               'data/user-edits.sqlite3', 'data/user-edit-assets')
_job = None
_mutex = threading.Lock()


def read_config():
    if not CONFIG_PATH.exists():
        return {}
    try:
        with CONFIG_PATH.open(encoding='utf-8') as stream:
            config = json.load(stream)
        if not isinstance(config, dict) or not isinstance(config.get('path'), str):
            raise ValueError('Invalid workspace configuration')
        return config
    except (OSError, ValueError):
        return {'path': str(CONFIG_DIR / 'unavailable-workspace'), 'configurationError': '存储配置无法读取，请打开有效工作区。'}


def workspace_root():
    configured = os.environ.get('READIFY_WORKSPACE') or read_config().get('path')
    if not configured:
        legacy = APP_ROOT / 'data/projects.json'
        if legacy.is_file() and json.loads(legacy.read_text(encoding='utf-8')).get('projects'):
            return APP_ROOT  # Existing installations retain the explicit migration flow.
        root = CONFIG_DIR / 'workspace'
        if not (root / 'workspace.json').exists():
            (root / 'src/pages').mkdir(parents=True, exist_ok=True)
            atomic_json(root / 'data/projects.json', {'projects': [], 'activeProjectId': None, 'activePageId': None})
            atomic_json(root / 'workspace.json', {'id': str(uuid.uuid4()), 'formatVersion': 1, 'createdAt': time.time()})
            write_metadata_snapshot(root, json.loads((root / 'data/projects.json').read_text()))
        atomic_json(CONFIG_PATH, {'path': str(root), 'updatedAt': time.time()})
        configured = str(root)
    root = Path(configured).expanduser().resolve()
    if configured and (not root.is_dir() or not (root / 'src/pages').is_dir() or not (root / 'data/projects.json').is_file()):
        raise ValueError('项目存放位置不可用，请重新连接磁盘或在设置中打开有效工作区。')
    if configured and root != APP_ROOT:
        try:
            manifest = json.loads((root / 'workspace.json').read_text(encoding='utf-8'))
            if manifest.get('formatVersion') != 1 or not manifest.get('id'):
                raise ValueError('Invalid workspace manifest')
        except (OSError, ValueError):
            raise ValueError('工作区清单无效，请在设置中打开有效工作区。')
    return root


def atomic_json(destination, payload):
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(destination.name + '.tmp')
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.chmod(0o600)
    os.replace(temporary, destination)


def status():
    config = read_config()
    try:
        root = workspace_root()
        error = None
    except (ValueError, OSError) as exc:
        root = Path(config.get('path') or APP_ROOT)
        error = str(exc)
    manifest = root / 'workspace.json'
    identity = str(root)
    if manifest.is_file():
        try:
            identity = json.loads(manifest.read_text(encoding='utf-8'))['id']
        except (ValueError, KeyError, OSError):
            error = '工作区清单损坏，请选择有效的工作区。'
    return {'defaultPath': str(CONFIG_DIR / 'workspace'), 'path': str(root), 'id': identity, 'legacy': root == APP_ROOT,
            'needsSetup': not bool(config.get('path')), 'available': error is None,
            'error': error, 'job': dict(_job) if _job else None}


def process_alive(pid):
    if os.name != 'nt':
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False
    # os.kill(pid, 0) can terminate a process on Windows. Query it instead.
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    handle = kernel.OpenProcess(0x1000, False, pid)
    if not handle:
        return ctypes.get_last_error() != 87  # Access denied is still a live process.
    try:
        code = wintypes.DWORD()
        return not kernel.GetExitCodeProcess(handle, ctypes.byref(code)) or code.value == 259
    finally:
        kernel.CloseHandle(handle)


def bridge_locked():
    if LOCK_PATH.exists():
        try:
            lease = json.loads(LOCK_PATH.read_text(encoding='utf-8'))
            if not process_alive(int(lease['pid'])):
                LOCK_PATH.unlink(missing_ok=True)
        except ProcessLookupError:
            LOCK_PATH.unlink(missing_ok=True)
        except (OSError, ValueError, KeyError):
            return True
    return bool(_job and _job.get('state') == 'running') or LOCK_PATH.exists()



WORKSPACE_AGENTS_MARKER = '<!-- prota-workspace-guidance:v2 -->'


def build_workspace_agents_guidance(app_root=None):
    app = Path(app_root or APP_ROOT).resolve()
    return f"""{WORKSPACE_AGENTS_MARKER}
# Prota 业务工作区规约

## 1. 运行上下文与路径隔离

- 程序安装目录：`{app}`
- 内置模板源：`{app / "src/templates"}`
- 一键建页 / 迭代 / 同步工具：`node {app}/tools/prota-page.mjs`
- 所有页面（`src/pages/`）、配置（`data/projects.json`）、会话、附件、PRD 与分享产物均写入**当前工作区**，不得修改程序安装目录源码或 `portal/shell.js`。

## 2. 统一无限画布创建与迭代

- 所有新建页面统一使用无限画布：`targetDevice: "canvas"`、`pageMode: "infinite-canvas"`。内部画板可按需求选用手机 H5（`390×844` / `412×915`）、桌面 Web（`1440×900`）、自定义尺寸或混合展示；**不要**复制旧版 `mobile-frame` / `web-frame` / `canvas-frame`，也**不要**复制编辑器运行文件。
- 优先使用工具一步完成建页与双配置同步（避免手改大型配置文件）：
  - 新建页面：`node {app}/tools/prota-page.mjs init-canvas --project <projectId> --page <pageId> --name "<页面名>"`
  - 迭代版本：`node {app}/tools/prota-page.mjs iterate --project <projectId> --page <pageId>`
  - 同步元数据：`node {app}/tools/prota-page.mjs sync`
- 无限画布布局、`edges` 连线与画板状态契约速查：`{app / "src/templates/infinite-canvas/AGENT-SPEC.md"}`（无需通读长篇 `README.md`）。
- 业务画板位于本版本 `boards/{{board_id}}/{{index.html,styles.css,app.js}}`，保持自包含、离线可运行、无跨版本引用，并在 `app.js` 中挂载 `window.ProtaBoardState`（`version: 1, capture(), restore(data)`）。
- 既有 `mobile` / `web` / `canvas-frame` 历史页面沿用原方式迭代，不批量改写。

## 3. 设计自由度与原型品质

- **未指定模板/风格时，禁止读取、浏览或套用任何设计系统模板或 Web 框架模板，也不要机械模仿无关历史页面**；充分发挥模型自身的审美构图、色彩排版与交互工程能力。
- 交付真实可操作的高完成度原型：完整交互闭环（筛选/搜索/切换/弹窗/抽屉/表单校验/状态联动）、贴近真实业务的丰富中文演示数据、清晰层级与细腻微交互，拒绝占位符与死按钮。
- 避免不必要的解释性副标题与冗长引导语，让布局与交互自解释（精简的是废话，不是削减功能与质感）。

## 4. 人工文案修改保护

- `data/user-edits.sqlite3` 与 `data/user-edit-assets/` 是长期恢复材料，禁止改写、删除或清理。
- 修改已有画板或布局时保留无关节点、稳定 ID 与用户未要求改动的文案。
"""


def sync_workspace_agents_guidance(root, app_root=None):
    root = Path(root)
    target = root / 'AGENTS.md'
    desired = build_workspace_agents_guidance(app_root)
    try:
        if target.is_file():
            existing = target.read_text(encoding='utf-8')
            is_managed = WORKSPACE_AGENTS_MARKER in existing or '## 当前工作区运行上下文' in existing
            if not is_managed or existing == desired:
                return False
        temporary = target.with_name(target.name + '.tmp')
        temporary.write_text(desired, encoding='utf-8')
        os.replace(temporary, target)
        return True
    except OSError:
        return False


def write_metadata_snapshot(root, data):
    """Keep both workspace metadata representations in sync without editing app code."""
    atomic_json(root / 'data/projects.snapshot.json', data)
    destination = root / 'portal/shell.js'
    destination.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2)
    destination.write_text('// Prota workspace metadata snapshot; application code stays in the installation.\nconst defaultData = ' + payload + ';\nif (typeof window !== "undefined") window.__PROTA_WORKSPACE_DATA__ = defaultData;\n', encoding='utf-8')


MAC_DIRECTORY_PICKER = """
ObjC.import('AppKit');
const app = $.NSApplication.sharedApplication;
app.setActivationPolicy($.NSApplicationActivationPolicyRegular);
const panel = $.NSOpenPanel.openPanel;
panel.message = '选择 Prota 项目存放位置';
panel.prompt = '选择';
panel.canChooseFiles = false;
panel.canChooseDirectories = true;
panel.canCreateDirectories = true;
panel.allowsMultipleSelection = false;
app.activateIgnoringOtherApps(true);
if (panel.runModal === $.NSModalResponseOK) ObjC.unwrap(panel.URL.path);
"""
_picker_lock = threading.Lock()


def native_directory():
    if not _picker_lock.acquire(blocking=False):
        raise ValueError('文件夹选择器已打开。')
    try:
        options = {'capture_output': True, 'encoding': 'utf-8', 'timeout': 120}
        if sys.platform == 'darwin':
            # Open the panel in this process, without Apple Events to another app.
            result = subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', MAC_DIRECTORY_PICKER], **options)
        elif sys.platform == 'win32':
            result = subprocess.run(['powershell', '-NoProfile', '-STA', '-Command',
                '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $picker=New-Object System.Windows.Forms.FolderBrowserDialog; if($picker.ShowDialog() -eq "OK"){$picker.SelectedPath}'], creationflags=subprocess.CREATE_NO_WINDOW, **options)
        else:
            result = subprocess.run(['zenity', '--file-selection', '--directory', '--title=选择 Prota 项目存放位置'], **options)
    except FileNotFoundError:
        raise ValueError('此环境没有系统文件夹选择器，请输入文件夹完整路径。') from None
    except subprocess.TimeoutExpired:
        raise ValueError('文件夹选择超时，请重试或输入完整路径。') from None
    finally:
        _picker_lock.release()
    if result.returncode != 0:
        if sys.platform not in {'darwin', 'win32'} and result.returncode == 1 and not result.stderr.strip():
            return None
        print(f'Workspace folder picker failed ({result.returncode}): {result.stderr.strip()}', file=sys.stderr)
        raise ValueError('无法打开系统文件夹选择器，请输入文件夹完整路径。')
    return result.stdout.removesuffix('\n') or None


def check_target(value, mode, source):
    if mode not in {'migrate', 'open', 'new'}:
        raise ValueError('未知的工作区操作。')
    if not value or not Path(value).expanduser().is_absolute():
        raise ValueError('请选择文件夹，或输入绝对路径。')
    target = Path(value).expanduser().resolve()
    if target == source or target in source.parents or source in target.parents:
        raise ValueError('目标与当前位置不能相同，也不能互为父子目录。')
    if target == APP_ROOT or target in APP_ROOT.parents or APP_ROOT in target.parents:
        raise ValueError('请选择程序目录以外的独立文件夹。')
    if mode == 'open':
        manifest = json.loads((target / 'workspace.json').read_text(encoding='utf-8'))
        if manifest.get('formatVersion') != 1 or not manifest.get('id'):
            raise ValueError('该目录不是支持的 Prota 工作区。')
        if not (target / 'src/pages').is_dir():
            raise ValueError('工作区页面目录缺失。')
        data = json.loads((target / 'data/projects.json').read_text(encoding='utf-8'))
        if not isinstance(data.get('projects'), list):
            raise ValueError('工作区项目索引无效。')
    elif target.exists() and (not target.is_dir() or any(target.iterdir())):
        if mode == 'migrate':
            raise ValueError('无法迁移：目标文件夹不是空文件夹（包括隐藏文件）。请选择一个干净的空文件夹。')
        raise ValueError('所选文件夹已有其他内容，且不是 Prota 项目文件夹。请选择空文件夹或之前使用的 Prota 文件夹。')
    parent = target if target.is_dir() else target.parent
    if not parent.is_dir() or not os.access(parent, os.W_OK):
        raise ValueError('目标位置不存在或不可写，请选择可写的文件夹。')
    return target


def asset_files(source):
    result = []
    for relative in ASSET_PATHS:
        item = source / relative
        if item.is_symlink():
            raise ValueError(f'资产包含符号链接，请先整理：{relative}')
        candidates = item.rglob('*') if item.is_dir() else [item] if item.is_file() else []
        for file in candidates:
            if file.is_symlink():
                raise ValueError(f'资产包含符号链接，请先整理：{file.relative_to(source)}')
            if file.is_file():
                result.append((file, file.relative_to(source), file.stat().st_size))
    return result


def plan(value, mode):
    if os.environ.get('READIFY_WORKSPACE'):
        raise ValueError('当前存储位置由 READIFY_WORKSPACE 指定。请移除该环境变量并重启 Prota，再从设置更改位置。')
    # Changing location never copies current assets. Reuse a valid workspace,
    # or initialize a blank one; let the normal target checks reject conflicts.
    if mode == 'switch':
        mode = 'open' if value and (Path(value).expanduser() / 'workspace.json').exists() else 'new'
    try:
        source = workspace_root()
    except (OSError, ValueError):
        if mode not in {'open', 'new'}:
            raise
        source = Path(read_config().get('path') or APP_ROOT).resolve()
    target = check_target(value, mode, source)
    files = asset_files(source) if mode == 'migrate' else []
    size = sum(size for _, _, size in files)
    if mode == 'migrate' and shutil.disk_usage(target.parent).free < size + 16 * 1024 * 1024:
        raise ValueError('目标磁盘空间不足，请更换位置或清理空间。')
    return {'source': str(source), 'target': str(target), 'mode': mode, 'files': len(files), 'bytes': size}


def agent_control(action):
    endpoint = f'http://127.0.0.1:{os.environ.get("READIFY_AGENT_PORT", "8081")}/api/agent/workspace/{action}'
    request = urllib.request.Request(endpoint, data=b'{}', headers={'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        raise ValueError('AI 服务尚未就绪或有任务正在运行，请结束任务后再更改位置。') from exc
    except urllib.error.URLError as exc:
        # No agent service is safe: there cannot be a running task in that service.
        if isinstance(exc.reason, ConnectionRefusedError):
            return None
        raise ValueError('无法确认 AI 任务状态，请检查本地 AI 服务后重试。') from exc


def digest(file):
    result = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(chunk)
    return result.digest()


def start(value, mode, expected_source):
    global _job
    with _mutex:
        if bridge_locked():
            raise ValueError('已有位置切换正在进行，请等待完成。')
        proposal = plan(value, mode)
        if proposal['source'] != expected_source:
            raise ValueError('当前工作区已变化，请重新确认操作。')
        _job = {**proposal, 'id': str(uuid.uuid4()), 'state': 'running', 'phase': '准备', 'completed': 0, 'error': None}
        threading.Thread(target=_run, args=(dict(_job),), daemon=True).start()
        return dict(_job)


def _run(job):
    global _job
    stage = None
    agent_prepared = False
    lock_owned = False
    switched = False
    success = False
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        agent_prepared = agent_control('prepare') is not None
        with LOCK_PATH.open('x', encoding='utf-8') as stream:
            stream.write(json.dumps({'pid': os.getpid(), 'id': job['id']}))
        lock_owned = True
        source, target = Path(job['source']), Path(job['target'])
        check_target(str(target), job['mode'], source)
        if job['mode'] != 'open':
            stage = target.parent / f'.prota-migration-{job["id"]}'
            stage.mkdir()
            (stage / 'src/pages').mkdir(parents=True)
            if job['mode'] == 'migrate':
                files = asset_files(source)
                for relative in ASSET_PATHS:
                    original = source / relative
                    if original.is_dir():
                        (stage / relative).mkdir(parents=True, exist_ok=True)
                        for directory in original.rglob('*'):
                            if directory.is_dir() and not directory.is_symlink():
                                (stage / directory.relative_to(source)).mkdir(parents=True, exist_ok=True)
                _job.update(phase='复制', files=len(files), bytes=sum(size for _, _, size in files))
                for index, (file, relative, _) in enumerate(files):
                    destination = stage / relative
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    if relative.as_posix() == 'data/user-edits.sqlite3':
                        import sqlite3
                        with closing(sqlite3.connect(f'{file.as_uri()}?mode=ro', uri=True)) as source_db, closing(sqlite3.connect(destination)) as target_db:
                            source_db.backup(target_db)
                        destination.chmod(0o600)
                    else:
                        shutil.copy2(file, destination)
                    _job['completed'] = index + 1
                _job.update(phase='校验', completed=0)
                for index, (file, relative, _) in enumerate(files):
                    if relative.as_posix() == 'data/user-edits.sqlite3':
                        import sqlite3
                        with closing(sqlite3.connect(f'{file.as_uri()}?mode=ro', uri=True)) as source_db, closing(sqlite3.connect(stage / relative)) as target_db:
                            if list(source_db.iterdump()) != list(target_db.iterdump()) or target_db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                                raise ValueError('人工修改账本复制校验失败')
                    elif digest(file) != digest(stage / relative):
                        raise ValueError(f'文件校验失败：{relative}')
                    _job['completed'] = index + 1
            else:
                atomic_json(stage / 'data/projects.json', {'projects': [], 'activeProjectId': None, 'activePageId': None})
            index = json.loads((stage / 'data/projects.json').read_text(encoding='utf-8'))
            write_metadata_snapshot(stage, index)
            identity = str(uuid.uuid4())
            atomic_json(stage / 'workspace.json', {'id': identity, 'formatVersion': 1, 'createdAt': time.time()})
            # Workspace-local guidance, never instruct generators to edit app source.
            (stage / 'AGENTS.md').write_text(build_workspace_agents_guidance(APP_ROOT), encoding='utf-8')
            # Recheck after copying as well: the destination may have been
            # populated since the user confirmed the initial plan.
            check_target(str(target), job['mode'], source)
            if target.exists():
                try:
                    target.rmdir()  # Also refuses writes racing the final check.
                except OSError:
                    if target.is_dir() and any(target.iterdir()):
                        raise ValueError('目标文件夹已出现其他内容，操作已停止。请选择一个干净的空文件夹。') from None
                    raise
            stage.rename(target)
            stage = None
        _job['phase'] = '切换'
        atomic_json(CONFIG_PATH, {'path': str(target), 'updatedAt': time.time()})
        switched = True
        if agent_prepared:
            agent_control('complete')
            agent_prepared = False
        success = True
    except Exception as exc:
        if switched:
            atomic_json(CONFIG_PATH, {'path': job['source'], 'updatedAt': time.time()})
        _job.update(state='failed', phase='失败', error=str(exc))
    finally:
        if stage and stage.exists():
            shutil.rmtree(stage)
        if lock_owned:
            LOCK_PATH.unlink(missing_ok=True)
        if agent_prepared:
            try:
                agent_control('complete')
            except Exception:
                pass
        if success:
            _job.update(state='complete', phase='完成', target=str(target))
