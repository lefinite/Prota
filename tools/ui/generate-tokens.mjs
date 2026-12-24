#!/usr/bin/env node
// Keep the product shell and the self-contained canvas runtime in sync.
// Usage: node tools/ui/generate-tokens.mjs [--check]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = relativePath => readFileSync(path.join(root, relativePath), 'utf8');
const tokens = JSON.parse(read('design-system/product.tokens.json'));
const agentThemesConfig = JSON.parse(read('design-system/agent-themes.json'));
const checking = process.argv.includes('--check');
const toKebab = value => value.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
const variable = (group, name) => `--pui-${group}-${toKebab(name)}`;

const colors = tokens.color;
const legacy = {
  '--bg-main': 'var(--pui-color-workspace)',
  '--bg-sidebar': 'var(--pui-color-surface)',
  '--bg-header': 'var(--pui-color-header)',
  '--text-primary': 'var(--pui-color-text)',
  '--text-secondary': 'var(--pui-color-muted)',
  '--border': 'var(--pui-color-border)',
  '--accent': 'var(--pui-color-brand)',
  '--accent-glow': 'var(--pui-color-brand-soft)'
};

const entries = Object.entries(tokens)
  .filter(([group]) => ['color', 'space', 'radius', 'size', 'font', 'motion'].includes(group))
  .flatMap(([group, values]) => Object.entries(values).map(([name, value]) =>
    `  ${variable(group, name)}: ${value};`
  ));

const output = [
  '/* Generated from design-system/product.tokens.json. Do not edit by hand. */',
  ':root {',
  ...entries,
  '',
  '  /* Compatibility aliases used by existing Portal CSS. */',
  ...Object.entries(legacy).map(([name, value]) => `  ${name}: ${value};`),
  '}',
  ''
].join('\n');

const synchronized = [];
function sync(relativePath, desired) {
  const file = path.join(root, relativePath);
  const before = existsSync(file) ? read(relativePath) : '';
  if (before !== desired) {
    if (checking) throw new Error(`Out-of-date product tokens: ${relativePath}. Run npm run ui:tokens.`);
    writeFileSync(file, desired);
    synchronized.push(relativePath);
  }
}

function syncBlock(relativePath, lines) {
  const begin = '/* prota-ui tokens:start */';
  const end = '/* prota-ui tokens:end */';
  const source = read(relativePath);
  const start = source.indexOf(begin);
  const finish = source.indexOf(end);
  if (start < 0 || finish < start || source.indexOf(begin, start + 1) !== -1) {
    throw new Error(`Missing or duplicated token anchors in ${relativePath}`);
  }
  const desired = source.slice(0, start + begin.length) + '\n' + lines.join('\n') + '\n  ' + source.slice(finish);
  sync(relativePath, desired);
}

sync('portal/ui/tokens.css', output);

// --- Agent Themes generation ---
const {
  defaultThemeId,
  styleOptions,
  componentPresets,
  themes
} = agentThemesConfig;

// Unified concentric border-radius scale (R_outer = R_inner + padding)
const UNIFIED_RADIUS_TOKENS = {
  '--at-radius-xs': '4px',
  '--at-radius-sm': '6px',
  '--at-radius-md': '8px',
  '--at-radius-lg': '12px',
  '--at-radius-pill': '999px',
  '--at-radius-composer-control': 'var(--at-radius-md)',
  '--at-composer-shell-pad': '8px',
  '--at-radius-composer': 'calc(var(--at-radius-composer-control) + var(--at-composer-shell-pad))',
  '--at-popover-pad': '6px',
  '--at-radius-popover': 'calc(var(--at-radius-sm) + var(--at-popover-pad))',
  '--at-radius-menu': 'calc(var(--at-radius-md) + var(--at-popover-pad))',
  '--at-radius-card': 'calc(var(--at-radius-sm) + 6px)',
  '--at-radius-send': 'var(--at-radius-composer-control)'
};

const DENSITY_TOKENS = {
  compact: {
    '--at-msg-gap': '14px',
    '--at-timeline-pad': '16px',
    '--at-body-size': '12.5px',
    '--at-body-lh': '1.55'
  },
  standard: {
    '--at-msg-gap': '16px',
    '--at-timeline-pad': '18px',
    '--at-body-size': '13px',
    '--at-body-lh': '1.6'
  },
  comfortable: {
    '--at-msg-gap': '20px',
    '--at-timeline-pad': '20px',
    '--at-body-size': '13.5px',
    '--at-body-lh': '1.65'
  }
};

