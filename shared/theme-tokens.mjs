// Shared theme tokens & CSS generators combining preserved Dashboard inline-bar palettes
// with PowerTools panel surface/rail/sheet/accent tokens and 6 panel presets.
import {
  BAR_COLOR_KEYS,
  PANEL_THEMES,
  SEG_COLOR_KEYS,
  THEME_MODES,
} from './constants.mjs';

export const BAR_PALETTES = Object.freeze({
  dark: Object.freeze({
    scheme: 'dark',
    page: '#121315',
    background: '#1c1d1f',
    card: '#2a2c2f',
    'card-end': '#303235',
    foreground: '#e1e3e7',
    chip: '#aaaeb6',
    muted: '#adb2ba',
    subtle: '#a3aab5',
    label: '#b8bdc5',
    hover: '#292b2e',
    'hover-text': '#d9dce2',
    accent: '#85a8ff',
    'context-accent': '#7688b2',
    'quota-accent': '#7ea5ff',
    'claude-accent': '#e07a5f',
    emphasis: '#dbe5ff',
    border: '#41454d',
    separator: '#ffffff15',
    track: '#ffffff15',
    control: '#383b3f',
    'control-text': '#c2c7d1',
    menu: '#303338',
    selected: '#444950',
    ring: '#9fadc7',
    'ring-track': '#565c67',
    dot: '#777c84',
    success: '#8bb19b',
    warning: '#f59e0b',
    danger: '#e99b9b',
    shadow: '#0005',
    'seg-chat': '#2ee6a6',
    'seg-tool': '#f28c38',
    'seg-system': '#94a3b8',
    'seg-rules': '#f05a67',
    'seg-skills': '#38d97c',
    'seg-subagents': '#cf79f2',
    'seg-plugins': '#f5b82e',
    'seg-mcp': '#ec5a96',
    'seg-thinking': '#a78bfa',
    'seg-reply': '#60a5fa',
    'seg-assistant': '#7494b8',
    'seg-other': '#64748b',
  }),
  light: Object.freeze({
    scheme: 'light',
    page: '#f5f6f8',
    background: '#ffffff',
    card: '#ffffff',
    'card-end': '#f5f7fa',
    foreground: '#202631',
    chip: '#485261',
    muted: '#596575',
    subtle: '#626d7c',
    label: '#515c6b',
    hover: '#e9edf3',
    'hover-text': '#172333',
    accent: '#315fc4',
    'context-accent': '#4e6799',
    'quota-accent': '#4678e6',
    'claude-accent': '#c65d3b',
    emphasis: '#284e9b',
    border: '#ccd3df',
    separator: '#18253b20',
    track: '#dce2ec',
    control: '#e8edf4',
    'control-text': '#354255',
    menu: '#ffffff',
    selected: '#e4ebf6',
    ring: '#4667a0',
    'ring-track': '#c5cedd',
    dot: '#707b8a',
    success: '#347451',
    warning: '#d97706',
    danger: '#b13c3c',
    shadow: '#14234026',
    'seg-chat': '#0f9f74',
    'seg-tool': '#d97706',
    'seg-system': '#64748b',
    'seg-rules': '#dc3545',
    'seg-skills': '#16a34a',
    'seg-subagents': '#a855f7',
    'seg-plugins': '#ca8a04',
    'seg-mcp': '#db2777',
    'seg-thinking': '#7c3aed',
    'seg-reply': '#2563eb',
    'seg-assistant': '#476f95',
    'seg-other': '#475569',
  }),
});

export const PANEL_PALETTES = Object.freeze({
  dark: Object.freeze({
    canvas: '#101012',
    tint: '#1a1a1e',
    rail: '#2b2b30',
    sheet: '#1a1a1e',
    'sheet-elevated': '#232329',
    rule: '#303034',
    fg: '#eceef2',
    sub: '#adaeb8',
    accent: '#4081ee',
    focus: '#85a8ff',
    health: '#8bc790',
    green: '#75b47b',
    warn: '#eebc62',
    red: '#f68279',
    cell: '#303137',
    'nav-active': '#34343a',
    'on-accent': '#ffffff',
  }),
  light: Object.freeze({
    canvas: '#ffffff',
    tint: '#f6f7f9',
    rail: '#eceef2',
    sheet: '#f6f7f9',
    'sheet-elevated': '#ffffff',
    rule: '#dfe3ea',
    fg: '#1a1d24',
    sub: '#5f6775',
    accent: '#2e70df',
    focus: '#2e70df',
    health: '#2e7d52',
    green: '#38845c',
    warn: '#a66310',
    red: '#b33834',
    cell: '#e3e6ea',
    'nav-active': '#ffffff',
    'on-accent': '#ffffff',
  }),
});

