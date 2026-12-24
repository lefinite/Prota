import {
    DEFAULT_AGENT_THEME_ID,
    AGENT_THEMES,
    AGENT_COMPONENT_PRESETS,
    AGENT_STYLE_OPTIONS
} from './themes.generated.js';

export {
    DEFAULT_AGENT_THEME_ID,
    AGENT_THEMES,
    AGENT_COMPONENT_PRESETS,
    AGENT_STYLE_OPTIONS
};

export const AGENT_THEME_STORAGE_KEY = 'readify:agent:theme-config';

const STYLE_ATTR_MAP = [
    ['messageStyle', 'data-agent-msg-style'],
    ['composerStyle', 'data-agent-composer-style'],
    ['density', 'data-agent-density']
];

const listeners = new Set();
let storageListenerBound = false;

export function getDefaultAgentThemeConfig() {
    return {
        themeId: DEFAULT_AGENT_THEME_ID,
        messageStyle: 'theme',
        composerStyle: 'theme',
        density: 'theme'
    };
}

export function getThemeById(id) {
    return AGENT_THEMES.find(theme => theme.id === id)
        || AGENT_THEMES.find(theme => theme.id === DEFAULT_AGENT_THEME_ID)
        || AGENT_THEMES[0];
}

export function normalizeAgentThemeConfig(input) {
    const base = getDefaultAgentThemeConfig();
    if (!input || typeof input !== 'object') return base;
    if (typeof input.themeId === 'string' && AGENT_THEMES.some(theme => theme.id === input.themeId)) {
        base.themeId = input.themeId;
    }
    for (const [key] of STYLE_ATTR_MAP) {
        const val = input[key];
        const allowed = AGENT_STYLE_OPTIONS[key] || [];
        if (typeof val === 'string' && allowed.some(option => option.value === val)) {
            base[key] = val;
        }
    }
    return base;
}

export function isDefaultAgentThemeConfig(config) {
    const normalized = normalizeAgentThemeConfig(config);
    const defaults = getDefaultAgentThemeConfig();
    return normalized.themeId === defaults.themeId
        && STYLE_ATTR_MAP.every(([key]) => normalized[key] === defaults[key]);
}

export function loadAgentThemeConfig() {
    try {
        const raw = window.localStorage.getItem(AGENT_THEME_STORAGE_KEY);
        return normalizeAgentThemeConfig(raw ? JSON.parse(raw) : null);
    } catch {
        return getDefaultAgentThemeConfig();
    }
}

export function applyAgentTheme(config, target = document.documentElement) {
    if (!target) return getDefaultAgentThemeConfig();
    const normalized = normalizeAgentThemeConfig(config);
    const theme = getThemeById(normalized.themeId);
    target.setAttribute('data-agent-theme', theme.id);
    target.setAttribute('data-agent-appearance', theme.appearance);
    target.removeAttribute('data-agent-radius-style');
    for (const [key, attr] of STYLE_ATTR_MAP) {
        const value = normalized[key];
        if (value && value !== 'theme') target.setAttribute(attr, value);
        else target.removeAttribute(attr);
    }
    return normalized;
}

function notify(config) {
    for (const listener of listeners) {
        try {
            listener(config);
        } catch (error) {
            console.warn('Agent theme listener failed:', error);
        }
    }
}

function ensureStorageListener() {
    if (storageListenerBound || typeof window === 'undefined') return;
    storageListenerBound = true;
    window.addEventListener('storage', event => {
        if (event.key !== AGENT_THEME_STORAGE_KEY) return;
        const next = loadAgentThemeConfig();
        applyAgentTheme(next);
        notify(next);
    });
}

export function saveAgentThemeConfig(partial) {
    ensureStorageListener();
    const current = loadAgentThemeConfig();
    const next = normalizeAgentThemeConfig({ ...current, ...partial });
    try {
        window.localStorage.setItem(AGENT_THEME_STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
        console.warn('Failed to persist agent theme config:', error);
    }
    applyAgentTheme(next);
    notify(next);
    return next;
}

export function resetAgentThemeConfig() {
    return saveAgentThemeConfig(getDefaultAgentThemeConfig());
}

export function subscribeAgentTheme(listener) {
    ensureStorageListener();
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
}
