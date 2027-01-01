import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as constants from '../shared/constants.mjs';
import {
  agentExecutables,
  discoverLegacyPulse,
  isRemoteHeadlessHost,
  legacyPulsePaths,
  platformPaths,
} from '../shared/paths.mjs';
import {
  DEFAULT_PREFERENCES,
  PREFERENCE_DEFS,
  PREFERENCE_KEYS,
  PreferencesStore,
  countModified,
  createDefaultPreferences,
  diffFromDefaults,
  exportPortablePreferences,
  groupPreferenceKeys,
  mapLegacyPreferences,
  parsePortablePreferences,
  resetGroupPatch,
  validatePreferencesPatch,
} from '../shared/preferences-schema.mjs';
import {
  API_META,
  API_ROUTES,
  API_ROUTE_LIST,
  buildAccountsPayload,
  buildApiError,
  buildDubiasPayload,
  buildIntegrationPayload,
  buildMetricsPayload,
  buildMigratePayload,
  buildNativeI18nPayload,
  buildOverviewPayload,
  buildPreferencesPayload,
  buildPricingPayload,
  buildRelaunchDebugPayload,
  buildRequestLogsPayload,
  buildSessionAuditPayload,
  buildSessionsPayload,
  buildWallpaperPayload,
  isLoopbackHost,
  validatePayloadShape,
} from '../shared/api-contract.mjs';
import {
  BAR_PALETTES,
  PANEL_PALETTES,
  PANEL_THEME_PRESETS,
  contrastRatio,
  ensureReadableColor,
  generateBarCss,
  generateBarShadowCss,
  generatePanelCss,
  generatePresetCss,
  hexToRgb,
  normalizeBarColors,
  normalizeHexColor,
  sanitizeFontFamily,
} from '../shared/theme-tokens.mjs';
import {
  SUPPORTED_LANGUAGES,
  createTranslator,
  getLocaleBundle,
  isLanguage,
  loadLocale,
  resolveLanguage,
} from '../shared/i18n.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test('manifests: plugin.json and sidecar.json adhere to Antigravity Desktop contract', () => {
  const plugin = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
  assert.equal(plugin.name, constants.PLUGIN_ID);
  assert.equal(plugin.display_name, constants.PLUGIN_DISPLAY_NAME);
  assert.equal(plugin.version, constants.PLUGIN_VERSION);
  assert.equal(plugin.logo, 'assets/logo.svg');

  const sidecar = JSON.parse(readFileSync(join(ROOT, 'sidecars', 'panel', 'sidecar.json'), 'utf8'));
  assert.equal(sidecar.command, 'node');
  assert.ok(sidecar.args.includes('main.mjs'));
  assert.equal(sidecar.has_web_ui, true);
  assert.equal(sidecar.display_name, constants.PLUGIN_DISPLAY_NAME);
  assert.equal(sidecar.ui_config.views[0].entrypoint, 'SIDECAR_UI_ENTRYPOINT_AUX_PANE');
  assert.equal(sidecar.ui_config.views[0].title, constants.PLUGIN_DISPLAY_NAME);

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
});

test('constants: 6 tabs and 6 settings groups match unified UI contract', () => {
  assert.deepEqual(constants.PANEL_TABS, ['overview', 'session', 'requests', 'quota', 'prices', 'settings']);
  assert.deepEqual(constants.SETTINGS_GROUPS, ['general', 'bar', 'usage', 'model', 'accounts', 'system']);
  assert.deepEqual(constants.BAR_CARDS, ['speed', 'context', 'cache', 'quota']);
  assert.equal(constants.PANEL_THEMES.length, 6);
});

