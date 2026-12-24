import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveVercelCLI } from '../server/vercel-cli.mjs';
import { extractRuntime } from './runtime-archive.mjs';
import { verifyPi } from './verify-pi.mjs';
import { assertNodeVersion } from './pi-paths.mjs';
import { agentBuild } from '../server/agent-build.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(root, '.env')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const windows = process.platform === 'win32';
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const config = process.env.READIFY_CONFIG_DIR || path.join(os.homedir(), '.config/prota');
const runtime = path.join(config, 'runtime');
const statusFile = process.argv[2];
const preferredBridgePort = Number(process.env.READIFY_PORT || 8080);
const preferredAgentPort = Number(process.env.READIFY_AGENT_PORT || 8081);
const localBase = port => 'http://127.0.0.1:' + port;
const bridgeHealthPath = '/api/product/health';
const agentHealthPath = '/api/agent/health';

function workspaceUrl(bridgePort, agentPort) {
    let url = new URL('/portal/index.html', localBase(bridgePort));
    try {
        const custom = new URL(process.env.READIFY_PORTAL_URL || '');
        if (['http:', 'https:'].includes(custom.protocol)) url = custom;
    } catch {}
    if (agentPort !== 8081) url.searchParams.set('agentPort', String(agentPort));
    return url.href;
}
let visible = false;
let currentStep = 1;
try { visible = Boolean(JSON.parse(fs.readFileSync(statusFile)).show); } catch {}
export function fingerprint(directory) {
    return crypto.createHash('sha256').update(['package.json', 'package-lock.json', 'scripts/install-vercel-cli.mjs', 'tools/vercel-runtime/package.json'].map(file => fs.readFileSync(path.join(directory, file))).join('\n')).digest('hex');
}
export function dependenciesReady(directory, installedFingerprint) {
    try {
        const lock = JSON.parse(fs.readFileSync(path.join(directory, 'package-lock.json')));
        for (const name of ['playwright', 'pi-web-access']) {
            const installed = JSON.parse(fs.readFileSync(path.join(directory, 'node_modules', name, 'package.json')));
            if (installed.version !== lock.packages['node_modules/' + name].version) return false;
        }
        resolveVercelCLI(directory);
        return !installedFingerprint || installedFingerprint === fingerprint(directory);
    } catch { return false; }
}
function status(step, title, detail, show = false, state = 'preparing', extra = null) {
    currentStep = step;
    visible ||= show;
    if (statusFile) {
        const payload = { step, title, detail, show: visible, state, ...(extra || {}) };
        fs.writeFileSync(statusFile + '.next', JSON.stringify(payload));
        fs.renameSync(statusFile + '.next', statusFile);
    }
}
function execute(command, args, options = {}) {
    const result = spawnSync(command, args, { encoding: 'utf8', detached: !windows, windowsHide: true, maxBuffer: 8 * 1024 * 1024, ...options });
    if (result.error?.code === 'ETIMEDOUT') {
        if (windows) spawnSync('taskkill.exe', ['/PID', String(result.pid), '/T', '/F'], { windowsHide: true });
        else { try { process.kill(-result.pid, 'SIGTERM'); } catch {} }
    }
    if (result.error || result.status !== 0) throw Error('准备未完成。请检查网络，并确认产品文件夹可以写入后重试。');
    return result.stdout;
}
function download(url, target) {
    execute(windows ? path.join(process.env.SystemRoot, 'System32/curl.exe') : '/usr/bin/curl', ['-fLsS', '--retry', '2', '--connect-timeout', '20', '--max-time', '600', url, '-o', target]);
}
export function selectPythonAsset(release, arch, platform = process.platform) {
    if (!['arm64', 'x64'].includes(arch) || !['darwin', 'win32'].includes(platform)) return undefined;
    const target = arch === 'arm64' ? 'aarch64' : 'x86_64';
    const triple = platform === 'win32' ? 'pc-windows-msvc' : 'apple-darwin';
    return release.assets.find(asset => new RegExp(`^cpython-3\\.13\\.[0-9]+\\+.+-${target}-${triple}-install_only_stripped\\.tar\\.gz$`).test(asset.name));
}
export function npmEntry(node, platform = process.platform) {
    return path.resolve(path.dirname(node), platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js');
}
export function stableNodeExecutable(execPath, currentPath = process.env.PATH || '', platform = process.platform) {
    if (!execPath || !currentPath) return execPath;
    const binary = platform === 'win32' ? 'node.exe' : 'node';
    const delimiter = platform === 'win32' ? ';' : ':';
    let target;
    try { target = fs.realpathSync(execPath); } catch { return execPath; }
    for (const entry of currentPath.split(delimiter)) {
        if (!entry) continue;
        const candidate = path.join(entry, binary);
        try {
            if (fs.realpathSync(candidate) === target) return candidate;
        } catch {}
    }
    return execPath;
}
export function buildRuntimePath(execPath, currentPath = process.env.PATH || '', platform = process.platform) {
    const delimiter = platform === 'win32' ? ';' : ':';
    const entries = (currentPath || '').split(delimiter).filter(Boolean);
    const stable = stableNodeExecutable(execPath, currentPath, platform);
    const nodeDir = path.dirname(stable);
    if (entries.includes(nodeDir)) return entries.join(delimiter);
    return [nodeDir, ...entries].join(delimiter);
}
export async function pythonRuntime(candidates = windows ? [path.join(runtime, 'python/python.exe')] : [path.resolve(root, '../runtime/python/bin/python3'), path.join(runtime, 'python/bin/python3'), '/opt/homebrew/bin/python3', '/usr/local/bin/python3']) {
    fs.mkdirSync(runtime, { recursive: true });
    for (const binary of candidates) {
        if (!fs.existsSync(binary)) continue;
        const result = spawnSync(binary, ['-c', 'import ssl,http.server,sys;sys.exit(0 if sys.version_info >= (3,9) else 1)'], { windowsHide: true });
        if (result.status === 0) return binary;
    }
    status(2, '准备 Python 环境', '正在下载产品专用运行环境，不会修改系统 Python。', true);
    const temporary = fs.mkdtempSync(path.join(runtime, 'python-download-'));
    try {
        const metadata = path.join(temporary, 'release.json');
        download('https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest', metadata);
        const release = JSON.parse(fs.readFileSync(metadata));
        const asset = selectPythonAsset(release, process.arch);
        if (!asset) throw Error('暂时没有适用于这台电脑的 Python 环境，请稍后重试。');
        const archive = path.join(temporary, 'python.tar.gz'); download(asset.browser_download_url, archive);
        let expected = asset.digest?.replace(/^sha256:/, '');
        if (!expected) {
            const checksum = release.assets.find(item => item.name === asset.name + '.sha256');
            if (!checksum) throw Error('Python 下载缺少校验信息，请稍后重试。');
            const checksumPath = path.join(temporary, 'checksum'); download(checksum.browser_download_url, checksumPath);
            expected = fs.readFileSync(checksumPath, 'utf8').trim().split(/\s+/)[0];
        }
        const actual = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
        if (!/^[a-f0-9]{64}$/.test(expected) || actual !== expected) throw Error('Python 下载校验未通过，请重试。');
        if (windows) extractRuntime(archive, temporary);
        else execute('/usr/bin/tar', ['-xzf', archive, '-C', temporary]);
        const relativeBinary = windows ? 'python.exe' : 'bin/python3';
        const binary = path.join(temporary, 'python', relativeBinary);
        execute(binary, ['-c', 'import ssl, http.server, sys;assert sys.version_info >= (3,9)']);
        const destination = path.join(runtime, 'python');
        if (fs.existsSync(destination)) fs.renameSync(destination, path.join(temporary, 'previous-python'));
        fs.renameSync(path.join(temporary, 'python'), destination);
        return path.join(destination, relativeBinary);
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
async function request(url) {
    try { const response = await fetch(url, { signal: AbortSignal.timeout(1200) }); return response.ok ? await response.json() : null; } catch { return null; }
}
function child(command, args, logFile, env) {
    const log = fs.openSync(logFile, 'a');
    const process = spawn(command, args, { cwd: root, env, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
    process.unref(); fs.closeSync(log); return process.pid;
}
function probePort(port, host) {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', error => {
            if (['EADDRINUSE', 'EACCES'].includes(error.code)) resolve(null);
            else reject(error);
        });
        server.listen({ port, host, exclusive: true }, () => {
            const selected = server.address().port;
            server.close(() => resolve(selected));
        });
    });
}

export async function selectServicePort(preferred, host, excluded = []) {
    if (!Number.isInteger(preferred) || preferred < 1 || preferred > 65535) {
        throw Error('Prota 服务端口必须是 1 到 65535 之间的整数。');
    }
    const bindable = async port => !excluded.includes(port) &&
        (host !== '0.0.0.0' || await probePort(port, '127.0.0.1'));
    if (await bindable(preferred) && await probePort(preferred, host)) return preferred;
    for (let attempt = 0; attempt < 10; attempt++) {
        const port = await probePort(0, host);
        if (port && await bindable(port)) return port;
    }
    throw Error('无法为 Prota 分配本机服务端口。');
}

async function releaseOwnedPort(port, entry) {
    if (windows) {
        execute(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/windows-ports.ps1'), String(port), path.join(root, entry)]);
        return;
    }
    const listeners = spawnSync('/usr/sbin/lsof', ['-tiTCP:' + port, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.trim().split(/\s+/).filter(Boolean);
    const owners = [...new Set(listeners)];
    for (const pid of owners) {
        const cwd = spawnSync('/usr/sbin/lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).stdout.split('\n').find(line => line.startsWith('n'))?.slice(1);
        const command = spawnSync('/bin/ps', ['-ww', '-p', pid, '-o', 'command='], { encoding: 'utf8' }).stdout;
        const decoded = cwd?.replace(/(?:\\x[0-9a-f]{2})+/gi, value => Buffer.from(value.replace(/\\x/g, ''), 'hex').toString('utf8')).normalize('NFC');
        if (decoded !== fs.realpathSync(root).normalize('NFC') || !command.trimEnd().endsWith(entry)) throw Error('本机 ' + port + ' 端口被其他程序占用，请关闭该程序后重试。');
    }
    for (const pid of owners) {
        try { process.kill(Number(pid), 'SIGTERM'); }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    for (let attempt = 0; attempt < 30; attempt++) {
        const result = spawnSync('/usr/sbin/lsof', ['-tiTCP:' + port, '-sTCP:LISTEN'], { encoding: 'utf8' });
        if (!result.stdout.trim()) return;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('上一份 Prota 尚未退出，请稍后重试。');
}

export function bridgeBuildHash(directory) {
    // 必须与 server/bridge.py 的 _product_build 保持同一算法：server/ 下全部 .py，
    // 排除 __pycache__，按相对路径排序后逐个 (路径 + \0 + 内容) 喂进 sha256。
    const names = [];
    (function walk(current) {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            if (entry.name === '__pycache__') continue;
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && entry.name.endsWith('.py')) names.push(path.relative(directory, full).split(path.sep).join('/'));
        }
    })(path.join(directory, 'server'));
    const hash = crypto.createHash('sha256');
    for (const name of names.sort()) {
        hash.update(name);
        hash.update('\0');
        hash.update(fs.readFileSync(path.join(directory, name)));
    }
    return hash.digest('hex');
}
async function main() {
    assertNodeVersion();
    fs.mkdirSync(runtime, { recursive: true });
    // A directory lock serializes double clicks without touching business files.
    const lock = path.join(runtime, 'launch.lock');
    try { fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'pid'), String(process.pid)); }
    catch {
        try { process.kill(Number(fs.readFileSync(path.join(lock, 'pid'))), 0); return; }
        catch { fs.rmSync(lock, { recursive: true, force: true }); fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'pid'), String(process.pid)); }
    }
    try {
        status(1, '检查运行环境', '正在校验内置 Pi 运行时。');
        try { await verifyPi(path.join(root, 'runtime/pi'), { smoke: false }); }
        catch (error) { throw Error('产品内置 Pi 运行时缺失或校验失败。请重新安装完整发布包；源码开发请运行 npm run pi:build。', { cause: error }); }
        const nodeExecutable = stableNodeExecutable(process.execPath, process.env.PATH || '');
        process.env.PATH = buildRuntimePath(process.execPath, process.env.PATH || '');
        if (!windows) process.env.SSL_CERT_FILE ||= '/etc/ssl/cert.pem';
        process.env.PYTHONUTF8 = '1';
        const python = await pythonRuntime();
        const installState = path.join(runtime, 'installation-' + crypto.createHash('sha256').update(root).digest('hex').slice(0, 16) + '.json');
        let previous; try { previous = JSON.parse(fs.readFileSync(installState)).fingerprint; } catch {}
        const identity = crypto.createHash('sha256').update(fs.realpathSync(root)).digest('hex');
        const portState = path.join(runtime, 'ports-' + identity + '.json');
        let saved;
        try { saved = JSON.parse(fs.readFileSync(portState)); } catch {}
        const samePreferences = saved?.preferredBridgePort === preferredBridgePort && saved?.preferredAgentPort === preferredAgentPort;
        const priorBridgePort = samePreferences ? saved.bridgePort : preferredBridgePort;
        const priorAgentPort = samePreferences ? saved.agentPort : preferredAgentPort;
        const [health, agent] = await Promise.all([
            request(localBase(priorBridgePort) + bridgeHealthPath),
            request(localBase(priorAgentPort) + agentHealthPath)
        ]);
        const ownBridge = health?.installation === identity;
        const ownAgent = agent?.installation === identity;
        if (!dependenciesReady(root, previous)) {
            if (ownAgent && agent.activeRuns) throw Error('Prota 正在生成内容，请完成当前任务后再准备依赖。');
            status(3, '准备产品依赖', '自动安装所需组件和最新版分享工具，完成后继续打开工作台。', true);
            execute(process.execPath, [npmEntry(process.execPath), 'ci', '--no-audit', '--no-fund', '--fetch-retries=1', '--fetch-timeout=60000'], { cwd: root, env: process.env, stdio: 'inherit', timeout: 900000 });
            if (!dependenciesReady(root)) throw Error('依赖安装不完整，请重试。');
        }
        fs.writeFileSync(installState, JSON.stringify({ fingerprint: fingerprint(root) }));
        status(4, '打开工作台', '运行环境已就绪，正在启动本机服务。');
        const bridgeBuild = bridgeBuildHash(root);
        const expectedAgentBuild = agentBuild(root);
        let bridgePort = ownBridge ? priorBridgePort :
            await selectServicePort(preferredBridgePort, '0.0.0.0', [ownAgent ? priorAgentPort : preferredAgentPort]);
        let agentPort = ownAgent ? priorAgentPort :
            await selectServicePort(preferredAgentPort, '127.0.0.1', [bridgePort]);
        const restart = process.env.PROTA_RESTART_SERVICES === '1';
        let reuseBridge = !restart && ownBridge && health.build === bridgeBuild && agentPort === priorAgentPort;
        let reuseAgent = !restart && ownAgent && agent.build === expectedAgentBuild && bridgePort === priorBridgePort;
        if (ownAgent && agent.activeRuns && (!reuseBridge || !reuseAgent)) {
            throw Error('Prota 正在生成内容，请完成当前任务后再重新启动。');
        }
        if (ownBridge && !reuseBridge) await releaseOwnedPort(bridgePort, 'server/bridge.py');
        if (ownAgent && !reuseAgent) await releaseOwnedPort(agentPort, 'server/agent-server.mjs');
        // Confirm the ports are still bindable after an old listener has exited.
        if (!reuseBridge) bridgePort = await selectServicePort(bridgePort, '0.0.0.0', [agentPort]);
        if (!reuseAgent) agentPort = await selectServicePort(agentPort, '127.0.0.1', [bridgePort]);
        if (reuseBridge && agentPort !== priorAgentPort) {
            await releaseOwnedPort(bridgePort, 'server/bridge.py');
            reuseBridge = false;
        }
        if (reuseAgent && bridgePort !== priorBridgePort) {
            if (agent.activeRuns) throw Error('Prota 正在生成内容，请完成当前任务后再重新启动。');
            await releaseOwnedPort(agentPort, 'server/agent-server.mjs');
            reuseAgent = false;
        }
        const bridgeBase = localBase(bridgePort);
        const agentBase = localBase(agentPort);
        const portalUrl = workspaceUrl(bridgePort, agentPort);
        const environment = {
            ...process.env,
            READIFY_AGENT_HOST: '127.0.0.1',
            READIFY_PORT: String(bridgePort),
            READIFY_AGENT_PORT: String(agentPort),
            READIFY_PORTAL_URL: portalUrl
        };
        const isBundledReadOnly = root.includes('.app' + path.sep + 'Contents' + path.sep + 'Resources' + path.sep + 'app');
        const logsDir = process.env.PROTA_LOG_DIR || (isBundledReadOnly ? path.join(config, 'logs') : path.join(root, 'logs'));
        fs.mkdirSync(logsDir, { recursive: true });
        // Initialize once before Python and Node can both create a new workspace.
        execute(python, ['-c', 'from server.workspace import workspace_root; workspace_root()'], { cwd: root, env: environment });
        fs.writeFileSync(portState + '.next', JSON.stringify({ preferredBridgePort, preferredAgentPort, bridgePort, agentPort }));
        fs.renameSync(portState + '.next', portState);
        if (process.env.PROTA_HOST_MANAGED === '1') {
            const planPath = statusFile ? statusFile + '.plan.json' : path.join(runtime, 'launch-plan.json');
            const plan = {
                root,
                identity,
                bridgePort,
                agentPort,
                bridgeBuild,
                agentBuild: expectedAgentBuild,
                portalUrl,
                bridgeHealthUrl: bridgeBase + bridgeHealthPath,
                agentHealthUrl: agentBase + agentHealthPath,
                bridge: {
                    reuse: reuseBridge,
                    command: python,
                    args: [path.join(root, 'server/bridge.py')],
                    logFile: path.join(logsDir, 'bridge.log'),
                },
                agent: {
                    reuse: reuseAgent,
                    command: nodeExecutable,
                    args: ['--env-file-if-exists=.env', path.join(root, 'server/agent-server.mjs')],
                    logFile: path.join(logsDir, 'agent-server.log'),
                },
                env: {
                    PATH: environment.PATH || '',
                    PYTHONUTF8: environment.PYTHONUTF8 || '1',
                    READIFY_AGENT_HOST: '127.0.0.1',
                    READIFY_PORT: String(bridgePort),
                    READIFY_AGENT_PORT: String(agentPort),
                    ...(environment.READIFY_PORTAL_URL ? { READIFY_PORTAL_URL: environment.READIFY_PORTAL_URL } : {}),
                    ...(environment.SSL_CERT_FILE ? { SSL_CERT_FILE: environment.SSL_CERT_FILE } : {}),
                    ...(environment.HTTP_PROXY ? { HTTP_PROXY: environment.HTTP_PROXY } : {}),
                    ...(environment.HTTPS_PROXY ? { HTTPS_PROXY: environment.HTTPS_PROXY } : {}),
                    ...(environment.http_proxy ? { http_proxy: environment.http_proxy } : {}),
                    ...(environment.https_proxy ? { https_proxy: environment.https_proxy } : {}),
                    ...(environment.READIFY_CONFIG_DIR ? { READIFY_CONFIG_DIR: environment.READIFY_CONFIG_DIR } : {}),
                    ...(environment.READIFY_WORKSPACE ? { READIFY_WORKSPACE: environment.READIFY_WORKSPACE } : {}),
                },
            };
            fs.writeFileSync(planPath + '.next', JSON.stringify(plan, null, 2));
            fs.renameSync(planPath + '.next', planPath);
            status(4, '启动本机服务', '正在由 Prota 宿主启动服务。', false, 'prepared');
            return;
        }
        if (!reuseBridge) child(python, [path.join(root, 'server/bridge.py')], path.join(logsDir, 'bridge.log'), environment);
        if (!reuseAgent) child(nodeExecutable, ['--env-file-if-exists=.env', path.join(root, 'server/agent-server.mjs')], path.join(logsDir, 'agent-server.log'), environment);
        for (let attempt = 0; attempt < 60; attempt++) {
            const bridge = await request(bridgeBase + bridgeHealthPath);
            const runningAgent = await request(agentBase + agentHealthPath);
            if (bridge?.installation === identity && bridge?.build === bridgeBuild && runningAgent?.installation === identity && runningAgent?.build === expectedAgentBuild) {
                if (!process.env.PROTA_NO_OPEN && process.env.PROTA_LAUNCHER_WEB_UI !== '1') {
                    if (windows) execute(powershell, ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process "' + portalUrl + '"']);
                    else execute('/usr/bin/open', [portalUrl]);
                }
                status(4, '已就绪', '', false, 'ready', { url: portalUrl }); return;
            }
            await new Promise(resolve => setTimeout(resolve, 500));
        }
        throw Error('本机服务未能启动，请重试；详细信息已保存到本机日志。');
    } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main().catch(error => { console.error(error); status(currentStep, '启动未完成', error.message, true, 'error'); process.exitCode = 1; });
