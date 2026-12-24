import { ConnectionSettings } from './connections.js';
import { WebSearchSettings } from './web-search.js';
import { AgentThemeSettings } from './agent-theme.js';

const svg = paths => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const icons = {
    settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33A1.65 1.65 0 0 0 10 3.17V3a2 2 0 0 1 4 0v.09A1.65 1.65 0 0 0 15 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82A1.65 1.65 0 0 0 20.83 10H21a2 2 0 0 1 0 4h-.09A1.65 1.65 0 0 0 19.4 15Z"/>'),
    storage: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'),
    sharing: svg('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.7 10.7 6.6-3.4m-6.6 6.1 6.6 3.4"/>'),
    webSearch: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>'),
    models: svg('<rect x="5" y="5" width="14" height="14" rx="3"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>'),
    agentTheme: svg('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18 2.2 2.2 0 0 0 1.6-3.7 1.8 1.8 0 0 1 1.3-3h2.3A3.8 3.8 0 0 0 21 10.5C21 6.4 17 3 12 3Z"/><circle cx="8.5" cy="10.5" r=".7" fill="currentColor" stroke="none"/><circle cx="12" cy="8" r=".7" fill="currentColor" stroke="none"/><circle cx="15.5" cy="10.5" r=".7" fill="currentColor" stroke="none"/>'),
    close: svg('<path d="m18 6-12 12M6 6l12 12"/>'),
    about: svg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>')
};
// Brand marks from GitHub's octicons are filled, so they bypass the stroke helper.
const githubMark = '<svg width="21" height="21" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.66-.21-2.2.82a7.68 7.68 0 0 0-2.92 0C6.16 2.67 5.5 2.88 5.5 2.88c-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>';
const starIcon = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>';
const REPO_URL = 'https://github.com/lefinite/Prota';
const labels = { models: '模型配置', agentTheme: 'Agent 主题', webSearch: '网页搜索', storage: '存储位置', sharing: '分享配置', about: '关于' };
const headings = { models: '模型配置', agentTheme: 'Agent 主题', webSearch: '网页搜索', storage: '工作空间', sharing: '发布与分享', about: 'Prota' };

