import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'prota-settings-e2e-')));
const source = path.join(temporary, 'source');
const target = path.join(temporary, '工作区');
const config = path.join(temporary, 'config');
const children = [];
let browser;
const write = async (relative, content) => { const file = path.join(source, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, content); };
const freePort = () => new Promise(resolve => { const server = net.createServer().listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
const wait = async (predicate, label) => { for (let index = 0; index < 150; index++) { try { if (await predicate()) return; } catch {} await new Promise(resolve => setTimeout(resolve, 100)); } throw Error(`Timed out: ${label}`); };

try {
    await write('workspace.json', JSON.stringify({ id: 'source-test-workspace', formatVersion: 1 }));
    await write('data/projects.json', JSON.stringify({ projects: [{ id: 'workspace-e2e', name: '设置验证工作区', pages: [{ id: 'reader', name: '测试页面', versions: ['v1'], activeVersion: 'v1', targetDevice: 'mobile' }] }], activeProjectId: 'workspace-e2e', activePageId: 'reader' }));
    await write('src/pages/workspace-e2e/reader/v1/index.html', '<!doctype html><html lang="zh"><head><link rel="stylesheet" href="styles.css"></head><body><h1>迁移验证</h1><script src="app.js"></script></body></html>');
    await write('src/pages/workspace-e2e/reader/v1/styles.css', 'body { color: #333 }');
    await write('src/pages/workspace-e2e/reader/v1/app.js', 'console.log("workspace asset")');
    await write('src/pages/workspace-e2e/reader/v1/annotations.json', '[{"text":"保留标注"}]');
    await write('src/pages/workspace-e2e/reader/docs/product.md', '# 产品文档\n迁移后保持可读');
    const historySummary = { id: 'retained-history', title: '保留会话', sessionScope: 'page', projectId: 'workspace-e2e', pageId: 'reader', version: 'v1', status: 'succeeded', hasHistory: true, createdAt: '2026-10-21T00:00:00Z', updatedAt: '2026-10-21T00:00:00Z' };
    await write('data/agent-sessions/index.json', JSON.stringify({ sessions: [historySummary] }));
    await write('data/agent-sessions/retained-history.json', JSON.stringify({ ...historySummary, context: { projectId: 'workspace-e2e', pageId: 'reader', version: 'v1' }, providerSummary: {}, timeline: [{ type: 'message', payload: { text: '保留历史' } }], runState: { active: false, status: 'succeeded' } }));
    await fs.mkdir(config);
    await fs.writeFile(path.join(config, 'workspace.json'), JSON.stringify({ path: source }));
    await fs.writeFile(path.join(config, 'agent-provider-config.json'), JSON.stringify({ providers: [{ id: 'fixture-provider', label: '测试模型', model: 'fixture-model', apiKey: 'fixture-only-key', baseURL: 'https://example.invalid/v1', apiType: 'openai-completions', sdkOptions: {} }], activeProviderId: 'fixture-provider', selectedProviderId: 'fixture-provider' }));
    const bridgePort = await freePort(), agentPort = await freePort();
    const base = `http://127.0.0.1:${bridgePort}`;
    const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1', READIFY_CONFIG_DIR: config, READIFY_PORT: String(bridgePort), READIFY_AGENT_PORT: String(agentPort) };
    delete env.READIFY_WORKSPACE;
    let logs = '';
    for (const [command, args] of [['python3', ['server/bridge.py']], ['node', ['server/agent-server.mjs']]]) {
        const child = spawn(command, args, { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', chunk => logs += chunk); child.stderr.on('data', chunk => logs += chunk); children.push(child);
    }
    await wait(async () => (await fetch(`${base}/api/workspace`)).ok, 'bridge startup');
    await wait(async () => (await fetch(`http://127.0.0.1:${agentPort}/api/agent/health`)).ok, 'agent startup');
    const originalShell = await fs.readFile(path.join(app, 'portal/shell.js'), 'utf8');
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(15000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route(/fonts\.google/, route => route.abort());
    await page.route(/http:\/\/(localhost|127\.0\.0\.1):8081\//, route => route.continue({ url: route.request().url().replace(/:8081\//, `:${agentPort}/`) }));
    await page.route('**/api/workspace/choose', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({error: '测试环境：请输入文件夹路径。'}) }));
    let connectionFixture = {authState:'unauthorized',publishState:'unconfigured',message:'尚未授权 Vercel，请连接账号。'};
    await page.route('**/api/vercel/connection', route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(connectionFixture)}));
    const magpieModels = [
        { id: 'fixture-magpie', name: 'Magpie 视觉模型', input: ['text', 'image'], context: 64000, output: 8000 },
        { id: 'fixture-magpie-fast', name: 'Magpie 快速模型' },
    ];
    await page.route(/\/api\/agent\/magpie\/(status|refresh)$/, route => route.fulfill({
        json: { managed: true, revision: 1, defaultModel: 'fixture-magpie', version: 'fixture', baseURL: 'http://127.0.0.1:8081' }
    }));
    await page.route('**/api/agent/magpie/models', route => route.fulfill({ json: { revision: 1, models: magpieModels } }));
    await page.goto(`${base}/portal/index.html`, { waitUntil: 'domcontentloaded' });
    await page.locator('#globalSettingsBtn').waitFor();
    assert.equal((await (await fetch(`${base}/api/settings`)).json()).sharingConfigured, false);
    await page.evaluate(() => window.shell.openSettingsModal());
    await page.locator('#us-sharing').waitFor({state:'visible'});
    assert.equal(await page.locator('#shareMenu').isVisible(), false);
    await page.locator('[data-vc-badge]').filter({hasText:'未连接'}).waitFor();
    assert.match(await page.locator('[data-vc-account]').innerText(), /未授权/);
    assert.equal(await page.locator('#vercelConnectionSummary').isVisible(), true);
    await page.locator('.us-close').click();
    await page.locator('.unified-settings').waitFor({ state: 'hidden' });
    await page.locator('#globalSettingsBtn').click();
    assert.equal(await page.locator('.us-current-model strong').innerText(), await page.locator('#agentModelLabel').textContent());
    assert.equal(await page.locator('[data-add-connection]').count(), 1);
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-settings-models-overview.png' });
    await page.locator('[data-manage-connection=fixture-provider]').click();
    assert.equal(await page.locator('#us-models').isVisible(), true);
    await page.waitForTimeout(260); // entry animation settles before geometry assertions
    const settingsBounds = await page.locator('.us-window').boundingBox();
    const headingBounds = await page.locator('.us-heading').boundingBox();

    assert.deepEqual(await page.locator('[data-us-tab]').evaluateAll(nodes => nodes.map(node => node.dataset.usTab)), ['models', 'webSearch', 'storage', 'sharing', 'about']);
    assert.equal(await page.locator('.provider-list-item').first().evaluate(node => getComputedStyle(node).backgroundImage), 'none');
    const connectionSettings = page.locator('#providerConnectionSettings > summary');
    assert.equal(await page.locator('#agentModelLibrary').isVisible(), true);
    assert.equal(await page.locator('#agentApiKeyInput').isVisible(), false);
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-settings-models.png' });
    await connectionSettings.click();
    assert.equal(await page.locator('#agentModelLibrary').isVisible(), false);
    const refresh = await page.evaluate(() => {
        const shell = window.shell;
        const settings = shell.unifiedSettings;
        const editor = settings.q('.us-connection-editor');
        const field = settings.q('#agentBaseUrlInput');
        const body = settings.q('.us-body');
        const footer = settings.q('.us-footer');
        const magpie = shell.magpieClient;
        const managed = magpie.state.managed;
        field.focus({ preventScroll: true });
        body.scrollTop = body.scrollHeight;
        const scrollTop = body.scrollTop;
        const footerTop = footer.getBoundingClientRect().top;
        const rows = new MutationObserver(() => {});
        const actions = new MutationObserver(() => {});
        rows.observe(settings.q('.us-saved-connections'), { subtree: true, childList: true });
        actions.observe(footer, { subtree: true, childList: true, attributes: true });
        let geometryStable = true;
        try {
            // Polling can publish a different Magpie status while an API provider is open.
            for (let count = 0; count < 3; count++) {
                magpie.state.managed = count % 2 === 0 ? !managed : managed;
                shell.renderModelLabel();
                settings.refreshDirty();
                geometryStable &&= body.scrollTop === scrollTop && footer.getBoundingClientRect().top === footerTop;
            }
        } finally {
            magpie.state.managed = managed;
            shell.renderModelLabel();
        }
        const result = {
            editorDetached: rows.takeRecords().some(record => [...record.removedNodes].some(node => node === editor || node.contains(editor))),
            footerWrites: actions.takeRecords().length,
            focusStable: document.activeElement === field,
            geometryStable
        };
        rows.disconnect();
        actions.disconnect();
        return result;
    });
    assert.deepEqual(refresh, { editorDetached: false, footerWrites: 0, focusStable: true, geometryStable: true }, 'background model refresh leaves the active form and footer stable');
    await page.locator('[data-connections-back]').click();
    const visibility = await page.evaluate(async () => {
        const settings = window.shell.unifiedSettings;
        const editor = settings.q('.us-connection-editor');
        let visibilityChanges = 0;
        const observer = new MutationObserver(records => { visibilityChanges += records.length; });
        observer.observe(editor, { attributes: true, attributeFilter: ['hidden'] });
        // Exercise the workbench's real one-second ticker and the Magpie refresh.
        let visibleFrames = 0;
        const start = performance.now();
        do {
            await new Promise(requestAnimationFrame);
            if (!editor.hidden) visibleFrames++;
        } while (performance.now() - start < 3200);
        visibilityChanges += observer.takeRecords().length;
        observer.disconnect();
        return { visibleFrames, visibilityChanges };
    });
    assert.deepEqual(visibility, { visibleFrames: 0, visibilityChanges: 0 }, 'the collapsed editor stays hidden across background ticks');
    const magpieCatalog = page.locator('[data-magpie-library]');
    await page.locator('[data-manage-connection="integration:magpie"]').click();
    await magpieCatalog.locator('[data-model-id=fixture-magpie]').waitFor();
    assert.equal(await page.locator('.magpie-session').count(), 0);
    assert.equal(await magpieCatalog.locator('.model-library__heading [data-magpie=use]').isVisible(), true);
    assert.equal(await magpieCatalog.locator('.model-library__row').count(), 1);
    assert.equal(await magpieCatalog.locator('[data-model-picker]').isVisible(), false);
    const magpieConnection = page.locator('.magpie-connection > summary');
    await magpieConnection.click();
    assert.equal(await magpieCatalog.isVisible(), false);
    await magpieConnection.click();
    assert.equal(await magpieCatalog.isVisible(), true);
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-settings-models-magpie.png' });
    await magpieCatalog.locator('[data-model-options=fixture-magpie]').press('Enter');
    assert.match(await magpieCatalog.locator('.model-library__facts').innerText(), /支持图片/);
    assert.equal(await magpieCatalog.locator('.model-library__options-fields').count(), 0, 'gateway metadata is read-only');
    await magpieCatalog.locator('[data-model-options-close]').click();
    assert.equal(await magpieCatalog.locator('[data-model-options=fixture-magpie]').evaluate(node => node === document.activeElement), true);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator('.us-body').evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-settings-models-magpie-mobile.png' });
    const magpieAdd = magpieCatalog.locator('[data-model-add-toggle]');
    await magpieAdd.click();
    await magpieCatalog.locator('[data-model-add=fixture-magpie-fast]').click();
    await magpieAdd.click();
    await magpieCatalog.locator('[data-model-sort=fixture-magpie-fast]').press('ArrowUp');
    assert.deepEqual(await magpieCatalog.locator('[data-model-id]').evaluateAll(rows => rows.map(row => row.dataset.modelId)), ['fixture-magpie-fast', 'fixture-magpie']);
    assert.equal(await page.evaluate(() => window.shell.getSelectedProvider().enabledModels[0]), 'fixture-magpie-fast');
    await magpieCatalog.locator('[data-model-remove=fixture-magpie]').click();
    assert.equal(await magpieCatalog.locator('[data-model-id=fixture-magpie]').count(), 0);
    await magpieAdd.click();
    assert.equal(await magpieCatalog.locator('[data-model-add=fixture-magpie]').isVisible(), true);
    await magpieAdd.click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-manage-connection=fixture-provider]').click();
    await page.locator('[data-us-discard]').click();
    await page.keyboard.press('Control+k');
    assert.equal(await page.locator('#usSearch').evaluate(node => node === document.activeElement), true);
    await page.locator('#usSearch').fill('不存在的设置');
    assert.match(await page.locator('#usSearchResults').innerText(), /没有匹配/);
    await page.route('**/api/agent/web-search-settings', route => route.fulfill({
        status: 503, json: { message: '网页搜索设置暂时无法读取。' }
    }), { times: 1 });
    await page.locator('#usSearch').fill('DuckDuckGo');
    await page.keyboard.press('Enter');
    const webSearch = page.locator('#us-webSearch');
    const enabled = webSearch.getByRole('switch', { name: '允许 Agent 联网' });
    const automatic = webSearch.getByRole('radio', { name: '自动搜索' });
    const duckDuckGo = webSearch.getByRole('radio', { name: '仅用 DuckDuckGo' });
    const custom = webSearch.getByRole('radio', { name: '使用自己的 API Key' });
    const provider = webSearch.getByLabel('服务商');
    const key = webSearch.getByLabel('API Key', { exact: true });
    const save = page.locator('#usWebSearchActions').getByRole('button', { name: '保存更改' });
    const feedback = page.locator('#usSaveFeedback');
    const savedMessage = '已保存，下次发送消息时生效。';
    const webSettingsUrl = `http://127.0.0.1:${agentPort}/api/agent/web-search-settings`;
    await webSearch.getByRole('alert').getByText('网页搜索设置暂时无法读取。').waitFor();
    await webSearch.getByRole('button', { name: '重试' }).click();
    await enabled.waitFor();
    assert.equal(await enabled.isChecked(), true);
    assert.equal(await automatic.isChecked(), true);
    assert.equal(await key.isVisible(), false);
    assert.equal(await save.isVisible(), false);
    for (const [width, height] of [[1440, 900], [1024, 768], [860, 768], [390, 844]]) {
        await page.setViewportSize({ width, height });
        const horizontalEdges = async selector => page.locator(selector).evaluate(node => {
            const { left, right } = node.getBoundingClientRect();
            return [left, right];
        });
        const webSearchEdges = await horizontalEdges('.us-web-search__choices');
        const primaryAreas = {
            models: '.us-current-model',
            storage: '.us-folder',
            sharing: '.us-share-options',
            about: '.us-about-repo'
        };
        for (const [tab, selector] of Object.entries(primaryAreas)) {
            await page.locator(`[data-us-tab=${tab}]`).click();
            const edges = await horizontalEdges(selector);
            assert.ok(edges.every((edge, index) => Math.abs(edge - webSearchEdges[index]) < 1),
                `${width}px: ${tab} bounds ${edges} differ from web search ${webSearchEdges}`);
        }
        await page.locator('[data-us-tab=webSearch]').click();
        await webSearch.locator('#usWebEnabled:enabled').waitFor();
        const tabGaps = await page.locator('.us-tabs button').evaluateAll(buttons => {
            const horizontal = getComputedStyle(buttons[0].parentElement).flexDirection === 'row';
            const bounds = buttons.map(button => button.getBoundingClientRect());
            return bounds.slice(1).map((rect, index) =>
                horizontal ? rect.left - bounds[index].right : rect.top - bounds[index].bottom);
        });
        assert.ok(Math.max(...tabGaps) - Math.min(...tabGaps) < 1,
            `${width}px: uneven settings navigation gaps ${tabGaps}`);
        const layout = await page.locator('.us-window').evaluate(node => ({
            viewport: node.clientWidth,
            content: node.scrollWidth,
            tabs: node.querySelector('.us-tabs').scrollWidth,
            tabWidth: node.querySelector('.us-tabs').clientWidth,
            body: node.querySelector('.us-body').scrollWidth,
            bodyWidth: node.querySelector('.us-body').clientWidth
        }));
        assert.ok(layout.content <= layout.viewport && layout.tabs <= layout.tabWidth && layout.body <= layout.bodyWidth,
            `${width}px overflows: ${JSON.stringify(layout)}`);
        await page.locator('.us-window').screenshot({ animations: 'disabled', path: `/tmp/prota-web-search-${width}.png` });
    }
    await page.locator('[data-us-tab=sharing]').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('[data-us-tab=about]').evaluate(node => node === document.activeElement), true);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#us-about').isVisible(), true);
    await page.locator('[data-us-tab=webSearch]').click();
    await webSearch.locator('#usWebEnabled:enabled').waitFor();
    await enabled.focus();
    await page.keyboard.press('Space');
    assert.equal(await enabled.isChecked(), false);
    assert.equal(await automatic.isVisible(), false);
    const configure = webSearch.getByRole('button', { name: '配置搜索服务' });
    await configure.click();
    assert.equal(await automatic.isVisible(), true);
    await webSearch.getByRole('button', { name: '收起搜索服务' }).click();
    await save.click();
    await feedback.getByText(savedMessage).waitFor();
    assert.equal((await (await fetch(webSettingsUrl)).json()).enabled, false);
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-web-search-off-390.png' });
    await enabled.click();
    await automatic.focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await duckDuckGo.isChecked(), true);
    await page.keyboard.press('ArrowDown');
    assert.equal(await custom.isChecked(), true);
    await provider.selectOption('brave');
    await save.click();
    await webSearch.getByRole('alert').getByText('请填写该服务的 API Key。').waitFor();
    assert.equal(await key.evaluate(input => document.activeElement === input), true);
    assert.equal(await key.getAttribute('aria-invalid'), 'true');
    await key.fill('fixture-web-search-key');
    assert.equal(await key.getAttribute('type'), 'password');
    await page.route('**/api/agent/web-search-settings', route => route.fulfill({
        status: 503, json: { message: '网页搜索设置暂时无法保存。' }
    }), { times: 1 });
    await save.click();
    await feedback.getByText('网页搜索设置暂时无法保存。').waitFor();
    assert.equal(await key.inputValue(), 'fixture-web-search-key');
    await save.click();
    await feedback.getByText(savedMessage).waitFor();
    const saved = await (await fetch(webSettingsUrl)).text();
    assert.deepEqual(JSON.parse(saved), { enabled: true, provider: 'brave', configuredProviders: ['brave'] });
    assert.ok(!saved.includes('fixture-web-search-key'));
    assert.equal(await key.isVisible(), false);
    await webSearch.getByRole('button', { name: '更换密钥' }).click();
    assert.equal(await key.inputValue(), '');
    assert.equal(await key.evaluate(input => document.activeElement === input), true);
    await key.fill('unused-replacement-key');
    await webSearch.getByRole('button', { name: '取消更换' }).click();
    assert.equal(await key.isVisible(), false);
    assert.equal(await save.isVisible(), false);
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-web-search-key-390.png' });
    await webSearch.getByRole('button', { name: '移除密钥' }).click();
    assert.equal(await custom.isChecked(), true);
    assert.equal(await provider.inputValue(), 'brave');
    await webSearch.getByText(/保存时将移除 Brave Search/).waitFor();
    await webSearch.getByRole('button', { name: '撤销移除' }).press('Enter');
    assert.equal(await save.isVisible(), false);
    assert.deepEqual((await (await fetch(webSettingsUrl)).json()).configuredProviders, ['brave']);
    await webSearch.getByRole('button', { name: '移除密钥' }).click();
    await save.click();
    await feedback.getByText('移除密钥前，请先选择其他搜索方式，或关闭联网。').waitFor();
    await automatic.check();
    await save.click();
    await feedback.getByText(savedMessage).waitFor();
    assert.deepEqual((await (await fetch(webSettingsUrl)).json()).configuredProviders, []);
    await duckDuckGo.check();
    await page.keyboard.press('Escape');
    await page.getByRole('alertdialog').getByRole('button', { name: '放弃修改' }).click();
    await page.locator('.unified-settings').waitFor({ state: 'hidden' });
    assert.equal((await (await fetch(webSettingsUrl)).json()).provider, 'auto');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#globalSettingsBtn').click();
    await page.locator('[data-manage-connection=fixture-provider]').click();
    await page.locator('#usSearch').fill('文件夹');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#us-storage').isVisible(), true);
    assert.equal(await page.locator('#usSearchResults').isVisible(), false);
    await page.locator('[data-us-tab=models]').click();
    await page.locator('[data-connections-back]').click();
    assert.equal(await page.locator('.us-connections-overview').isVisible(), true);
    assert.equal(await page.locator('#usModelActions').isVisible(), false);
    assert.equal(await page.locator('[data-manage-connection=fixture-provider]').evaluate(node => node === document.activeElement), true);
    await page.locator('[data-add-connection]').click();
    assert.ok(await page.locator('[data-service-preset] option').count() > 2);
    assert.equal(await page.locator('[data-provider-mode=preset]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => window.shell.unifiedSettings.dirtyPanels().includes('models')), false, 'opening a preset is view state');
    await page.locator('[data-provider-mode=custom]').click();
    await page.locator('#usProviderId').fill('draft-provider');
    assert.equal(await page.locator('#agentModelLibrary').isVisible(), true);
    await page.locator('#agentSaveProviderBtn').click();
    assert.match(await page.locator('#usSaveFeedback').innerText(), /有效.*接口地址/);
    assert.equal(await page.locator('#agentBaseUrlInput').evaluate(node => node === document.activeElement), true);
    await page.locator('#agentApiKeyInput').fill('unsaved-fixture-key');
    await page.locator('.us-secret-toggle').click();
    assert.equal(await page.locator('#agentApiKeyInput').getAttribute('type'), 'text');
    await page.locator('.us-secret-toggle').click();
    assert.equal(await page.locator('#agentApiKeyInput').getAttribute('type'), 'password');
    await page.locator('.us-secret-toggle').click();
    await page.keyboard.press('Escape');
    await page.locator('#usGuard').waitFor({state: 'visible'});
    await page.locator('[data-us-discard]').click();
    await page.locator('.unified-settings').waitFor({state: 'hidden'});
    await page.locator('#globalSettingsBtn').click();
    await page.locator('[data-manage-connection=fixture-provider]').click();
    assert.equal(await page.locator('#agentApiKeyInput').getAttribute('type'), 'password', 'reopening masks credentials');

    await page.locator('[data-us-tab=storage]').click();
    assert.equal((await page.locator('#globalSettingsBtn').textContent()).trim(), '');
    assert.equal(await page.locator('#globalSettingsBtn').getAttribute('aria-label'), '设置');
    assert.equal(await page.locator('#globalSettingsBtn svg').count(), 1);
    assert.equal(await page.locator('.us-tabs button svg').count(), 5);
    assert.equal(await page.locator('.us-nav-label small').count(), 0);
    assert.equal(await page.locator('[name=shareSetup]').first().evaluate(node => getComputedStyle(node).opacity), '0');
    await page.locator('#usCurrentPath').filter({ hasText: source }).waitFor();
    assert.equal(await page.locator('.unified-settings [role=dialog]').count(), 1);
    await page.locator('[data-us-tab=sharing]').click();
    assert.equal(await page.locator('[name=shareSetup][value=local]').count(), 0);
    assert.deepEqual(await page.locator('.us-window').boundingBox(), settingsBounds, 'switching settings keeps the window fixed');
    assert.equal((await page.locator('.us-heading').boundingBox()).y, headingBounds.y, 'heading stays fixed');
    assert.match(await page.locator('#shareChoiceDescription').innerText(), /固定.*链接不变/);

    await page.locator('[data-us-tab=about]').click();
    assert.equal(await page.locator('#us-about').isVisible(), true);
    assert.match(await page.locator('#usSectionTitle').innerText(), /Prota/);
    await page.locator('.us-about-text').filter({ hasText: 'lefinite/Prota' }).waitFor();
    assert.equal(await page.locator('.us-about-star').getAttribute('href'), 'https://github.com/lefinite/Prota');
    assert.equal(await page.locator('.us-about-repo-footer > span').innerText(), '开源项目 · MIT License');

    await page.locator('[data-us-tab=sharing]').click();
    await page.locator('[name=shareSetup][value=vercel]').check();
    assert.equal(await page.locator('#staticDomainInput').isVisible(), false);
    assert.equal(await page.locator('#gitAutoPushCheckbox').isChecked(), true);
    await page.locator('#usShareActions button[type=submit]').click();
    await wait(async () => (await (await fetch(`${base}/api/settings`)).json()).shareMode === 'vercel', 'save automatic Vercel mode');
    assert.equal((await (await fetch(`${base}/api/settings`)).json()).staticDomain, '');
    await wait(async () => await page.locator('#usShareActions button[type=submit]').isEnabled(), 'share save completed');
    assert.deepEqual(await page.locator('.us-window').boundingBox(), settingsBounds, 'save feedback keeps window fixed');
    assert.equal((await page.locator('.us-heading').boundingBox()).y, headingBounds.y, 'save feedback keeps heading fixed');
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-settings-sharing.png' });
    await page.locator('#settingsHelpPane summary').click();
    assert.equal(await page.locator('[data-share-guide=vercel]').isVisible(), true);
    assert.equal(await page.locator('[data-share-guide=custom]').isVisible(), false);
    assert.deepEqual(await page.locator('.us-window').boundingBox(), settingsBounds, 'expanding instructions keeps the window fixed');
    assert.doesNotMatch(await page.locator('#settingsHelpPane').innerText(), /npm|终端|Agent/);
    await page.locator('[name=shareSetup][value=custom]').check();
    assert.equal(await page.locator('#staticDomainInput').isVisible(), true);
    assert.equal(await page.locator('[data-share-guide=custom]').isVisible(), true);
    assert.equal(await page.locator('[data-share-guide=vercel]').isVisible(), false);
    assert.ok(await page.locator('#vercelConnectionSummary').evaluate(node => !!(node.compareDocumentPosition(document.querySelector('#staticDomainInput')) & Node.DOCUMENT_POSITION_FOLLOWING)), 'live connection state comes before address configuration');
    assert.ok(await page.locator('#settingsHelpPane').evaluate(node => !!(node.compareDocumentPosition(document.querySelector('.settings-modal__actions')) & Node.DOCUMENT_POSITION_FOLLOWING)), 'instructions come before footer');
    await page.locator('.us-share-guide-content').scrollIntoViewIfNeeded();
    await page.locator('.us-window').screenshot({animations:'disabled',path:'/tmp/prota-settings-custom-guide.png'});
    await page.locator('#settingsHelpPane summary').click();
    assert.deepEqual(await page.locator('.us-window').boundingBox(), settingsBounds, 'sharing choices keep the window fixed');
    assert.match(await page.locator('#shareChoiceDescription').innerText(), /品牌.*更换托管服务/);
    await page.locator('#staticDomainInput').fill('fixture.example.com');
    await page.locator('[data-us-tab=models]').click();
    assert.equal(await page.locator('#agentConfigModal').isVisible(), true);
    await page.locator('[data-us-tab=sharing]').click();
    assert.equal(await page.locator('#staticDomainInput').inputValue(), 'fixture.example.com');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#usGuard').isVisible(), true);
    await page.locator('[data-us-save-continue]').click();
    await page.locator('.unified-settings').waitFor({ state: 'hidden' });
    assert.equal((await fs.readFile(path.join(source, 'data/settings.json'), 'utf8')).includes('fixture.example.com'), true);
    // The connection action saves and normalizes the sharing draft itself.
    await page.evaluate(() => window.shell.openSettingsModal());
    await page.locator('#staticDomainInput').fill('https://auto-save.example.net/');
    let connectedDomain;
    await page.route('**/api/vercel/connect', route => {
        connectedDomain = route.request().postDataJSON().domain;
        return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({state:'cancelled',message:'连接已取消。'})});
    }, {times:1});
    await page.locator('#vercelAutoConfigBtn').click();
    await wait(async () => connectedDomain === 'auto-save.example.net', 'connection automatically saves normalized domain');
    assert.equal(JSON.parse(await fs.readFile(path.join(source, 'data/settings.json'), 'utf8')).staticDomain, 'auto-save.example.net');
    assert.equal(await page.locator('#usGuard').isVisible(), false);
    await page.locator('.us-close').click();
    await page.locator('.unified-settings').waitFor({ state: 'hidden' });
    await page.evaluate(() => window.shell.vercelConnection.panel.hidden = true);
    // Saving an address is insufficient until the local publishing project is linked.
    let shareRequests = 0;
    const interceptPublish = route => { shareRequests++; return route.abort(); };
    await page.route('**/api/share-page', interceptPublish);
    await page.evaluate(() => window.shell.createSharePage('static', null, { projectId: 'workspace-e2e', pageId: 'reader', version: 'v1' }));
    await page.locator('#us-sharing').waitFor({state: 'visible'});
    assert.equal(shareRequests, 0, 'unconfigured share opens settings without attempting publication');
    await page.locator('.us-close').click();
    await page.locator('.unified-settings').waitFor({ state: 'hidden' });
    await page.unroute('**/api/share-page', interceptPublish);
    await fs.writeFile(path.join(config, 'vercel.json'), JSON.stringify({projectId:'fixture-share-project',orgId:'fixture-team',staticDomain:'ready.vercel.app'}));
    await fetch(`${base}/api/settings`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({shareMode:'vercel',staticDomain:'ready.vercel.app',vercelAutoDeploy:true})});
    assert.equal((await (await fetch(`${base}/api/settings`)).json()).sharingConfigured, true);
    assert.equal(await page.evaluate(() => window.shell.ensureShareSetup()), true);
    connectionFixture = {authState:'authorized',publishState:'ready',account:'sample-user',domain:'ready.vercel.app',projectName:'sample-share',message:'授权有效，当前分享地址已生效。'};
    await page.evaluate(() => window.shell.openSettingsModal());
    await page.locator('[data-vc-badge]').filter({hasText:'已生效'}).waitFor();
    assert.match(await page.locator('[data-vc-account]').innerText(), /已授权.*sample-user/);
    assert.equal(await page.locator('[data-vc-address]').getAttribute('href'), 'https://ready.vercel.app');
    assert.equal(await page.locator('#vercelAutoConfigBtn').isVisible(), false);
    await page.locator('.us-window').screenshot({animations:'disabled',path:'/tmp/prota-settings-vercel-active.png'});
    await page.locator('[name=shareSetup][value=custom]').check();
    assert.equal(await page.locator('[data-vc-badge]').innerText(), '待应用');
    assert.equal(await page.locator('[data-custom-requirements]').isVisible(), true);
    assert.equal(await page.locator('#vercelAutoConfigBtn').innerText(), '绑定并验证域名');
    assert.match(await page.locator('[data-vc-summary-message]').innerText(), /账号授权可继续使用/);
    assert.match(await page.locator('[data-vc-effective]').innerText(), /当前选择尚未应用/);
    await page.locator('[name=shareSetup][value=vercel]').check();
    await page.locator('.us-close').click();
    await page.locator('.unified-settings').waitFor({ state: 'hidden' });
    connectionFixture = {authState:'expired',publishState:'unconfigured',message:'授权已失效，请重新授权。'};
    await page.evaluate(() => window.shell.openSettingsModal());
    await page.locator('[data-vc-badge]').filter({hasText:'需重新授权'}).waitFor();
    await page.waitForTimeout(260); // entry animation settles before geometry assertions
    assert.match(await page.locator('[data-vc-account]').innerText(), /授权需更新/);
    assert.equal(await page.locator('[data-vc-address-row]').isVisible(), false);
    assert.deepEqual(await page.locator('.us-window').boundingBox(), settingsBounds);
    await page.locator('.us-close').click();
    await page.locator('.unified-settings').waitFor({ state: 'hidden' });
    connectionFixture = {authState:'unauthorized',publishState:'unconfigured',message:'尚未授权 Vercel，请连接账号。'};

    await fs.unlink(path.join(config, 'vercel.json'));

    await page.locator('#globalSettingsBtn').click();
    await page.locator('[data-manage-connection=fixture-provider]').click();
    await page.locator('[data-us-tab=storage]').click();
    await page.locator('[data-us-tab=models]').click();
    await connectionSettings.click();
    await page.locator('#agentProviderNameInput').fill('已修改的测试模型');
    assert.match(await page.locator('#usEditStatus').innerText(), /未保存/);
    await page.locator('#agentSaveProviderBtn').click();
    await wait(async () => !await page.locator('[data-us-tab=models]').evaluate(node => node.classList.contains('is-dirty')), 'model save');
    assert.equal(JSON.parse(await fs.readFile(path.join(config, 'agent-provider-config.json'), 'utf8')).providers[0].label, '已修改的测试模型');
    await page.locator('[data-manage-connection=fixture-provider]').click();
    assert.equal(await page.locator('.us-provider-card .us-connection-editor').isVisible(), true, 'the editor expands under its own provider');
    // Fetch opens a separate picker. Cancel, apply to the draft, and persist are distinct actions.
    await page.route('**/api/agent/fetch-models', route => {
        assert.equal(route.request().postDataJSON().providerConfig.apiKey, 'fixture-only-key', 'discovery reuses the saved credential');
        return route.fulfill({ status: 200, json: { ok: true, models: ['fixture-new-model', 'fixture-second-model'] } });
    });
    const discover = page.locator('#agentModelLibrary [data-model-fetch]');
    const candidate = page.locator('[name=discoveredModel][value=fixture-new-model]');
    await page.locator('#agentModelLibrary [data-model-add-toggle]').click();
    await discover.click();
    await candidate.check();
    await page.keyboard.press('Escape');
    assert.equal(await candidate.isVisible(), false);
    assert.equal(await page.evaluate(() => window.shell.unifiedSettings.dirtyPanels().includes('models')), false);
    await discover.click();
    await page.locator('[data-discovery-search]').fill('new-model');
    assert.equal(await page.locator('[name=discoveredModel]').count(), 1);
    await candidate.check();
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-settings-model-discovery.png' });
    assert.equal(await page.locator('#agentModelLibrary [data-model-id=fixture-new-model]').count(), 0);
    await page.locator('[data-discovery-apply]').click();
    assert.equal(await page.locator('#agentModelLibrary [data-model-id=fixture-model]').isVisible(), true, 'keep models missing from the remote list');
    assert.equal(await page.locator('#agentModelLibrary [data-model-id=fixture-new-model]').isVisible(), true);
    assert.equal(await page.locator('#agentModelInput').inputValue(), 'fixture-model');
    await page.locator('[data-model-options=fixture-new-model]').click();
    await page.locator('[data-model-name]').fill('视觉模型');
    await page.locator('[data-model-context]').fill('64000');
    await page.locator('[data-model-output]').fill('8000');
    await page.locator('[data-model-input]').selectOption('image');
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-settings-model-options.png' });
    await page.locator('[data-model-options-close]').click();
    await page.locator('#agentModelLibrary [data-model-sort=fixture-new-model]').dragTo(page.locator('#agentModelLibrary [data-model-id=fixture-model]'));
    assert.deepEqual(await page.locator('#agentModelLibrary [data-model-id]').evaluateAll(rows => rows.map(row => row.dataset.modelId)), ['fixture-new-model', 'fixture-model']);
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-model-management.png' });
    assert.equal(await page.evaluate(() => window.shell.agentProviderStore.getSelectedProvider().models.includes('fixture-new-model')), false);
    assert.equal(JSON.parse(await fs.readFile(path.join(config, 'agent-provider-config.json'), 'utf8')).providers[0].models.includes('fixture-new-model'), false);
    await page.keyboard.press('Escape');
    await page.locator('#usGuard').waitFor({state:'visible'});
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#usGuard').isVisible(), false);
    assert.equal(await page.locator('.unified-settings').isVisible(), true);
    await page.locator('#agentSaveProviderBtn').click();
    await wait(async () => JSON.parse(await fs.readFile(path.join(config, 'agent-provider-config.json'), 'utf8')).providers[0].models.includes('fixture-new-model'), 'discovered models save');
    await page.unroute('**/api/agent/fetch-models');
    const providerWithOptions = JSON.parse(await fs.readFile(path.join(config, 'agent-provider-config.json'), 'utf8')).providers[0];
    assert.deepEqual(providerWithOptions.enabledModels, ['fixture-new-model', 'fixture-model']);
    assert.deepEqual(providerWithOptions.modelOptionsById['fixture-new-model'], { name: '视觉模型', contextWindow: 64000, maxTokens: 8000, input: ['text', 'image'] });
    const candidateOptions = await page.evaluate(() => {
        const store = window.shell.agentProviderStore;
        const provider = store.providers.find(p => p.id === 'fixture-provider');
        return [store.buildConfig({ ...provider, model: 'fixture-new-model' }).modelCapabilities, store.buildConfig({ ...provider, model: 'fixture-model' }).modelCapabilities];
    });
    assert.deepEqual(candidateOptions, [providerWithOptions.modelOptionsById['fixture-new-model'], {}]);
    await page.locator('[data-manage-connection=fixture-provider]').click();
    await page.locator('#agentModelLibrary [data-model-remove=fixture-new-model]').click();
    assert.equal(await page.locator('#agentModelLibrary [data-model-id=fixture-new-model]').count(), 0);
    await page.locator('#agentSaveProviderBtn').click();
    await page.locator('.us-connection-editor').waitFor({ state: 'hidden' });
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(config, 'agent-provider-config.json'), 'utf8')).providers[0].enabledModels, ['fixture-model']);
    const failSave = async route => route.request().method() === 'POST'
        ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"fixture unavailable"}' })
        : route.continue();
    await page.locator('[data-manage-connection=fixture-provider]').click();
    await page.route('**/api/agent-provider-config', failSave);
    await connectionSettings.click();
    await page.locator('#agentProviderNameInput').fill('不能保存的修改');
    const failedResponse = page.waitForResponse(response => response.url().endsWith('/api/agent-provider-config') && response.request().method() === 'POST');
    await page.locator('#agentSaveProviderBtn').click();
    await failedResponse;
    await wait(async () => await page.locator('#agentSaveProviderBtn').isEnabled(), 'failed save completion');
    assert.equal(await page.locator('#agentProviderNameInput').inputValue(), '不能保存的修改');
    assert.equal(await page.evaluate(() => window.shell.agentProviderStore.getSelectedProvider().label), '已修改的测试模型');
    await page.unroute('**/api/agent-provider-config', failSave);
    await page.keyboard.press('Escape');
    await page.locator('[data-us-discard]').click();
    await page.locator('#globalSettingsBtn').click();
    await page.locator('[data-manage-connection=fixture-provider]').click();
    await page.locator('[data-us-tab=storage]').click();
    await page.locator('[data-us-tab=models]').click();
    await page.locator('[data-connections-back]').click();
    await page.locator('[data-add-connection]').click();
    assert.ok(await page.locator('[data-service-preset]').inputValue());
    assert.equal(await page.locator('#agentApiKeyInput').isVisible(), true);
    assert.equal(await page.locator('#agentBaseUrlInput').isVisible(), false);
    assert.equal(await page.locator('#agentModelLibrary').isVisible(), true);
    assert.equal(await page.locator('.provider-advanced').evaluate(node => node.open), false);
    await page.locator('.us-window').screenshot({ animations: 'disabled', path: '/tmp/prota-settings-models-add.png' });
    const currentModelBeforeCreate = await page.locator('.us-current-model strong').textContent();
    await page.locator('[data-provider-mode=custom]').click();
    assert.equal(await page.locator('#usGuard').isVisible(), false);
    assert.equal(await page.locator('#agentApiTypeInput').isVisible(), true);
    await page.locator('#usProviderId').fill('custom-fixture');
    await page.locator('#agentApiTypeInput').selectOption('openai-responses');
    await page.locator('#agentBaseUrlInput').fill('https://fixture-gateway.invalid/v1');
    await page.locator('#agentApiKeyInput').fill('fixture-custom-key');
    await page.locator('#agentSaveProviderBtn').click();
    assert.match(await page.locator('#usSaveFeedback').innerText(), /至少添加一个模型/);
    await page.locator('#agentModelLibrary [name=modelId]').fill('custom-fixture-model');
    await page.locator('#agentModelLibrary [name=modelId]').press('Enter');
    await page.route('**/api/agent-provider-config', failSave);
    await page.locator('#agentSaveProviderBtn').click();
    await wait(async () => /保存失败/.test(await page.locator('#usSaveFeedback').textContent()), 'failed creation feedback');
    assert.equal(await page.locator('#agentBaseUrlInput').inputValue(), 'https://fixture-gateway.invalid/v1');
    assert.equal(await page.locator('#agentModelLibrary [data-model-id=custom-fixture-model]').isVisible(), true);
    assert.equal(await page.locator('#agentDeleteProviderBtn').isVisible(), false);
    await page.unroute('**/api/agent-provider-config', failSave);
    await page.locator('#agentSaveProviderBtn').click();
    await page.locator('.us-connection-editor').waitFor({state:'hidden'});
    const savedCustom = JSON.parse(await fs.readFile(path.join(config, 'agent-provider-config.json'), 'utf8')).providers.find(provider => provider.model === 'custom-fixture-model');
    assert.equal(savedCustom.baseURL, 'https://fixture-gateway.invalid/v1');
    assert.equal(await page.locator('.us-current-model strong').innerText(), currentModelBeforeCreate, 'saving a connection leaves the chat model selected');
    await page.locator(`[data-manage-connection="${savedCustom.id}"]`).click();
    assert.equal(savedCustom.id, 'custom-fixture');
    assert.equal(savedCustom.apiType, 'openai-responses');
    assert.equal(await page.locator('#agentApiKeyInput').inputValue(), '', 'saved keys are absent from the input');
    assert.equal(await page.locator('.us-secret-toggle').isVisible(), false);
    await connectionSettings.click();
    assert.match(await page.locator('.us-key-status').innerText(), /已保存密钥/);
    await page.locator('[data-us-tab=storage]').click();
    // Legacy shortcuts route to this same window.
    await page.evaluate(() => window.shell.openSettingsModal());
    assert.equal(await page.locator('#us-sharing').isVisible(), true);
    await page.evaluate(() => window.shell.openAgentConfigModal());
    assert.equal(await page.locator('#us-models').isVisible(), true);
    await page.locator('[data-us-tab=storage]').click();
    for (const width of [1440, 1024, 860, 680, 390]) {
        await page.setViewportSize({ width, height: 844 });
        for (const panel of ['storage','sharing','models','about']) {
            await page.locator(`[data-us-tab=${panel}]`).click();
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `overflow at ${width} in ${panel}`);
            assert.equal(await page.locator('.us-body').evaluate(node => node.scrollWidth > node.clientWidth + 1), false, `settings overflow at ${width} in ${panel}`);
            if (['models','sharing'].includes(panel)) {
                const action = page.locator(panel === 'models' ? '#agentSaveProviderBtn' : '#usShareActions button[type=submit]');
                const box = await action.boundingBox();
                assert.ok(box && box.y >= 0 && box.y + box.height <= 844, 'save action remains visible');
            }
            if (width === 390) {
                if (panel === 'models') {
                    const endpoint = page.locator('.provider-field--endpoint');
                    const label = await endpoint.locator('span').boundingBox();
                    const field = await endpoint.locator('input').boundingBox();
                    assert.ok(label && field && field.y > label.y, 'connection fields stack at 390px');
                }
                await page.locator('.us-window').screenshot({animations: 'disabled', path: `/tmp/prota-settings-${panel}-mobile.png`});
            }
        }
        await page.locator('[data-us-tab=storage]').click();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(await page.locator('.us-storage-details').count(), 0);
    await page.locator('.us-window').screenshot({animations: 'disabled', path: '/tmp/prota-settings-storage-simple.png'});
    assert.deepEqual(await page.locator('.us-storage-actions button').allTextContents(), ['切换文件夹', '迁移内容']);
    const occupied = path.join(temporary, 'occupied');
    await fs.mkdir(occupied);
    await fs.writeFile(path.join(occupied, '.hidden'), 'keep');
    await page.route('**/api/workspace/choose', route => route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({path: occupied})}), {times: 1});
    await page.locator('[data-us-mode=migrate]').click();
    await page.locator('#usStorageError').filter({hasText: '空文件夹'}).waitFor();
    assert.equal(await page.locator('#usPlan').isVisible(), false);
    assert.equal(await fs.readFile(path.join(occupied, '.hidden'), 'utf8'), 'keep');
    assert.equal(JSON.parse(await fs.readFile(path.join(config, 'workspace.json'), 'utf8')).path, source);
    await page.route('**/api/workspace/choose', route => route.fulfill({json: {path: null}}), {times: 1});
    await page.locator('[data-us-mode=migrate]').click();
    await page.getByRole('button', {name: '选择文件夹', exact: true}).waitFor();
    assert.equal(await page.locator('#usTarget').evaluate(input => input === document.activeElement), true);
    assert.equal(await page.locator('#usStorageError').textContent(), '');
    await page.locator('[data-us-choose]').click();
    await page.locator('#usStorageError').filter({hasText: '请输入文件夹路径'}).waitFor();
    for (const [width, height] of [[1440, 900], [1024, 768], [860, 768], [390, 844]]) {
        await page.setViewportSize({ width, height });
        assert.equal(await page.locator('.us-body').evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
        await page.locator('#usLocationForm').screenshot({animations: 'disabled', path: `/tmp/prota-settings-migration-${width}.png`});
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    let finishChooser;
    const lateChooser = new Promise(resolve => { finishChooser = resolve; });
    await page.route('**/api/workspace/choose', async route => {
        await lateChooser;
        await route.fulfill({json: {path: occupied}});
    }, {times: 1});
    await page.locator('[data-us-choose]').click();
    await page.getByRole('button', {name: '正在选择…'}).waitFor();
    await page.locator('#usTarget').fill(target);
    await page.locator('#usTarget').press('Enter');
    await page.locator('#usPlan').waitFor({ state: 'visible' });
    finishChooser();
    await page.waitForFunction(() => document.querySelector('[data-us-choose]').textContent === '选择文件夹');
    assert.equal(await page.locator('#usDestination').textContent(), target);
    assert.match(await page.locator('#usContents').innerText(), /个文件/);
    await page.locator('[data-us-change]').click();
    await wait(async () => JSON.parse(await fs.readFile(path.join(config, 'workspace.json'), 'utf8')).path === target, 'migration commit');
    await page.locator('.unified-settings').waitFor({ state: 'hidden' });
    await page.locator('#globalSettingsBtn').click();
    await page.locator('[data-manage-connection=fixture-provider]').click();
    await page.locator('[data-us-tab=storage]').click();
    await page.locator('#usCurrentPath').filter({ hasText: target }).waitFor();
    assert.equal(await fs.readFile(path.join(target, 'src/pages/workspace-e2e/reader/docs/product.md'), 'utf8'), '# 产品文档\n迁移后保持可读');
    assert.match(await (await fetch(`${base}/src/pages/workspace-e2e/reader/v1/index.html`)).text(), /迁移验证/);
    assert.equal(await fs.readFile(path.join(app, 'portal/shell.js'), 'utf8'), originalShell, 'external workspace must not rewrite application fallback data');
    assert.equal(await fs.readFile(path.join(source, 'src/pages/workspace-e2e/reader/v1/annotations.json'), 'utf8'), '[{"text":"保留标注"}]');
    assert.equal(await fs.stat(path.join(target, 'data/agent-provider-config.json')).then(() => true, () => false), false);
    const history = await (await fetch(`http://127.0.0.1:${agentPort}/api/agent/sessions`)).json();
    assert.equal(history.sessions.some(session => session.id === 'retained-history'), true, 'history list survives workspace switch');
    assert.equal(JSON.parse(await fs.readFile(path.join(target, 'data/agent-sessions/retained-history.json'), 'utf8')).context.pageId, 'reader');
    const iterate = await fetch(`${base}/api/iterate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: 'workspace-e2e', pageId: 'reader', sourceVersion: 'v1', newVersion: 'v2' }) });
    assert.equal(iterate.ok, true, await iterate.text());
    assert.match(await fs.readFile(path.join(target, 'src/pages/workspace-e2e/reader/v2/index.html'), 'utf8'), /迁移验证/);
    const snapshot = await fs.readFile(path.join(target, 'portal/shell.js'), 'utf8');
    const snapshotData = JSON.parse(snapshot.match(/const defaultData = ([\s\S]*?);\nif/)[1]);
    assert.deepEqual(snapshotData, JSON.parse(await fs.readFile(path.join(target, 'data/projects.json'), 'utf8')));
    const share = await fetch(`${base}/api/share-page`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: 'workspace-e2e', pageId: 'reader', version: 'v2', shareType: 'local' }) });
    assert.equal(share.ok, true, await share.clone().text());
    const shared = await share.json();
    assert.equal((await fetch(new URL(shared.url))).ok, true);
    // Two workspaces may reuse project/page IDs without sharing their contents.
    const second = path.join(temporary, 'second');
    await fs.cp(target, second, { recursive: true });
    await fs.writeFile(path.join(second, 'workspace.json'), JSON.stringify({ id: 'second-workspace', formatVersion: 1 }));
    await fs.writeFile(path.join(second, 'src/pages/workspace-e2e/reader/v1/index.html'), '<h1>另一个工作区</h1>');
    async function openWorkspace(location) {
        await page.route('**/api/workspace/choose', route => route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({path: location})}), {times: 1});
        await page.locator('[data-us-mode=switch]').click();
        await page.locator('#usPlan').waitFor({state: 'visible'});
        assert.match(await page.locator('#usContents').innerText(), /不迁移/);
        await page.locator('[data-us-change]').click();
        await wait(async () => JSON.parse(await fs.readFile(path.join(config, 'workspace.json'), 'utf8')).path === location, 'workspace switch');
        await page.locator('.unified-settings').waitFor({state: 'hidden'});
        await page.locator('#globalSettingsBtn').click();
    await page.locator('[data-manage-connection=fixture-provider]').click();
        await page.locator('[data-us-tab=storage]').click();
        await page.locator('#usCurrentPath').filter({ hasText: location }).waitFor();
    }
    await openWorkspace(second);
    assert.match(await (await fetch(`${base}/src/pages/workspace-e2e/reader/v1/index.html`)).text(), /另一个工作区/);
    await openWorkspace(target);
    assert.match(await (await fetch(`${base}/src/pages/workspace-e2e/reader/v1/index.html`)).text(), /迁移验证/);
    const blank = path.join(temporary, 'blank');
    await fs.mkdir(blank);
    await openWorkspace(blank);
    assert.equal(await fs.stat(path.join(blank, 'src/pages/workspace-e2e')).then(() => true, () => false), false);
    assert.equal(JSON.parse(await fs.readFile(path.join(blank, 'data/projects.json'), 'utf8')).projects.length, 0);
    await page.keyboard.press('Escape');
    const create = await fetch(`${base}/api/create-project`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: 'new-project', projectName: '新工作区项目' }) });
    assert.equal(create.ok, true, await create.clone().text());
    assert.equal((await fs.stat(path.join(blank, 'src/pages/new-project'))).isDirectory(), true);
    await page.locator('#globalSettingsBtn').click();
    await page.locator('[data-manage-connection=fixture-provider]').click();
    await page.locator('[data-us-tab=storage]').click();
    await openWorkspace(target);
    // An unavailable disk must offer recovery, never recreate assets in the app.
    await fs.rename(target, target + '-offline');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#usAvailability').filter({ hasText: '不可用' }).waitFor();
    await openWorkspace(second);
    assert.match(await (await fetch(`${base}/src/pages/workspace-e2e/reader/v1/index.html`)).text(), /另一个工作区/);
    assert.equal(await fs.readFile(path.join(app, 'portal/shell.js'), 'utf8'), originalShell);
    assert.deepEqual(pageErrors, []);
    console.log('PASS: unified window, form persistence, shortcuts, responsive layout, migration, preview, iteration, local sharing, and unchanged application code.');
} finally {
    await browser?.close();
    await Promise.all(children.map(child => new Promise(resolve => { child.once('exit', resolve); child.kill('SIGTERM'); if (child.exitCode !== null) resolve(); })));
    await fs.rm(temporary, { recursive: true, force: true });
}
