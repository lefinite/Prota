const icon = path => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const plusIcon = icon('M8 3v10M3 8h10');
const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
const setHidden = (node, hidden) => { if (node.hidden !== hidden) node.hidden = hidden; };
const supportedProtocols = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'];

/** Task flows for saved AI connections and editable provider drafts. */
export class ConnectionSettings {
    constructor(settings) {
        this.settings = settings;
        this.shell = settings.shell;
        this.host = settings.q('#us-models');
        this.overview = document.createElement('section');
        this.overview.className = 'us-connections-overview';
        this.overview.innerHTML = `<section class="us-current-model" aria-label="当前对话模型">
            <div><h4>当前对话模型</h4><strong></strong></div><span hidden></span>
        </section>
        <p class="us-callout" role="status" hidden></p>
        <div class="us-saved-connections"></div>
        <div class="us-add-slot"><button type="button" class="us-secondary" data-add-connection>${plusIcon} 添加服务商</button></div>`;
        this.providerList = this.overview.querySelector('.us-saved-connections');
        this.providerCards = new Map();
        this.host.prepend(this.overview);
        this.editor = this.shell.agentConfigModal;
        this.editor.classList.add('us-connection-editor');
        this.connection = settings.q('#providerConnectionSettings');
        this.connection.addEventListener('toggle', () => {
            if (this.connection.open && !this.shell.newProviderDraft) this.closeModelPanel();
        });
        this.endpoint = settings.q('.provider-field--endpoint');
        this.protocol = settings.q('#agentApiTypeInput').closest('label');
        this.name = settings.q('#agentProviderNameInput').closest('label');
        this.grid = settings.q('.provider-config-grid');
        this.actions = settings.q('#usModelActions');
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'us-secondary';
        cancel.setAttribute('data-connections-back', '');
        cancel.textContent = '取消';
        this.actions.querySelector('.agent-config-panel__actions').prepend(cancel);
        this.connection.append(settings.q('#agentConnectionTestResult'), settings.q('#agentBalanceResult'));
        const utilities = document.createElement('div');
        utilities.className = 'us-provider-utilities';
        utilities.append(settings.q('#agentDeleteProviderBtn'));
        this.connection.append(utilities);
        settings.q('#agentDeleteProviderBtn').textContent = '删除服务商';

        this.entryForm = document.createElement('section');
        this.entryForm.className = 'us-provider-entry';
        this.entryForm.innerHTML = `<div class="us-entry-modes" role="group" aria-label="添加方式">
            <button type="button" class="us-secondary" data-provider-mode="preset" aria-pressed="true">预设服务商</button>
            <button type="button" class="us-secondary" data-provider-mode="custom" aria-pressed="false">自定义 API</button>
        </div><label class="agent-field us-preset-field"><span>服务商</span><select aria-label="预设服务商" data-service-preset></select></label>
        <label class="agent-field us-provider-id"><span>服务商 ID</span><input id="usProviderId" placeholder="acme-gateway" autocomplete="off" spellcheck="false" maxlength="80"></label>`;
        this.editor.querySelector('.agent-config-panel--split').prepend(this.entryForm);
        this.presetSelect = this.entryForm.querySelector('[data-service-preset]');
        this.providerId = this.entryForm.querySelector('#usProviderId');
        this.presetSelect.addEventListener('change', () => this.changePreset(this.presetSelect.value));
        this.discovery = document.createElement('section');
        this.discovery.className = 'us-model-discovery';
        this.discovery.hidden = true;
        this.discovery.innerHTML = `<h4>可用模型</h4><label class="agent-field"><span>搜索模型</span><input type="search" autocomplete="off" placeholder="按模型 ID 搜索" data-discovery-search></label><div class="us-discovery-results" data-discovery-results></div><div class="us-discovery-actions"><button type="button" class="us-secondary" data-discovery-cancel>取消</button><button type="button" class="us-primary" data-discovery-apply>更新列表</button></div>`;
        settings.q('#agentModelLibrary').after(this.discovery);
        this.discovery.querySelector('input').addEventListener('input', () => this.renderDiscovery());
        for (const id of ['#agentApiKeyInput', '#agentBaseUrlInput', '#agentApiTypeInput']) {
            settings.q(id).addEventListener('input', () => this.closeDiscovery());
        }
        this.discovery.addEventListener('change', event => {
            if (event.target.name !== 'discoveredModel') return;
            if (event.target.checked) this.discoverySelection.add(event.target.value);
            else this.discoverySelection.delete(event.target.value);
        });
        this.advanced = settings.q('.provider-advanced');
        this.advanced.querySelector('summary').insertAdjacentHTML('afterbegin', icon('m6 3 5 5-5 5'));
        // The runtime retains its preset control for callers outside Settings.
        settings.q('.provider-field--preset').hidden = true;
        const keyRow = settings.q('.provider-key-row');
        const keyInput = settings.q('#agentApiKeyInput');
        keyInput.setAttribute('aria-label', 'API Key');
        keyInput.autocomplete = 'new-password';
        keyInput.spellcheck = false;
        keyInput.addEventListener('input', () => this.maskKey());
        const reveal = document.createElement('button');
        reveal.type = 'button'; reveal.className = 'us-secondary us-secret-toggle'; reveal.textContent = '显示'; reveal.setAttribute('aria-label', '显示 API Key'); reveal.setAttribute('aria-pressed', 'false');
        reveal.onclick = () => {
            const key = settings.q('#agentApiKeyInput'), show = key.type === 'password';
            key.type = show ? 'text' : 'password'; reveal.textContent = show ? '隐藏' : '显示';
            reveal.setAttribute('aria-label', `${show ? '隐藏' : '显示'} API Key`); reveal.setAttribute('aria-pressed', String(show));
        };
        keyRow.insertBefore(reveal, settings.q('#agentTestConnectionBtn'));
        const keyActions = document.createElement('div'); keyActions.className = 'us-key-actions';
        keyActions.append(settings.q('#agentTestConnectionBtn'), settings.q('#agentCheckBalanceBtn')); keyRow.append(keyActions);
        const keyStatus = document.createElement('span');
        keyStatus.className = 'us-key-status';
        keyStatus.setAttribute('role', 'status');
        keyRow.append(keyStatus);
        this.host.addEventListener('click', event => {
            const manage = event.target.closest('[data-manage-connection]');
            if (manage) {
                const id = manage.dataset.manageConnection;
                if (this.editingId === id) this.cancel();
                else this.open(id);
            }
            if (event.target.closest('[data-add-connection]')) this.create();
            const mode = event.target.closest('[data-provider-mode]');
            if (mode && mode.dataset.providerMode !== this.mode) this.changeMode(mode.dataset.providerMode);
            if (event.target.closest('[data-discovery-cancel]')) this.closeDiscovery(true);
            if (event.target.closest('[data-discovery-apply]')) this.applyDiscovery();
        });
        cancel.onclick = () => this.cancel();
        settings.q('#addCustomProviderBtn').addEventListener('click', () => this.create());
        new MutationObserver(() => {
            if (this.editingId && !this.shell.agentProviderStore?.providers.some(p => p.id === this.editingId)) this.showOverview(true);
            else this.render();
        }).observe(settings.q('#providerCustomList'), { childList: true, subtree: true });
        this.showOverview();
    }
    maskKey() {
        this.settings.q('#agentApiKeyInput').type = 'password';
        const toggle = this.settings.q('.us-secret-toggle');
        toggle.textContent = '显示'; toggle.setAttribute('aria-label', '显示 API Key'); toggle.setAttribute('aria-pressed', 'false');
    }
    escape(value) { return this.shell.escapeHtml(String(value ?? '')); }
    cancel() {
        if (!this.shell._agentProviderSaving && !this.settings.guardModels(() => this.showOverview(true))) this.showOverview(true);
    }