test('paths: cross-platform path resolution and legacy antigravity-pulse discovery', () => {
  const win = platformPaths({
    platform: 'win32',
    home: 'C:\\Users\\Tester',
    env: { APPDATA: 'C:\\Users\\Tester\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\Tester\\AppData\\Local' },
  });
  assert.equal(win.pluginId, 'agy-powerdashboard');
  assert.ok(win.preferencesFile.includes('AGYPowerDashboard'));
  assert.ok(win.dataDir.includes('agy-powerdashboard'));
  assert.ok(win.pluginsDir.endsWith(join('.gemini', 'config', 'plugins')));
  assert.ok(win.pluginInstallDir.endsWith(join('.gemini', 'config', 'plugins', 'agy-powerdashboard')));

  const mac = platformPaths({ platform: 'darwin', home: '/Users/tester', env: {} });
  assert.ok(mac.log.includes('Library'));
  assert.ok(mac.preferencesFile.includes('AGYPowerDashboard'));

  const linux = platformPaths({ platform: 'linux', home: '/home/tester', env: {} });
  assert.ok(linux.preferencesFile.includes('.local'));

  const legacy = legacyPulsePaths({
    platform: 'win32',
    home: 'C:\\Users\\Tester',
    env: { LOCALAPPDATA: 'C:\\Users\\Tester\\AppData\\Local' },
  });
  assert.equal(legacy.pluginId, 'antigravity-pulse');
  assert.ok(legacy.preferencesFile.includes('AntigravityPulse'));
  assert.ok(legacy.pluginInstallDir.endsWith(join('.gemini', 'config', 'plugins', 'antigravity-pulse')));
  assert.ok(legacy.usageDir.endsWith('usage-v1'));
  assert.ok(legacy.historyDir.endsWith('history-v1'));
  assert.ok(legacy.insightsDir.endsWith('insights-cache-v1'));
  assert.ok(legacy.pricingCatalogFile.endsWith('pricing-catalog-v1.json'));
  assert.ok(legacy.quotaSnapshotsFile.endsWith('quota-snapshots-v1.json'));

  const discovered = discoverLegacyPulse({
    platform: 'win32',
    home: 'Z:\\nonexistent-test-home',
    env: { LOCALAPPDATA: 'Z:\\nonexistent-test-home\\Local' },
  });
  assert.equal(discovered.found, false);
  assert.equal(discovered.artifacts.usageDir, false);
  assert.equal(discovered.artifacts.historyDir, false);

  const exes = agentExecutables({ platform: 'win32', home: 'C:\\Users\\Tester', env: {} });
  assert.ok(exes.some((p) => p.endsWith('language_server.exe')));

  assert.equal(isRemoteHeadlessHost({ platform: 'linux', env: { SSH_CONNECTION: '1 2 3 4' } }), true);
  assert.equal(isRemoteHeadlessHost({ platform: 'win32', env: {} }), false);
});

test('preferences-schema: fork defaults, validation, diffing, portable export/import, legacy mapping', () => {
  const defaults = createDefaultPreferences();
  assert.deepEqual(defaults.barOrder, ['speed', 'context', 'cache', 'quota']);
  assert.equal(defaults.quotaDisplay, 'weekly');
  assert.equal(defaults.contextChipMode, 'label');
  assert.equal(defaults.cacheChipMode, 'tokens');
  assert.equal(defaults.inlineCacheHit, false);
  assert.equal(defaults.defaultRange, 'cycle');
  assert.equal(defaults.autoCheckUpdates, false);
  assert.equal(defaults.accountSwitcher, false);
  assert.equal(defaults.hostMenuPatchDesired, false);
  assert.equal(countModified(defaults), 0);

  // Ensure every settings group has at least one preference
  for (const group of constants.SETTINGS_GROUPS) {
    assert.ok(groupPreferenceKeys(group).length > 0, `group ${group} should have keys`);
  }

  // Diff & resetGroupPatch
  const modified = { ...defaults, currency: 'CNY', fxRate: 7.35, quotaDisplay: 'both' };
  assert.deepEqual(diffFromDefaults(modified).sort(), ['currency', 'fxRate', 'quotaDisplay']);
  assert.equal(countModified(modified), 3);

  const usageReset = resetGroupPatch('usage');
  assert.equal(usageReset.currency, 'USD');
  assert.equal(usageReset.fxRate, 7.2);

  // Validation rejects invalid patches
  assert.throws(() => validatePreferencesPatch({}), /Empty/);
  assert.throws(() => validatePreferencesPatch({ unknownKey: 1 }), /Unknown/);
  assert.throws(() => validatePreferencesPatch({ barOrder: ['speed', 'context'] }), /barOrder/);
  assert.throws(() => validatePreferencesPatch({ barHidden: ['speed', 'context', 'cache', 'quota'] }), /barHidden/);
  assert.throws(() => validatePreferencesPatch({ barColors: { speed: 'not-a-color' } }), /barColors/);
  assert.throws(() => validatePreferencesPatch({ fxRate: -1 }), /fxRate/);

  // Portable export/import strips non-portable keys and downgrades custom wallpaper
  const withCustom = {
    ...defaults,
    themeMode: 'dark',
    accountSwitcher: true,
    hostMenuPatchDesired: true,
    panelWallpaper: { type: 'custom', scrim: 70, blur: 6, cardOpacity: 85, rev: 3 },
  };
  const exported = exportPortablePreferences(withCustom);
  assert.equal(exported.format, constants.PORTABLE_EXPORT_FORMAT);
  assert.equal(exported.preferences.accountSwitcher, undefined);
  assert.equal(exported.preferences.hostMenuPatchDesired, undefined);
  assert.equal(exported.preferences.panelWallpaper.type, 'none');

  const parsed = parsePortablePreferences(JSON.stringify(exported));
  assert.equal(parsed.themeMode, 'dark');
  assert.equal(parsed.panelWallpaper.type, 'none');

  // Reject importing non-portable key
  assert.throws(
    () => parsePortablePreferences({
      format: constants.PORTABLE_EXPORT_FORMAT,
      preferences: { accountSwitcher: true },
    }),
    /Non-portable/,
  );

  // Legacy antigravity-pulse mapping (including cacheChipMode derivation from inlineCacheHit)
  const legacyResult = mapLegacyPreferences({
    schema: 1,
    language: 'en',
    quotaDisplay: 'weekly',
    inlineCacheHit: true,
    barOrder: ['quota', 'speed', 'context', 'cache'],
    barColors: { speed: '#0f0' },
    obsoleteLegacyFlag: true,
    revision: 123,
  });
  assert.equal(legacyResult.mapped.language, 'en');
  assert.equal(legacyResult.mapped.cacheChipMode, 'both');
  assert.equal(legacyResult.mapped.barColors.speed, '#00ff00');
  assert.deepEqual(legacyResult.skipped, ['obsoleteLegacyFlag']);
});

