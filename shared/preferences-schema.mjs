// Validated preferences schema, fork defaults, diff helpers, portable JSON export/import,
// legacy antigravity-pulse migration mapper, and atomic PreferencesStore.
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  AUTO_EXPAND_KINDS,
  BAR_CARDS,
  BAR_COLOR_KEYS,
  BAR_PLACEMENTS,
  BAR_VISUAL_STYLES,
  CACHE_CHIP_MODES,
  CACHE_HIT_TONES,
  CONTEXT_CHIP_MODES,
  CURRENCIES,
  DEFAULT_AUTO_EXPAND_KINDS,
  DEFAULT_LANGUAGE,
  DEFAULT_PANEL_WALLPAPER,
  PANEL_THEMES,
  PANEL_WALLPAPER_PRESETS,
  PANEL_WALLPAPER_TYPES,
  PORTABLE_EXPORT_FORMAT,
  PREFERENCES_SCHEMA_VERSION,
  PRICING_BASES,
  QUOTA_DISPLAY_MODES,
  QUOTA_MOUNTS,
  SPEED_STYLES,
  STRIP_MODES,
  SUPPORTED_LANGUAGES,
  THEME_MODES,
  TOKEN_UNITS,
  USAGE_SCOPES,
  USAGE_TIME_RANGES,
} from './constants.mjs';
import { normalizeHexColor } from './theme-tokens.mjs';
import { platformPaths } from './paths.mjs';

function assertEnum(value, allowed, label) {
  if (!allowed.includes(value)) throw new Error(`Invalid ${label} preference`);
  return value;
}

function assertBoolean(value, label) {
  if (typeof value !== 'boolean') throw new Error(`Invalid ${label} preference`);
  return value;
}

function parseBoundedInt(value, min, max, fallback, strict, label) {
  if (value === undefined) return fallback;
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : NaN;
  if (!Number.isFinite(n) || (strict && (n < min || n > max))) {
    if (strict) throw new Error(`Invalid ${label} preference`);
    return fallback;
  }
  return Math.min(max, Math.max(min, n));
}

export function validateLanguage(value) {
  return assertEnum(value, SUPPORTED_LANGUAGES, 'language');
}

export function validateThemeMode(value) {
  return assertEnum(value, THEME_MODES, 'themeMode');
}

export function validatePanelTheme(value) {
  return assertEnum(value, PANEL_THEMES, 'panelTheme');
}

export function validatePanelWallpaper(value, { strict = true } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid panelWallpaper preference');
  }
  const allowedKeys = ['type', 'id', 'scrim', 'blur', 'cardOpacity', 'rev'];
  if (strict && Object.keys(value).some((k) => !allowedKeys.includes(k))) {
    throw new Error('Invalid panelWallpaper preference');
  }
  const type = value.type;
  if (!PANEL_WALLPAPER_TYPES.includes(type)) {
    throw new Error('Invalid panelWallpaper preference');
  }
  const scrim = parseBoundedInt(value.scrim, 20, 92, DEFAULT_PANEL_WALLPAPER.scrim, strict, 'panelWallpaper');
  const blur = parseBoundedInt(value.blur, 0, 18, DEFAULT_PANEL_WALLPAPER.blur, strict, 'panelWallpaper');
  const cardOpacity = parseBoundedInt(value.cardOpacity, 60, 95, DEFAULT_PANEL_WALLPAPER.cardOpacity, strict, 'panelWallpaper');
  const rev = value.rev === undefined
    ? 0
    : (Number.isSafeInteger(value.rev) && value.rev >= 0
        ? value.rev
        : (() => { throw new Error('Invalid panelWallpaper preference'); })());
  if (type === 'preset') {
    if (!PANEL_WALLPAPER_PRESETS.includes(value.id)) {
      throw new Error('Invalid panelWallpaper preference');
    }
    return { type: 'preset', id: value.id, scrim, blur, cardOpacity, rev: 0 };
  }
  if (type === 'custom') {
    return { type: 'custom', scrim, blur, cardOpacity, rev };
  }
  return { type: 'none', scrim, blur, cardOpacity, rev: 0 };
}

