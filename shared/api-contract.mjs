// Frozen HTTP API route constants, loopback guards, and payload builders/validators.
import {
  DUBIAS_DECISIONS,
  PLUGIN_ID,
  PLUGIN_VERSION,
  PRICING_TIERS,
  USAGE_TIME_RANGES,
} from './constants.mjs';

export const API_ROUTES = Object.freeze({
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

export const API_ROUTE_LIST = Object.freeze(Object.values(API_ROUTES));

export const API_META = Object.freeze({
  [API_ROUTES.METRICS]: { methods: ['GET'], description: 'Live telemetry snapshot for inline bar & header' },
  [API_ROUTES.OVERVIEW]: { methods: ['GET'], description: 'Aggregated usage overview, daily heatmap, project & model breakdown' },
  [API_ROUTES.SESSIONS]: { methods: ['GET'], description: 'Session list and live session summaries' },
  [API_ROUTES.SESSION_AUDIT]: { methods: ['GET'], description: 'Per-session context composition and turn-by-turn breakdown' },
  [API_ROUTES.REQUEST_LOGS]: { methods: ['GET'], description: 'Paginated request log table with filters and cost estimates' },
  [API_ROUTES.PRICING]: { methods: ['GET', 'POST', 'PUT', 'DELETE'], description: 'Official pricing catalog, refresh trigger, and custom overrides' },
  [API_ROUTES.DUBIAS]: { methods: ['GET', 'POST'], description: 'Dubias model fingerprint detection status, start/stop/manual-challenges/manual-score actions, and scored results' },
  [API_ROUTES.PREFERENCES]: { methods: ['GET', 'POST', 'PUT'], description: 'Read, patch, reset, export, or import durable preferences' },
  [API_ROUTES.ACCOUNTS]: { methods: ['GET', 'POST'], description: 'Opt-in local manual account switcher (disabled by default)' },
  [API_ROUTES.NATIVE_I18N]: { methods: ['GET', 'POST'], description: 'Host native Chinese / UI localization / menu patch status and actions' },
  [API_ROUTES.WALLPAPER]: { methods: ['GET', 'POST', 'DELETE'], description: 'Serve, upload, or remove custom panel wallpaper image' },
  [API_ROUTES.MIGRATE]: { methods: ['GET', 'POST'], description: 'Discover legacy antigravity-pulse state and run one-click migration' },
  [API_ROUTES.RELAUNCH_DEBUG]: { methods: ['GET', 'POST'], description: 'Debug port health check and one-click Antigravity relaunch with debug port' },
  [API_ROUTES.INTEGRATION]: { methods: ['GET', 'POST'], description: 'Plugin & sidecar integration health, version info, and host connection state' },
});

export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const normalized = host.trim().toLowerCase();
  return normalized === '127.0.0.1'
    || normalized === '::1'
    || normalized === 'localhost'
    || normalized === '::ffff:127.0.0.1';
}

export function buildApiError(code, message, { status = 400, details = null } = {}) {
  return {
    ok: false,
    error: {
      code: String(code || 'BAD_REQUEST'),
      message: String(message || 'Request failed'),
      status,
      ...(details ? { details } : {}),
    },
  };
}

export function buildMetricsPayload({
  timestamp = Date.now(),
  connected = false,
  model = null,
  speed = { tokensPerSec: null, outputTokens: 0, durationMs: 0 },
  context = { usedTokens: 0, maxTokens: 0, percent: 0, rounds: 0 },
  cache = { readTokens: 0, writeTokens: 0, hitRate: null },
  quota = { weeklyPercent: null, sessionPercent: null, resetAt: null, forecast: null },
  liveSessions = [],
} = {}) {
  return {
    ok: true,
    timestamp,
    connected: Boolean(connected),
    model,
    speed,
    context,
    cache,
    quota,
    liveSessions: Array.isArray(liveSessions) ? liveSessions : [],
  };
}

export function buildOverviewPayload({
  range = 'cycle',
  scope = 'local',
  totals = { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, estimatedCostUsd: 0, savedCostUsd: 0, cacheHitRate: null },
  daily = [],
  heatmap = [],
  byModel = [],
  byProject = [],
  topActivity = { skills: [], tools: [], commands: [] },
  integrity = null,
  quotaStrip = null,
} = {}) {
  const safeRange = USAGE_TIME_RANGES.includes(range) ? range : '7d';
  return {
    ok: true,
    range: safeRange,
    scope,
    totals,
    daily: Array.isArray(daily) ? daily : [],
    heatmap: Array.isArray(heatmap) ? heatmap : [],
    byModel: Array.isArray(byModel) ? byModel : [],
    byProject: Array.isArray(byProject) ? byProject : [],
    topActivity: topActivity && typeof topActivity === 'object'
      ? {
          skills: Array.isArray(topActivity.skills) ? topActivity.skills : [],
          tools: Array.isArray(topActivity.tools) ? topActivity.tools : [],
          commands: Array.isArray(topActivity.commands) ? topActivity.commands : [],
        }
      : { skills: [], tools: [], commands: [] },
    integrity,
    quotaStrip,
  };
}

export function buildSessionsPayload({
  sessions = [],
  activeSessionId = null,
  total = 0,
} = {}) {
  return {
    ok: true,
    activeSessionId,
    total: Number.isFinite(total) ? total : sessions.length,
    sessions: Array.isArray(sessions) ? sessions : [],
  };
}

export function buildSessionAuditPayload({
  sessionId = null,
  title = '',
  model = null,
  contextWindow = { usedTokens: 0, maxTokens: 0, percent: 0 },
  segments = [],
  turns = [],
} = {}) {
  return {
    ok: true,
    sessionId,
    title,
    model,
    contextWindow,
    segments: Array.isArray(segments) ? segments : [],
    turns: Array.isArray(turns) ? turns : [],
  };
}

export function buildRequestLogsPayload({
  page = 1,
  pageSize = 50,
  total = 0,
  filters = {},
  rows = [],
} = {}) {
  return {
    ok: true,
    page,
    pageSize,
    total,
    filters,
    rows: Array.isArray(rows) ? rows : [],
  };
}

export function buildPricingPayload({
  checkedAt = 0,
  contextLimit = 200000,
  basis = 'custom',
  currency = 'USD',
  fxRate = 7.2,
  tiers = PRICING_TIERS,
  official = {},
  overrides = {},
  stale = false,
} = {}) {
  return {
    ok: true,
    checkedAt,
    contextLimit,
    basis,
    currency,
    fxRate,
    tiers: [...tiers],
    official,
    overrides,
    stale: Boolean(stale),
  };
}

export function buildDubiasPayload({
  enabled = true,
  target = null,
  job = null,
  bank = { loaded: false, date: null, modelCount: 0 },
  manualFallback = null,
} = {}) {
  if (job?.result?.decision && !DUBIAS_DECISIONS.includes(job.result.decision)) {
    throw new Error(`Invalid Dubias decision: ${job.result.decision}`);
  }
  return {
    ok: true,
    enabled: Boolean(enabled),
    target,
    job,
    bank,
    manualFallback,
  };
}

export function buildPreferencesPayload({
  preferences = {},
  modifiedKeys = [],
  revision = 0,
} = {}) {
  return {
    ok: true,
    preferences,
    modifiedKeys: Array.isArray(modifiedKeys) ? modifiedKeys : [],
    modifiedCount: Array.isArray(modifiedKeys) ? modifiedKeys.length : 0,
    revision,
  };
}

export function buildAccountsPayload({
  enabled = false,
  activeAccount = null,
  accounts = [],
  complianceNotice = 'Local manual switching only; opt-in and disabled by default.',
} = {}) {
  return {
    ok: true,
    enabled: Boolean(enabled),
    activeAccount,
    accounts: enabled && Array.isArray(accounts) ? accounts : [],
    complianceNotice,
  };
}

export function buildNativeI18nPayload({
  hostLocale = null,
  nativeChineseActive = false,
  uiLocalizationActive = false,
  swarmLocalizationActive = false,
  menuPatchSupported = false,
  menuPatchApplied = false,
} = {}) {
  return {
    ok: true,
    hostLocale,
    nativeChineseActive: Boolean(nativeChineseActive),
    uiLocalizationActive: Boolean(uiLocalizationActive),
    swarmLocalizationActive: Boolean(swarmLocalizationActive),
    menuPatchSupported: Boolean(menuPatchSupported),
    menuPatchApplied: Boolean(menuPatchApplied),
  };
}

export function buildWallpaperPayload({
  hasCustom = false,
  rev = 0,
  mimeType = null,
  url = null,
} = {}) {
  return {
    ok: true,
    hasCustom: Boolean(hasCustom),
    rev,
    mimeType,
    url,
  };
}

export function buildMigratePayload({
  legacyFound = false,
  artifacts = {},
  migrated = false,
  importedKeys = [],
  skippedKeys = [],
  wallpaperCopied = false,
  dataCopied = {
    usageFiles: 0,
    historyFiles: 0,
    insightsFiles: 0,
    pricingCatalog: false,
    quotaSnapshots: false,
    settings: false,
  },
} = {}) {
  return {
    ok: true,
    legacyFound: Boolean(legacyFound),
    artifacts,
    migrated: Boolean(migrated),
    importedKeys: Array.isArray(importedKeys) ? importedKeys : [],
    skippedKeys: Array.isArray(skippedKeys) ? skippedKeys : [],
    wallpaperCopied: Boolean(wallpaperCopied),
    dataCopied: {
      usageFiles: Number(dataCopied?.usageFiles) || 0,
      historyFiles: Number(dataCopied?.historyFiles) || 0,
      insightsFiles: Number(dataCopied?.insightsFiles) || 0,
      pricingCatalog: Boolean(dataCopied?.pricingCatalog),
      quotaSnapshots: Boolean(dataCopied?.quotaSnapshots),
      settings: Boolean(dataCopied?.settings),
    },
  };
}

export function buildRelaunchDebugPayload({
  debugPort = 9222,
  reachable = false,
  pid = null,
  relaunchSupported = true,
  relaunched = false,
} = {}) {
  return {
    ok: true,
    debugPort,
    reachable: Boolean(reachable),
    pid,
    relaunchSupported: Boolean(relaunchSupported),
    relaunched: Boolean(relaunched),
  };
}

export function buildIntegrationPayload({
  pluginId = PLUGIN_ID,
  version = PLUGIN_VERSION,
  sidecarPort = null,
  hostConnected = false,
  languageServerFound = false,
  autoCheckUpdates = false,
} = {}) {
  return {
    ok: true,
    pluginId,
    version,
    sidecarPort,
    hostConnected: Boolean(hostConnected),
    languageServerFound: Boolean(languageServerFound),
    autoCheckUpdates: Boolean(autoCheckUpdates),
  };
}

export function validatePayloadShape(payload, requiredKeys = ['ok']) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, missing: requiredKeys };
  }
  const missing = requiredKeys.filter((k) => !Object.hasOwn(payload, k));
  return { valid: missing.length === 0, missing };
}
