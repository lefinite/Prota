const providerNames = { brave: 'Brave Search', tavily: 'Tavily', bocha: '博查', exa: 'Exa API' };
const isCustom = provider => Object.hasOwn(providerNames, provider);

export class WebSearchSettings {
    constructor(settings) {
        this.settings = settings;
        this.api = settings.shell.agentApi;
        this.keyDrafts = new Map();
        const panel = settings.q('#us-webSearch');
        panel.innerHTML = `
            <form id="usWebSearchForm" class="us-web-search" hidden>
                <fieldset class="us-web-search__fields" disabled>
                    <label class="us-web-search__toggle" for="usWebEnabled">
                        <span><strong id="usWebEnabledLabel">允许 Agent 联网</strong><small id="usWebEnabledHint">按需搜索网页、读取公开链接，并在回答中引用来源。</small></span>
                        <input id="usWebEnabled" type="checkbox" role="switch" aria-labelledby="usWebEnabledLabel" aria-describedby="usWebEnabledHint">
                    </label>
                    <button class="pui-button pui-button--secondary" type="button" data-web-search-configure aria-controls="usWebServices" aria-expanded="false" hidden>配置搜索服务</button>
                    <fieldset id="usWebServices" class="us-web-search__services">
                        <legend>搜索方式</legend>
                        <div class="us-web-search__choices">
                            ${[
                                ['auto', '自动搜索', '推荐 · 无需密钥，优先用 Exa，必要时切换到 DuckDuckGo。'],
                                ['duckduckgo', '仅用 DuckDuckGo', '无需密钥，有请求频率限制。'],
                                ['custom', '使用自己的 API Key', '指定服务商，按该服务商的套餐计费。']
                            ].map(([value, label, hint]) => `
                                <label class="us-web-search__choice">
                                    <input type="radio" name="webSearchMode" value="${value}" aria-labelledby="usWebMode-${value}" aria-describedby="usWebModeHint-${value}">
                                    <span>
                                        <strong id="usWebMode-${value}">${label}</strong>
                                        <small id="usWebModeHint-${value}">${hint}</small>
                                    </span>
                                </label>`).join('')}
                            <div class="us-web-search__custom" hidden>
                                <label class="pui-field" for="usWebProvider">
                                    <span class="pui-field__label">服务商</span>
                                    <select id="usWebProvider" class="pui-select">
                                        ${Object.entries(providerNames).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}
                                    </select>
                                </label>
                                <div class="us-web-search__credential" hidden>
                                    <span>API Key 已保存在本机</span>
                                    <div>
                                        <button class="pui-button pui-button--secondary" type="button" data-web-search-edit>更换密钥</button>
                                        <button class="pui-button pui-button--ghost" type="button" data-web-search-remove>移除密钥</button>
                                    </div>
                                </div>
                                <div class="us-web-search__key">
                                    <label class="pui-field" for="usWebKey">
                                        <span id="usWebKeyLabel" class="pui-field__label">API Key</span>
                                        <input id="usWebKey" class="pui-input" type="password" autocomplete="new-password" spellcheck="false" maxlength="2048" aria-labelledby="usWebKeyLabel" aria-describedby="usWebKeyHint usWebKeyError">
                                        <small id="usWebKeyHint" class="pui-field__hint">密钥仅保存在本机。</small>
                                    </label>
                                    <button class="pui-button pui-button--ghost" type="button" data-web-search-cancel-key hidden>取消更换</button>
                                </div>
                                <p id="usWebKeyError" class="us-error" role="alert" hidden></p>
                            </div>
                        </div>
                    </fieldset>
                    <div class="us-web-search__pending" hidden>
                        <p role="status"></p>
                        <button class="pui-button pui-button--secondary" type="button" data-web-search-undo>撤销移除</button>
                    </div>
                </fieldset>
            </form>
            <div class="us-web-search__load">
                <p role="status"></p>
                <button class="pui-button pui-button--secondary" type="button" data-web-search-retry hidden>重试</button>
            </div>`;
        this.form = panel.querySelector('form');
        this.fields = panel.querySelector('.us-web-search__fields');
        this.loadStatus = panel.querySelector('.us-web-search__load p');
        this.retry = panel.querySelector('[data-web-search-retry]');
        this.enabled = panel.querySelector('#usWebEnabled');
        this.services = panel.querySelector('#usWebServices');
        this.configure = panel.querySelector('[data-web-search-configure]');
        this.modes = [...panel.querySelectorAll('[name=webSearchMode]')];
        this.custom = panel.querySelector('.us-web-search__custom');
        this.service = panel.querySelector('#usWebProvider');
        this.credential = panel.querySelector('.us-web-search__credential');
        this.key = panel.querySelector('#usWebKey');
        this.keyRow = panel.querySelector('.us-web-search__key');
        this.keyError = panel.querySelector('#usWebKeyError');
        this.edit = panel.querySelector('[data-web-search-edit]');
        this.cancelKey = panel.querySelector('[data-web-search-cancel-key]');
        this.remove = panel.querySelector('[data-web-search-remove]');
        this.pending = panel.querySelector('.us-web-search__pending');
        this.undo = panel.querySelector('[data-web-search-undo]');
        const actions = settings.q('#usWebSearchActions');
        actions.innerHTML = '<button class="pui-button pui-button--primary" type="submit" form="usWebSearchForm">保存更改</button>';
        this.submit = actions.querySelector('button');
        this.retry.onclick = () => void this.load();
        this.configure.onclick = () => {
            this.showServices = !this.showServices;
            this.render();
        };
        for (const mode of this.modes) mode.onchange = () => this.changed();
        this.service.onchange = () => this.changed();
        this.enabled.onchange = () => {
            this.showServices = false;
            this.changed();
        };
        this.key.oninput = () => {
            this.keyDrafts.set(this.provider, this.key.value);
            this.changed();
        };
        this.edit.onclick = () => {
            this.editingKeyFor = this.provider;
            this.render();
            this.key.focus();
        };
        this.cancelKey.onclick = () => {
            this.keyDrafts.delete(this.provider);
            this.editingKeyFor = null;
            this.changed();
            this.edit.focus();
        };
        this.remove.onclick = () => {
            this.removeKeyFor = this.provider;
            this.changed();
            this.undo.focus();
        };
        this.undo.onclick = () => {
            this.removeKeyFor = null;
            this.changed();
            (this.remove.hidden || this.custom.hidden || this.services.hidden ? this.enabled : this.remove).focus();
        };
        this.form.onsubmit = async event => {
            event.preventDefault();
            try { await this.save(); }
            catch (error) {
                if (this.keyError.hidden) this.settings.setFeedback(error.message || '无法保存网页搜索设置。', true);
            }
        };
    }

