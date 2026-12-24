import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'prota-cross-paste-'));
const root = path.join(temp, 'workspace');
const config = path.join(temp, 'config');
const source = 'src/pages/demo/source/v1', target = 'src/pages/demo/target/v1';
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
const fixture = { schemaVersion: 1, revision: 0, viewport: { x: 50, y: 50, zoom: 1 }, nodes: [] };
const board = { id: 'home', name: '测试画板', type: 'board', src: 'boards/home/index.html', x: 60, y: 70, width: 300, height: 230 };
const screenshotDir = process.env.PROTA_UI_ARTIFACT_DIR;
async function write(name, data) {
  const file = path.join(root, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
}

let bridge, browser, logs = '';
try {
  for (const dir of [source, target]) {
    await fs.mkdir(path.join(root, dir), { recursive: true });
    await fs.copyFile('src/templates/infinite-canvas-document/index.html', path.join(root, dir, 'index.html'));
  }
  await write('workspace.json', JSON.stringify({ id: 'canvas-cross-paste', formatVersion: 1 }));
  await write('data/projects.json', JSON.stringify({
    projects: [{ id: 'demo', name: 'Demo', pages: ['source', 'target'].map(id => ({
      id, name: id, versions: ['v1'], targetDevice: 'canvas', pageMode: 'infinite-canvas'
    })) }],
    activeProjectId: 'demo', activePageId: 'source'
  }));
  await fs.mkdir(config);
  await fs.writeFile(path.join(config, 'workspace.json'), JSON.stringify({ path: root }));
  const group = { id: 'group', name: '测试分组', type: 'group', x: 40, y: 50, width: 520, height: 270 };
  const image = { id: 'asset', name: '图片', type: 'image', src: 'assets/pixel.svg', x: 440, y: 100, width: 100, height: 80, parentId: group.id };
  const edge = { id: 'edge', fromInstanceId: board.id, toInstanceId: image.id, fromAnchor: {
    selector: 'button', tag: 'BUTTON', text: '初始内容', src: board.src,
    page: JSON.stringify(['/' + source + '/' + board.src, '', []])
  } };
  const sourceDocument = 'window.PROTA_CANVAS = ' + JSON.stringify({
    ...fixture, nodes: [group, { ...board, parentId: group.id }, image], edges: [edge]
  }) + ';';
  await write(source + '/canvas-data.js', sourceDocument);
  await write(target + '/canvas-data.js', 'window.PROTA_CANVAS = ' + JSON.stringify(fixture) + ';');
  await write(source + '/boards/home/index.html', `
    <link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="../../assets/shared.css">
    <button>初始内容</button><img alt="素材" src="../../assets/pixel.svg" srcset="../../assets/pixel.svg?v=1#icon 1x">
    <script src="app.js"></script>`);
  await write(source + '/boards/home/app.js', `
    const external = "https://example.org/assets/pixel.svg";
    document.querySelector("button").onclick = () => document.querySelector("button").textContent = "已执行";
    fetch("../../assets/pixel.svg?script=1").then(response => response.text())
      .then(svg => { document.body.dataset.asset = svg; });`);
  await write(source + '/boards/home/styles.css', 'button { background-image: url(../../assets/pixel.svg); }');
  const sharedCss = 'img { background-image: url("./pixel.svg?shared=1"); }';
  const originalAsset = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="red"/></svg>';
  await write(source + '/assets/shared.css', sharedCss);
  await write(source + '/assets/pixel.svg', originalAsset);

  const port = await new Promise(resolve => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  bridge = spawn('python3', ['server/bridge.py'], { env: {
    ...process.env, READIFY_WORKSPACE: root, READIFY_CONFIG_DIR: config, READIFY_PORT: String(port), PYTHONDONTWRITEBYTECODE: '1'
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  bridge.stdout.on('data', data => logs += data);
  bridge.stderr.on('data', data => logs += data);
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await fetch(base + '/api/workspace')).ok; } catch {}
    if (!ready) await new Promise(resolve => setTimeout(resolve, 80));
  }
  assert.ok(ready, logs);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route(/http:\/\/(localhost|127\.0\.0\.1):8081\//, route => route.abort());
  await page.goto(base + '/portal/index.html');
  await page.waitForFunction(() => window.shell?.projects?.projects?.length);
  await page.evaluate(() => window.shell.enterProject('demo'));
  const canvas = page.frameLocator('#mainIframe');
  const stage = canvas.locator('#stage');
  const switchTo = async id => {
    await page.evaluate(id => window.shell.switchPage(id, 'v1'), id);
    await page.waitForFunction(id => {
      const frame = window.shell.mainIframe.contentWindow;
      return frame.location.pathname.includes(`/${id}/v1/`) && frame.protaCanvas?.shellFormat === 'shared-v1';
    }, id);
  };
  const state = () => stage.evaluate(el => el.ownerDocument.defaultView.protaCanvas.getState());
  const saved = () => page.waitForFunction(() => !window.shell.mainIframe.contentWindow.protaCanvas.isDirty());

  await switchTo('source');
  const title = canvas.locator('.node[data-id=home] .node-title');
  const copy = canvas.locator('#context-menu [data-action=copy-objects]');
  if (screenshotDir) {
    await fs.mkdir(screenshotDir, { recursive: true });
    for (const width of [1440, 1024, 860]) {
      await page.setViewportSize({ width, height: 900 });
      await title.click({ button: 'right', position: { x: 22, y: 5 } });
      await copy.waitFor();
      const bounds = await copy.boundingBox();
      assert.ok(bounds.x + bounds.width <= width, 'copy menu remains in view');
      await page.screenshot({ path: path.join(screenshotDir, `canvas-copy-menu-${width}.png`), animations: 'disabled' });
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await title.click({ button: 'right', position: { x: 22, y: 5 } });
  await copy.click();
  await canvas.locator('#notice-text').getByText('已复制 1 个对象', { exact: true }).waitFor();

  await switchTo('target');
  const keyboardPaste = async () => {
    await page.locator('body').evaluate(el => { el.tabIndex = -1; el.focus(); });
    await page.keyboard.press(`${modifier}+V`);
  };
  await keyboardPaste();
  const boardButton = canvas.locator('.node[data-id] iframe').contentFrame().getByRole('button');
  await boardButton.getByText('初始内容').waitFor();
  const [pasted] = (await state()).nodes;
  assert.notEqual(pasted.id, board.id);
  assert.equal(pasted.src, `boards/${pasted.id}/index.html`);
  assert.equal(pasted.width, board.width);
  assert.equal(pasted.height, board.height);
  await saved();
  const pastedBoard = path.join(root, target, 'boards', pasted.id);
  assert.match(await fs.readFile(path.join(pastedBoard, 'app.js'), 'utf8'), /已执行/);
  assert.deepEqual(await fs.readFile(path.join(root, target, 'assets/pixel.svg')), await fs.readFile(path.join(root, source, 'assets/pixel.svg')));
  assert.equal(await fs.readFile(path.join(root, source, 'canvas-data.js'), 'utf8'), sourceDocument);
  await boardButton.evaluate(el => el.click());
  assert.equal(await boardButton.textContent(), '已执行');

  await stage.focus();
  await page.keyboard.press(`${modifier}+Z`);
  assert.equal((await state()).nodes.length, 0);
  await page.keyboard.press(`${modifier}+Shift+Z`);
  assert.equal((await state()).nodes[0].id, pasted.id);
  await saved();
  await page.reload();
  await switchTo('target');
  await canvas.locator(`.node[data-id=${pasted.id}] iframe`).contentFrame().getByRole('button', { name: '初始内容' }).waitFor();

  await switchTo('source');
  await stage.focus();
  await page.keyboard.press(`${modifier}+A`);
  await page.keyboard.press(`${modifier}+C`);
  await switchTo('target');
  await stage.click({ button: 'right', position: { x: 100, y: 100 } });
  await canvas.locator('#context-menu [data-action=paste]').click();
  await page.waitForFunction(() => window.shell.mainIframe.contentWindow.protaCanvas.getState().nodes.length === 4);
  const copied = await state();
  const pastedGroup = copied.nodes.find(node => node.type === 'group');
  const pastedImage = copied.nodes.find(node => node.type === 'image');
  const groupedBoard = copied.nodes.find(node => node.type === 'board' && node.parentId === pastedGroup.id);
  assert.equal(pastedImage.parentId, pastedGroup.id);
  assert.equal(pastedImage.src, image.src, 'identical assets keep their original path');
  assert.equal(copied.edges[0].fromInstanceId, groupedBoard.id);
  assert.equal(copied.edges[0].toInstanceId, pastedImage.id);
  assert.equal(copied.edges[0].fromAnchor.src, groupedBoard.src);
  assert.equal(JSON.parse(copied.edges[0].fromAnchor.page)[0], groupedBoard.src);
  await saved();

  const targetAsset = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>';
  const firstAlias = 'assets/pixel-' + createHash('sha256').update(originalAsset).digest('hex').slice(0, 12) + '.svg';
  await write(target + '/assets/pixel.svg', targetAsset);
  await write(target + '/' + firstAlias, targetAsset);
  await keyboardPaste();
  await page.waitForFunction(() => window.shell.mainIframe.contentWindow.protaCanvas.getState().nodes.length === 7);
  const renamedCopy = await state();
  const newImage = renamedCopy.nodes.find(node => node.type === 'image' && node.id !== pastedImage.id);
  assert.equal(newImage.src, firstAlias.replace('.svg', '-2.svg'));
  const newBoard = renamedCopy.nodes.find(node => node.type === 'board' && node.parentId === newImage.parentId);
  const newFrame = canvas.locator(`.node[data-id=${newBoard.id}] iframe`).contentFrame();
  const boardImage = newFrame.getByRole('img', { name: '素材' });
  await boardImage.waitFor();
  assert.equal(await boardImage.getAttribute('src'), '../../' + newImage.src);
  assert.equal(await boardImage.getAttribute('srcset'), '../../' + newImage.src + '?v=1#icon 1x');
  await page.waitForFunction(id => {
    const canvas = window.shell.mainIframe.contentDocument;
    return canvas.querySelector(`.node[data-id=${id}] iframe`)?.contentDocument?.body?.dataset.asset?.includes('fill="red"');
  }, newBoard.id);
  assert.equal(await boardImage.evaluate(el => el.naturalWidth), 4);
  assert.match(await boardImage.evaluate(el => getComputedStyle(el).backgroundImage), new RegExp(newImage.src + '\\?shared=1'));
  assert.match(await newFrame.getByRole('button').evaluate(el => getComputedStyle(el).backgroundImage), new RegExp(newImage.src));

  const readTarget = name => fs.readFile(path.join(root, target, name), 'utf8');
  assert.equal(await readTarget('assets/pixel.svg'), targetAsset);
  assert.equal(await readTarget(firstAlias), targetAsset);
  assert.equal(await readTarget('assets/shared.css'), sharedCss);
  assert.equal(await readTarget(newImage.src), originalAsset);
  assert.equal(await fs.readFile(path.join(root, source, 'assets/pixel.svg'), 'utf8'), originalAsset);
  assert.match(await readTarget(`boards/${newBoard.id}/app.js`), /https:\/\/example\.org\/assets\/pixel\.svg/);
  assert.equal(await readTarget(`boards/${groupedBoard.id}/styles.css`), 'button { background-image: url(../../assets/pixel.svg); }');
  await saved();
  await page.reload();
  await switchTo('target');
  assert.equal((await state()).nodes.find(node => node.id === newImage.id).src, newImage.src);
  console.log('PASS: Portal cross-page paste, grouped objects, control anchors, undo/redo, reload, asset rename and HTML/CSS/JS reference updates');
} finally {
  await browser?.close();
  if (bridge && bridge.exitCode === null) {
    bridge.kill();
    await new Promise(resolve => bridge.once('exit', resolve));
  }
  await fs.rm(temp, { recursive: true, force: true });
}
