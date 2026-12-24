import {
    AGENT_THEMES,
    AGENT_STYLE_OPTIONS,
    AGENT_COMPONENT_PRESETS,
    applyAgentTheme,
    getThemeById,
    isDefaultAgentThemeConfig,
    loadAgentThemeConfig,
    resetAgentThemeConfig,
    saveAgentThemeConfig,
    subscribeAgentTheme
} from '../../agent/theme.js';

const STYLE_ROWS = [
    { key: 'messageStyle', label: '消息样式' },
    { key: 'composerStyle', label: '输入框' },
    { key: 'density', label: '密度' }
];

const checkIcon = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-6.5"/></svg>';
const sendIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';

function renderThemeCard(theme) {
    const presetLabel = AGENT_COMPONENT_PRESETS[theme.componentPreset]?.label || '';
    return `
        <button type="button" class="us-theme-card" role="radio" aria-checked="false" data-theme-id="${theme.id}" tabindex="-1">
            <span class="us-theme-thumb" data-agent-theme="${theme.id}" aria-hidden="true">
                <span class="us-theme-thumb__sidebar">
                    <span class="us-theme-thumb__dot"></span>
                    <span class="us-theme-thumb__nav is-active"></span>
                    <span class="us-theme-thumb__nav"></span>
                    <span class="us-theme-thumb__nav is-short"></span>
                </span>
                <span class="us-theme-thumb__main">
                    <span class="us-theme-thumb__head">
                        <span class="us-theme-thumb__pill"></span>
                        <span class="us-theme-thumb__ctx"></span>
                    </span>
                    <span class="us-theme-thumb__user"></span>
                    <span class="us-theme-thumb__reply"></span>
                    <span class="us-theme-thumb__reply is-short"></span>
                    <span class="us-theme-thumb__composer">
                        <span class="us-theme-thumb__input"></span>
                        <span class="us-theme-thumb__send"></span>
                    </span>
                </span>
            </span>
            <span class="us-theme-card__footer">
                <span class="us-theme-card__name">${theme.name}</span>
                <span class="us-theme-card__meta">${presetLabel}</span>
                <span class="us-theme-card__check" aria-hidden="true">${checkIcon}</span>
            </span>
        </button>`;
}

export class AgentThemeSettings {
    constructor(settings) {
        this.settings = settings;
        this.panel = settings.q('#us-agentTheme');
        this.config = loadAgentThemeConfig();
        this.renderShell();
        this.bindEvents();
        this.syncUI();
        this.unsubscribe = subscribeAgentTheme(next => {
            this.config = next;
            this.syncUI();
        });
    }