const MESSAGE_STYLE_TOKENS = {
  flat: {
    '--at-user-align': 'stretch',
    '--at-user-max-w': '100%',
    '--at-user-bg': 'transparent',
    '--at-user-border': 'transparent',
    '--at-user-radius': 'var(--at-radius-sm)',
    '--at-user-pad': '4px 10px',
    '--at-user-shadow': 'none',
    '--at-role-display': 'inline-flex',
    '--at-process-bg': 'transparent',
    '--at-process-border': 'transparent',
    '--at-process-radius': '0px',
    '--at-process-pad': '0px'
  },
  bubble: {
    '--at-user-align': 'flex-end',
    '--at-user-max-w': '84%',
    '--at-user-bg': 'var(--at-bg-subtle)',
    '--at-user-border': 'transparent',
    '--at-user-radius': 'var(--at-radius-composer)',
    '--at-user-pad': '10px 14px',
    '--at-user-shadow': 'none',
    '--at-role-display': 'none',
    '--at-process-bg': 'var(--at-bg-subtle)',
    '--at-process-border': 'var(--at-border)',
    '--at-process-radius': 'var(--at-radius-card)',
    '--at-process-pad': '6px'
  },
  card: {
    '--at-user-align': 'stretch',
    '--at-user-max-w': '100%',
    '--at-user-bg': 'var(--at-bg-elevated)',
    '--at-user-border': 'var(--at-border)',
    '--at-user-radius': 'var(--at-radius-card)',
    '--at-user-pad': '10px 12px',
    '--at-user-shadow': 'var(--at-shadow-card)',
    '--at-role-display': 'inline-flex',
    '--at-process-bg': 'var(--at-bg-subtle)',
    '--at-process-border': 'var(--at-border)',
    '--at-process-radius': 'var(--at-radius-card)',
    '--at-process-pad': '6px'
  }
};

const COMPOSER_STYLE_TOKENS = {
  docked: {
    '--at-composer-bar-bg': 'color-mix(in srgb, var(--at-bg-sidebar) 88%, transparent)',
    '--at-composer-bar-border': 'var(--at-border)',
    '--at-composer-bar-pad': '14px 16px 16px',
    '--at-composer-shell-bg': 'var(--at-bg-elevated)',
    '--at-composer-shell-border': 'var(--at-border-strong)',
    '--at-composer-shell-shadow': 'none'
  },
  floating: {
    '--at-composer-bar-bg': 'transparent',
    '--at-composer-bar-border': 'transparent',
    '--at-composer-bar-pad': '8px 16px 16px',
    '--at-composer-shell-bg': 'var(--at-bg-elevated)',
    '--at-composer-shell-border': 'var(--at-border)',
    '--at-composer-shell-shadow': 'var(--at-shadow-composer)'
  },
  minimal: {
    '--at-composer-bar-bg': 'transparent',
    '--at-composer-bar-border': 'var(--at-border)',
    '--at-composer-bar-pad': '12px 16px 14px',
    '--at-composer-shell-bg': 'var(--at-bg-code)',
    '--at-composer-shell-border': 'var(--at-border)',
    '--at-composer-shell-shadow': 'none'
  }
};

const PALETTE_KEY_MAP = {
  bg: '--at-bg',
  bgSidebar: '--at-bg-sidebar',
  bgElevated: '--at-bg-elevated',
  bgSubtle: '--at-bg-subtle',
  bgCode: '--at-bg-code',
  text: '--at-text',
  textStrong: '--at-text-strong',
  textMuted: '--at-text-muted',
  border: '--at-border',
  borderStrong: '--at-border-strong',
  accent: '--at-accent',
  accentFg: '--at-accent-fg',
  accentSecondary: '--at-accent-secondary',
  success: '--at-success',
  warning: '--at-warning',
  danger: '--at-danger',
  info: '--at-info',
  wordmarkInk: '--at-wordmark-ink'
};