export function validateAutoExpandKinds(value) {
  if (
    !Array.isArray(value)
    || new Set(value).size !== value.length
    || value.some((k) => !AUTO_EXPAND_KINDS.includes(k))
  ) {
    throw new Error('Invalid autoExpandKinds preference');
  }
  const set = new Set(value);
  return AUTO_EXPAND_KINDS.filter((k) => set.has(k));
}

export function validateBarOrder(value) {
  if (
    !Array.isArray(value)
    || value.length !== BAR_CARDS.length
    || new Set(value).size !== BAR_CARDS.length
    || value.some((k) => !BAR_CARDS.includes(k))
  ) {
    throw new Error('Invalid barOrder preference');
  }
  return [...value];
}

export function validateBarHidden(value) {
  if (
    !Array.isArray(value)
    || value.length >= BAR_CARDS.length
    || new Set(value).size !== value.length
    || value.some((k) => !BAR_CARDS.includes(k))
  ) {
    throw new Error('Invalid barHidden preference');
  }
  return [...value];
}

export function validateBarColors(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid barColors preference');
  }
  const out = {};
  for (const [key, color] of Object.entries(value)) {
    if (!BAR_COLOR_KEYS.includes(key)) throw new Error('Invalid barColors preference');
    if (color === null || color === undefined || color === '') continue;
    const clean = normalizeHexColor(color);
    if (!clean) throw new Error('Invalid barColors preference');
    out[key] = clean;
  }
  return out;
}

export function validateFxRate(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.0001 || value > 10000) {
    throw new Error('Invalid fxRate preference');
  }
  return Math.round(value * 10000) / 10000;
}

