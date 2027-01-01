// Clean HTTP API client wrapping all 14 API_ROUTES registered on window.APD.api.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});

  const ROUTES = Object.freeze({
    METRICS: '/api/metrics',
    OVERVIEW: '/api/overview',
    SESSIONS: '/api/sessions',
    SESSION_AUDIT: '/api/session-audit',
    REQUEST_LOGS: '/api/request-logs',
    PRICING: '/api/pricing',
    DUBIAS: '/api/dubias',
    PREFERENCES: '/api/preferences',
    ACCOUNTS: '/api/accounts',
    NATIVE_I18N: '/api/native-i18n',
    WALLPAPER: '/api/wallpaper',
    MIGRATE: '/api/migrate',
    RELAUNCH_DEBUG: '/api/relaunch-debug',
    INTEGRATION: '/api/integration',
  });

  function buildUrl(path, query) {
    if (!query) return path;
    const params = new URLSearchParams();
    Object.keys(query).forEach(function (k) {
      const v = query[k];
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    });
    const qs = params.toString();
    return qs ? path + '?' + qs : path;
  }

  const PAGE_TOKEN = (function () {
    try { return new URLSearchParams(window.location.search).get('token') || ''; } catch (_) { return ''; }
  })();

  async function request(path, opts) {
    const o = opts || {};
    const url = buildUrl(path, o.query);
    const headers = Object.assign({ Accept: 'application/json' }, o.headers || {});
    if (PAGE_TOKEN) headers['X-Sidecar-Token'] = PAGE_TOKEN;
    const init = {
      method: o.method || 'GET',
      cache: 'no-store',
      headers: headers,
    };
    if (o.body !== undefined) {
      if (o.rawBody) {
        init.body = o.body;
      } else {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(o.body);
      }
    }
    const res = await fetch(url, init);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      data = { ok: false, error: { code: 'INVALID_JSON', message: text || res.statusText } };
    }
    if (!res.ok || (data && data.ok === false)) {
      const msg = (data && data.error && data.error.message) || res.statusText || 'Request failed';
      const err = new Error(msg);
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    return data;
  }

  APD.api = {
    ROUTES: ROUTES,
    request: request,
    getMetrics: function () { return request(ROUTES.METRICS); },
    getOverview: function (q) { return request(ROUTES.OVERVIEW, { query: q }); },
    getSessions: function (q) { return request(ROUTES.SESSIONS, { query: q }); },
    getSessionAudit: function (sessionId) { return request(ROUTES.SESSION_AUDIT, { query: { sessionId: sessionId } }); },
    getRequestLogs: function (q) { return request(ROUTES.REQUEST_LOGS, { query: q }); },
    getPricing: function (q) { return request(ROUTES.PRICING, { query: q }); },
    refreshPricing: function () { return request(ROUTES.PRICING, { method: 'POST', body: { action: 'refresh' } }); },
    savePricingOverrides: function (tier, overrides) { return request(ROUTES.PRICING, { method: 'PUT', body: { tier: tier, overrides: overrides } }); },
    resetPricingOverride: function (tier, model) { return request(ROUTES.PRICING, { method: 'DELETE', query: { tier: tier, model: model } }); },
    getDubias: function () { return request(ROUTES.DUBIAS); },
    postDubias: function (body) { return request(ROUTES.DUBIAS, { method: 'POST', body: body }); },
    getPreferences: function () { return request(ROUTES.PREFERENCES); },
    patchPreferences: function (patch) { return request(ROUTES.PREFERENCES, { method: 'POST', body: patch }); },
    putPreferences: function (body) { return request(ROUTES.PREFERENCES, { method: 'PUT', body: body }); },
    getAccounts: function () { return request(ROUTES.ACCOUNTS); },
    postAccounts: function (body) { return request(ROUTES.ACCOUNTS, { method: 'POST', body: body }); },
    getNativeI18n: function () { return request(ROUTES.NATIVE_I18N); },
    postNativeI18n: function (body) { return request(ROUTES.NATIVE_I18N, { method: 'POST', body: body }); },
    getWallpaperMeta: function () { return request(ROUTES.WALLPAPER, { query: { meta: '1' } }); },
    uploadWallpaper: function (file) {
      return request(ROUTES.WALLPAPER, {
        method: 'POST',
        rawBody: true,
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
      });
    },
    deleteWallpaper: function () { return request(ROUTES.WALLPAPER, { method: 'DELETE' }); },
    getMigrate: function () { return request(ROUTES.MIGRATE); },
    runMigrate: function () { return request(ROUTES.MIGRATE, { method: 'POST', body: { confirm: true } }); },
    getRelaunchDebug: function () { return request(ROUTES.RELAUNCH_DEBUG); },
    triggerRelaunchDebug: function () { return request(ROUTES.RELAUNCH_DEBUG, { method: 'POST', body: { confirmed: true } }); },
    getIntegration: function () { return request(ROUTES.INTEGRATION); },
    postIntegration: function (body) { return request(ROUTES.INTEGRATION, { method: 'POST', body: body }); },
  };
})();