test('PreferencesStore: atomic write, read cache, and resetGroup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'apd-prefs-'));
  try {
    const file = join(dir, 'preferences.json');
    const store = new PreferencesStore({ file });

    const initial = await store.get();
    assert.equal(initial.schema, constants.PREFERENCES_SCHEMA_VERSION);
    assert.equal(initial.revision, 0);
    assert.equal(initial.quotaDisplay, 'weekly');

    const updated = await store.set({ language: 'en', currency: 'CNY', fxRate: 7.25 });
    assert.equal(updated.language, 'en');
    assert.equal(updated.currency, 'CNY');
    assert.equal(updated.fxRate, 7.25);
    assert.ok(updated.revision > 0);

    const reread = await store.get();
    assert.equal(reread.language, 'en');
    assert.equal(reread.currency, 'CNY');

    const afterReset = await store.resetGroup('usage');
    assert.equal(afterReset.currency, DEFAULT_PREFERENCES.currency);
    assert.equal(afterReset.language, 'en');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('api-contract: all 14 routes, loopback check, and payload builders', () => {
  assert.equal(API_ROUTE_LIST.length, 14);
  for (const route of API_ROUTE_LIST) {
    assert.ok(API_META[route], `missing API_META for ${route}`);
    assert.ok(Array.isArray(API_META[route].methods) && API_META[route].methods.length > 0);
  }

  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('::1'), true);
  assert.equal(isLoopbackHost('localhost'), true);
  assert.equal(isLoopbackHost('0.0.0.0'), false);
  assert.equal(isLoopbackHost('example.com'), false);

  const payloads = [
    buildMetricsPayload({ connected: true }),
    buildOverviewPayload({ range: '30d' }),
    buildSessionsPayload({ sessions: [] }),
    buildSessionAuditPayload({ sessionId: 's1' }),
    buildRequestLogsPayload({ rows: [] }),
    buildPricingPayload({ currency: 'CNY' }),
    buildDubiasPayload({ enabled: true }),
    buildPreferencesPayload({ preferences: DEFAULT_PREFERENCES, modifiedKeys: [] }),
    buildAccountsPayload({ enabled: false, accounts: [{ id: 'hidden' }] }),
    buildNativeI18nPayload({ nativeChineseActive: true }),
    buildWallpaperPayload({ hasCustom: false }),
    buildMigratePayload({ legacyFound: false }),
    buildRelaunchDebugPayload({ reachable: true }),
    buildIntegrationPayload({ hostConnected: true }),
  ];

  for (const payload of payloads) {
    assert.equal(validatePayloadShape(payload, ['ok']).valid, true);
    assert.equal(payload.ok, true);
  }

  const overview = buildOverviewPayload({ range: 'cycle', integrity: { coverage: 1 }, heatmap: [], topActivity: { skills: ['a'], tools: [], commands: [] } });
  assert.equal(overview.range, 'cycle');
  assert.deepEqual(overview.topActivity.skills, ['a']);
  assert.equal(overview.integrity.coverage, 1);

  const migrated = buildMigratePayload({ legacyFound: true, dataCopied: { usageFiles: 12, historyFiles: 4, pricingCatalog: true } });
  assert.equal(migrated.dataCopied.usageFiles, 12);
  assert.equal(migrated.dataCopied.pricingCatalog, true);

  const dubiasManual = buildDubiasPayload({ enabled: true, manualFallback: { challenges: [{ prompt: 'p1' }] } });
  assert.equal(dubiasManual.manualFallback.challenges.length, 1);

  // Disabled accounts switcher must never return accounts
  const acct = buildAccountsPayload({ enabled: false, accounts: [{ id: 'a1' }] });
  assert.deepEqual(acct.accounts, []);

  // Dubias decision guard
  assert.throws(() => buildDubiasPayload({ job: { result: { decision: 'invalid' } } }), /Invalid Dubias decision/);

  const err = buildApiError('FORBIDDEN', 'Loopback only', { status: 403 });
  assert.equal(err.ok, false);
  assert.equal(err.error.status, 403);
});

test('theme-tokens: preserved bar palettes, panel presets, contrast math, CSS generators, font sanitizer', () => {
  assert.equal(BAR_PALETTES.dark.accent, '#85a8ff');
  assert.equal(BAR_PALETTES.light.accent, '#315fc4');
  assert.equal(PANEL_PALETTES.dark.canvas, '#101012');
  assert.equal(PANEL_PALETTES.light.canvas, '#ffffff');
  assert.equal(Object.keys(PANEL_THEME_PRESETS).length, 6);

  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
  assert.equal(normalizeHexColor('rgb(0,0,0)'), null);
  assert.deepEqual(normalizeBarColors({ speed: '#0f0', badKey: '#fff' }), { speed: '#00ff00' });

  const black = hexToRgb('#000000');
  const white = hexToRgb('#ffffff');
  assert.ok(contrastRatio(black, white) >= 20.9);
  const adjusted = ensureReadableColor(hexToRgb('#222222'), [black]);
  assert.ok(contrastRatio(adjusted, black) >= 4.5);

  assert.ok(generateBarCss().includes('--apd-accent:#85a8ff'));
  assert.ok(generateBarShadowCss().includes(':host([data-apd-theme="light"])'));
  assert.ok(generatePanelCss().includes('--pt-canvas:#101012'));
  assert.ok(generatePresetCss('tokyo-night').includes('data-apd-preset="tokyo-night"'));
  assert.equal(generatePresetCss('host'), '');

  assert.equal(sanitizeFontFamily('Inter, system-ui, sans-serif'), 'Inter, system-ui, sans-serif');
  assert.equal(sanitizeFontFamily('Inter; background: url(javascript:alert(1))'), null);
});

test('i18n: trilingual locale parity, interpolation, and resolution', () => {
  assert.deepEqual(SUPPORTED_LANGUAGES, ['zh-CN', 'en', 'zh-TW']);
  assert.equal(isLanguage('zh-CN'), true);
  assert.equal(isLanguage('fr'), false);
  assert.equal(resolveLanguage('zh-HK'), 'zh-TW');
  assert.equal(resolveLanguage('en-US'), 'en');
  assert.equal(resolveLanguage('unknown'), 'zh-CN');

  const zhCN = loadLocale('zh-CN');
  const en = loadLocale('en');
  const zhTW = loadLocale('zh-TW');

  const zhKeys = Object.keys(zhCN).sort();
  assert.deepEqual(Object.keys(en).sort(), zhKeys, 'en.json keys must match zh-CN.json');
  assert.deepEqual(Object.keys(zhTW).sort(), zhKeys, 'zh-TW.json keys must match zh-CN.json');

  // Every preference key has label & hint in all 3 locales
  for (const prefKey of PREFERENCE_KEYS) {
    assert.ok(zhCN[`pref.${prefKey}.label`], `missing label for ${prefKey}`);
    assert.ok(zhCN[`pref.${prefKey}.hint`], `missing hint for ${prefKey}`);
  }

  const tr = createTranslator('en');
  assert.equal(tr.t('prices.title', { currency: 'USD' }), 'Price per 1M Tokens (USD)');
  assert.equal(tr.t('dubias.sampling', { step: 2 }), 'Sampling 2 / 3');
  assert.equal(getLocaleBundle('zh-TW').language, 'zh-TW');
});
