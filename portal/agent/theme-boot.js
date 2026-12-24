/* Synchronous boot script to apply Agent theme attributes before first paint. */
(function () {
    var KEY = 'readify:agent:theme-config';
    var DEFAULT_THEME = 'terminal-dark';
    var APPEARANCE = {
        'prota-light': 'light',
        'heroui-light': 'light',
        'paper-warm': 'light',
        'mouve-light': 'light',
        'terminal-dark': 'dark',
        'heroui-dark': 'dark',
        'mouve-dark': 'dark',
        'midnight-indigo': 'dark'
    };
    var ATTRS = [
        ['messageStyle', 'data-agent-msg-style', ['flat', 'bubble', 'card']],
        ['composerStyle', 'data-agent-composer-style', ['docked', 'floating', 'minimal']],
        ['density', 'data-agent-density', ['compact', 'standard', 'comfortable']]
    ];
    try {
        var raw = window.localStorage.getItem(KEY);
        var parsed = raw ? JSON.parse(raw) : null;
        var themeId = parsed && typeof parsed.themeId === 'string' && APPEARANCE[parsed.themeId]
            ? parsed.themeId
            : DEFAULT_THEME;
        var root = document.documentElement;
        root.setAttribute('data-agent-theme', themeId);
        root.setAttribute('data-agent-appearance', APPEARANCE[themeId]);
        root.removeAttribute('data-agent-radius-style');
        for (var i = 0; i < ATTRS.length; i++) {
            var entry = ATTRS[i];
            var value = parsed ? parsed[entry[0]] : 'theme';
            if (typeof value === 'string' && entry[2].indexOf(value) !== -1) {
                root.setAttribute(entry[1], value);
            } else {
                root.removeAttribute(entry[1]);
            }
        }
    } catch (e) {
        var fallbackRoot = document.documentElement;
        fallbackRoot.setAttribute('data-agent-theme', DEFAULT_THEME);
        fallbackRoot.setAttribute('data-agent-appearance', 'dark');
    }
})();