// Declarative schema for all 6 settings groups.
export const PREFERENCE_DEFS = Object.freeze({
  // 1) general (常规与外观)
  language: { group: 'general', section: 'appearance', default: DEFAULT_LANGUAGE, portable: true, validate: validateLanguage },
  themeMode: { group: 'general', section: 'appearance', default: 'auto', portable: true, validate: validateThemeMode },
  panelTheme: { group: 'general', section: 'appearance', default: 'host', portable: true, validate: validatePanelTheme },
  panelWallpaper: { group: 'general', section: 'appearance', default: DEFAULT_PANEL_WALLPAPER, portable: true, validate: (v) => validatePanelWallpaper(v, { strict: true }) },
  sidebarDashboard: { group: 'general', section: 'appearance', default: true, portable: true, validate: (v) => assertBoolean(v, 'sidebarDashboard') },
  hostUiLocalization: { group: 'general', section: 'localization', default: false, portable: true, validate: (v) => assertBoolean(v, 'hostUiLocalization') },
  hostNativeChinese: { group: 'general', section: 'localization', default: false, portable: true, validate: (v) => assertBoolean(v, 'hostNativeChinese') },
  hostSwarmLocalization: { group: 'general', section: 'localization', default: false, portable: true, validate: (v) => assertBoolean(v, 'hostSwarmLocalization') },
  hostMenuPatchDesired: { group: 'general', section: 'localization', default: false, portable: false, validate: (v) => assertBoolean(v, 'hostMenuPatchDesired') },
  autoExpandBlocks: { group: 'general', section: 'behavior', default: false, portable: true, validate: (v) => assertBoolean(v, 'autoExpandBlocks') },
  autoExpandKinds: { group: 'general', section: 'behavior', default: DEFAULT_AUTO_EXPAND_KINDS, portable: true, validate: validateAutoExpandKinds },

  // 2) bar (状态栏与浮窗) — preserves exact fork defaults
  stripMode: { group: 'bar', section: 'layout', default: 'full', portable: true, validate: (v) => assertEnum(v, STRIP_MODES, 'stripMode') },
  barPlacement: { group: 'bar', section: 'layout', default: 'inline', portable: true, validate: (v) => assertEnum(v, BAR_PLACEMENTS, 'barPlacement') },
  barVisualStyle: { group: 'bar', section: 'layout', default: 'pill', portable: true, validate: (v) => assertEnum(v, BAR_VISUAL_STYLES, 'barVisualStyle') },
  quotaMount: { group: 'bar', section: 'layout', default: 'bar', portable: true, validate: (v) => assertEnum(v, QUOTA_MOUNTS, 'quotaMount') },
  barOrder: { group: 'bar', section: 'chips', default: BAR_CARDS, portable: true, validate: validateBarOrder },
  barHidden: { group: 'bar', section: 'chips', default: Object.freeze([]), portable: true, validate: validateBarHidden },
  contextChipMode: { group: 'bar', section: 'chips', default: 'label', portable: true, validate: (v) => assertEnum(v, CONTEXT_CHIP_MODES, 'contextChipMode') },
  cacheChipMode: { group: 'bar', section: 'chips', default: 'tokens', portable: true, validate: (v) => assertEnum(v, CACHE_CHIP_MODES, 'cacheChipMode') },
  quotaDisplay: { group: 'bar', section: 'chips', default: 'weekly', portable: true, validate: (v) => assertEnum(v, QUOTA_DISPLAY_MODES, 'quotaDisplay') },
  speedStyle: { group: 'bar', section: 'chips', default: 'minimal', portable: true, validate: (v) => assertEnum(v, SPEED_STYLES, 'speedStyle') },
  inlineCacheHit: { group: 'bar', section: 'colors', default: false, portable: true, validate: (v) => assertBoolean(v, 'inlineCacheHit') },
  cacheHitTone: { group: 'bar', section: 'colors', default: 'accent', portable: true, validate: (v) => assertEnum(v, CACHE_HIT_TONES, 'cacheHitTone') },
  cacheHitTiers: { group: 'bar', section: 'colors', default: true, portable: true, validate: (v) => assertBoolean(v, 'cacheHitTiers') },
  barColors: { group: 'bar', section: 'colors', default: Object.freeze({}), portable: true, validate: validateBarColors },
  turnFooter: { group: 'bar', section: 'extras', default: true, portable: true, validate: (v) => assertBoolean(v, 'turnFooter') },
  liveSessions: { group: 'bar', section: 'extras', default: true, portable: true, validate: (v) => assertBoolean(v, 'liveSessions') },
  barGithub: { group: 'bar', section: 'extras', default: false, portable: true, validate: (v) => assertBoolean(v, 'barGithub') },

  // 3) usage (用量与费用)
  defaultRange: { group: 'usage', section: 'stats', default: 'cycle', portable: true, validate: (v) => assertEnum(v, USAGE_TIME_RANGES, 'defaultRange') },
  usageScope: { group: 'usage', section: 'stats', default: 'local', portable: true, validate: (v) => assertEnum(v, USAGE_SCOPES, 'usageScope') },
  tokenUnit: { group: 'usage', section: 'stats', default: 'short', portable: true, validate: (v) => assertEnum(v, TOKEN_UNITS, 'tokenUnit') },
  maskProjectNames: { group: 'usage', section: 'stats', default: false, portable: true, validate: (v) => assertBoolean(v, 'maskProjectNames') },
  estimatedCost: { group: 'usage', section: 'cost', default: true, portable: true, validate: (v) => assertBoolean(v, 'estimatedCost') },
  currency: { group: 'usage', section: 'cost', default: 'USD', portable: true, validate: (v) => assertEnum(v, CURRENCIES, 'currency') },
  fxRate: { group: 'usage', section: 'cost', default: 7.2, portable: true, validate: validateFxRate },
  pricingBasis: { group: 'usage', section: 'cost', default: 'custom', portable: true, validate: (v) => assertEnum(v, PRICING_BASES, 'pricingBasis') },
  quotaFetch: { group: 'usage', section: 'quota', default: true, portable: true, validate: (v) => assertBoolean(v, 'quotaFetch') },
  quotaForecast: { group: 'usage', section: 'quota', default: true, portable: true, validate: (v) => assertBoolean(v, 'quotaForecast') },
  overviewQuotaStrip: { group: 'usage', section: 'quota', default: true, portable: true, validate: (v) => assertBoolean(v, 'overviewQuotaStrip') },

  // 4) model (模型检测)
  dubiasEnabled: { group: 'model', section: 'detection', default: true, portable: true, validate: (v) => assertBoolean(v, 'dubiasEnabled') },
  dubiasContextShortcut: { group: 'model', section: 'detection', default: false, portable: true, validate: (v) => assertBoolean(v, 'dubiasContextShortcut') },

  // 5) accounts (账号管理 — opt-in default-off)
  accountSwitcher: { group: 'accounts', section: 'localAccounts', default: false, portable: false, validate: (v) => assertBoolean(v, 'accountSwitcher') },

  // 6) system (系统与维护)
  autoRelaunchDebug: { group: 'system', section: 'debug', default: false, portable: false, validate: (v) => assertBoolean(v, 'autoRelaunchDebug') },
  autoCheckUpdates: { group: 'system', section: 'updates', default: false, portable: true, validate: (v) => assertBoolean(v, 'autoCheckUpdates') },
});

