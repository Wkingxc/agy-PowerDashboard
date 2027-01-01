// Reactive client state store, preference defaults, deep-linking & theme/wallpaper applier.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});

  const TABS = ['overview', 'session', 'requests', 'quota', 'prices', 'settings'];
  const SETTINGS_GROUPS = ['general', 'bar', 'usage', 'model', 'accounts', 'system'];

  const DEFAULT_PREFERENCES = {
    language: 'zh-CN',
    themeMode: 'auto',
    panelTheme: 'host',
    panelWallpaper: { type: 'none', scrim: 68, blur: 4, cardOpacity: 82, rev: 0 },
    sidebarDashboard: true,
    hostUiLocalization: false,
    hostNativeChinese: false,
    hostSwarmLocalization: false,
    hostMenuPatchDesired: false,
    autoExpandBlocks: false,
    autoExpandKinds: ['hooks', 'work', 'tools', 'commands'],
    stripMode: 'full',
    barPlacement: 'inline',
    barVisualStyle: 'pill',
    quotaMount: 'bar',
    barOrder: ['speed', 'context', 'cache', 'quota'],
    barHidden: [],
    contextChipMode: 'label',
    cacheChipMode: 'tokens',
    quotaDisplay: 'weekly',
    speedStyle: 'minimal',
    inlineCacheHit: false,
    cacheHitTone: 'accent',
    cacheHitTiers: true,
    barColors: {},
    turnFooter: true,
    liveSessions: true,
    barGithub: false,
    defaultRange: 'cycle',
    usageScope: 'local',
    tokenUnit: 'short',
    maskProjectNames: false,
    estimatedCost: true,
    currency: 'USD',
    fxRate: 7.2,
    pricingBasis: 'custom',
    quotaFetch: true,
    quotaForecast: true,
    overviewQuotaStrip: true,
    dubiasEnabled: true,
    dubiasContextShortcut: false,
    accountSwitcher: false,
    autoRelaunchDebug: false,
    autoCheckUpdates: false,
  };

  function deepEqual(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
      return a.length === b.length && a.every(function (x, i) { return deepEqual(x, b[i]); });
    }
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const ka = Object.keys(a);
      const kb = Object.keys(b);
      return ka.length === kb.length && ka.every(function (k) {
        return Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]);
      });
    }
    return false;
  }

  function diffFromDefaults(prefs) {
    const out = [];
    Object.keys(DEFAULT_PREFERENCES).forEach(function (k) {
      const cur = Object.prototype.hasOwnProperty.call(prefs, k) ? prefs[k] : DEFAULT_PREFERENCES[k];
      if (!deepEqual(cur, DEFAULT_PREFERENCES[k])) out.push(k);
    });
    return out;
  }

  const state = {
    tab: 'overview',
    settingsGroup: 'general',
    settingsFilter: 'group', // 'group' | 'modified' | 'search'
    settingsQuery: '',
    range: 'cycle',
    customFrom: '',
    customTo: '',
    heatmapMetric: 'tokens', // 'tokens' | 'requests' | 'cost'
    contextViewMode: 'bar', // 'pie' | 'bar' | 'list' | 'map'
    auditTab: 'files', // 'files' | 'commands' | 'steps'
    selectedSessionId: null,
    selectedRequestId: null,
    requestFilters: { q: '', model: '', session: '', role: '', result: '', page: 1, pageSize: 25 },
    quotaDisplayAs: 'remaining', // 'remaining' | 'used'
    quotaTimeMode: 'countdown', // 'countdown' | 'exact'
    pricingTier: 'standard',
    pricingContext: 'short', // 'short' | 'long'
    pricingEditing: false,
    loading: false,
    saveStatus: '',
    saveError: false,
    preferences: Object.assign({}, DEFAULT_PREFERENCES),
    modifiedKeys: [],
    metrics: null,
    overview: null,
    sessions: null,
    sessionAudit: null,
    requestLogs: null,
    pricing: null,
    dubias: null,
    dubiasManual: { challenges: null, answers: ['', '', ''], result: null, error: null },
    accounts: null,
    nativeI18n: null,
    migrate: null,
    relaunchDebug: null,
    integration: null,
  };

  const listeners = new Set();

  function get() {
    return state;
  }

  function notify(reason) {
    listeners.forEach(function (fn) {
      try { fn(state, reason); } catch (_) {}
    });
  }

  function subscribe(fn) {
    listeners.add(fn);
    return function () { listeners.delete(fn); };
  }

  function set(patch, reason) {
    Object.assign(state, patch);
    notify(reason || 'update');
  }

  function setPreferences(prefs, modifiedKeys) {
    state.preferences = Object.assign({}, DEFAULT_PREFERENCES, prefs || {});
    state.modifiedKeys = Array.isArray(modifiedKeys) ? modifiedKeys : diffFromDefaults(state.preferences);
    applyVisualPreferences(state.preferences);
    if (APD.i18n) APD.i18n.setLang(state.preferences.language);
    notify('preferences');
  }

  function resolveAutoTheme() {
    try {
      const hostTheme = new URLSearchParams(window.location.search).get('hostTheme');
      if (hostTheme === 'light' || hostTheme === 'dark') return hostTheme;
    } catch (_) {}
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    return 'dark';
  }

  function applyVisualPreferences(prefs) {
    const root = document.documentElement;
    const mode = prefs.themeMode || 'auto';
    if (mode === 'light' || mode === 'dark') {
      root.setAttribute('data-apd-theme', mode);
    } else {
      root.setAttribute('data-apd-theme', resolveAutoTheme());
    }

    const preset = prefs.panelTheme || 'host';
    if (preset && preset !== 'host') {
      root.setAttribute('data-apd-preset', preset);
    } else {
      root.removeAttribute('data-apd-preset');
    }

    const wp = prefs.panelWallpaper || DEFAULT_PREFERENCES.panelWallpaper;
    const wpEl = document.getElementById('apd-wallpaper');
    root.style.setProperty('--wp-scrim', (wp.scrim != null ? wp.scrim : 68) + '%');
    root.style.setProperty('--wp-blur', (wp.blur != null ? wp.blur : 4) + 'px');
    root.style.setProperty('--wp-card-opacity', (wp.cardOpacity != null ? wp.cardOpacity : 82) + '%');

    if (wp.type === 'preset' && wp.id) {
      root.setAttribute('data-apd-wallpaper', 'preset');
      root.setAttribute('data-apd-wallpaper-id', wp.id);
      if (wpEl) wpEl.style.backgroundImage = '';
    } else if (wp.type === 'custom') {
      root.setAttribute('data-apd-wallpaper', 'custom');
      root.removeAttribute('data-apd-wallpaper-id');
      if (wpEl) wpEl.style.backgroundImage = 'url("/api/wallpaper?rev=' + encodeURIComponent(wp.rev || 0) + '")';
    } else {
      root.removeAttribute('data-apd-wallpaper');
      root.removeAttribute('data-apd-wallpaper-id');
      if (wpEl) wpEl.style.backgroundImage = '';
    }
  }

  function parseDeepLink() {
    const params = new URLSearchParams(window.location.search);
    const hash = (window.location.hash || '').replace(/^#\/?/, '');
    let tab = params.get('tab');
    let group = params.get('group');
    if (hash) {
      const parts = hash.split('/').filter(Boolean);
      if (!tab && parts[0]) tab = parts[0];
      if (!group && parts[1]) group = parts[1];
    }
    const out = {};
    if (tab && TABS.indexOf(tab) !== -1) out.tab = tab;
    if (group && SETTINGS_GROUPS.indexOf(group) !== -1) out.settingsGroup = group;
    return out;
  }

  function updateHash() {
    const target = state.tab === 'settings' ? '#settings/' + state.settingsGroup : '#' + state.tab;
    try {
      if (window.location.hash !== target) {
        window.history.replaceState(null, '', target);
      }
    } catch (_) {}
  }

  let toastTimer = 0;
  function showToast(message) {
    const el = document.getElementById('apd-toast');
    if (!el) return;
    el.textContent = message || '';
    clearTimeout(toastTimer);
    if (message) {
      toastTimer = setTimeout(function () { el.textContent = ''; }, 2400);
    }
  }

  APD.state = {
    TABS: TABS,
    SETTINGS_GROUPS: SETTINGS_GROUPS,
    DEFAULT_PREFERENCES: DEFAULT_PREFERENCES,
    diffFromDefaults: diffFromDefaults,
    get: get,
    set: set,
    setPreferences: setPreferences,
    applyVisualPreferences: applyVisualPreferences,
    parseDeepLink: parseDeepLink,
    updateHash: updateHash,
    subscribe: subscribe,
    showToast: showToast,
  };
})();