    showOverview(focus = false) {
        const previousId = this.editingId;
        this.editing = false;
        this.editingId = null;
        this.settings.overviewMessage = '';
        this.closeDiscovery();
        this.closeModelPanel();
        this.settings.setFeedback('');
        this.shell.exitCreateMode();
        this.maskKey();
        this.settings.q('#agentApiKeyInput').value = '';
        this.render();
        if (focus) {
            (this.editButton(previousId) || this.overview.querySelector('[data-add-connection]'))?.focus();
        }
    }

    open(id, view = 'models') {
        if (this.shell._agentProviderSaving) return;
        if (!id || !this.shell.agentProviderStore?.providers.some(p => p.id === id)) return;
        if (this.settings.guardModels(() => this.open(id, view))) return;
        this.closeDiscovery();
        this.closeModelPanel();
        this.maskKey();
        this.settings.setFeedback('');
        this.advanced.open = view === 'connection';
        this.shell.selectProvider(id, true);
        this.editing = true;
        this.editingId = id;
        this.connection.open = view === 'connection';
        const magpieConnection = this.settings.q('.magpie-connection');
        if (magpieConnection?.open) magpieConnection.open = false;
        this.render();
        const target = view === 'connection' ? this.settings.q('#agentApiKeyInput') : this.editButton(id);
        target?.focus();
    }

