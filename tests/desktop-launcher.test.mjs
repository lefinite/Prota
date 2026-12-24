import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { fingerprint, dependenciesReady, selectPythonAsset, npmEntry, stableNodeExecutable, buildRuntimePath, selectServicePort } from '../scripts/desktop-launcher.mjs';

test('ready dependency check respects product changes and installed versions', t => {
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'prota-launcher-test-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const write=(file,value)=>{const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,typeof value==='string'?value:JSON.stringify(value));};
    write('package.json',{});write('scripts/install-vercel-cli.mjs','');write('tools/vercel-runtime/package.json',{});
    write('package-lock.json',{packages:{'node_modules/playwright':{version:'1.0.0'},'node_modules/pi-web-access':{version:'0.48.0'}}});
    write('node_modules/playwright/package.json',{version:'1.0.0'});
    assert.equal(dependenciesReady(root),false);
    write('node_modules/pi-web-access/package.json',{version:'0.48.0'});
    write('node_modules/.prota-vercel/node_modules/vercel/package.json',{name:'vercel',version:'99.0.0',bin:{vercel:'cli.js'}});write('node_modules/.prota-vercel/node_modules/vercel/cli.js','');
    const previous=fingerprint(root);assert.equal(dependenciesReady(root,previous),true);
    write('package.json',{changed:true});assert.equal(dependenciesReady(root,previous),false);
    write('node_modules/playwright/package.json',{version:'0.1.0'});assert.equal(dependenciesReady(root),false);
});

test('standalone Python selection matches machine architecture and GIL build',()=>{
    const arm={name:'cpython-3.13.9+20261001-aarch64-apple-darwin-install_only_stripped.tar.gz'};
    const intel={name:'cpython-3.13.9+20261001-x86_64-apple-darwin-install_only_stripped.tar.gz'};
    const release={assets:[{name:'cpython-3.13.9+20261001-aarch64-apple-darwin-freethreaded-install_only_stripped.tar.gz'},arm,intel]};
    assert.equal(selectPythonAsset(release,'arm64','darwin'),arm);assert.equal(selectPythonAsset(release,'x64','darwin'),intel);
});


test('Windows Python selection excludes debug, free-threaded and wrong-architecture builds', () => {
    const x64={name:'cpython-3.13.9+20261001-x86_64-pc-windows-msvc-install_only_stripped.tar.gz'};
    const arm={name:'cpython-3.13.9+20261001-aarch64-pc-windows-msvc-install_only_stripped.tar.gz'};
    const release={assets:[{name:'cpython-3.13.9+20261001-x86_64-pc-windows-msvc-freethreaded-install_only_stripped.tar.gz'},arm,x64]};
    assert.equal(selectPythonAsset(release,'x64','win32'),x64);
    assert.equal(selectPythonAsset(release,'arm64','win32'),arm);
    assert.equal(selectPythonAsset(release,'ia32','win32'),undefined);
    assert.equal(selectPythonAsset(release,'x64','linux'),undefined);
});

test('npm entry uses the Windows portable layout and macOS prefix layout', () => {
    const prefix=path.join(os.tmpdir(),'node runtime');
    assert.equal(npmEntry(path.join(prefix,'node.exe'),'win32'),path.join(prefix,'node_modules/npm/bin/npm-cli.js'));
    assert.equal(npmEntry(path.join(prefix,'bin/node'),'darwin'),path.join(prefix,'lib/node_modules/npm/bin/npm-cli.js'));
});

test('runtime PATH keeps stable symlink directory instead of pinning versioned Cellar directory', t => {
    if (process.platform === 'win32') return;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prota-node-path-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const cellarBin = path.join(tmp, 'Cellar/node@24/24.16.0/bin');
    const stableBin = path.join(tmp, 'homebrew/bin');
    fs.mkdirSync(cellarBin, { recursive: true });
    fs.mkdirSync(stableBin, { recursive: true });
    const realNode = path.join(cellarBin, 'node');
    const symlinkNode = path.join(stableBin, 'node');
    fs.writeFileSync(realNode, '#!/bin/sh\n', { mode: 0o755 });
    fs.symlinkSync(realNode, symlinkNode);
    const currentPath = `${stableBin}:/usr/bin:/bin`;
    assert.equal(stableNodeExecutable(realNode, currentPath, 'darwin'), symlinkNode);
    assert.equal(buildRuntimePath(realNode, currentPath, 'darwin'), currentPath);
});

test('port selection preserves a foreign listener and avoids assigning the same port twice', async t => {
    const listener = net.createServer(socket => socket.end());
    await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => listener.close(resolve)));
    const occupied = listener.address().port;
    const bridge = await selectServicePort(occupied, '0.0.0.0');
    const agent = await selectServicePort(bridge, '127.0.0.1', [occupied, bridge]);
    assert.notEqual(bridge, occupied);
    assert.notEqual(agent, occupied);
    assert.notEqual(agent, bridge);
    assert.equal(listener.address().port, occupied);
    assert.equal(await selectServicePort(bridge, '0.0.0.0'), bridge);
});