export const PREFERENCE_KEYS = Object.freeze(Object.keys(PREFERENCE_DEFS));

function cloneValue(val) {
  if (Array.isArray(val)) return [...val];
  if (val && typeof val === 'object') return { ...val };
  return val;
}

export function createDefaultPreferences() {
  const out = {};
  for (const [key, def] of Object.entries(PREFERENCE_DEFS)) {
    out[key] = cloneValue(def.default);
  }
  return out;
}

export const DEFAULT_PREFERENCES = Object.freeze(createDefaultPreferences());

function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => deepEqual(item, b[idx]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return keysA.length === keysB.length && keysA.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

export function validatePreferencesPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Invalid preferences patch');
  }
  const keys = Object.keys(patch);
  if (!keys.length) throw new Error('Empty preferences patch');
  const validated = {};
  for (const key of keys) {
    if (!Object.hasOwn(PREFERENCE_DEFS, key)) {
      throw new Error(`Unknown preference key: ${key}`);
    }
    validated[key] = PREFERENCE_DEFS[key].validate(patch[key]);
  }
  return validated;
}

export function diffFromDefaults(prefs) {
  const modified = [];
  for (const key of PREFERENCE_KEYS) {
    const current = Object.hasOwn(prefs, key) ? prefs[key] : DEFAULT_PREFERENCES[key];
    if (!deepEqual(current, DEFAULT_PREFERENCES[key])) {
      modified.push(key);
    }
  }
  return modified;
}

export function countModified(prefs) {
  return diffFromDefaults(prefs).length;
}

export function groupPreferenceKeys(group) {
  return PREFERENCE_KEYS.filter((key) => PREFERENCE_DEFS[key].group === group);
}

export function resetGroupPatch(group) {
  const keys = groupPreferenceKeys(group);
  if (!keys.length) throw new Error(`Unknown settings group: ${group}`);
  const patch = {};
  for (const key of keys) {
    patch[key] = cloneValue(DEFAULT_PREFERENCES[key]);
  }
  return patch;
}

export function exportPortablePreferences(prefs) {
  const values = {};
  for (const key of PREFERENCE_KEYS) {
    if (!PREFERENCE_DEFS[key].portable) continue;
    const value = Object.hasOwn(prefs, key) ? prefs[key] : DEFAULT_PREFERENCES[key];
    // For custom wallpapers, downgrade to 'none' in portable exports since binary files are host-local.
    if (key === 'panelWallpaper' && value?.type === 'custom') {
      values[key] = cloneValue(DEFAULT_PANEL_WALLPAPER);
    } else {
      values[key] = cloneValue(value);
    }
  }
  return {
    format: PORTABLE_EXPORT_FORMAT,
    schema: PREFERENCES_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    preferences: values,
  };
}

export function parsePortablePreferences(input) {
  let raw = input;
  if (typeof input === 'string') {
    if (input.length > 32768) throw new Error('Portable preferences payload too large');
    raw = JSON.parse(input.replace(/^\uFEFF/, ''));
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid portable preferences payload');
  }
  if (raw.format !== PORTABLE_EXPORT_FORMAT) {
    throw new Error('Unsupported portable preferences format');
  }
  if (!raw.preferences || typeof raw.preferences !== 'object' || Array.isArray(raw.preferences)) {
    throw new Error('Missing preferences object in portable payload');
  }
  const patch = {};
  for (const [key, value] of Object.entries(raw.preferences)) {
    if (!Object.hasOwn(PREFERENCE_DEFS, key)) {
      throw new Error(`Unknown preference key in import: ${key}`);
    }
    if (!PREFERENCE_DEFS[key].portable) {
      throw new Error(`Non-portable preference cannot be imported: ${key}`);
    }
    patch[key] = PREFERENCE_DEFS[key].validate(value);
  }
  return patch;
}