    editButton(id) {
        return this.providerCards.get(id)?.querySelector('[data-manage-connection]');
    }

    create() {
        if (this.shell._agentProviderSaving) return;
        if (this.settings.guardModels(() => this.create())) return;
        this.editing = true;
        this.editingId = null;
        this.resetCreation('preset');
        this.presetSelect.focus();
    }

    changeMode(mode) {
        const apply = () => {
            this.resetCreation(mode);
            this.entryForm.querySelector(`[data-provider-mode=${mode}]`).focus();
        };
        if (!this.settings.guardModels(apply)) apply();
    }

    resetCreation(mode) {
        this.closeDiscovery();
        this.maskKey();
        this.settings.setFeedback('');
        this.mode = mode;
        this.providerId.value = '';
        this.advanced.open = false;
        this.shell.enterCreateMode(true);
        this.changePreset(mode === 'custom' ? '__custom__' : this.presetSelect.options[1]?.value || '');
    }

    changePreset(id) {
        // A preset change replaces endpoint, credential and model drafts as one unit.
        const apply = () => {
            this.closeDiscovery();
            this.settings.setFeedback('');
            this.advanced.open = false;
            if (!id || !this.shell.newProviderDraft) this.shell.enterCreateMode(true);
            if (id) {
                this.shell.setPresetSelectValue(id);
                this.shell.handleProviderPresetSelectionChange(id);
                this.shell.syncAgentConfigForm();
                if (id === '__custom__') this.settings.q('#agentProviderNameInput').value = '';
            }
            this.connection.open = true;
            this.render();
            this.settings.markSaved('models');
        };
        if (this.settings.dirtyPanels().includes('models')) {
            this.presetSelect.value = this.shell.newProviderDraft?.presetId || '';
            if (this.settings.guardModels(apply)) return;
        }
        apply();
    }

    offerModels(models) {
        this.discoveredModels = models;
        this.discoverySelection = new Set(this.shell.agentProviderStore.getEnabledModels(this.shell.getSelectedProvider()));
        this.discovery.querySelector('input').value = '';
        this.shell.providerModelLibrary?.closeOptions();
        this.settings.q('#agentModelLibrary').hidden = true;
        this.discovery.hidden = false;
        this.actions.hidden = true;
        this.renderDiscovery();
        this.discovery.querySelector('input').focus();
    }

    renderDiscovery() {
        const query = this.discovery.querySelector('input').value.trim().toLowerCase();
        this.discovery.querySelector('[data-discovery-results]').innerHTML = this.discoveredModels
            .filter(id => id.toLowerCase().includes(query))
            .map(id => `<label><input type="checkbox" name="discoveredModel" value="${this.escape(id)}"${this.discoverySelection.has(id) ? ' checked' : ''}><span>${this.escape(id)}</span></label>`)
            .join('') || '<p>没有找到匹配的模型</p>';
    }

    applyDiscovery() {
        const provider = this.shell.getSelectedProvider();
        if (!provider || this.discovery.hidden) return;
        const selected = this.shell.agentProviderStore.getEnabledModels(provider);
        const offered = new Set(this.discoveredModels);
        const enabled = selected.filter(id => !offered.has(id) || this.discoverySelection.has(id));
        enabled.push(...this.discoveredModels.filter(id => this.discoverySelection.has(id) && !selected.includes(id)));
        const library = this.shell.providerModelLibrary;
        if (enabled.length !== selected.length || enabled.some((id, index) => selected[index] !== id)) {
            const known = new Set(library.catalog.map(model => model.id));
            library.catalog.push(...enabled.filter(id => !known.has(id)).map(id => ({ id, name: id })));
            library.change(enabled);
        }
        library.setAdding(false);
        this.closeDiscovery();
        library.addToggle.focus();
    }

    closeModelPanel(restoreFocus = false) {
        const magpie = this.shell.getSelectedProvider()?.id === 'integration:magpie';
        const library = magpie ? this.shell.magpieClient?.library : this.shell.providerModelLibrary;
        if (!library) return false;
        if (!library.picker.hidden) return library.setAdding(false, restoreFocus);
        if (!library.optionsPanel || library.optionsPanel.hidden) return false;
        library.closeOptions(restoreFocus);
        return true;
    }

    closeDiscovery(focus = false) {
        if (this.discovery.hidden) return false;
        this.discovery.hidden = true;
        this.settings.q('#agentModelLibrary').hidden = false;
        this.actions.hidden = this.settings.tab !== 'models' || !this.editing;
        this.discoveredModels = [];
        if (focus) this.settings.q('#agentModelLibrary [data-model-fetch]')?.focus();
        return true;
    }

