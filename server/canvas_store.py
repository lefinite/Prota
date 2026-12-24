"""Page-owned infinite canvas persistence. No writes outside an existing version."""
import json
import re
import shutil
import time
import base64
import hashlib
from pathlib import Path
from server import workspace

from server.canvas_transactions import LOCK, page_lock, recover_transactions
PREFIX = 'window.PROTA_CANVAS = '


# Public compatibility alias; v1 and v2 share the pure validator.
from server.canvas_domain import validate_document as validate_state


def migration_backup(directory, original):
    """Durable, byte-exact v1 source kept outside rotating layout history."""
    import os
    import uuid
    backup = directory / '.canvas-migrations'
    if backup.is_symlink():
        raise ValueError('迁移备份目录不能是符号链接')
    backup.mkdir(exist_ok=True)
    target = backup / ('v1-' + hashlib.sha256(original).hexdigest() + '.js')
    if target.is_symlink():
        raise ValueError('迁移备份不能是符号链接')
    if target.exists():
        if target.read_bytes() != original:
            raise ValueError('迁移备份校验失败')
        return
    temporary = backup / (uuid.uuid4().hex + '.tmp')
    try:
        temporary.write_bytes(original)
        with temporary.open('rb') as stream:
            os.fsync(stream.fileno())
        temporary.replace(target)
        descriptor = os.open(backup, os.O_RDONLY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
    finally:
        temporary.unlink(missing_ok=True)


def canvas_directory(root, params):
    from server.canvas_transactions import safe_path
    if not isinstance(params, dict):
        raise ValueError('页面路径无效')
    parts = [params.get(key, '') for key in ('projectId', 'pageId', 'version')]
    if not all(isinstance(part, str) and re.fullmatch(r'[a-zA-Z0-9_-]+', part) for part in parts) or not re.fullmatch(r'v\d+', parts[2]):
        raise ValueError('页面路径无效')
    directory = safe_path(root, '/'.join(['src', 'pages', *parts]))
    if not directory.is_dir():
        raise ValueError('页面版本不存在')
    if not safe_path(directory, 'canvas-data.js').is_file():
        raise ValueError('该页面不是无限画布')
    return directory


def copy_canvas_resources(root, params):
    """Install independent paste resources before the editor inserts any nodes."""
    from contextlib import ExitStack
    import tempfile
    from server.board_revisions import stable_capture
    from server.canvas_autosave import read_document
    from server.canvas_domain import identity
    from server.canvas_paste_assets import rename_assets, rewrite_asset_links
    from server.canvas_transactions import Conflict, commit, safe_path

    root = Path(root).resolve()
    target = canvas_directory(root, params)
    source = canvas_directory(root, params.get('source'))
    items = params.get('items')
    if source == target or not isinstance(items, list) or not 1 <= len(items) <= 1000:
        raise ValueError('跨画布粘贴来源无效')
    with LOCK, ExitStack() as locks:
        for page in sorted({source.parent, target.parent}):
            locks.enter_context(page_lock(page))
            recover_transactions(page)
        source_nodes = {node['id']: node for node in read_document(source)['nodes']}
        read_document(target)
        with tempfile.TemporaryDirectory(prefix='prota-canvas-paste-', dir=target.parent / '.board-transactions') as directory:
            staging = Path(directory)
            boards, assets = {}, {}

            def add_asset(name, data):
                if assets.setdefault(name, data) != data:
                    raise Conflict('复制期间源素材已发生变化，请重试：' + name)

            for item in items:
                if not isinstance(item, dict) or not identity(item.get('sourceId')):
                    raise ValueError('复制对象无效')
                node = source_nodes.get(item['sourceId'])
                if not node or not node.get('src') or item.get('src') != node['src']:
                    raise ValueError('源画布上的对象已变化，请重新复制')
                src = node['src']
                if node['type'] == 'image' and src.startswith('assets/'):
                    file = safe_path(source, src)
                    if not file.is_file():
                        raise ValueError('源图片文件不存在，无法粘贴：' + src)
                    add_asset(src, file.read_bytes())
                    continue
                target_id = item.get('targetId')
                if node['type'] != 'board' or not re.fullmatch(r'n_[a-f0-9]{32}', target_id if isinstance(target_id, str) else '') or target_id in boards:
                    raise ValueError('画板粘贴目标无效')
                files, _ = stable_capture(source, node, draft=True)
                if src not in files:
                    raise ValueError('源画板文件不存在，无法粘贴')
                prefix = src.removesuffix('index.html')
                board = staging / target_id
                boards[target_id] = (board, src)
                for name, data in files.items():
                    if name.startswith('assets/'):
                        add_asset(name, data)
                        continue
                    if not name.startswith(prefix):
                        raise ValueError('画板依赖其目录之外的业务文件，无法独立粘贴：' + name)
                    file = safe_path(board, name[len(prefix):])
                    file.parent.mkdir(parents=True, exist_ok=True)
                    file.write_bytes(data)
            renamed = rename_assets(target, assets)
            replacements, expected = [], {}
            for name, data in assets.items():
                data = rewrite_asset_links(name, data, renamed)
                destination = renamed.get(name, name)
                file = safe_path(target, destination)
                if file.exists():
                    if not file.is_file() or file.read_bytes() != data:
                        raise Conflict('目标素材已发生变化，请重试')
                    expected[destination] = data
                    continue
                prepared = safe_path(staging, destination)
                prepared.parent.mkdir(parents=True, exist_ok=True)
                prepared.write_bytes(data)
                replacements.append((target.name + '/' + destination, prepared))
            for target_id, (board, entry) in boards.items():
                if renamed:
                    prefix = entry.removesuffix('index.html')
                    for file in board.rglob('*'):
                        if not file.is_file():
                            continue
                        name = prefix + file.relative_to(board).as_posix()
                        data = file.read_bytes()
                        updated = rewrite_asset_links(name, data, renamed, entry)
                        if updated != data:
                            file.write_bytes(updated)
                replacements.append((f'{target.name}/boards/{target_id}', board))

            def verify():
                for name, _ in replacements:
                    if safe_path(target.parent, name).exists():
                        raise Conflict('粘贴目标已发生变化，请重试')
                for name, data in expected.items():
                    file = safe_path(target, name)
                    if not file.is_file() or file.read_bytes() != data:
                        raise Conflict('目标素材已发生变化，请重试')

            if replacements:
                commit(target.parent, replacements, verify)
    return {'copied': True, 'assetPaths': renamed}


def save_canvas(root, params):
    import copy
    import tempfile
    from server.canvas_domain import feature_enabled, migrate_document
    from server.canvas_transactions import Conflict, commit, fingerprint, safe_path
    root = Path(root).resolve()
    directory = canvas_directory(root, params)
    parts = [params[key] for key in ('projectId', 'pageId', 'version')]
    file = safe_path(directory, 'canvas-data.js')
    state = copy.deepcopy(validate_state(params.get('state')))
    with LOCK, page_lock(directory.parent):
        try:
            recover_transactions(directory.parent)
        except Conflict as error:
            return 409, {'error': str(error)}
        autosave = params.get('autosave') is True
        journal = None
        if autosave:
            from server.canvas_autosave import record_edits, apply_operations, write_journal
            journal = record_edits(directory, params)
        original_bytes = file.read_bytes()
        raw = original_bytes.decode('utf-8').strip()
        try:
            if not raw.startswith(PREFIX):
                raise ValueError('无法识别画布文件')
            current = validate_state(json.loads(raw[len(PREFIX):].removesuffix(';')))
        except ValueError:
            if autosave:
                return 202, {'durable': True, 'deferred': True}
            raise
        if autosave:
            state = apply_operations(current, journal['operations'])
            if params['state']['schemaVersion'] == 2 and state['schemaVersion'] == 1:
                state = migrate_document(state, parts[0], parts[1])
        if not autosave and (current.get('revision', 0) != params.get('revision') or params.get('baseline') != current):
            return 409, {'error': '画布已被其他窗口或 AI 修改，请保留本机草稿并读取最新版本。'}
        validate_state(current)
        if current['schemaVersion'] == 2 and state['schemaVersion'] != 2:
            return 409, {'error': '当前画布已升级为 Schema v2，不能降级覆盖。'}
        boards = {n['id']: n for n in current['nodes'] if n['type'] == 'board'}
        if current['schemaVersion'] == 2:
            for node in state['nodes']:
                if node['type'] == 'board' and node['id'] in boards and node['boardId'] != boards[node['id']]['boardId']:
                    raise ValueError('既有画板的逻辑身份不能在保存时改变')
        for node in state['nodes']:
            previous = boards.get(node['id']) if node['type'] == 'board' else None
            if previous and node.get('boardVersionId') != previous.get('boardVersionId'):
                raise ValueError('请通过画板版本菜单切换版本')
        migrating = current['schemaVersion'] == 1 and state['schemaVersion'] == 2
        if migrating:
            if not feature_enabled(root, 'canvasSchemaV2'):
                return 409, {'error': '当前工作区尚未启用 Schema v2 迁移'}
            expected = {n['id']: n for n in migrate_document(current, parts[0], parts[1])['nodes'] if n['type'] == 'board'}
            for node in state['nodes']:
                if node['type'] == 'board' and node['id'] in expected and node['boardId'] != expected[node['id']]['boardId']:
                    raise ValueError('迁移不能改变既有画板身份')
        if state['schemaVersion'] == 2:
            for node in state['nodes']:
                if node['type'] == 'board' and node.get('boardRevisionId') and node['boardRevisionId'] != boards.get(node['id'], {}).get('boardRevisionId'):
                    from server.board_revisions import verified_package
                    verified_package(directory.parent, node['boardId'], node['boardRevisionId'])
        assets, replacements, sources = [], [], []
        with tempfile.TemporaryDirectory(prefix='prota-canvas-save-', dir=directory.parent / '.board-transactions') as staging:
            prepared = Path(staging)
            for ordinal, node in enumerate(state['nodes']):
                if node['type'] == 'image' and node.get('src', '').startswith('data:'):
                    match = re.fullmatch(r'data:image/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)', node['src'])
                    if not match:
                        raise ValueError('图片内容无效')
                    try:
                        content = base64.b64decode(match.group(2), validate=True)
                    except ValueError:
                        raise ValueError('图片编码无效')
                    if len(content) > 4 * 1024 * 1024:
                        raise ValueError('图片超过 4 MB')
                    filename = hashlib.sha256(content).hexdigest() + '.' + match.group(1)
                    name = 'assets/' + filename
                    target = safe_path(directory, name)
                    if target.exists() and target.read_bytes() != content:
                        raise ValueError('素材哈希与已有文件不符')
                    if not target.exists() and not any(item[0] == parts[2] + '/' + name for item in replacements):
                        staged = prepared / ('image-' + str(ordinal)); staged.write_bytes(content)
                        replacements.append((parts[2] + '/' + name, staged))
                    node['src'] = name
                    assets.append({'id': node['id'], 'src': name})
                if node.get('cloneFrom'):
                    source = safe_path(directory, node['cloneFrom']).parent
                    destination = safe_path(directory, node['src']).parent
                    if not destination.exists():
                        if not (source / 'index.html').is_file():
                            raise ValueError('源画板文件不存在，无法复制')
                        source_hash = fingerprint(source)
                        staged = prepared / ('board-' + str(ordinal)); shutil.copytree(source, staged)
                        if fingerprint(staged) != source_hash:
                            return 409, {'error': '复制画板期间源文件发生变化，尚未提交副本'}
                        sources.append((source, source_hash))
                        name = parts[2] + '/' + destination.relative_to(directory).as_posix()
                        if any(item[0] == name for item in replacements):
                            raise ValueError('重复的复制目标')
                        replacements.append((name, staged))
            history = directory / '.canvas-history'
            if history.is_symlink():
                raise ValueError('恢复目录无效')
            history.mkdir(exist_ok=True)
            (history / f'{time.time_ns()}.js').write_text(raw + '\n', encoding='utf-8')
            for obsolete in sorted(history.glob('*.js'))[:-10]:
                obsolete.unlink()
            state['revision'] = current.get('revision', 0) + 1
            serialized = json.dumps(state, ensure_ascii=False).replace('<', '\\u003c').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
            temporary = file.with_suffix('.js.tmp')
            if temporary.is_symlink():
                raise ValueError('无效的临时文件')

            def verify():
                if file.read_bytes() != original_bytes or any(fingerprint(source) != value for source, value in sources):
                    raise Conflict('保存期间出现外部更新，本机修改已保留，请选择恢复或读取最新版本。')

            try:
                temporary.write_text(PREFIX + serialized + ';\n', encoding='utf-8')
                verify()
                if migrating:
                    migration_backup(directory, original_bytes)
                verify()
                if replacements or feature_enabled(root, 'boardRevisions'):
                    replacements.append((parts[2] + '/canvas-data.js', temporary))
                    commit(directory.parent, replacements, verify)
                else:
                    temporary.replace(file)
            except Conflict as error:
                if autosave:
                    return 202, {'durable': True, 'deferred': True}
                return 409, {'error': str(error)}
            finally:
                temporary.unlink(missing_ok=True)
        if autosave:
            # Receipts must refer to the durable asset, otherwise an active
            # Agent overlay would continually re-import the original data URL.
            for asset in assets:
                for encoded, operation in journal['operations'].items():
                    path = json.loads(encoded)
                    if path[:2] != ['nodes', asset['id']]:
                        continue
                    if path == ['nodes', asset['id'], 'src'] and 'value' in operation:
                        operation['value'] = asset['src']
                    if len(path) == 2 and isinstance(operation.get('value'), dict):
                        operation['value']['src'] = asset['src']
                    if isinstance(operation.get('node'), dict):
                        operation['node']['src'] = asset['src']
            journal['pending'] = False
            write_journal(directory, journal)
    return 200, {'revision': state['revision'], **({'state': state, 'durable': True} if autosave else {}), **({'assets': assets} if assets else {})}


def upgrade_runtime(root, params, template):
    """Upgrade editor chrome only; retain document and user assets, back up old runtime."""
    parts = [params.get(key, '') for key in ('projectId', 'pageId', 'version')]
    if not all(isinstance(p, str) and re.fullmatch(r'[a-zA-Z0-9_-]+', p) for p in parts) or not re.fullmatch(r'v\d+', parts[2]):
        raise ValueError('页面路径无效')
    root = Path(root).resolve()
    directory = root.joinpath('src/pages', *parts).resolve()
    if root not in directory.parents or not (directory/'canvas-data.js').is_file():
        raise ValueError('无限画布不存在')
    with LOCK:
        from server.copy_edits import guard_legacy_runtime
        guard_legacy_runtime(directory)
        backup = directory/'.canvas-runtime-backup'
        if backup.is_symlink():
            raise ValueError('备份目录无效')
        backup.mkdir(exist_ok=True)
        filenames = ['icons.js', 'LICENSE.lucide', 'marked.js', 'LICENSE.marked', 'markdown.js', 'canvas-mermaid.js', 'canvas-domain.js', 'canvas-core.js', 'flow-shapes.js', 'canvas-connections.js', 'flow-quick-create.js', 'board-state.js', 'styles.css', 'app.js', 'README.md', 'index.html']
        template = Path(template)
        # Validate the whole editor bundle before changing any installed resource.
        for filename in filenames:
            if not (template/filename).is_file():
                raise ValueError(f'编辑器安装包不完整，缺少 {filename}')
        for filename in filenames:
            target = directory/filename
            if target.is_symlink():
                raise ValueError('编辑器文件不能是符号链接')
            if target.exists() and not (backup/filename).exists():
                shutil.copy2(target, backup/filename)
        staged = []
        for filename in filenames:
            target = directory/filename
            temporary = directory/(filename+'.upgrade.tmp')
            if temporary.is_symlink():
                raise ValueError('临时文件无效')
            shutil.copyfile(template/filename, temporary)
            staged.append((temporary,target))
        # Dependencies first, HTML entry last. No partial bundle is installed if staging fails.
        for temporary,target in staged:
            temporary.replace(target)
    # 版本号以模板 app.js 自报值为准，避免与模板升级脱节的硬编码。
    match = re.search(r'runtimeVersion:\s*(\d+)', (template / 'app.js').read_text(encoding='utf-8'))
    if not match:
        raise ValueError('编辑器安装包缺少版本标识')
    return {'runtimeVersion': int(match.group(1))}