// Non-destructive mapper from legacy antigravity-pulse schema v1 preferences.json.
export function mapLegacyPreferences(legacyObj) {
  if (!legacyObj || typeof legacyObj !== 'object' || Array.isArray(legacyObj)) {
    return { mapped: {}, skipped: [] };
  }
  const mapped = {};
  const skipped = [];
  for (const [key, rawValue] of Object.entries(legacyObj)) {
    if (['schema', 'revision', 'languageGuideDismissed', 'usageGuideDismissed'].includes(key)) {
      continue;
    }
    if (rawValue === null || rawValue === undefined) continue;
    if (!Object.hasOwn(PREFERENCE_DEFS, key)) {
      skipped.push(key);
      continue;
    }
    try {
      mapped[key] = PREFERENCE_DEFS[key].validate(rawValue);
    } catch {
      skipped.push(key);
    }
  }
  if (!Object.hasOwn(mapped, 'cacheChipMode') && typeof mapped.inlineCacheHit === 'boolean') {
    mapped.cacheChipMode = mapped.inlineCacheHit ? 'both' : 'tokens';
  }
  return { mapped, skipped };
}

function hydrateStoredPreferences(raw) {
  const base = createDefaultPreferences();
  for (const key of PREFERENCE_KEYS) {
    if (!Object.hasOwn(raw, key) || raw[key] === undefined || raw[key] === null) continue;
    try {
      base[key] = PREFERENCE_DEFS[key].validate(raw[key]);
    } catch {
      // Keep safe default if a stored value is corrupt.
    }
  }
  const revision = Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
  return { ...base, schema: PREFERENCES_SCHEMA_VERSION, revision };
}

function cloneSnapshot(snapshot) {
  const out = {};
  for (const [k, v] of Object.entries(snapshot)) {
    out[k] = cloneValue(v);
  }
  return out;
}

export class PreferencesStore {
  constructor({ file = platformPaths().preferencesFile } = {}) {
    this.file = file;
    this.queue = Promise.resolve();
    this._cache = null;
  }

  async get() {
    await this.queue;
    try {
      const info = await stat(this.file, { bigint: true });
      const stamp = `${info.mtimeNs ?? info.mtimeMs}:${info.ctimeNs ?? info.ctimeMs}:${info.size}:${info.ino}`;
      if (this._cache && this._cache.stamp === stamp) {
        return cloneSnapshot(this._cache.value);
      }
      const raw = JSON.parse((await readFile(this.file, 'utf8')).replace(/^\uFEFF/, ''));
      if (raw.schema !== PREFERENCES_SCHEMA_VERSION) {
        throw new Error('Invalid preferences schema version');
      }
      const hydrated = hydrateStoredPreferences(raw);
      this._cache = { stamp, value: hydrated };
      return cloneSnapshot(hydrated);
    } catch (error) {
      this._cache = null;
      if (error.code === 'ENOENT') {
        return { ...createDefaultPreferences(), schema: PREFERENCES_SCHEMA_VERSION, revision: 0 };
      }
      throw new Error('Preferences could not be read');
    }
  }

  async set(input) {
    const validated = validatePreferencesPatch(input);
    const operation = this.queue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      let current = { ...createDefaultPreferences(), schema: PREFERENCES_SCHEMA_VERSION, revision: 0 };
      try {
        const raw = JSON.parse((await readFile(this.file, 'utf8')).replace(/^\uFEFF/, ''));
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          current = hydrateStoredPreferences(raw);
        }
      } catch {
        // Fresh write if missing or unreadable.
      }
      const revision = Math.max(Date.now(), (current.revision || 0) + 1);
      const next = {
        ...current,
        ...validated,
        schema: PREFERENCES_SCHEMA_VERSION,
        revision,
      };
      const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
      try {
        const handle = await open(temporary, 'wx', 0o600);
        try {
          await handle.writeFile(`${JSON.stringify(next, null, 2)}\n`, 'utf8');
          await handle.sync();
        } finally {
          await handle.close();
        }
        await rename(temporary, this.file);
        this._cache = null;
      } finally {
        await rm(temporary, { force: true });
      }
      return cloneSnapshot(next);
    });
    this.queue = operation.catch(() => {});
    return operation;
  }

  async resetGroup(group) {
    return this.set(resetGroupPatch(group));
  }

  async resetAll() {
    return this.set(createDefaultPreferences());
  }

  async snapshot() {
    try {
      return await this.get();
    } catch {
      return { error: 'Preferences could not be read' };
    }
  }
}
