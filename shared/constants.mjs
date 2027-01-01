// Frozen shared constants for AGY PowerDashboard (Antigravity Desktop plugin).
import { readFileSync } from 'node:fs';

function readManifestVersion() {
  try {
    const raw = readFileSync(new URL('../plugin.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback if manifest is unreadable.
  }
  return '1.0.0';
}

export const PLUGIN_ID = 'agy-powerdashboard';
export const PLUGIN_DISPLAY_NAME = 'AGY PowerDashboard';
export const PLUGIN_VERSION = readManifestVersion();
export const LEGACY_PLUGIN_ID = 'antigravity-pulse';
export const LEGACY_DATA_DIR_NAME = 'AntigravityPulse';
export const DATA_DIR_NAME = 'AGYPowerDashboard';

export const PREFERENCES_SCHEMA_VERSION = 2;
export const LEGACY_PREFERENCES_SCHEMA_VERSION = 1;
export const PORTABLE_EXPORT_FORMAT = 'agy-powerdashboard.preferences.v1';

export const LOOPBACK_HOST = '127.0.0.1';
export const DEFAULT_DEBUG_PORT = 9222;

export const PANEL_TABS = Object.freeze([
  'overview',
  'session',
  'requests',
  'quota',
  'fingerprint',
  'settings',
]);

export const SETTINGS_GROUPS = Object.freeze([
  'general',
  'bar',
  'usage',
  'accounts',
  'system',
]);

export const SUPPORTED_LANGUAGES = Object.freeze(['zh-CN', 'en', 'zh-TW']);
export const DEFAULT_LANGUAGE = 'zh-CN';

export const THEME_MODES = Object.freeze(['auto', 'light', 'dark']);
export const PANEL_THEMES = Object.freeze([
  'host',
  'tokyo-night',
  'catppuccin',
  'nord',
  'warm-paper',
  'matcha',
]);

export const PANEL_WALLPAPER_TYPES = Object.freeze(['none', 'preset', 'custom']);
export const PANEL_WALLPAPER_PRESETS = Object.freeze([
  'aurora',
  'dawn',
  'nebula',
  'paper-grain',
]);

export const DEFAULT_PANEL_WALLPAPER = Object.freeze({
  type: 'none',
  scrim: 68,
  blur: 4,
  cardOpacity: 82,
  rev: 0,
});

export const AUTO_EXPAND_KINDS = Object.freeze([
  'hooks',
  'work',
  'tools',
  'commands',
  'thinking',
]);

export const DEFAULT_AUTO_EXPAND_KINDS = Object.freeze([
  'hooks',
  'work',
  'tools',
  'commands',
]);

export const BAR_CARDS = Object.freeze(['speed', 'context', 'cache', 'quota']);
export const STRIP_MODES = Object.freeze(['full', 'minimal']);
export const BAR_PLACEMENTS = Object.freeze(['inline', 'footer', 'topbar']);
export const BAR_VISUAL_STYLES = Object.freeze(['pill', 'classic']);
export const QUOTA_MOUNTS = Object.freeze(['bar', 'left']);
export const CONTEXT_CHIP_MODES = Object.freeze(['rounds', 'label', 'compact']);
export const CACHE_CHIP_MODES = Object.freeze(['both', 'tokens', 'hit']);
export const QUOTA_DISPLAY_MODES = Object.freeze(['both', 'auto', 'compact', 'weekly']);
export const SPEED_STYLES = Object.freeze(['minimal', 'bolt']);
export const CACHE_HIT_TONES = Object.freeze(['accent', 'semantic']);

export const BAR_COLOR_KEYS = Object.freeze([
  'speed',
  'token',
  'quota',
  'context',
  'cacheHit',
  'cacheHitHigh',
  'cacheHitMid',
  'cacheHitLow',
  'cacheHitCold',
]);

export const SEG_COLOR_KEYS = Object.freeze([
  'seg-chat',
  'seg-tool',
  'seg-system',
  'seg-rules',
  'seg-skills',
  'seg-subagents',
  'seg-plugins',
  'seg-mcp',
  'seg-thinking',
  'seg-reply',
  'seg-assistant',
  'seg-other',
]);

export const USAGE_TIME_RANGES = Object.freeze([
  'cycle',
  'today',
  '24h',
  'week',
  '7d',
  'month',
  '30d',
  '90d',
  'all',
  'custom',
]);
export const USAGE_SCOPES = Object.freeze(['local', 'account']);
export const TOKEN_UNITS = Object.freeze(['short', 'zh', 'exact']);

export const INLINE_LAYOUT_TIERS = Object.freeze([
  'full',
  'compact',
  'dense',
  'icons-only',
  'minimal-icon',
]);

export const INLINE_LAYOUT_HYSTERESIS_PX = 10;
export const INLINE_LAYOUT_MIN_GAP_PX = 16;

export const DUBIAS_DECISIONS = Object.freeze([
  'scored',
  'partial',
  'unscorable',
  'not_model',
]);

export const DUBIAS_ACTIONS = Object.freeze([
  'start',
  'stop',
  'manual-challenges',
  'manual-score',
  'clear-history',
]);

export const SECURITY_CSP_DIRECTIVES = Object.freeze([
  "default-src 'self' plugin:",
  "script-src 'self' plugin:",
  "style-src 'self' plugin: 'unsafe-inline'",
  "img-src 'self' plugin: data: blob:",
  "connect-src 'self' plugin:",
  "font-src 'self' plugin:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self' http://127.0.0.1:* http://localhost:* https://localhost:* https://127.0.0.1:* plugin://* app://*",
]);