    renderShell() {
        const lightThemes = AGENT_THEMES.filter(theme => theme.appearance === 'light');
        const darkThemes = AGENT_THEMES.filter(theme => theme.appearance === 'dark');

        this.panel.innerHTML = `
            <div class="us-agent-theme">
                <div class="us-theme-preview-wrap">
                    <div class="us-theme-preview" id="usThemePreview" aria-label="主题实时预览">
                        <header class="us-theme-preview__header">
                            <span class="us-theme-preview__brand">Prota</span>
                            <span class="us-theme-preview__pill">Ready</span>
                            <span class="us-theme-preview__ctx">首页 / v2</span>
                            <span class="us-theme-preview__chip" id="usThemePreviewLabel"></span>
                        </header>
                        <div class="us-theme-preview__body">
                            <div class="us-theme-preview__row us-theme-preview__row--user">
                                <span class="us-theme-preview__role">You</span>
                                <div class="us-theme-preview__user-box">优化登录页布局，增加深浅色预览</div>
                            </div>
                            <div class="us-theme-preview__row us-theme-preview__row--assistant">
                                <span class="us-theme-preview__role">Assistant</span>
                                <div class="us-theme-preview__process">
                                    <span class="us-theme-preview__dot"></span>
                                    <span class="us-theme-preview__badge">2 步</span>
                                    <span>已完成分析</span>
                                </div>
                                <div class="us-theme-preview__text">
                                    已将颜色抽象为 <code>--at-*</code> 变量，并同步生成 8 套主题。
                                </div>
                            </div>
                        </div>
                        <div class="us-theme-preview__composer-wrap">
                            <div class="us-theme-preview__composer">
                                <span class="us-theme-preview__placeholder">和 Prota 对话，输入 / 唤起命令。</span>
                                <div class="us-theme-preview__toolbar">
                                    <span class="us-theme-preview__tool-chip">模型</span>
                                    <span class="us-theme-preview__tool-chip">权限</span>
                                    <span class="us-theme-preview__send" aria-hidden="true">${sendIcon}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <section class="us-theme-group" aria-labelledby="usThemeLightTitle">
                    <div class="us-theme-group__header">
                        <h4 id="usThemeLightTitle">浅色</h4>
                    </div>
                    <div class="us-theme-grid" role="radiogroup" aria-labelledby="usThemeLightTitle" data-appearance="light">
                        ${lightThemes.map(renderThemeCard).join('')}
                    </div>
                </section>

                <section class="us-theme-group" aria-labelledby="usThemeDarkTitle">
                    <div class="us-theme-group__header">
                        <h4 id="usThemeDarkTitle">深色</h4>
                    </div>
                    <div class="us-theme-grid" role="radiogroup" aria-labelledby="usThemeDarkTitle" data-appearance="dark">
                        ${darkThemes.map(renderThemeCard).join('')}
                    </div>
                </section>

                <section class="us-theme-group us-theme-components" aria-labelledby="usThemeComponentsTitle">
                    <div class="us-theme-group__header">
                        <h4 id="usThemeComponentsTitle">组件样式</h4>
                        <button type="button" class="pui-button pui-button--ghost pui-button--compact" id="usThemeResetBtn">恢复默认</button>
                    </div>
                    <div class="us-theme-controls">
                        ${STYLE_ROWS.map(({ key, label }) => `
                            <div class="us-theme-control-row">
                                <span class="us-theme-control-row__label" id="usStyleLabel-${key}">${label}</span>
                                <div class="us-theme-segmented" role="group" aria-labelledby="usStyleLabel-${key}">
                                    ${(AGENT_STYLE_OPTIONS[key] || []).map(option => `
                                        <button type="button" data-style-key="${key}" data-style-value="${option.value}" aria-pressed="false">${option.label}</button>
                                    `).join('')}
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </section>
            </div>`;

        this.preview = this.panel.querySelector('#usThemePreview');
        this.previewLabel = this.panel.querySelector('#usThemePreviewLabel');
        this.resetBtn = this.panel.querySelector('#usThemeResetBtn');
        this.cards = [...this.panel.querySelectorAll('.us-theme-card')];
        this.styleButtons = [...this.panel.querySelectorAll('[data-style-key]')];
    }

    bindEvents() {
        this.panel.addEventListener('click', event => {
            const card = event.target.closest('.us-theme-card');
            if (card) {
                const themeId = card.dataset.themeId;
                this.config = saveAgentThemeConfig({ themeId });
                this.announce(`已切换到「${getThemeById(themeId).name}」`);
                return;
            }
            const styleBtn = event.target.closest('[data-style-key]');
            if (styleBtn) {
                const key = styleBtn.dataset.styleKey;
                const value = styleBtn.dataset.styleValue;
                this.config = saveAgentThemeConfig({ [key]: value });
                this.announce('已更新组件样式');
                return;
            }
            if (event.target.closest('#usThemeResetBtn')) {
                this.config = resetAgentThemeConfig();
                this.announce('已恢复默认主题');
            }
        });

        this.panel.addEventListener('keydown', event => {
            const card = event.target.closest('.us-theme-card');
            if (!card) return;
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const index = this.cards.indexOf(card);
            let nextIndex = index;
            if (event.key === 'Home') nextIndex = 0;
            else if (event.key === 'End') nextIndex = this.cards.length - 1;
            else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % this.cards.length;
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + this.cards.length) % this.cards.length;
            const target = this.cards[nextIndex];
            if (target) {
                this.config = saveAgentThemeConfig({ themeId: target.dataset.themeId });
                target.focus();
            }
        });
    }

    announce(message) {
        const status = this.settings.q('#usSaveFeedback');
        if (!status) return;
        status.textContent = message;
        status.classList.remove('us-error-feedback');
        status.setAttribute('role', 'status');
    }

    syncUI() {
        const theme = getThemeById(this.config.themeId);
        applyAgentTheme(this.config, this.preview);
        if (this.previewLabel) this.previewLabel.textContent = theme.name;

        for (const card of this.cards) {
            const selected = card.dataset.themeId === theme.id;
            card.classList.toggle('is-selected', selected);
            card.setAttribute('aria-checked', String(selected));
            card.tabIndex = selected ? 0 : -1;
        }

        for (const button of this.styleButtons) {
            const key = button.dataset.styleKey;
            const value = button.dataset.styleValue;
            const active = this.config[key] === value;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        }

        if (this.resetBtn) {
            this.resetBtn.disabled = isDefaultAgentThemeConfig(this.config);
        }
    }
}