    async load() {
        if (this.loading || this.saving || this.dirty) return;
        const retrying = document.activeElement === this.retry;
        this.loading = true;
        this.fields.disabled = true;
        this.retry.hidden = true;
        this.loadStatus.textContent = '正在读取网页搜索设置…';
        this.loadStatus.classList.remove('us-error');
        this.loadStatus.setAttribute('role', 'status');
        try {
            this.current = await this.api.getWebSearchSettings();
            this.form.hidden = false;
            this.reset();
            this.loadStatus.textContent = '';
        } catch (error) {
            this.loadStatus.setAttribute('role', 'alert');
            this.loadStatus.classList.add('us-error');
            this.loadStatus.textContent = error.message || '无法读取网页搜索设置。';
            this.retry.hidden = false;
            if (retrying && !this.retry.closest('section[hidden]')) this.retry.focus();
        } finally {
            this.fields.disabled = !this.current;
            this.loading = false;
            if (retrying && this.retry.hidden && !this.form.closest('[hidden]')) this.enabled.focus();
        }
    }

    get provider() {
        const mode = this.modes.find(input => input.checked)?.value;
        return mode === 'custom' ? this.service.value : mode;
    }

    get dirty() {
        return Boolean(this.current && (this.enabled.checked !== this.current.enabled ||
            this.provider !== this.current.provider || this.keyDrafts.get(this.provider)?.trim() || this.removeKeyFor));
    }