    formKey(provider) {
        const saved = this.shell.agentProviderStore?.providers.find(p => p.id === provider.id);
        return provider.apiKey === saved?.apiKey ? '' : provider.apiKey || '';
    }

    currentModel() {
        const view = this.shell.agentSessionId ? this.shell.agentModelView : null;
        const binding = view?.providerBinding;
        const providers = this.shell.agentProviderStore?.providers || [];
        const active = this.shell.getActiveProvider();
        let provider = active;
        if (binding?.kind === 'magpie') provider = providers.find(p => p.id === 'integration:magpie');
        else if (binding?.providerId) provider = providers.find(p => p.id === binding.providerId);
        else if (view?.effectiveModel?.modelId && view.effectiveModel.modelId !== active?.model) provider = null;
        return {
            provider,
            name: view?.effectiveModel?.name || view?.effectiveModel?.modelId
                || provider?.model || (provider?.id === 'integration:magpie' ? this.shell.magpieClient?.state.defaultModel : ''),
            unavailable: !!view?.modelBindingError
        };
    }

    validate() {
        const replacement = this.settings.q('#agentApiKeyInput').value.trim();
        if (replacement && !/^[!-~]+$/.test(replacement)) {
            return this.showValidation('API Key 不能包含空格、换行或非 ASCII 字符。', '#agentApiKeyInput');
        }
        if (!this.shell.newProviderDraft) return true;
        if (this.mode === 'preset' && !this.shell.newProviderDraft.presetId) {
            return this.showValidation('请选择服务商。', '[data-service-preset]');
        }
        if (this.mode === 'custom') {
            const id = this.providerId.value.trim();
            if (!/^[a-z][a-z0-9_-]{0,79}$/.test(id)) {
                return this.showValidation('服务商 ID 须以小写字母开头，只能包含小写字母、数字、短横线和下划线。', '#usProviderId');
            }
            if (this.shell.agentProviderStore.providers.some(provider => provider.id === id)) {
                return this.showValidation('此服务商 ID 已存在。', '#usProviderId');
            }
        }
        const { baseURL, apiType, apiKey } = this.shell.getAgentConfigDraft({ source: 'selected' });
        let validURL = false;
        try {
            const url = new URL(baseURL);
            validURL = ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
        } catch {}
        if (!validURL) {
            this.advanced.open = true;
            return this.showValidation('请输入有效的 HTTP 或 HTTPS 接口地址。', '#agentBaseUrlInput');
        }
        if (!supportedProtocols.includes(apiType)) {
            this.advanced.open = true;
            return this.showValidation('请选择接口协议。', '#agentApiTypeInput');
        }
        if (!apiKey) return this.showValidation('请输入 API Key。', '#agentApiKeyInput');
        if (!this.shell.getAgentModelFormValue()) {
            this.shell.providerModelLibrary?.setAdding(true);
            const manual = this.settings.q('#agentModelLibrary .model-library__manual');
            manual.open = true;
            return this.showValidation('请至少添加一个模型。', '#agentModelLibrary [name=modelId]');
        }
        return true;
    }

    showValidation(message, selector) {
        this.connection.open = true;
        this.settings.setFeedback(message, true);
        this.settings.q(selector)?.focus();
        return false;
    }

    renderOverview(providers, current) {
        const summary = this.overview.querySelector('.us-current-model');
        setText(summary.querySelector('strong'), current.name || '尚未选择模型');
        const detail = current.unavailable ? '暂不可用' : current.provider?.label || '';
        const summaryDetail = summary.querySelector('span');
        setText(summaryDetail, detail);
        setHidden(summaryDetail, !detail);

        const message = this.settings.overviewMessage || '';
        const callout = this.overview.querySelector('.us-callout');
        setText(callout, message);
        setHidden(callout, !message);

        // Status polls update row text in place so the open editor stays mounted.
        const ids = new Set(providers.map(provider => provider.id));
        for (const [id, card] of this.providerCards) {
            if (ids.has(id)) continue;
            card.remove();
            this.providerCards.delete(id);
        }
        let position = this.providerList.firstElementChild;
        for (const provider of providers) {
            let card = this.providerCards.get(provider.id);
            if (!card) {
                card = document.createElement('article');
                card.className = 'us-provider-card';
                card.innerHTML = `<div class="us-service-row"><strong></strong><span class="us-service-status"></span>
                    <button type="button" class="us-secondary" data-manage-connection></button></div>`;
                card.querySelector('button').dataset.manageConnection = provider.id;
                this.providerCards.set(provider.id, card);
            }
            if (card === position) position = position.nextElementSibling;
            else this.providerList.insertBefore(card, position);

            const magpie = provider.id === 'integration:magpie';
            const configured = magpie ? !!this.shell.magpieClient?.state?.managed : !!(provider.apiKey && provider.baseURL);
            const status = card.querySelector('.us-service-status');
            setText(card.querySelector('strong'), provider.label || '');
            setText(status, magpie ? configured ? '已连接' : '未连接' : configured ? '密钥已配置' : '待配置');
            status.classList.toggle('is-configured', configured);
            const button = card.querySelector('button');
            const expanded = this.editingId === provider.id;
            const label = `${expanded ? '收起' : '编辑'} ${provider.label}`;
            if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
            if (button.getAttribute('aria-expanded') !== String(expanded)) button.setAttribute('aria-expanded', String(expanded));
            setText(button, expanded ? '收起' : '编辑');
        }
    }