function buildThemeBlockLines(theme) {
  const isDark = theme.appearance === 'dark';
  const preset = componentPresets[theme.componentPreset];
  if (!preset) throw new Error(`Unknown componentPreset "${theme.componentPreset}" in theme "${theme.id}"`);
  const overrides = theme.components || {};
  const lines = [];

  lines.push(`  color-scheme: ${theme.appearance};`);
  for (const [key, cssVar] of Object.entries(PALETTE_KEY_MAP)) {
    const val = theme.palette[key];
    if (!val) throw new Error(`Missing palette.${key} in theme "${theme.id}"`);
    lines.push(`  ${cssVar}: ${val};`);
  }

  // Derived surface, tint, and semantic state tokens
  const tintPct = isDark ? '14%' : '10%';
  const tintHoverPct = isDark ? '22%' : '16%';
  const borderPct = isDark ? '30%' : '26%';
  const statusBgPct = isDark ? '16%' : '10%';
  const statusBorderPct = isDark ? '32%' : '24%';

  lines.push(`  --at-accent-soft: color-mix(in srgb, var(--at-accent) ${tintPct}, transparent);`);
  lines.push(`  --at-accent-soft-hover: color-mix(in srgb, var(--at-accent) ${tintHoverPct}, transparent);`);
  lines.push(`  --at-accent-border: color-mix(in srgb, var(--at-accent) ${borderPct}, transparent);`);
  lines.push(`  --at-secondary-soft: color-mix(in srgb, var(--at-accent-secondary) ${tintPct}, transparent);`);
  lines.push(`  --at-secondary-border: color-mix(in srgb, var(--at-accent-secondary) ${borderPct}, transparent);`);
  lines.push(`  --at-success-soft: color-mix(in srgb, var(--at-success) ${statusBgPct}, transparent);`);
  lines.push(`  --at-success-border: color-mix(in srgb, var(--at-success) ${statusBorderPct}, transparent);`);
  lines.push(`  --at-warning-soft: color-mix(in srgb, var(--at-warning) ${statusBgPct}, transparent);`);
  lines.push(`  --at-warning-border: color-mix(in srgb, var(--at-warning) ${statusBorderPct}, transparent);`);
  lines.push(`  --at-danger-soft: color-mix(in srgb, var(--at-danger) ${statusBgPct}, transparent);`);
  lines.push(`  --at-danger-border: color-mix(in srgb, var(--at-danger) ${statusBorderPct}, transparent);`);
  lines.push(`  --at-info-soft: color-mix(in srgb, var(--at-info) ${statusBgPct}, transparent);`);
  lines.push(`  --at-info-border: color-mix(in srgb, var(--at-info) ${statusBorderPct}, transparent);`);

  lines.push(`  --at-hover-bg: color-mix(in srgb, var(--at-text-strong) ${isDark ? '7%' : '4%'}, transparent);`);
  lines.push(`  --at-active-bg: color-mix(in srgb, var(--at-accent) ${isDark ? '14%' : '9%'}, transparent);`);
  lines.push(`  --at-header-bg: color-mix(in srgb, var(--at-bg-sidebar) ${isDark ? '82%' : '88%'}, transparent);`);
  lines.push(`  --at-focus-ring: color-mix(in srgb, var(--at-accent) ${isDark ? '28%' : '20%'}, transparent);`);
  lines.push(`  --at-scrollbar-thumb: color-mix(in srgb, var(--at-text-muted) ${isDark ? '34%' : '28%'}, transparent);`);
  lines.push(`  --at-scrollbar-thumb-hover: color-mix(in srgb, var(--at-text-muted) ${isDark ? '54%' : '48%'}, transparent);`);

  // Atmosphere background
  if (theme.atmosphere === 'radial') {
    const a1 = isDark ? '14%' : '6%';
    const a2 = isDark ? '8%' : '5%';
    lines.push(
      `  --at-surface-bg: radial-gradient(circle at top right, color-mix(in srgb, var(--at-accent) ${a1}, transparent), transparent 32%), radial-gradient(circle at left center, color-mix(in srgb, var(--at-accent-secondary) ${a2}, transparent), transparent 38%), var(--at-bg);`
    );
  } else {
    lines.push(`  --at-surface-bg: var(--at-bg);`);
  }

  // Elevation shadows
  if (isDark) {
    lines.push(`  --at-shadow-popover: 0 20px 56px rgba(0, 0, 0, 0.52), 0 0 0 1px rgba(255, 255, 255, 0.04);`);
    lines.push(`  --at-shadow-composer: 0 8px 28px rgba(0, 0, 0, 0.34);`);
    lines.push(`  --at-shadow-card: none;`);
    lines.push(`  --at-shadow-float: 0 10px 28px rgba(0, 0, 0, 0.42);`);
    lines.push(`  --at-code-header-bg: color-mix(in srgb, var(--at-bg-subtle) 70%, var(--at-bg-code));`);
    lines.push(`  --at-scrim-overlay: rgba(0, 0, 0, 0.56);`);
  } else {
    lines.push(`  --at-shadow-popover: 0 12px 32px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.05);`);
    lines.push(`  --at-shadow-composer: 0 4px 18px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);`);
    lines.push(`  --at-shadow-card: 0 1px 2px rgba(15, 23, 42, 0.04);`);
    lines.push(`  --at-shadow-float: 0 6px 20px rgba(15, 23, 42, 0.1);`);
    lines.push(`  --at-code-header-bg: var(--at-bg-subtle);`);
    lines.push(`  --at-scrim-overlay: rgba(15, 23, 42, 0.24);`);
  }

  // Syntax tokens
  lines.push(`  --at-syntax-property: var(--at-accent);`);
  lines.push(`  --at-syntax-string: var(--at-success);`);
  lines.push(`  --at-syntax-number: var(--at-warning);`);
  lines.push(`  --at-syntax-keyword: var(--at-info);`);
  lines.push(`  --at-syntax-comment: var(--at-text-muted);`);
  lines.push(`  --at-syntax-punctuation: var(--at-text-muted);`);

  // Default role / send tokens
  lines.push(`  --at-user-role-color: var(--at-accent);`);
  lines.push(`  --at-assistant-role-color: var(--at-accent-secondary);`);
  lines.push(`  --at-send-bg: ${overrides.sendBg || (isDark ? 'color-mix(in srgb, var(--at-accent) 26%, var(--at-bg-elevated))' : 'var(--at-accent)')};`);
  lines.push(`  --at-send-hover-bg: ${overrides.sendHoverBg || (isDark ? 'color-mix(in srgb, var(--at-accent) 40%, var(--at-bg-elevated))' : 'color-mix(in srgb, var(--at-accent) 88%, var(--at-text-strong))')};`);
  lines.push(`  --at-send-fg: ${overrides.sendFg || (isDark ? 'var(--at-accent)' : 'var(--at-accent-fg)')};`);

  // Unified concentric radius + preset component tokens
  for (const map of [
    UNIFIED_RADIUS_TOKENS,
    DENSITY_TOKENS[preset.density],
    MESSAGE_STYLE_TOKENS[preset.messageStyle],
    COMPOSER_STYLE_TOKENS[preset.composerStyle]
  ]) {
    for (const [k, v] of Object.entries(map)) {
      lines.push(`  ${k}: ${v};`);
    }
  }

  // Theme-specific component token overrides
  for (const [k, v] of Object.entries(overrides)) {
    if (['sendBg', 'sendHoverBg', 'sendFg'].includes(k)) continue;
    lines.push(`  --at-${toKebab(k)}: ${v};`);
  }

  return lines;
}