    reset() {
        const { enabled, provider } = this.current;
        this.enabled.checked = enabled;
        this.modes.find(input => input.value === (isCustom(provider) ? 'custom' : provider)).checked = true;
        this.service.value = isCustom(provider) ? provider : this.current.configuredProviders[0] || 'brave';
        this.keyDrafts.clear();
        this.editingKeyFor = null;
        this.removeKeyFor = null;
        this.changed();
    }

    changed() {
        this.keyError.hidden = true;
        this.keyError.textContent = '';
        this.key.removeAttribute('aria-invalid');
        if (!this.form.closest('[hidden]')) this.settings.setFeedback('');
        this.render();
        this.settings.refreshDirty();
    }

    render() {
        const provider = this.provider;
        const custom = isCustom(provider);
        const hasKey = this.current.configuredProviders.includes(provider);
        const removingCurrent = this.removeKeyFor === provider;
        const editing = !hasKey || this.editingKeyFor === provider || this.keyDrafts.has(provider);
        this.services.hidden = !this.enabled.checked && !this.showServices;
        this.configure.hidden = this.enabled.checked;
        this.configure.setAttribute('aria-expanded', String(this.showServices));
        this.configure.textContent = this.showServices ? '收起搜索服务' : '配置搜索服务';
        this.custom.hidden = !custom;
        this.credential.hidden = !hasKey || removingCurrent || editing;
        this.remove.hidden = Boolean(this.removeKeyFor);
        this.keyRow.hidden = !editing || removingCurrent;
        this.cancelKey.hidden = !hasKey;
        const key = this.keyDrafts.get(provider) || '';
        if (this.key.value !== key) this.key.value = key;
        this.pending.hidden = !this.removeKeyFor;
        if (this.removeKeyFor) {
            const nextStep = removingCurrent && this.enabled.checked ? ' 请先选择其他搜索方式，或关闭联网。' : '';
            this.pending.querySelector('p').textContent = `保存时将移除 ${providerNames[this.removeKeyFor]} 的密钥。${nextStep}`;
        }
        this.submit.disabled = this.saving || !this.dirty;
    }

    async save() {
        if (!this.dirty || this.saving) return false;
        const provider = this.provider;
        const enabled = this.enabled.checked;
        const apiKey = this.removeKeyFor === provider ? '' : this.keyDrafts.get(provider)?.trim();
        if (enabled && this.removeKeyFor === provider) {
            if (!this.form.closest('[hidden]') && this.settings.q('#usGuard').hidden) this.undo.focus();
            throw Error('移除密钥前，请先选择其他搜索方式，或关闭联网。');
        }
        if (enabled && isCustom(provider) && !apiKey && !this.current.configuredProviders.includes(provider)) {
            const message = '请填写该服务的 API Key。';
            this.keyError.hidden = false;
            this.keyError.textContent = message;
            this.key.setAttribute('aria-invalid', 'true');
            if (!this.form.closest('[hidden]') && this.settings.q('#usGuard').hidden) this.key.focus();
            throw Error(message);
        }
        this.saving = true;
        this.settings.busy = true;
        this.fields.disabled = true;
        this.submit.disabled = true;
        this.submit.setAttribute('aria-busy', 'true');
        if (this.settings.tab === 'webSearch') this.settings.setFeedback('正在保存…');
        try {
            this.current = await this.api.saveWebSearchSettings({ enabled, provider,
                ...(apiKey ? { apiKey } : {}), ...(this.removeKeyFor ? { removeKeyFor: this.removeKeyFor } : {}) });
            this.reset();
            if (this.settings.tab === 'webSearch') this.settings.setFeedback('已保存，下次发送消息时生效。');
            return true;
        } finally {
            this.saving = false;
            this.settings.busy = false;
            this.fields.disabled = false;
            this.submit.removeAttribute('aria-busy');
            this.render();
            this.settings.refreshDirty();
            if (!this.form.closest('[hidden]') && this.settings.q('#usGuard').hidden) {
                (this.dirty ? this.submit : this.enabled).focus();
            }
        }
    }
}