    render() {
        const providers = this.shell.agentProviderStore?.providers || [];
        const current = this.currentModel();
        const e = value => this.escape(value);
        this.renderOverview(providers, current);

        const creating = !!this.shell.newProviderDraft;
        const card = this.providerCards.get(this.editingId);
        const target = card || this.overview.querySelector('.us-add-slot');
        if (this.editor.parentElement !== target) target.append(this.editor);
        setHidden(this.overview.querySelector('[data-add-connection]'), this.editing && !this.editingId);
        setHidden(this.editor, !this.editing || this.settings.tab !== 'models');
        if (this.settings.root.dataset.connectionEditor !== String(this.editing)) {
            this.settings.root.dataset.connectionEditor = String(this.editing);
        }
        const selected = this.shell.getSelectedProvider();
        const preset = !!selected?.presetId;
        setHidden(this.entryForm, !creating);
        setHidden(this.presetSelect.closest('label'), this.mode === 'custom');
        setHidden(this.providerId.closest('label'), this.mode !== 'custom');
        const presets = this.shell.agentProviderPresets?.providers || this.shell.agentProviderStore?.presets?.providers || [];
        const options = '<option value="">选择服务商</option>' + presets.map(p => `<option value="${e(p.id)}">${e(p.label)}</option>`).join('');
        if (this.presetSelect._html !== options) {
            this.presetSelect._html = options;
            this.presetSelect.innerHTML = options;
        }
        const presetId = creating ? selected.presetId || '' : '';
        if (this.presetSelect.value !== presetId) this.presetSelect.value = presetId;
        for (const button of this.entryForm.querySelectorAll('[data-provider-mode]')) {
            const pressed = String(button.dataset.providerMode === this.mode);
            if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
        }
        const pendingPreset = creating && this.mode === 'preset' && !preset;
        this.editor.classList.toggle('us-awaiting-preset', pendingPreset);
        setText(this.advanced.querySelector('summary span'), preset ? '自定义设置' : '高级设置');
        const advanced = this.advanced.querySelector('.provider-advanced__body');
        const fieldHost = preset ? advanced : this.grid;
        if (this.name.parentElement !== fieldHost) fieldHost.prepend(this.name, this.endpoint, this.protocol);
        // Keep the preset configuration concise. Custom routes show their required fields directly.
        const catalog = this.settings.q('#agentModelLibrary');
        const saveButton = this.settings.q('#agentSaveProviderBtn');
        setText(saveButton, creating ? '添加服务商' : '应用更改');
        setHidden(saveButton, pendingPreset);
        setHidden(this.actions, this.settings.tab !== 'models' || !this.editing || !this.discovery.hidden);
        const saved = providers.find(p => p.id === selected?.id);
        const key = this.settings.q('#agentApiKeyInput');
        const placeholder = saved?.apiKey ? '输入新密钥以替换' : '输入 API Key';
        if (key.placeholder !== placeholder) key.placeholder = placeholder;
        setHidden(this.settings.q('.us-secret-toggle'), !key.value);
        setText(this.settings.q('.us-key-status'), !key.value && saved?.apiKey ? '已保存密钥，留空继续使用' : '');
        const use = this.settings.q('#usUseConnection');
        const modelActions = catalog.querySelector('[data-model-actions]');
        if (modelActions && use.parentElement !== modelActions) modelActions.prepend(use);
        const isCurrent = !!saved && saved.id === current.provider?.id;
        setHidden(use, !saved || isCurrent || !saved.apiKey || !saved.baseURL || !saved.model);
        const locked = !!(this.shell.agentRunState.active || this.shell._agentModelSwitching || this.shell._agentReasoningSaving);
        if (use.disabled !== locked) use.disabled = locked;
        const title = this.shell.agentRunState.active ? '等待当前任务结束后切换模型' : '';
        if (use.title !== title) use.title = title;
    }
}