const defaultTheme = themes.find(t => t.id === defaultThemeId) || themes[0];
const agentThemeCssParts = [
  '/* Generated from design-system/agent-themes.json. Do not edit by hand. */',
  ':root {',
  ...buildThemeBlockLines(defaultTheme),
  '}'
];

for (const theme of themes) {
  agentThemeCssParts.push(
    '',
    `[data-agent-theme="${theme.id}"] {`,
    ...buildThemeBlockLines(theme),
    '}'
  );
}

// Explicit component override selectors (work on both :root and preview containers)
agentThemeCssParts.push('', '/* Component style overrides */');
for (const [style, map] of Object.entries(MESSAGE_STYLE_TOKENS)) {
  agentThemeCssParts.push(
    `[data-agent-theme][data-agent-msg-style="${style}"] {`,
    ...Object.entries(map).map(([k, v]) => `  ${k}: ${v};`),
    '}'
  );
}
for (const [style, map] of Object.entries(COMPOSER_STYLE_TOKENS)) {
  agentThemeCssParts.push(
    `[data-agent-theme][data-agent-composer-style="${style}"] {`,
    ...Object.entries(map).map(([k, v]) => `  ${k}: ${v};`),
    '}'
  );
}
for (const [style, map] of Object.entries(DENSITY_TOKENS)) {
  agentThemeCssParts.push(
    `[data-agent-theme][data-agent-density="${style}"] {`,
    ...Object.entries(map).map(([k, v]) => `  ${k}: ${v};`),
    '}'
  );
}
agentThemeCssParts.push('');

sync('portal/agent/themes.css', agentThemeCssParts.join('\n'));

const generatedThemesJs = [
  '// Generated from design-system/agent-themes.json. Do not edit by hand.',
  `export const DEFAULT_AGENT_THEME_ID = ${JSON.stringify(defaultThemeId)};`,
  `export const AGENT_STYLE_OPTIONS = ${JSON.stringify(styleOptions, null, 2)};`,
  `export const AGENT_COMPONENT_PRESETS = ${JSON.stringify(componentPresets, null, 2)};`,
  `export const AGENT_THEMES = ${JSON.stringify(themes.map(({ id, name, appearance, componentPreset, atmosphere }) => ({ id, name, appearance, componentPreset, atmosphere })), null, 2)};`,
  ''
].join('\n');

sync('portal/agent/themes.generated.js', generatedThemesJs);
syncBlock('src/templates/infinite-canvas/styles.css', [
  `  --accent: ${colors.brand};`,
  `  --accent-ink: ${colors.primary};`,
  `  --line: ${colors.border};`,
  `  --muted: ${colors.muted};`
]);
syncBlock('portal/modules/drawio/editor-prota.css', [
  `    --primary-color: ${colors.brand};`,
  `    --primary-hover-color: ${colors.primary};`,
  `    --border-color: ${colors.border};`,
  `    --text-color: ${colors.text};`
]);
console.log(checking ? 'Product UI tokens are synchronized.' : `Product UI tokens synchronized (${synchronized.length} files).`);
