#!/usr/bin/env node
/**
 * Zero-dependency CLI helper for creating, iterating, and syncing Prota
 * infinite-canvas pages in the active workspace without hand-editing config files.
 *
 * Commands:
 *   node tools/prota-page.mjs init-canvas --project <id> --page <id> [--name <label>] [--version v1] [--workspace <dir>]
 *   node tools/prota-page.mjs iterate     --project <id> --page <id> [--from vN] [--workspace <dir>]
 *   node tools/prota-page.mjs sync        [--workspace <dir>]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;
const VERSION_PATTERN = /^v(\d+)$/;

function parseArgs(argv) {
    const [command = '', ...rest] = argv;
    const flags = {};
    for (let i = 0; i < rest.length; i += 1) {
        const token = rest[i];
        if (!token.startsWith('--')) continue;
        const eq = token.indexOf('=');
        if (eq > 0) {
            flags[token.slice(2, eq)] = token.slice(eq + 1);
        } else {
            const key = token.slice(2);
            const next = rest[i + 1];
            if (next && !next.startsWith('--')) {
                flags[key] = next;
                i += 1;
            } else {
                flags[key] = true;
            }
        }
    }
    return { command, flags };
}

function resolveWorkspaceRoot(explicit) {
    if (explicit && typeof explicit === 'string') return path.resolve(explicit);
    if (process.env.READIFY_WORKSPACE) return path.resolve(process.env.READIFY_WORKSPACE);
    const configDir = process.env.READIFY_CONFIG_DIR || path.join(os.homedir(), '.config', 'prota');
    try {
        const cfg = JSON.parse(fs.readFileSync(path.join(configDir, 'workspace.json'), 'utf8'));
        if (cfg?.path) return path.resolve(cfg.path);
    } catch {
        // Fallback to current working directory.
    }
    return process.cwd();
}

function atomicWrite(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, filePath);
}

function readProjects(workspaceRoot) {
    const projectsPath = path.join(workspaceRoot, 'data', 'projects.json');
    try {
        const raw = fs.readFileSync(projectsPath, 'utf8');
        const data = JSON.parse(raw);
        if (!Array.isArray(data.projects)) data.projects = [];
        return data;
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return { projects: [], activeProjectId: null, activePageId: null };
        }
        throw error;
    }
}

function syncMetadataFiles(workspaceRoot, data) {
    const jsonText = JSON.stringify(data, null, 2);
    atomicWrite(path.join(workspaceRoot, 'data', 'projects.json'), `${jsonText}\n`);
    atomicWrite(path.join(workspaceRoot, 'data', 'projects.snapshot.json'), jsonText);
    const snapshotJs = `// Prota workspace metadata snapshot; application code stays in the installation.\nconst defaultData = ${jsonText};\nif (typeof window !== "undefined") window.__PROTA_WORKSPACE_DATA__ = defaultData;\n`;
    atomicWrite(path.join(workspaceRoot, 'portal', 'shell.js'), snapshotJs);
}

function assertValidId(value, label) {
    if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
        throw new Error(`Invalid ${label}: ${JSON.stringify(value)} (must match ^[a-zA-Z0-9_-]{1,80}$)`);
    }
    return value;
}

function assertValidVersion(value) {
    if (typeof value !== 'string' || !VERSION_PATTERN.test(value)) {
        throw new Error(`Invalid version: ${JSON.stringify(value)} (must match ^v\\d+$)`);
    }
    return value;
}

function sortVersions(versions) {
    return [...new Set(versions.filter((v) => VERSION_PATTERN.test(v)))]
        .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

function ensureProject(data, projectId) {
    let project = data.projects.find((p) => p?.id === projectId);
    if (!project) {
        project = {
            id: projectId,
            name: projectId,
            pages: [],
            deleted: false
        };
        data.projects.push(project);
    }
    if (!Array.isArray(project.pages)) project.pages = [];
    if (project.deleted) project.deleted = false;
    return project;
}

function copyTemplateFileIfMissing(src, dest) {
    if (fs.existsSync(dest)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
}

function cmdInitCanvas(workspaceRoot, flags) {
    const projectId = assertValidId(flags.project, 'project');
    const pageId = assertValidId(flags.page, 'page');
    const version = assertValidVersion(typeof flags.version === 'string' ? flags.version : 'v1');
    const name = typeof flags.name === 'string' && flags.name.trim() ? flags.name.trim() : pageId;

    const relativePageDir = path.posix.join('src', 'pages', projectId, pageId, version);
    const pageDir = path.join(workspaceRoot, 'src', 'pages', projectId, pageId, version);
    const templateDir = path.join(APP_ROOT, 'src', 'templates', 'infinite-canvas-document');

    fs.mkdirSync(path.join(pageDir, 'boards'), { recursive: true });
    copyTemplateFileIfMissing(path.join(templateDir, 'index.html'), path.join(pageDir, 'index.html'));
    copyTemplateFileIfMissing(path.join(templateDir, 'canvas-data.js'), path.join(pageDir, 'canvas-data.js'));

    const data = readProjects(workspaceRoot);
    const project = ensureProject(data, projectId);
    let page = project.pages.find((p) => p?.id === pageId);
    if (!page) {
        page = {
            id: pageId,
            name,
            versions: [version],
            targetDevice: 'canvas',
            pageMode: 'infinite-canvas',
            deleted: false
        };
        project.pages.push(page);
    } else {
        if (typeof flags.name === 'string' && flags.name.trim()) page.name = name;
        page.versions = sortVersions([...(Array.isArray(page.versions) ? page.versions : []), version]);
        page.targetDevice = 'canvas';
        page.pageMode = 'infinite-canvas';
        page.deleted = false;
    }

    syncMetadataFiles(workspaceRoot, data);
    return { ok: true, projectId, pageId, version, name: page.name, pageDir, relativePageDir };
}

function cmdIterate(workspaceRoot, flags) {
    const projectId = assertValidId(flags.project, 'project');
    const pageId = assertValidId(flags.page, 'page');
    const pageRoot = path.join(workspaceRoot, 'src', 'pages', projectId, pageId);
    if (!fs.existsSync(pageRoot) || !fs.statSync(pageRoot).isDirectory()) {
        throw new Error(`Page directory not found: ${pageRoot}`);
    }

    const diskVersions = sortVersions(
        fs.readdirSync(pageRoot, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && VERSION_PATTERN.test(entry.name))
            .map((entry) => entry.name)
    );
    if (!diskVersions.length) {
        throw new Error(`No existing versions found under ${pageRoot}`);
    }

    const fromVersion = typeof flags.from === 'string'
        ? assertValidVersion(flags.from)
        : diskVersions[diskVersions.length - 1];
    const fromDir = path.join(pageRoot, fromVersion);
    if (!fs.existsSync(fromDir) || !fs.statSync(fromDir).isDirectory()) {
        throw new Error(`Source version directory not found: ${fromDir}`);
    }

    const maxNum = Math.max(...diskVersions.map((v) => Number(v.slice(1))));
    const version = `v${maxNum + 1}`;
    const pageDir = path.join(pageRoot, version);
    const relativePageDir = path.posix.join('src', 'pages', projectId, pageId, version);

    fs.cpSync(fromDir, pageDir, { recursive: true, errorOnExist: true, force: false });

    const data = readProjects(workspaceRoot);
    const project = ensureProject(data, projectId);
    let page = project.pages.find((p) => p?.id === pageId);
    if (!page) {
        page = {
            id: pageId,
            name: pageId,
            versions: sortVersions([...diskVersions, version]),
            targetDevice: 'canvas',
            pageMode: 'infinite-canvas',
            deleted: false
        };
        project.pages.push(page);
    } else {
        page.versions = sortVersions([...(Array.isArray(page.versions) ? page.versions : []), ...diskVersions, version]);
        page.deleted = false;
    }

    syncMetadataFiles(workspaceRoot, data);
    return { ok: true, projectId, pageId, fromVersion, version, pageDir, relativePageDir };
}

function cmdSync(workspaceRoot) {
    const data = readProjects(workspaceRoot);
    syncMetadataFiles(workspaceRoot, data);
    return { ok: true, workspaceRoot, projects: data.projects.length };
}

try {
    const { command, flags } = parseArgs(process.argv.slice(2));
    const workspaceRoot = resolveWorkspaceRoot(flags.workspace);
    let result;
    if (command === 'init-canvas') {
        result = cmdInitCanvas(workspaceRoot, flags);
    } else if (command === 'iterate') {
        result = cmdIterate(workspaceRoot, flags);
    } else if (command === 'sync') {
        result = cmdSync(workspaceRoot);
    } else {
        throw new Error('Usage: node tools/prota-page.mjs <init-canvas|iterate|sync> [options]');
    }
    console.log(JSON.stringify(result, null, 2));
} catch (error) {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    process.exit(1);
}
