const icon = path => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="${path}"/></svg>`;
const grip = icon('M5 4h6M5 8h6M5 12h6');
const remove = icon('M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v3.5m2-3.5v3.5');

export function ownModelOptions(options, id) {
    return options && Object.hasOwn(options, id) ? options[id] : {};
}

export class ModelLibrary {
    constructor(host, { escape, onChange, onFetch, onOptionsChange, onRestoreDefaults, showModelDetails = false, allowCustom = false }) {
        this.host = host;
        this.escape = value => escape(String(value ?? ''));
        this.onChange = onChange;
        this.onFetch = onFetch;
        this.onOptionsChange = onOptionsChange;
        this.hasOptions = !!onOptionsChange || showModelDetails;
        this.onRestoreDefaults = onRestoreDefaults;
        this.catalog = []; this.selected = []; this.disabled = false;
        this.query = '';
        host.classList.add('model-library');
        host.innerHTML = `<div class="model-library__heading"><h4>聊天模型 <span data-model-count></span></h4>
            <div class="model-library__actions" data-model-actions><button type="button" class="us-secondary" data-model-add-toggle aria-expanded="false">添加模型</button></div>
        </div><div class="model-library__catalog" data-model-catalog role="group" aria-label="聊天模型列表"></div>
        <section class="model-library__picker" data-model-picker hidden>
            <label class="model-library__search"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg><input type="search" data-model-filter placeholder="搜索可添加的模型" aria-label="搜索可添加的模型" autocomplete="off"></label>
            <div class="model-library__candidates" data-model-candidates></div>
            ${allowCustom ? '<details class="model-library__manual"><summary>手动添加模型</summary><form class="model-library__custom" data-model-custom><input type="text" name="modelId" placeholder="输入模型 ID" aria-label="自定义模型 ID" autocomplete="off" spellcheck="false"><button type="submit">添加</button></form></details>' : ''}
            ${onFetch ? '<button type="button" class="us-link" data-model-fetch>从服务商获取</button>' : ''}
        </section><div class="model-library__feedback" data-model-feedback role="status" aria-live="polite"></div>`;
        this.catalogHost = host.querySelector('[data-model-catalog]');
        this.search = host.querySelector('[data-model-filter]');
        this.picker = host.querySelector('[data-model-picker]');
        this.addToggle = host.querySelector('[data-model-add-toggle]');
        this.candidates = host.querySelector('[data-model-candidates]');
        if (this.hasOptions) {
            this.optionsPanel = document.createElement('section');
            this.optionsPanel.className = 'model-library__options';
            this.optionsPanel.hidden = true;
            this.catalogHost.after(this.optionsPanel);
            this.optionsPanel.addEventListener('input', () => this.updateOptions());
            this.optionsPanel.addEventListener('keydown', event => {
                if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
                    event.preventDefault();
                    if (this.validateOptions()) this.closeOptions(true);
                }
            });
        }
        if (onRestoreDefaults) {
            this.defaults = document.createElement('button');
            this.defaults.type = 'button';
            this.defaults.className = 'us-link';
            this.defaults.textContent = '恢复预设模型';
            this.defaults.hidden = true;
            this.picker.append(this.defaults);
            this.defaults.onclick = () => {
                this.setAdding(false, true);
                this.key = null;
                onRestoreDefaults();
            };
        }
        host.addEventListener('click', event => {
            const target = event.target.closest('button');
            if (!target || target.disabled) return;
            if (target === this.addToggle) this.setAdding(this.picker.hidden, true);
            if (target.hasAttribute('data-model-fetch')) this.fetch();
            if (target.hasAttribute('data-model-add')) {
                this.change([...this.selected, target.dataset.modelAdd]);
                this.search.focus();
            }
            if (target.hasAttribute('data-model-remove')) this.removeModel(target.dataset.modelRemove);
            if (target.hasAttribute('data-model-options')) {
                const id = target.dataset.modelOptions;
                if (this.optionId === id && !this.optionsPanel.hidden) this.closeOptions(true);
                else this.openOptions(id);
            }
            if (target.hasAttribute('data-model-options-close') && this.validateOptions()) this.closeOptions(true);
            if (target.hasAttribute('data-model-move')) this.shiftModel(this.optionId, Number(target.dataset.modelMove), 'data-model-move');
        });
        this.search.addEventListener('input', () => { this.query = this.search.value; this.renderCandidates(); });
        this.catalogHost.addEventListener('keydown', event => {
            const handle = event.target.closest('[data-model-sort]');
            if (!handle || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            this.shiftModel(handle.dataset.modelSort, event.key === 'ArrowUp' ? -1 : 1);
        });
        this.catalogHost.addEventListener('dragstart', event => {
            const handle = event.target.closest('[data-model-sort]');
            if (!handle || this.disabled) { event.preventDefault(); return; }
            this.dragging = handle.dataset.modelSort;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', this.dragging);
        });
        this.catalogHost.addEventListener('dragover', event => {
            const row = event.target.closest('[data-model-id]');
            if (!row || !this.dragging || this.disabled) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            if (this.dropTarget === row) return;
            this.clearDropTarget();
            this.dropTarget = row;
            row.classList.add('is-drop-target');
        });
        this.catalogHost.addEventListener('dragleave', event => {
            if (this.dropTarget && (!event.relatedTarget || !this.dropTarget.contains(event.relatedTarget))) this.clearDropTarget();
        });
        this.catalogHost.addEventListener('drop', event => {
            const row = event.target.closest('[data-model-id]');
            if (!row || !this.dragging) return;
            event.preventDefault();
            const id = this.dragging;
            this.dragging = '';
            this.clearDropTarget();
            if (this.moveModel(id, this.selected.indexOf(row.dataset.modelId))) this.findControl('data-model-sort', id)?.focus();
        });
        this.catalogHost.addEventListener('dragend', () => { this.dragging = ''; this.clearDropTarget(); });
        host.querySelector('[data-model-custom]')?.addEventListener('submit', event => {
            event.preventDefault(); event.stopPropagation();
            const input = event.target.elements.modelId, id = input.value.trim();
            if (!id || this.disabled) { input.focus(); return; }
            if (!this.catalog.some(model => model.id === id)) this.catalog.push({ id, name: id });
            if (!this.selected.includes(id)) this.change([...this.selected, id]);
            else this.feedback('这个模型已经选中');
            input.value = '';
            this.setAdding(false);
            this.findControl('data-model-options', id)?.focus();
        });
    }
    update({ key, catalog, selected, disabled = false, canRestore = false, optionsById = {}, emptyMessage = '还没有添加模型' }) {
        const changedProvider = this.key !== key;
        if (changedProvider) {
            this.key = key;
            this.closeOptions();
            this.setAdding(false);
        }
        this.optionsById = optionsById;
        if (this.defaults && this.defaults.hidden === canRestore) this.defaults.hidden = !canRestore;
        const byId = new Map(catalog.map(model => [model.id, model]));
        const previous = this.catalog.map(model => model.id);
        const order = changedProvider ? [...selected, ...byId.keys()] : [...previous, ...byId.keys()];
        this.catalog = [...new Set(order)].map(id => byId.get(id)).filter(Boolean);
        this.selected = [...new Set(selected)];
        this.disabled = disabled;
        this.emptyMessage = emptyMessage;
        this.render();
    }
    change(ids) {
        if (this.disabled) return;
        this.selected = [...new Set(ids)];
        this.onChange(this.selected, this.catalog);
        this.render();
        this.feedback(`已选择 ${this.selected.length} 个模型`);
    }
    openOptions(id) {
        if (!this.validateOptions()) return;
        this.optionId = id;
        const options = ownModelOptions(this.optionsById, id);
        const input = options.input?.includes('image') ? 'image' : options.input?.includes('text') ? 'text' : '';
        const fields = this.onOptionsChange ? `<div class="model-library__options-fields">
                <label class="agent-field"><span>显示名称</span><input data-model-name maxlength="200" value="${this.escape(options.name)}" placeholder="${this.escape(id)}"></label>
                <label class="agent-field"><span>输入类型</span><select data-model-input><option value="">模型默认</option><option value="text">文字</option><option value="image">文字和图片</option></select></label>
                <label class="agent-field"><span>上下文窗口</span><input type="number" min="1" max="100000000" data-model-context value="${this.escape(options.contextWindow)}" placeholder="模型默认"></label>
                <label class="agent-field"><span>最大输出 token 数</span><input type="number" min="1" max="100000000" data-model-output value="${this.escape(options.maxTokens)}" placeholder="模型默认"></label>
            </div>` : this.modelFacts(options);
        this.optionsPanel.innerHTML = `<div class="model-library__options-heading"><h4>${this.escape(id)}</h4>
            <button type="button" class="us-link" data-model-options-close>完成</button></div>
            ${fields}<div class="model-library__order" aria-label="聊天列表顺序"><button type="button" data-model-move="-1" class="us-secondary">上移</button><button type="button" data-model-move="1" class="us-secondary">下移</button></div>`;
        if (this.onOptionsChange) this.optionsPanel.querySelector('[data-model-input]').value = input;
        this.optionsPanel.hidden = false;
        this.updateOrderButtons();
        this.renderCatalog();
        this.optionsPanel.querySelector(this.onOptionsChange ? '[data-model-name]' : '[data-model-options-close]').focus();
    }

    modelFacts(options) {
        const facts = [
            ['输入类型', options.input?.includes('image') ? '支持图片' : options.input?.includes('text') ? '文字' : ''],
            ['上下文窗口', options.contextWindow?.toLocaleString('zh-CN')],
            ['最大输出 token 数', options.maxTokens?.toLocaleString('zh-CN')]
        ].filter(([, value]) => value);
        return facts.length ? `<dl class="model-library__facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${this.escape(value)}</dd></div>`).join('')}</dl>` : '';
    }

    closeOptions(focus = false) {
        if (!this.optionsPanel || this.optionsPanel.hidden) return;
        const id = this.optionId;
        this.optionId = null;
        this.optionsPanel.hidden = true;
        this.optionsPanel.replaceChildren();
        this.renderCatalog();
        if (focus) [...this.catalogHost.querySelectorAll('[data-model-options]')]
            .find(button => button.dataset.modelOptions === id)?.focus();
    }

    validateOptions() {
        const invalid = this.optionsPanel?.querySelector('input:invalid');
        if (!invalid) return true;
        invalid.reportValidity();
        return false;
    }

    updateOptions() {
        if ([...this.optionsPanel.querySelectorAll('input')].some(field => !field.validity.valid)) return;
        const field = attr => this.optionsPanel.querySelector(attr).value.trim();
        const name = field('[data-model-name]');
        const input = field('[data-model-input]');
        const context = field('[data-model-context]');
        const output = field('[data-model-output]');
        const options = { ...ownModelOptions(this.optionsById, this.optionId) };
        delete options.name;
        delete options.input;
        delete options.contextWindow;
        delete options.maxTokens;
        if (name) options.name = name;
        if (input) options.input = input === 'image' ? ['text', 'image'] : ['text'];
        if (context) options.contextWindow = Number(context);
        if (output) options.maxTokens = Number(output);
        this.onOptionsChange(this.optionId, options);
    }

    setAdding(open, focus = false) {
        if (open && !this.validateOptions()) return false;
        if (open) this.closeOptions();
        if (this.picker.hidden === open) this.picker.hidden = !open;
        if (this.catalogHost.hidden !== open) this.catalogHost.hidden = open;
        const label = open ? '返回模型列表' : '添加模型';
        if (this.addToggle.textContent !== label) this.addToggle.textContent = label;
        if (this.addToggle.getAttribute('aria-expanded') !== String(open)) this.addToggle.setAttribute('aria-expanded', String(open));
        if (!open) {
            this.query = '';
            this.search.value = '';
            const manual = this.picker.querySelector('details');
            if (manual?.open) manual.open = false;
        } else this.renderCandidates();
        if (focus) (open ? this.search : this.addToggle).focus();
        return true;
    }

    removeModel(id) {
        const index = this.selected.indexOf(id);
        if (index < 0) return;
        if (this.optionId === id) this.closeOptions();
        this.change(this.selected.filter(modelId => modelId !== id));
        (this.findControl('data-model-remove', this.selected[Math.min(index, this.selected.length - 1)]) || this.addToggle).focus();
        this.feedback(`已移除 ${id}`);
    }

    clearDropTarget() {
        this.dropTarget?.classList.remove('is-drop-target');
        this.dropTarget = null;
    }

    findControl(attribute, id) {
        return [...this.catalogHost.querySelectorAll(`[${attribute}]`)].find(node => node.getAttribute(attribute) === id);
    }

    shiftModel(id, delta, control = 'data-model-sort') {
        if (!this.moveModel(id, this.selected.indexOf(id) + delta)) return;
        if (control === 'data-model-sort') this.findControl(control, id)?.focus();
        else if (document.activeElement.disabled || document.activeElement === document.body) {
            this.optionsPanel.querySelector('[data-model-move]:not(:disabled)')?.focus();
        }
    }

    moveModel(id, to) {
        const from = this.selected.indexOf(id);
        if (this.disabled || from < 0 || to === from || to < 0 || to >= this.selected.length) return false;
        const selected = [...this.selected];
        selected.splice(to, 0, selected.splice(from, 1)[0]);
        this.change(selected);
        this.feedback(`${id} 已移到第 ${to + 1} 位`);
        return true;
    }

    updateOrderButtons() {
        if (!this.optionsPanel || this.optionsPanel.hidden) return;
        const index = this.selected.indexOf(this.optionId);
        const order = this.optionsPanel.querySelector('.model-library__order');
        const hidden = index === -1 || this.selected.length < 2;
        if (order.hidden !== hidden) order.hidden = hidden;
        const [up, down] = order.querySelectorAll('button');
        const atTop = this.disabled || index <= 0;
        const atBottom = this.disabled || index >= this.selected.length - 1;
        if (up.disabled !== atTop) up.disabled = atTop;
        if (down.disabled !== atBottom) down.disabled = atBottom;
    }

    setDisabled(disabled) {
        if (this.disabled === disabled) return;
        this.disabled = disabled;
        this.render();
    }
    feedback(message) { this.host.querySelector('[data-model-feedback]').textContent = message; }
    async fetch() {
        if (this.fetching || this.disabled) return;
        const button = this.host.querySelector('[data-model-fetch]');
        this.fetching = true; button.disabled = true; button.textContent = '获取中…';
        try { await this.onFetch(); }
        finally { this.fetching = false; button.disabled = this.disabled; button.textContent = '从服务商获取'; }
    }
    render() {
        const count = this.host.querySelector('[data-model-count]');
        const label = `${this.selected.length} 个`;
        if (count.textContent !== label) count.textContent = label;
        if (this.addToggle.disabled !== this.disabled) this.addToggle.disabled = this.disabled;
        this.host.querySelectorAll('[data-model-custom] input, [data-model-custom] button, .model-library__options input, .model-library__options select').forEach(node => { node.disabled = this.disabled; });
        if (this.defaults) this.defaults.disabled = this.disabled;
        this.updateOrderButtons();
        const fetch = this.host.querySelector('[data-model-fetch]');
        if (fetch) fetch.disabled = this.disabled || this.fetching;
        this.renderCatalog();
    }
    renderCatalog() {
        const e = this.escape;
        const byId = new Map(this.catalog.map(model => [model.id, model]));
        const disabled = this.disabled ? 'disabled' : '';
        const canSort = !this.disabled && this.selected.length > 1;
        const html = this.selected.map(id => {
            const model = byId.get(id) || { id, name: id, unavailable: true };
            const label = model.name || id;
            return `<div class="model-library__row" data-model-id="${e(id)}">
                <button type="button" class="model-library__icon model-library__grip" data-model-sort="${e(id)}" draggable="${canSort}" aria-label="调整 ${e(label)} 的顺序，可用上下方向键" title="拖动排序，或按上下方向键" ${canSort ? '' : 'disabled'}>${grip}</button>
                ${this.modelName(model)}
                ${this.hasOptions && !model.unavailable ? `<button type="button" class="us-secondary" data-model-options="${e(id)}" aria-label="${e(label)} 的模型选项" aria-expanded="${this.optionId === id}" ${disabled}>选项</button>` : ''}
                <button type="button" class="model-library__icon model-library__remove" data-model-remove="${e(id)}" aria-label="移除 ${e(label)}" title="移出聊天模型列表" ${disabled}>${remove}</button>
            </div>`;
        }).join('') || `<div class="model-library__empty">${e(this.emptyMessage)}</div>`;
        if (this.catalogHost._content !== html) {
            const focused = this.catalogHost.contains(document.activeElement) ? document.activeElement : null;
            const attr = ['data-model-sort', 'data-model-options', 'data-model-remove'].find(name => focused?.hasAttribute(name));
            const focusId = attr && focused.getAttribute(attr);
            const scroll = this.catalogHost.scrollTop;
            this.clearDropTarget();
            this.catalogHost._content = html;
            this.catalogHost.innerHTML = html;
            this.catalogHost.scrollTop = scroll;
            if (focusId) this.findControl(attr, focusId)?.focus({ preventScroll: true });
        }
        if (!this.picker.hidden) this.renderCandidates();
    }

    renderCandidates() {
        const query = this.query.trim().toLowerCase();
        const selected = new Set(this.selected);
        const unlisted = this.catalog.filter(model => !selected.has(model.id) && !model.unavailable);
        const matches = unlisted.filter(model => `${model.name || ''} ${model.id}`.toLowerCase().includes(query));
        const html = matches.map(model => `<div class="model-library__candidate">${this.modelName(model)}<button type="button" class="us-secondary" data-model-add="${this.escape(model.id)}" aria-label="添加 ${this.escape(model.name || model.id)}" ${this.disabled ? 'disabled' : ''}>添加</button></div>`).join('')
            || `<div class="model-library__empty">${query ? '没有匹配的模型' : '没有更多可添加的模型'}</div>`;
        if (this.candidates._content !== html) {
            this.candidates._content = html;
            this.candidates.innerHTML = html;
        }
    }

    modelName(model) {
        const e = this.escape;
        return `<span class="model-library__name"><span>${e(model.name || model.id)}</span>${model.name && model.name !== model.id ? `<small>${e(model.id)}</small>` : ''}${model.unavailable ? '<small>暂不可用</small>' : ''}</span>`;
    }
}