export const PANEL_THEME_PRESETS = Object.freeze({
  host: Object.freeze({ id: 'host', mode: 'auto', followHost: true }),
  'tokyo-night': Object.freeze({
    id: 'tokyo-night',
    mode: 'dark',
    canvas: '#161822',
    tint: '#1e2230',
    rail: '#262b3d',
    sheet: '#212536',
    rule: '#333952',
    fg: '#d5ddf8',
    sub: '#9aa5ce',
    accent: '#7aa2f7',
  }),
  catppuccin: Object.freeze({
    id: 'catppuccin',
    mode: 'dark',
    canvas: '#1b1b2b',
    tint: '#232336',
    rail: '#2e2e46',
    sheet: '#26263a',
    rule: '#3b3b56',
    fg: '#dce2f9',
    sub: '#a6adc8',
    accent: '#cba6f7',
  }),
  nord: Object.freeze({
    id: 'nord',
    mode: 'dark',
    canvas: '#222731',
    tint: '#282e3a',
    rail: '#323a49',
    sheet: '#2c3340',
    rule: '#3e4859',
    fg: '#eceff4',
    sub: '#b6c0d1',
    accent: '#88c0d0',
  }),
  'warm-paper': Object.freeze({
    id: 'warm-paper',
    mode: 'light',
    canvas: '#f5f0e6',
    tint: '#efe8da',
    rail: '#e6ddcc',
    sheet: '#fffcf6',
    rule: '#ddd3c0',
    fg: '#29231c',
    sub: '#695c4c',
    accent: '#b45309',
  }),
  matcha: Object.freeze({
    id: 'matcha',
    mode: 'light',
    canvas: '#edf4ee',
    tint: '#e3eee5',
    rail: '#d7e6da',
    sheet: '#f9fcf9',
    rule: '#c8dbc9',
    fg: '#1c2d23',
    sub: '#4d6657',
    accent: '#2b7a4b',
  }),
});

export function normalizeHexColor(value) {
  if (typeof value !== 'string') return null;
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const hex = match[1].length === 3
    ? Array.from(match[1], (ch) => ch + ch).join('')
    : match[1];
  return `#${hex.toLowerCase()}`;
}

export function hexToRgb(hex) {
  const clean = normalizeHexColor(hex);
  if (!clean) return null;
  return [
    parseInt(clean.slice(1, 3), 16),
    parseInt(clean.slice(3, 5), 16),
    parseInt(clean.slice(5, 7), 16),
  ];
}

export function rgbToHex([r, g, b]) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function relativeLuminance(rgb) {
  return rgb
    .map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    })
    .reduce((sum, val, idx) => sum + val * [0.2126, 0.7152, 0.0722][idx], 0);
}

export function contrastRatio(rgbA, rgbB) {
  const lumA = relativeLuminance(rgbA);
  const lumB = relativeLuminance(rgbB);
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

export function mixRgb(rgbA, rgbB, amount) {
  return rgbA.map((val, i) => Math.round(val + (rgbB[i] - val) * amount));
}

export function ensureReadableColor(rgb, surfaces, minRatio = 4.5) {
  const readable = (candidate) => surfaces.every((s) => contrastRatio(candidate, s) >= minRatio);
  if (readable(rgb)) return rgb;
  const ends = [[255, 255, 255], [0, 0, 0]];
  const score = (candidate) => Math.min(...surfaces.map((s) => contrastRatio(candidate, s)));
  const targetEnd = score(ends[0]) >= score(ends[1]) ? ends[0] : ends[1];
  for (let step = 1; step <= 100; step += 1) {
    const mixed = mixRgb(rgb, targetEnd, step / 100);
    if (readable(mixed)) return mixed;
  }
  return targetEnd;
}

export function normalizeBarColors(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const key of BAR_COLOR_KEYS) {
    const clean = normalizeHexColor(value[key]);
    if (clean) out[key] = clean;
  }
  return out;
}

