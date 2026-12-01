"""Rename conflicting assets and update local, literal references in copied files."""
from collections import defaultdict, deque
from html import unescape
import posixpath
import re
from urllib.parse import quote, unquote

from server.board_revisions import TEXT
from server.canvas_transactions import digest, safe_path

SCRIPT = {'.js', '.mjs', '.cjs'}
SOURCE = TEXT | {'.json', '.webmanifest', '.xml', '.map'}
URL_TOKEN = r"""[^\s"'\x60<>{}(),;=\\?#]+(?:[?#][^\s"'\x60<>{}(),;\\]*)?"""
VALUE = re.compile(r"""(?P<quote>["'\x60])(?P<value>(?:\\[^\r\n]|(?!(?P=quote))[^\\\r\n])*)(?P=quote)|(?P<bare>""" + URL_TOKEN + ')')
URLS = re.compile(URL_TOKEN)
SCHEME = re.compile(r'^[a-z][a-z\d+.-]*:', re.I)
UNQUOTED_URL = re.compile(r'(?:\burl\(\s*|=\s*)$', re.I)
URL_DIRECTORY = re.compile(r'^.*(?:/|%2f)', re.I)


def asset_links(name, source, names, entry=None):
    """Yield the path span and resolved asset for each recognizable URL."""
    extension = posixpath.splitext(name)[1].lower()
    if extension not in SOURCE:
        return
    bases = [posixpath.dirname(name)]
    if entry and extension in SCRIPT and posixpath.dirname(entry) != bases[0]:
        # JS module URLs can be file-relative. DOM and fetch URLs can be page-relative.
        bases.append(posixpath.dirname(entry))

    def link(value, start):
        path = re.split(r'[?#]', value, maxsplit=1)[0]
        if not path or path.startswith('/') or SCHEME.match(path):
            return None
        decoded = unquote(unescape(path) if extension in {'.html', '.htm', '.svg', '.xml'} else path)
        for base in bases:
            resolved = posixpath.normpath(posixpath.join(base, decoded))
            if resolved in names:
                return start, start + len(path), resolved
        return None

    for match in VALUE.finditer(source):
        if match['bare'] is not None:
            before = source[max(0, match.start() - 32):match.start()]
            if (extension not in SCRIPT and UNQUOTED_URL.search(before)
                    and (reference := link(match['bare'], match.start()))):
                yield reference
            continue
        value, offset = match['value'], match.start('value')
        if reference := link(value, offset):
            yield reference
        elif not value.lower().startswith('data:'):
            # srcset and inline styles can contain several URLs inside one attribute.
            for token in URLS.finditer(value):
                if ('.' in token[0] or '/' in token[0]) and (reference := link(token[0], offset + token.start())):
                    yield reference


def rename_assets(target, assets):
    conflicts, dependents = set(), defaultdict(list)
    for name, data in assets.items():
        file = safe_path(target, name)
        if not file.exists():
            continue
        if not file.is_file() or file.read_bytes() != data:
            conflicts.add(name)
        elif posixpath.splitext(name)[1].lower() in SOURCE:
            for _, _, linked in asset_links(name, data.decode('utf-8', errors='surrogateescape'), assets):
                dependents[linked].append(name)

    pending = deque(conflicts)
    while pending:
        for dependent in dependents[pending.popleft()]:
            if dependent not in conflicts:
                conflicts.add(dependent)
                pending.append(dependent)

    renamed = {}
    reserved = set(assets)
    for name in sorted(conflicts):
        stem, extension = posixpath.splitext(name)
        prefix = f'{stem}-{digest(assets[name])[:12]}'
        candidate = prefix + extension
        suffix = 2
        while candidate in reserved or safe_path(target, candidate).exists():
            candidate = f'{prefix}-{suffix}{extension}'
            suffix += 1
        renamed[name] = candidate
        reserved.add(candidate)
    return renamed


def rewrite_asset_links(name, data, renamed, entry=None):
    if not renamed or posixpath.splitext(name)[1].lower() not in SOURCE:
        return data
    source = data.decode('utf-8', errors='surrogateescape')
    pieces, cursor = [], 0
    for start, end, asset in asset_links(name, source, renamed, entry):
        basename = quote(posixpath.basename(renamed[asset]))
        directory = URL_DIRECTORY.match(source[start:end])
        pieces.extend((source[cursor:start], (directory[0] if directory else '') + basename))
        cursor = end
    if not pieces:
        return data
    pieces.append(source[cursor:])
    return ''.join(pieces).encode('utf-8', errors='surrogateescape')