export class UnifiedSettings {
    constructor(shell) {
        this.shell = shell;
        this.baselines = {};
        this.initialized = new Set();
        this.userTouched = new Set();
        this.root = document.createElement('div');
        this.root.className = 'unified-settings';
        this.root.hidden = true;
        this.root.innerHTML = `<div class="us-scrim" data-us-close></div><section class="us-window" role="dialog" aria-modal="true" aria-labelledby="usTitle" tabindex="-1"><aside class="us-sidebar"><div class="us-brand"><h2 id="usTitle">设置</h2></div><div class="us-search-wrap"><label class="us-search">${svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>')}<input id="usSearch" type="search" placeholder="搜索设置…" autocomplete="off" aria-label="搜索设置" aria-expanded="false" aria-controls="usSearchResults"><kbd>⌘ K</kbd></label><div id="usSearchResults" class="us-search-results" aria-label="搜索结果" hidden></div></div><nav class="us-tabs" aria-label="设置分类">${Object.entries(labels).map(([id,label]) => `<button type="button" data-us-tab="${id}" aria-controls="us-${id}">${icons[id]}<span class="us-nav-label">${label}</span><i aria-label="有未保存修改"></i></button>`).join('')}</nav></aside><main class="us-main"><header class="us-heading"><h3 id="usSectionTitle" tabindex="-1">让 AI 为你工作</h3><p id="usSectionDescription"></p><button type="button" class="us-close" data-us-close aria-label="关闭设置">${icons.close}</button></header><div class="us-body"><section id="us-storage" class="us-storage"><div id="usSetup" class="us-callout" hidden><strong>给项目选择一个存放位置</strong><p>项目资产可独立于程序保存；已有项目可以完整迁移。</p><button type="button" class="us-link" data-us-keep>暂时使用原位置</button></div><div class="us-storage-label"><label class="us-field-label" for="usCurrentPath">保存文件夹</label><p>项目与聊天记录自动保存在这里。</p></div><div class="us-folder"><div class="us-folder-location"><span class="us-folder-icon">${icons.storage}</span><div class="us-folder-text"><strong id="usFolderName">正在读取…</strong><code id="usCurrentPath">正在读取…</code></div></div><div class="us-folder-footer"><span>本机存储</span><button type="button" class="us-link" data-us-copy>复制路径</button></div></div><div class="us-storage-actions"><div><strong>切换工作区</strong><p>打开其他文件夹，现有内容留在原处。</p></div><button type="button" class="us-secondary" data-us-mode="switch">切换文件夹</button><div><strong>迁移现有内容</strong><p>复制项目与聊天记录到新文件夹，再切换位置。</p></div><button type="button" class="us-secondary" data-us-mode="migrate">迁移内容</button></div><span id="usAvailability" role="status"></span><section id="usLocationForm" class="us-location-form" hidden><h4 id="usLocationTitle">迁移当前工作区</h4><label for="usTarget">目标文件夹</label><div class="us-choose-row"><input id="usTarget" type="text" autocomplete="off" spellcheck="false" placeholder="输入或粘贴完整路径"><button type="button" class="us-secondary" data-us-choose>选择文件夹</button></div><small id="usLocationHint">选择一个空文件夹，现有项目会自动复制过去。</small><div class="us-form-actions"><button type="button" class="us-secondary" data-us-location-cancel>取消</button><button type="button" class="us-primary" data-us-plan>继续</button></div></section><section id="usPlan" class="us-plan" hidden><h4 id="usPlanTitle">确认迁移</h4><dl><dt>来源</dt><dd id="usSource"></dd><dt>目标</dt><dd id="usDestination"></dd><dt>内容</dt><dd id="usContents"></dd></dl><p id="usPlanHint">复制并校验成功后才切换，原位置的文件会保留。</p><div class="us-form-actions"><button type="button" class="us-secondary" data-us-plan-cancel>返回修改</button><button type="button" class="us-primary" data-us-change>确认迁移</button></div></section><div id="usProgress" class="us-callout" hidden role="status"></div><div id="usStorageError" class="us-error" role="alert"></div></section><section id="us-sharing" hidden></section><section id="us-models" hidden></section><section id="us-agentTheme" hidden></section><section id="us-webSearch" hidden></section><section id="us-about" class="us-about" hidden><div class="us-about-intro"><strong>Prota 是为产品经理打造的开源 AI Agent</strong><p>一句话描述产品想法，它生成可点击的产品原型，再基于原型写出完整 PRD。全程在本机运行，使用你自己的模型 API。</p></div><div class="us-about-repo"><div class="us-about-repo-location"><span class="us-about-mark">${githubMark}</span><div class="us-about-text"><strong>lefinite/Prota</strong><code>github.com/lefinite/Prota</code></div></div><div class="us-about-repo-footer"><span>开源项目 · MIT License</span><div class="us-path-buttons"><a class="us-secondary" href="${REPO_URL}" target="_blank" rel="noopener noreferrer">查看源码</a><a class="us-about-star" href="${REPO_URL}" target="_blank" rel="noopener noreferrer">${starIcon}<span>在 GitHub 上 Star</span></a></div></div></div><p class="us-about-note">觉得好用就点个 Star 吧：这是对开源项目最直接的支持，也能让更多产品经理发现 Prota。</p></section></div><footer class="us-footer"><div class="us-footer-status"><span id="usSaveFeedback" class="us-save-feedback" role="status" aria-live="polite"></span><span id="usEditStatus" role="status" aria-live="polite"></span></div><div id="usModelActions" hidden></div><div id="usWebSearchActions" hidden></div><div id="usShareActions" hidden></div></footer><div id="usGuard" class="us-guard" role="alertdialog" aria-modal="true" aria-labelledby="usGuardTitle" hidden><div><h3 id="usGuardTitle">有尚未保存的修改</h3><p>保存后继续，或放弃本次修改。</p><div class="us-form-actions"><button type="button" class="us-secondary" data-us-guard-cancel>继续编辑</button><button type="button" class="us-secondary" data-us-discard>放弃修改</button><button type="button" class="us-primary" data-us-save-continue>保存并继续</button></div><div class="us-error" id="usGuardError" role="alert"></div></div></div></main></section>`;
        document.body.append(this.root);
        this.dialog = this.root.querySelector('.us-window');
        this.dialog.append(this.q('#usGuard'));
        const trigger = document.createElement('button');
        trigger.id = 'globalSettingsBtn'; trigger.type = 'button'; trigger.className = 'btn btn-ghost header-icon-action global-settings-trigger';
        trigger.innerHTML = document.querySelector('#shareSettingsBtn svg')?.outerHTML || icons.settings;
        trigger.title = '设置'; trigger.setAttribute('aria-label', '设置'); trigger.setAttribute('aria-haspopup', 'dialog');
        document.querySelector('.content-header')?.append(trigger);
        trigger.addEventListener('click', () => this.open('models'));
        for (const [id, panel] of [['sharing', shell.shareSettingsModal], ['models', shell.agentConfigModal]]) {
            if (!panel) continue;
            this.root.querySelector(`#us-${id}`).append(panel);
            panel.querySelectorAll('[role="dialog"]').forEach(node => { node.removeAttribute('role'); node.removeAttribute('aria-modal'); });
        }
        this.q('#usModelActions').append(this.q('.agent-config-panel__actions'));
        this.q('#usShareActions').append(this.q('.settings-modal__actions'));
        this.q('#usShareActions button[type="submit"]').setAttribute('form', 'shareSettingsForm');
        const requirements = this.q('[data-custom-requirements]');
        const requirementsDetails = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = '自有域名需要准备什么？';
        requirements.querySelector('strong').remove();
        requirementsDetails.append(summary, ...requirements.childNodes);
        requirements.append(requirementsDetails);
        const shareBody = this.q('.settings-modal__body');
        shareBody.prepend(this.q('#vercelConnectionSummary'));
        const workspaceActions = this.q('.us-storage-actions');
        while (workspaceActions.children.length && !workspaceActions.querySelector('.us-workspace-action')) {
            const pairs = [...workspaceActions.children]; workspaceActions.replaceChildren();
            for (let index = 0; index < pairs.length; index += 2) {
                const article = document.createElement('article'); article.className = 'us-workspace-action';
                article.append(pairs[index], pairs[index + 1]); workspaceActions.append(article);
            }
        }
        this.q('#agentApiKeyInput').placeholder = '输入 API Key';
        this.q('#agentBaseUrlInput').placeholder = 'https://api.example.com/v1';
        this.q('#providerFormEmpty').textContent = '返回连接列表，添加或选择一个模型服务。';
        this.q('#agentSaveProviderBtn').textContent = '保存更改';
        this.q('#settingsCancelBtn').textContent = '关闭';
        const addProvider = this.q('#addCustomProviderBtn');
        addProvider.classList.replace('provider-list-panel__add-btn', 'us-add-provider');
        addProvider.innerHTML += '<span>添加连接</span>';
        addProvider.setAttribute('aria-label', '添加连接');
        const legacyHost = document.createElement('div'); legacyHost.hidden = true;
        const panel = this.q('.provider-list-panel');
        panel.querySelector('.provider-list-panel__header').remove();
        legacyHost.append(panel, addProvider);
        this.q('#us-models').append(legacyHost);
        this.setupSearch();
        const useConnection = document.createElement('button');
        useConnection.type = 'button'; useConnection.id = 'usUseConnection'; useConnection.className = 'us-secondary';
        this.q('.provider-editor-heading').append(useConnection);
        useConnection.textContent = '用于当前对话';
        useConnection.onclick = () => this.shell.activateProvider(this.shell.getSelectedProvider()?.id);
        this.root.addEventListener('click', event => this.click(event));
        const touch = event => { const tab = event.target.closest('#us-models') ? 'models' : event.target.closest('#us-sharing') ? 'sharing' : null; if (tab) this.userTouched.add(tab); this.refreshDirty(); };
        this.root.addEventListener('input', touch);
        this.root.addEventListener('input', event => { if (event.target.id === 'staticDomainInput') this.shell.vercelConnection?.updateSummary(); });
        this.root.addEventListener('change', touch);
        this.root.addEventListener('change', event => {
            if (event.target.name !== 'shareSetup') return;
            const mode = event.target.value;
            if (mode === 'custom' && this.shell.staticDomainInput.value.endsWith('.vercel.app')) this.shell.staticDomainInput.value = this.customDomainDraft || '';
            if (mode === 'vercel' && !this.shell.staticDomainInput.value.endsWith('.vercel.app')) this.customDomainDraft = this.shell.staticDomainInput.value;
            this.shell.gitAutoPushCheckbox.checked = true;
            this.updateShareChoice(mode);
            this.refreshDirty();
        });
        this.root.addEventListener('click', event => { if (event.target.closest('#providerFormContent')) this.userTouched.add('models'); }, true);
        // Capture Escape before legacy modal handlers. Keep keyboard focus inside
        // the single visible settings window, including the unsaved-change guard.
        document.addEventListener('keydown', event => {
            if (this.root.hidden) return;
            // A product-level confirm (e.g. provider delete) floats above the
            // settings window: Esc cancels it and Tab stays inside it.
            const confirmOpen = this.shell.confirmModal && !this.shell.confirmModal.hidden;
            if (confirmOpen) {
                if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); this.shell._closeConfirm(false); return; }
                if (event.key === 'Tab') {
                    const scope = this.shell.confirmModal.querySelector('.confirm-modal__dialog');
                    const items = [...scope.querySelectorAll('button:not(:disabled)')].filter(node => node.getClientRects().length);
                    const first = items[0], last = items.at(-1);
                    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
                    return;
                }
                return;
            }
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); this.q('#usSearch').focus(); return; }
            if (event.key === 'Enter' && !event.isComposing && event.target.id === 'usTarget') {
                event.preventDefault(); this.q('[data-us-plan]').click(); return;
            }
            if (event.key === 'Escape' && !this.q('#usSearchResults').hidden) { event.preventDefault(); event.stopImmediatePropagation(); this.clearSearch(); return; }
            if (event.key === 'Escape' && this.q('#agentProviderPresetOptions') && !this.q('#agentProviderPresetOptions').hidden) { event.preventDefault(); event.stopImmediatePropagation(); this.shell.togglePresetSelectDropdown(false); this.q('#agentProviderPresetTrigger').focus(); return; }
            if (event.key === 'Escape' && this.tab === 'models' && this.q('#usGuard').hidden && (this.connections?.closeDiscovery(true) || this.connections?.closeModelPanel(true))) { event.preventDefault(); event.stopImmediatePropagation(); return; }
            if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); if (!this.busy) { if (!this.q('#usGuard').hidden) { this.q('#usGuard').hidden = true; this.guardReturn?.focus(); } else this.requestClose(); } }
            if (event.key === 'Tab') {
                const scope = this.q('#usGuard').hidden ? this.dialog : this.q('#usGuard');
                const items = [...scope.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]')].filter(node => node.getClientRects().length);
                const first = items[0], last = items.at(-1);
                if (event.shiftKey && (document.activeElement === first || !items.includes(document.activeElement))) { event.preventDefault(); last?.focus(); }
                else if (!event.shiftKey && (document.activeElement === last || !items.includes(document.activeElement))) { event.preventDefault(); first?.focus(); }
            }
            if (event.target.matches('[data-us-tab]') && ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
                event.preventDefault(); const tabs = [...this.root.querySelectorAll('[data-us-tab]')];
                const index = tabs.indexOf(event.target); const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (['ArrowUp','ArrowLeft'].includes(event.key) ? -1 : 1) + tabs.length) % tabs.length;
                this.setTab(tabs[next].dataset.usTab); tabs[next].focus();
            }
        }, true);
        window.addEventListener('beforeunload', event => { if (this.busy || this.dirtyPanels().length) { event.preventDefault(); event.returnValue = ''; } });
        this.connections = new ConnectionSettings(this);
        this.agentTheme = new AgentThemeSettings(this);
        this.webSearch = new WebSearchSettings(this);
    }
    setupSearch() {
        this.searchEntries = [
            { title: '模型与连接', detail: '选择模型、管理服务商', words: 'ai 模型 model provider 服务商 magpie', tab: 'models', target: '[data-model-add-toggle]' },
            { title: 'API Key 与接口地址', detail: '连接设置', words: '密钥 key api endpoint url 接口 token', tab: 'models', target: '#agentApiKeyInput', disclosure: '#providerConnectionSettings' },
            { title: '高级连接设置', detail: '名称、协议与 Agent Options', words: '高级 json 协议 名称 options', tab: 'models', target: '#agentProviderNameInput', disclosure: '#providerConnectionSettings,.provider-advanced' },
            { title: 'Agent 主题', detail: '浅色与深色配色预设', words: '主题 皮肤 配色 颜色 浅色 深色 白色 黑色 终端 heroui theme dark light', tab: 'agentTheme', target: '.us-theme-card[aria-checked="true"]' },
            { title: '组件样式', detail: '消息气泡、输入框与密度', words: '气泡 卡片 密度 输入框 样式 style composer bubble', tab: 'agentTheme', target: '[data-style-key="messageStyle"]' },
            { title: '网页搜索', detail: '联网开关与搜索服务', words: '联网 web exa duckduckgo brave tavily 博查 api key 密钥', tab: 'webSearch', target: '#usWebEnabled' },
            { title: '保存文件夹', detail: '查看项目与对话的存放位置', words: '工作区 workspace 目录 存储 路径 文件夹', tab: 'storage', target: '[data-us-copy]' },
            { title: '切换或迁移工作区', detail: '打开文件夹，或迁移现有内容', words: '切换 迁移 搬家 工作区', tab: 'storage', target: '[data-us-mode=switch]' },
            { title: '发布与域名', detail: 'Vercel 连接、自有域名与分享', words: '发布 分享 域名 vercel hosting dns', tab: 'sharing', target: '[name=shareSetup]:checked' },
            { title: '开源与关于', detail: 'Prota · GitHub · MIT', words: '关于 源码 github prota mit', tab: 'about', target: '.us-about-repo a' }
        ];
        const input = this.q('#usSearch'), results = this.q('#usSearchResults');
        input.addEventListener('input', () => {
            const query = input.value.trim().toLowerCase();
            results.replaceChildren();
            results.hidden = !query; input.setAttribute('aria-expanded', String(!!query));
            if (!query) return;
            const entries = this.searchEntries.filter(item => `${item.title} ${item.detail} ${item.words}`.toLowerCase().includes(query));
            for (const entry of entries) {
                const button = document.createElement('button'); button.type = 'button';
                const title = document.createElement('strong'); title.textContent = entry.title;
                const detail = document.createElement('span'); detail.textContent = entry.detail;
                button.append(title, detail);
                button.onclick = () => {
                    this.setTab(entry.tab);
                    if (entry.tab === 'models') {
                        const view = entry.disclosure ? 'connection' : 'models';
                        if (this.connections.editing && !this.q('#providerFormContent').hidden) {
                            if (entry.disclosure) this.connections.connection.open = true;
                        } else if (!this.connections.editing) {
                            const selected = this.shell.getSelectedProvider();
                            const configured = selected && (!entry.disclosure || selected.id !== 'integration:magpie') ? selected
                                : this.shell.agentProviderStore?.providers.find(provider => provider.id !== 'integration:magpie');
                            if (configured) this.connections.open(configured.id, view);
                        }
                    }
                    if (entry.disclosure && !this.connections.editing) {
                        this.connections.showOverview();
                        this.overviewMessage = '请先选择一个 API 服务商连接。';
                        this.connections.overview.querySelector('[data-manage-connection]')?.focus();
                        this.connections.render();
                        return;
                    }
                    for (const node of this.root.querySelectorAll(entry.disclosure || '.us-nonexistent')) if (!node.hidden) node.open = true;
                    const target = [...this.root.querySelectorAll(entry.target)].find(node => node.getClientRects().length);
                    (target || this.q('#usSectionTitle')).focus();
                    target?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                };
                results.append(button);
            }
            if (!entries.length) { const empty = document.createElement('p'); empty.textContent = '没有匹配的设置，试试“模型”或“域名”'; results.append(empty); }
        });
        this.q('.us-search-wrap').addEventListener('keydown', event => {
            const buttons = [...results.querySelectorAll('button')];
            if (!buttons.length || !['ArrowDown','ArrowUp','Enter'].includes(event.key)) return;
            if (event.key === 'Enter' && event.target === input) { event.preventDefault(); buttons[0].click(); return; }
            if (event.key === 'Enter') return;
            event.preventDefault();
            const index = buttons.indexOf(document.activeElement);
            buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
        });
        this.root.addEventListener('click', event => { if (!event.target.closest('.us-search-wrap')) this.clearSearch(false); });
        this.q('.us-search-wrap').addEventListener('focusout', event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) this.clearSearch(false); });
        this.q('.us-search kbd').textContent = /Mac/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
    }
    clearSearch(focus = true) {
        this.q('#usSearch').value = ''; this.q('#usSearch').setAttribute('aria-expanded', 'false');
        this.q('#usSearchResults').hidden = true;
        if (focus) this.q('#usSearch').focus();
    }
    q(selector) { return this.root.querySelector(selector); }
    async api(route, body) {
        const response = await fetch(`/api/workspace${route}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        let data; try { data = await response.json(); } catch { throw Error('无法连接本地服务，请启动服务后重试。'); }
        if (!response.ok) throw Error(data.error || '操作失败，请重试。');
        return data;
    }
    async bootstrap() {
        if (this.shell.isShareMode) return;
        try {
            this.workspace = await this.api('');
            this.renderWorkspace();
            if (this.workspace.needsSetup || !this.workspace.available) this.open('storage');
        } catch (error) { this.loadError = error.message; }
    }
    async open(tab = 'models') {
        const opening = this.root.hidden;
        if (this.closing) { clearTimeout(this.closeTimer); this.closing = false; this.root.classList.remove('is-closing'); }
        if (opening) {
            this.returnFocus = document.activeElement;
            this.root.hidden = false;
            this.previousOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; document.body.classList.add('us-open');
            this.background = [...document.body.children].filter(node => node !== this.root && node.tagName !== 'SCRIPT' && node.id !== 'confirmModal' && node.id !== 'toast' && !node.inert);
            this.background.forEach(node => node.inert = true);
        }
        if (opening && tab === 'models' && !this.dirtyPanels().includes('models')) this.connections.showOverview();
        this.setTab(tab);
        if (opening) this.q('.us-body').scrollTop = 0;
        if (opening) this.q(`[data-us-tab="${tab}"]`).focus();
        if (tab === 'storage') {
            try { this.workspace = await this.api(''); this.renderWorkspace(); }
            catch (error) { this.error(error.message); }
        }
    }
    setTab(tab) {
        if (!labels[tab] || this.busy) return;
        const changed = this.tab !== tab;
        if (!this.initialized.has(tab)) {
            if (tab === 'sharing') { this.shell.renderSettingsInfo(); this.shell.settingsHelpOpen = false; this.shell.updateHelpBannerText(); }
            if (tab === 'models') { this.shell.syncAgentConfigForm(); this.shell.renderProviderList(); }
            this.initialized.add(tab);
            if (tab !== 'webSearch') this.markSaved(tab);
        }
        this.clearSearch(false);
        this.tab = tab;
        this.root.dataset.tab = tab;
        if (tab === 'storage') this.api('').then(data => { this.workspace = data; this.renderWorkspace(); }).catch(error => this.error(error.message));
        clearTimeout(this.feedbackTimer);
        this.q('#usSaveFeedback').textContent = '';
        this.q('#usSaveFeedback').classList.remove('us-error-feedback');
        for (const id of Object.keys(labels)) this.q(`#us-${id}`).hidden = id !== tab;
        this.shell.shareSettingsOpen = tab === 'sharing'; this.shell.shareSettingsModal.hidden = tab !== 'sharing';
        this.shell.agentConfigModalOpen = tab === 'models';
        this.q('#usSectionTitle').textContent = headings[tab];
        this.q('#usSectionDescription').textContent = ({ storage: '项目、素材与对话，都留在你的掌控中。', sharing: '连接发布服务，让原型拥有自己的网址。', about: '为产品经理打造的开源 AI Agent。' })[tab] || '';
        this.q('#usSectionDescription').hidden = tab === 'webSearch' || tab === 'models' || tab === 'agentTheme';
        for (const button of this.root.querySelectorAll('[data-us-tab]')) { button.classList.toggle('is-active', button.dataset.usTab === tab); button.setAttribute('aria-current', button.dataset.usTab === tab ? 'page' : 'false'); }
        this.refreshDirty();
        if (changed) this.q('.us-body').scrollTop = 0;
        if (tab === 'sharing') this.shell.vercelConnection?.refresh();
        if (tab === 'webSearch') void this.webSearch.load();
    }
    updateShareChoice(mode) {
        mode = mode === 'custom' ? 'custom' : 'vercel';
        this.shell.gitAutoPushCheckbox.checked = true;
        const selected = this.q(`[name=shareSetup][value=${mode}]`);
        if (selected) selected.checked = true;
        this.q('#shareChoiceTitle').textContent = mode === 'vercel' ? '无需购买域名，适合快速分享' : '使用专属网址，方便识别与长期对外分享';
        this.q('#shareChoiceDescription').textContent = mode === 'vercel' ? '使用 Vercel 提供的固定 *.vercel.app 项目地址。同一页面版本重新发布后，链接不变，打开即可查看更新。' : '使用你拥有的域名，体现产品或团队品牌。同一页面版本重新发布后链接不变，将来更换托管服务也可保留域名。需要先购买域名并完成解析设置。';
        this.q('[data-custom-requirements]').hidden = mode !== 'custom';
        this.shell.staticDomainInput.closest('.settings-form__group').hidden = mode !== 'custom';
        this.shell.staticDomainInput.disabled = mode !== 'custom';
        this.shell.gitAutoPushCheckbox.closest('.settings-form__group').hidden = true;
        for (const guide of this.root.querySelectorAll('[data-share-guide]')) guide.hidden = guide.dataset.shareGuide !== mode;
        this.shell.staticDomainInput.placeholder = '例如 share.example.com';
        this.shell.vercelConnection?.updateSummary();
    }

    snapshot(tab) {
        const modelTab = tab === 'models';
        const selector = modelTab ? '#providerFormContent' : '#shareSettingsForm';
        const fields = [...this.q(selector)?.querySelectorAll('input:not([type=search]):not([name=modelId]):not([name=discoveredModel]),select,textarea') || []]
            .filter(input => !input.closest('.model-library__options'))
            .map(input => [input.id, ['checkbox', 'radio'].includes(input.type) ? input.checked : input.id === 'staticDomainInput' && input.disabled ? '' : input.value]);
        if (modelTab) fields.sort(([a], [b]) => a.localeCompare(b));
        const provider = modelTab ? this.shell.getSelectedProvider() : null;
        return JSON.stringify({ fields, models: modelTab ? {
            id: this.shell.newProviderDraft ? this.q('#usProviderId')?.value : '',
            catalog: provider?.models || [], enabled: provider?.enabledModels ?? null,
            metadata: provider?.modelOptionsById || {}
        } : undefined });
    }
    markSaved(tab, announce = false) { const existing = this.baselines[tab] !== undefined; this.baselines[tab] = this.snapshot(tab); this.userTouched.delete(tab); this.refreshDirty(); if (announce && existing && !this.root.hidden) { this.setFeedback(`${labels[tab]}已保存`); clearTimeout(this.feedbackTimer); this.feedbackTimer = setTimeout(() => { this.q('#usSaveFeedback').textContent = ''; this.refreshDirty(); }, 3000); } }
    dirtyPanels() {
        const dirty = ['sharing','models'].filter(tab => this.initialized.has(tab) && this.userTouched.has(tab) && this.baselines[tab] !== this.snapshot(tab));
        if (this.webSearch?.dirty) dirty.push('webSearch');
        return dirty;
    }
    setFeedback(message, error = false) { const node = this.q('#usSaveFeedback'); node.textContent = message; node.classList.toggle('us-error-feedback', error); node.setAttribute('role', error ? 'alert' : 'status'); }
    refreshDirty() {
        if (!this.root) return;
        const dirty = this.dirtyPanels();
        for (const tab of ['sharing','models','webSearch']) {
            const button = this.q(`[data-us-tab="${tab}"]`);
            button?.classList.toggle('is-dirty', dirty.includes(tab));
            button?.setAttribute('aria-label', `${labels[tab]}${dirty.includes(tab) ? '，有未保存的修改' : ''}`);
        }
        const webSearchActions = this.q('#usWebSearchActions');
        const hideWebSearchActions = this.tab !== 'webSearch' || !(this.webSearch?.dirty || this.webSearch?.saving);
        if (webSearchActions.hidden !== hideWebSearchActions) webSearchActions.hidden = hideWebSearchActions;
        const shareActions = this.q('#usShareActions');
        const hideShareActions = this.tab !== 'sharing';
        if (shareActions.hidden !== hideShareActions) shareActions.hidden = hideShareActions;
        const status = this.q('#usEditStatus');
        const message = dirty.includes(this.tab) ? '有未保存的修改' : ({ sharing: '连接成功后即可发布原型', storage: '项目与聊天记录自动保存', about: '开源 · MIT License' }[this.tab] || '');
        if (status.textContent !== message) status.textContent = message;
        status.classList.toggle('is-dirty', dirty.includes(this.tab));
        this.connections?.render();
    }
    guard(action, only = null) {
        const dirty = this.dirtyPanels().filter(tab => !only || tab === only);
        if (!dirty.length) { action(); return false; }
        this.pendingAction = action; this.guardPanels = dirty; this.guardReturn = document.activeElement;
        this.q('#usGuard').hidden = false; this.q('#usGuardError').textContent = ''; this.q('[data-us-guard-cancel]').focus();
        return true;
    }
    guardModels(action) { return this.dirtyPanels().includes('models') ? this.guard(action, 'models') : false; }
    requestClose() { if (!this.root.hidden && !this.busy) this.guard(() => this.close()); }
    close() {
        if (this.closing) return;
        const finish = () => {
            this.closing = false;
            this.locationFormRevision = null;
            this.clearSearch(false); this.connections?.maskKey();
            this.root.hidden = true; this.root.classList.remove('is-closing');
            if (this.webSearch.keyDrafts.size) this.webSearch.reset();
            this.q('#usGuard').hidden = true; document.body.classList.remove('us-open');
            this.shell.agentConfigModalOpen = false; this.shell.agentConfigModal.hidden = true;
            this.shell.shareSettingsOpen = false; this.shell.shareSettingsModal.hidden = true;
            this.background?.forEach(node => node.inert = false); document.body.style.overflow = this.previousOverflow || '';
            this.returnFocus?.focus();
        };
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { finish(); return; }
        this.closing = true;
        this.root.classList.add('is-closing');
        this.closeTimer = setTimeout(finish, 130);
    }
    renderWorkspace() {
        const data = this.workspace;
        this.q('#usCurrentPath').textContent = data.path;
        this.q('#usFolderName').textContent = data.path?.split(/[\\/]/).filter(Boolean).at(-1) || data.path;
        this.q('#usCurrentPath').title = data.path;
        this.q('#usAvailability').textContent = !data.available ? '不可用，请重新选择文件夹。' : '';
        this.q('#usSetup').hidden = true;
        if (data.error) this.error(data.error);
        if (data.job?.state === 'running' && !this.polling) this.pollJob(data.job.id);
    }
    error(message = '') { this.q('#usStorageError').textContent = message; }
    async chooseWorkspaceFolder(autoPlan = false) {
        const button = this.q('[data-us-choose]');
        if (button.disabled) return;
        const target = this.q('#usTarget');
        const planButton = this.q('[data-us-plan]');
        const revision = this.locationFormRevision;
        const original = target.value;
        const isCurrent = () => this.locationFormRevision === revision && !this.root.hidden && !this.closing
            && this.tab === 'storage' && !this.q('#usLocationForm').hidden && !planButton.disabled && target.value === original;
        this.error();
        button.disabled = true;
        button.textContent = '正在选择…';
        try {
            const chosen = await this.api('/choose', {});
            if (!isCurrent() || !chosen.path) return;
            target.value = chosen.path;
            if (autoPlan) planButton.click();
            else target.focus();
        } catch (error) {
            if (isCurrent()) this.error(error.message);
        } finally {
            button.disabled = false;
            button.textContent = '选择文件夹';
        }
    }
    async click(event) {
        if (event.target.matches('.us-scrim')) { this.requestClose(); return; }
        const button = event.target.closest('button'); if (!button) return;
        if (button.dataset.usTab) { this.setTab(button.dataset.usTab); return; }
        if (button.hasAttribute('data-us-close')) { this.requestClose(); return; }
        try {
            if (button.hasAttribute('data-us-guard-cancel')) { this.q('#usGuard').hidden = true; this.guardReturn?.focus(); return; }
            if (button.hasAttribute('data-us-save-continue')) {
                button.disabled = true;
                for (const tab of this.guardPanels) {
                    if (tab === 'webSearch') { await this.webSearch.save(); continue; }
                    if (tab === 'sharing' && !this.shell.shareSettingsForm.checkValidity()) { this.setTab('sharing'); this.q('#usGuard').hidden = true; this.shell.shareSettingsForm.reportValidity(); return; }
                    const ok = await (tab === 'sharing' ? this.shell.saveSettings() : this.shell.saveActiveProvider());
                    if (!ok) throw Error('配置未能保存，请检查表单和本地服务。');
                }
                this.q('#usGuard').hidden = true; await this.pendingAction?.(); return;
            }
            if (button.hasAttribute('data-us-discard')) {
                for (const tab of this.guardPanels) { if (tab === 'webSearch') { this.webSearch.reset(); continue; } if (tab === 'sharing') { this.userTouched.delete('sharing'); this.shell.renderSettingsInfo(); } else { this.shell.newProviderDraft = null; this.shell.editProviderDraft = structuredClone(this.shell.agentProviderStore?.getSelectedProvider() || null); this.userTouched.delete('models'); this.shell.syncAgentConfigForm(); } this.markSaved(tab); }
                this.q('#usGuard').hidden = true; await this.pendingAction?.(); return;
            }
            if (this.busy) return;
            if (button.dataset.usMode) {
                this.guard(async () => {
                    this.error(); this.mode = button.dataset.usMode;
                    this.locationFormRevision = Symbol();
                    this.q('#usLocationForm').hidden = false; this.q('#usPlan').hidden = true;
                    this.q('#usProgress').hidden = true;
                    this.q('#usTarget').value = '';
                    this.q('#usLocationTitle').textContent = this.mode === 'migrate' ? '迁移到新文件夹' : '更改保存文件夹';
                    this.q('#usLocationHint').textContent = this.mode === 'migrate' ? '目标必须是空文件夹，现有内容会复制过去。' : '只切换文件夹，原内容留在原位置。';
                    this.q('#usTarget').focus();
                    await this.chooseWorkspaceFolder(true);
                }); return;
            }
            if (button.hasAttribute('data-us-copy')) { await navigator.clipboard.writeText(this.workspace.path); button.textContent = '已复制'; setTimeout(() => button.textContent = '复制路径', 1800); return; }
            if (button.hasAttribute('data-us-keep')) { this.workspace = await this.api('/keep', {}); this.renderWorkspace(); return; }
            if (button.hasAttribute('data-us-choose')) { await this.chooseWorkspaceFolder(); return; }
            if (button.hasAttribute('data-us-location-cancel')) {
                this.locationFormRevision = null; this.error();
                this.q('#usLocationForm').hidden = true;
                this.q(`[data-us-mode="${this.mode}"]`).focus(); return;
            }
            if (button.hasAttribute('data-us-plan-cancel')) {
                this.error(); this.q('#usPlan').hidden = true; this.q('#usLocationForm').hidden = false;
                this.q('#usTarget').focus(); return;
            }
            if (button.hasAttribute('data-us-plan')) {
                const revision = this.locationFormRevision = Symbol();
                const mode = this.mode;
                this.error(); button.disabled = true;
                try {
                    const proposal = await this.api('/plan', { path: this.q('#usTarget').value, mode });
                    if (this.locationFormRevision !== revision) return;
                    this.proposal = proposal;
                } catch (error) {
                    if (this.locationFormRevision === revision) this.error(error.message);
                    return;
                }
                this.q('#usSource').textContent = this.proposal.source; this.q('#usDestination').textContent = this.proposal.target;
                this.q('#usContents').textContent = this.mode === 'migrate' ? `${this.proposal.files} 个文件，约 ${(this.proposal.bytes / 1024 / 1024).toFixed(1)} MB` : this.proposal.mode === 'new' ? '从空白开始，现有内容不迁移' : '显示目标文件夹里的项目，现有内容不迁移';
                const title = this.mode === 'migrate' ? '确认迁移到此文件夹' : '确认更改保存文件夹';
                this.q('#usPlanTitle').textContent = title; this.q('[data-us-change]').textContent = title;
                this.q('#usPlanHint').textContent = this.mode === 'migrate' ? '复制并校验成功后才切换，原位置的文件会保留。' : '仅更改保存位置，原文件保留在原处，不会复制到新文件夹。';
                this.q('#usLocationForm').hidden = true; this.q('#usPlan').hidden = false;
                this.q('[data-us-change]').focus();
            }
            if (button.hasAttribute('data-us-change')) {
                if (this.dirtyPanels().length) { this.guard(() => this.q('[data-us-change]').click()); return; }
                this.error(); button.disabled = true;
                const job = await this.api('/change', { path: this.proposal.target, mode: this.proposal.mode, source: this.proposal.source });
                this.pollJob(job.id);
            }
        } catch (error) { if (!this.q('#usGuard').hidden) this.q('#usGuardError').textContent = error.message; else { this.error(error.message); if (button.hasAttribute('data-us-plan')) this.q('#usLocationForm').hidden = false; } }
        finally { if (!this.busy) button.disabled = false; }
    }
    async pollJob(id) {
        this.busy = true; this.polling = true; this.q('#usProgress').hidden = false;
        this.q('#usPlan').hidden = true;
        const lock = [...this.root.querySelectorAll('button,input,select,textarea')].map(node => [node, node.disabled]);
        lock.forEach(([node]) => node.disabled = true);
        try {
            while (true) {
                const state = await this.api(''); const job = state.job;
                if (!job || job.id !== id) throw Error('迁移状态已变化，请刷新设置查看当前存放位置。');
                this.q('#usProgress').textContent = `${job.phase}${job.files ? ` · ${job.completed} / ${job.files} 个文件` : ''}，请勿关闭程序。`;
                if (job.state === 'failed') throw Error(job.error || '迁移失败，仍使用原位置。');
                if (job.state === 'complete') {
                    this.q('#usProgress').textContent = '位置已更新，正在重新加载项目列表。';
                    this.busy = false; this.baselines = {}; this.initialized.clear();
                    // Clear only workspace-bound UI state; preserve local model connections.
                    for (const key of Object.keys(localStorage)) if (key.startsWith('readify:') && !/provider|image-upload|agent-panel|api-key|theme-config/.test(key)) localStorage.removeItem(key);
                    location.href = '/portal/index.html'; return;
                }
                await new Promise(resolve => setTimeout(resolve, 650));
            }
        } catch (error) {
            this.error(error.message);
            this.q('#usProgress').hidden = true;
            if (this.proposal) {
                this.q('#usLocationForm').hidden = false;
            }
        }
        finally { this.busy = false; this.polling = false; lock.forEach(([node, disabled]) => node.disabled = disabled); this.q('[data-us-change]').disabled = false; }
        if (!this.q('#usLocationForm').hidden) this.q('#usTarget').focus();
    }
}