export function normalizeThemeMode(value) {
  return typeof value === 'string' && THEME_MODES.includes(value) ? value : 'auto';
}

export function normalizePanelTheme(value) {
  return typeof value === 'string' && PANEL_THEMES.includes(value) ? value : 'host';
}

const GENERIC_FONTS = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'cursive',
  'fantasy',
  'emoji',
  'math',
  'fangsong',
  '-apple-system',
  'blinkmacsystemfont',
]);

const UNSAFE_FONT_RE = /[;{}<>\\/\n\r\0]|url\s*\(|var\s*\(|expression\s*\(|javascript:|@import/i;
const FONT_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer', 'default', 'none', 'normal']);

export function sanitizeFontFamily(value) {
  if (typeof value !== 'string') return null;
  const raw = value.replace(/[\r\n\t]+/g, ' ').trim();
  if (!raw || raw.length > 240 || UNSAFE_FONT_RE.test(raw)) return null;
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length || parts.length > 12) return null;
  const cleaned = [];
  for (const part of parts) {
    const quoted = /^(['"]).*\1$/.test(part);
    const name = (quoted ? part.slice(1, -1) : part).trim();
    if (!name || name.length > 80 || FONT_KEYWORDS.has(name.toLowerCase())) return null;
    if (quoted && !/^[\p{L}\p{N} _.+()-]+$/u.test(name)) return null;
    if (!quoted && !/^[\p{L}\p{N} _.-]+$/u.test(name)) return null;
    const lower = name.toLowerCase();
    if (GENERIC_FONTS.has(lower)) {
      cleaned.push(lower === 'blinkmacsystemfont' ? 'BlinkMacSystemFont' : lower);
      continue;
    }
    if (name.startsWith('-')) return null;
    cleaned.push(quoted || /[^A-Za-z0-9_-]/.test(name) ? `'${name}'` : name);
  }
  return cleaned.join(', ');
}

function declarations(map, prefix) {
  return Object.entries(map)
    .map(([key, value]) => `${prefix}${key}:${value}`)
    .join(';');
}

export function generateBarCss(selector = ':root') {
  return [
    `${selector}{${declarations(BAR_PALETTES.dark, '--apd-')}}`,
    `${selector}[data-apd-theme="light"]{${declarations(BAR_PALETTES.light, '--apd-')}}`,
    `@media(prefers-color-scheme:light){${selector}:not([data-apd-theme]){${declarations(BAR_PALETTES.light, '--apd-')}}}`,
  ].join('');
}

export function generateBarShadowCss() {
  return `:host{${declarations(BAR_PALETTES.dark, '--apd-')}}:host([data-apd-theme="light"]){${declarations(BAR_PALETTES.light, '--apd-')}}`;
}

export function generatePanelCss(selector = ':root') {
  return [
    `${selector}{${declarations(PANEL_PALETTES.dark, '--pt-')}}`,
    `${selector}[data-apd-theme="light"]{${declarations(PANEL_PALETTES.light, '--pt-')}}`,
    `@media(prefers-color-scheme:light){${selector}:not([data-apd-theme]){${declarations(PANEL_PALETTES.light, '--pt-')}}}`,
  ].join('');
}

export function generatePresetCss(presetId, selector = ':root') {
  const preset = PANEL_THEME_PRESETS[presetId];
  if (!preset || preset.followHost) return '';
  const base = PANEL_PALETTES[preset.mode];
  const merged = {
    ...base,
    canvas: preset.canvas,
    tint: preset.tint,
    rail: preset.rail,
    sheet: preset.sheet,
    rule: preset.rule,
    fg: preset.fg,
    sub: preset.sub,
    accent: preset.accent,
    focus: preset.accent,
  };
  return `${selector}[data-apd-preset="${preset.id}"]{${declarations(merged, '--pt-')}}`;
}

export { BAR_COLOR_KEYS, SEG_COLOR_KEYS, THEME_MODES, PANEL_THEMES };
