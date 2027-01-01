// Loopback-only HTTP server implementing all 14 API_ROUTES and plugin:// classic-script UI bundling.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  LOOPBACK_HOST,
  PANEL_THEMES,
  PLUGIN_ID,
  PLUGIN_VERSION,
  SECURITY_CSP_DIRECTIVES,
} from '../../shared/constants.mjs';
import {
  API_ROUTES,
  buildApiError,
  buildDubiasPayload,
  buildIntegrationPayload,
  buildPreferencesPayload,
  isLoopbackHost,
} from '../../shared/api-contract.mjs';
import { getLocaleBundle } from '../../shared/i18n.mjs';
import { platformPaths } from '../../shared/paths.mjs';
import {
  PreferencesStore,
  diffFromDefaults,
  exportPortablePreferences,
  parsePortablePreferences,
} from '../../shared/preferences-schema.mjs';
import { generatePanelCss, generatePresetCss } from '../../shared/theme-tokens.mjs';
import { AntigravityLsClient } from './telemetry/ls-client.mjs';
import { LedgerReader } from './telemetry/ledger-reader.mjs';
import { TelemetryAggregator } from './telemetry/aggregator.mjs';
import { AccountsService } from './services/accounts-service.mjs';
import { DebugRelaunchService } from './services/debug-relaunch-service.mjs';
import { MigrateService } from './services/migrate-service.mjs';
import { NativeI18nService } from './services/native-i18n-service.mjs';
import { UpdateService } from './services/update-service.mjs';
import { MAX_WALLPAPER_BYTES, WallpaperService } from './services/wallpaper-service.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const DEFAULT_UI_DIR = join(HERE, 'ui');
const CSP_HEADER = SECURITY_CSP_DIRECTIVES.join('; ');
const MAX_JSON_BODY = 512 * 1024;
const MAX_WALLPAPER_BODY = Math.ceil((MAX_WALLPAPER_BYTES * 4) / 3) + 65536;

const DEFAULT_UI_CSS = ['styles/tokens.css', 'styles/layout.css', 'styles/settings.css'];
const DEFAULT_UI_JS = [
  'icons.js',
  'i18n-client.js',
  'api-client.js',
  'state.js',
  'views/overview-view.js',
  'views/session-view.js',
  'views/requests-view.js',
  'views/quota-view.js',
  'views/fingerprint-view.js',
  'views/settings-view.js',
  'app.js',
];

function extractHostWithoutPort(hostHeader) {
  if (typeof hostHeader !== 'string') return '';
  const trimmed = hostHeader.trim();
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    return close > 0 ? trimmed.slice(1, close) : '';
  }
  const colon = trimmed.lastIndexOf(':');
  return colon > 0 ? trimmed.slice(0, colon) : trimmed;
}

function readRawBuffer(req, maxBytes = MAX_WALLPAPER_BYTES) {
  return new Promise((resolveBuf, rejectBuf) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBuf(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBuf(Buffer.concat(chunks, total)));
    req.on('error', rejectBuf);
  });
}

function readBody(req, maxBytes = MAX_JSON_BODY) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks, total).toString('utf8')));
    req.on('error', rejectBody);
  });
}

async function readJsonBody(req, maxBytes = MAX_JSON_BODY) {
  const text = await readBody(req, maxBytes);
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Object.assign(new Error('JSON body must be an object'), { status: 400 });
    }
    return parsed;
  } catch (err) {
    if (err.status) throw err;
    throw Object.assign(new Error('Invalid JSON request body'), { status: 400 });
  }
}

function isAllowedLocalOrigin(origin) {
  if (typeof origin !== 'string' || !origin) return false;
  if (origin === 'null') return true;
  if (/^(?:vscode-file|vscode-webview|app|file|plugin|antigravity):\/\//i.test(origin)) return true;
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && isLoopbackHost(u.hostname);
  } catch {
    return false;
  }
}

function corsHeadersFor(req) {
  const origin = req?.headers?.origin;
  if (!isAllowedLocalOrigin(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, X-Sidecar-Token',
    'Access-Control-Max-Age': '600',
  };
}

function applySecurityHeaders(res, extraHeaders = {}) {
  res.setHeader('Content-Security-Policy', CSP_HEADER);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  applySecurityHeaders(res, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  res.statusCode = status;
  res.end(body);
}

function sendText(res, status, contentType, text, extraHeaders = {}) {
  applySecurityHeaders(res, { 'Content-Type': contentType, ...extraHeaders });
  res.statusCode = status;
  res.end(text);
}

function createFallbackDubiasService() {
  return {
    getState() {
      return buildDubiasPayload({ enabled: true, job: null, bank: { loaded: false, date: null, modelCount: 0 } });
    },
    async handleAction(body = {}) {
      const action = body?.action;
      if (action === 'manual-challenges') {
        return buildDubiasPayload({
          enabled: true,
          manualFallback: {
            challenges: [
              { id: 1, prompt: 'Generate 300 random integers between 1 and 355 separated by spaces.', expected_count: 300 },
              { id: 2, prompt: 'Generate 300 random integers between 1 and 355 separated by spaces.', expected_count: 300 },
              { id: 3, prompt: 'Generate 300 random integers between 1 and 355 separated by spaces.', expected_count: 300 },
            ],
          },
        });
      }
      return buildDubiasPayload({ enabled: true, job: { status: action === 'stop' ? 'stopped' : 'idle' } });
    },
    dispose() {},
  };
}

async function loadOptionalService(relativePath, exportName, factoryArgs, fallbackFactory) {
  const fullPath = join(HERE, relativePath);
  if (!existsSync(fullPath)) return fallbackFactory();
  try {
    const mod = await import(pathToFileURL(fullPath).href);
    if (typeof mod[exportName] === 'function') {
      return await mod[exportName](factoryArgs);
    }
  } catch {
    // Clean fallback during isolated testing or partial builds.
  }
  return fallbackFactory();
}

async function loadUiManifest(uiDir) {
  const manifestPath = join(uiDir, 'manifest.mjs');
  if (existsSync(manifestPath)) {
    try {
      const mod = await import(`${pathToFileURL(manifestPath).href}?t=${Date.now()}`);
      return {
        cssFiles: Array.isArray(mod.UI_CSS_FILES) ? mod.UI_CSS_FILES : DEFAULT_UI_CSS,
        jsFiles: Array.isArray(mod.UI_JS_FILES) ? mod.UI_JS_FILES : DEFAULT_UI_JS,
      };
    } catch {}
  }
  return { cssFiles: DEFAULT_UI_CSS, jsFiles: DEFAULT_UI_JS };
}

async function readConcatenatedFiles(baseDir, relFiles) {
  const parts = [];
  for (const rel of relFiles) {
    const full = resolve(baseDir, rel);
    if (!full.startsWith(resolve(baseDir))) continue;
    try {
      parts.push(`/* === ${rel} === */\n${await readFile(full, 'utf8')}`);
    } catch {
      // Skip missing optional UI chunk.
    }
  }
  return parts.join('\n\n');
}

function buildThemeCss() {
  const presets = PANEL_THEMES.map((id) => generatePresetCss(id)).filter(Boolean).join('\n');
  return `${generatePanelCss()}\n${presets}\n`;
}

const FALLBACK_INDEX_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AGY PowerDashboard</title>
  <link rel="stylesheet" href="/theme.css">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <div id="app">AGY PowerDashboard</div>
  <script defer src="/app.js"></script>
</body>
</html>
`;

export async function createPanelServer({
  paths = platformPaths(),
  uiDir = DEFAULT_UI_DIR,
  preferencesStore = null,
  lsClient = null,
  ledgerReader = null,
  dubiasService = null,
  accountsService = null,
  nativeI18nService = null,
  wallpaperService = null,
  migrateService = null,
  debugRelaunchService = null,
  updateService = null,
  cdpBridge = null,
  legacyOptions = {},
} = {}) {
  const prefsStore = preferencesStore || new PreferencesStore({ file: paths.preferencesFile });
  const ls = lsClient || new AntigravityLsClient({ paths: () => paths });
  const reader = ledgerReader || new LedgerReader({ dataDir: paths.dataDir });
  const wpService = wallpaperService || new WallpaperService({ dir: paths.wallpaperDir });
  const acctsService = accountsService || new AccountsService({ accountsDir: paths.accountsDir });
  const i18nService = nativeI18nService || new NativeI18nService({ dataDir: paths.dataDir, preferencesStore: prefsStore });
  const migService = migrateService || new MigrateService({
    targetPaths: paths,
    legacyOptions,
    preferencesStore: prefsStore,
    wallpaperService: wpService,
  });
  const relaunchService = debugRelaunchService || new DebugRelaunchService({ paths });
  const updService = updateService || new UpdateService({
    stateDir: paths.stateDir,
    pluginInstallDir: paths.pluginInstallDir,
    preferencesStore: prefsStore,
  });

  const aggregator = new TelemetryAggregator({
    lsClient: ls,
    ledgerReader: reader,
    preferencesStore: prefsStore,
  });

  const dubias = dubiasService || await loadOptionalService(
    './dubias/dubias-service.mjs',
    'createDubiasService',
    {
      paths,
      getTargetContext: async () => {
        const metrics = await aggregator.getMetrics().catch(() => null);
        return { model: metrics?.model || null, connected: Boolean(metrics?.connected) };
      },
      getAvailableModels: async () => {
        try {
          const st = await ls.getUserStatus();
          const list = Array.isArray(st?.rawModels) ? st.rawModels : [];
          return list
            .filter((m) => m && typeof m.id === 'string' && m.id.trim())
            .map((m) => {
              const label = String(m.label || m.id).trim();
              const family = /claude|sonnet|opus|haiku/i.test(label)
                ? 'Claude'
                : /orchestrator/i.test(label)
                  ? 'Orchestrator'
                  : /gemini|neon|carbon|helium|hydrogen|argon/i.test(label)
                    ? 'Gemini'
                    : 'Other';
              return { id: m.id.trim(), label, family };
            });
        } catch {
          return [];
        }
      },
      callLsRpc: (rpcPathOrService, payloadOrMethod, optsOrBody, maybeOpts) => {
        if (typeof rpcPathOrService === 'string' && rpcPathOrService.startsWith('/')) {
          const lastSlash = rpcPathOrService.lastIndexOf('/');
          const prefix = rpcPathOrService.slice(0, lastSlash + 1);
          const method = rpcPathOrService.slice(lastSlash + 1);
          if (prefix.includes('ConversationService')) {
            return ls.callConversation(method, payloadOrMethod, optsOrBody);
          }
          return ls.call(method, payloadOrMethod, optsOrBody);
        }
        if (rpcPathOrService === 'conversation') {
          return ls.callConversation(payloadOrMethod, optsOrBody, maybeOpts);
        }
        return ls.call(payloadOrMethod, optsOrBody, maybeOpts);
      },
    },
    createFallbackDubiasService,
  );

  let boundPort = null;

  const handler = async (req, res) => {
    try {
      // Strict loopback Host validation (DNS rebinding protection).
      // Also accept Antigravity plugin:// proxy Host authority when arriving over loopback socket.
      const hostOnly = extractHostWithoutPort(req.headers.host || '');
      const remoteAddr = req.socket?.remoteAddress || '';
      const isPluginProxyHost = hostOnly.startsWith(`${PLUGIN_ID}--panel-`) && isLoopbackHost(remoteAddr);
      if (!isLoopbackHost(hostOnly) && !isPluginProxyHost) {
        return sendJson(res, 403, buildApiError('FORBIDDEN', 'Loopback Host header required', { status: 403 }));
      }

      const url = new URL(req.url || '/', `http://${LOOPBACK_HOST}`);
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();
      const cors = corsHeadersFor(req);
      for (const [k, v] of Object.entries(cors)) {
        res.setHeader(k, v);
      }

      if (method === 'OPTIONS') {
        applySecurityHeaders(res);
        res.statusCode = 204;
        res.end();
        return;
      }

      if (method === 'GET' && pathname === '/healthz') {
        return sendJson(res, 200, { ok: true, pluginId: PLUGIN_ID, version: PLUGIN_VERSION });
      }

      // --- Static & Bundled UI Assets (plugin:// safe classic scripts) ---
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const idxPath = join(uiDir, 'index.html');
        const html = existsSync(idxPath) ? await readFile(idxPath, 'utf8') : FALLBACK_INDEX_HTML;
        return sendText(res, 200, 'text/html; charset=utf-8', html);
      }

      if (method === 'GET' && pathname === '/theme.css') {
        return sendText(res, 200, 'text/css; charset=utf-8', buildThemeCss());
      }

      if (method === 'GET' && pathname === '/styles.css') {
        const { cssFiles } = await loadUiManifest(uiDir);
        const css = await readConcatenatedFiles(uiDir, cssFiles);
        return sendText(res, 200, 'text/css; charset=utf-8', css);
      }

      if (method === 'GET' && pathname === '/app.js') {
        const { jsFiles } = await loadUiManifest(uiDir);
        const combined = await readConcatenatedFiles(uiDir, jsFiles);
        const wrapped = `(function(){\n'use strict';\n${combined}\n})();\n`;
        return sendText(res, 200, 'application/javascript; charset=utf-8', wrapped);
      }

      if (method === 'GET' && pathname === '/i18n.json') {
        const prefs = await prefsStore.get().catch(() => ({}));
        const lang = url.searchParams.get('lang') || prefs.language || 'zh-CN';
        return sendJson(res, 200, getLocaleBundle(lang));
      }

      // --- 14 Frozen API_ROUTES ---
      if (pathname === API_ROUTES.METRICS) {
        if (method !== 'GET') return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'GET required', { status: 405 }));
        const forceQuota = url.searchParams.get('force') === '1';
        const rawCid = url.searchParams.get('conversationId') || null;
        const strictConversation = url.searchParams.get('strict') === '1' || rawCid === 'none';
        const conversationId = rawCid === 'none' ? null : rawCid;
        const [payload, updateInfo] = await Promise.all([
          aggregator.getMetrics({ conversationId, strictConversation, forceQuota }),
          updService.getStatus().catch(() => null),
        ]);
        return sendJson(res, 200, updateInfo ? { ...payload, update: updateInfo } : payload);
      }

      if (pathname === API_ROUTES.OVERVIEW) {
        if (method !== 'GET') return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'GET required', { status: 405 }));
        const prefs = await prefsStore.get().catch(() => ({}));
        const payload = await aggregator.getOverview({
          range: url.searchParams.get('range') || prefs.defaultRange || 'cycle',
          scope: url.searchParams.get('scope') || prefs.usageScope || 'local',
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to'),
        });
        return sendJson(res, 200, payload);
      }

      if (pathname === API_ROUTES.SESSIONS) {
        if (method !== 'GET') return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'GET required', { status: 405 }));
        return sendJson(res, 200, await aggregator.getSessions());
      }

      if (pathname === API_ROUTES.SESSION_AUDIT) {
        if (method !== 'GET') return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'GET required', { status: 405 }));
        return sendJson(res, 200, await aggregator.getSessionAudit({ sessionId: url.searchParams.get('sessionId') }));
      }

      if (pathname === API_ROUTES.REQUEST_LOGS) {
        if (method !== 'GET') return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'GET required', { status: 405 }));
        return sendJson(
          res,
          200,
          await aggregator.getRequestLogs({
            page: Number(url.searchParams.get('page')) || 1,
            pageSize: Number(url.searchParams.get('pageSize')) || 50,
            model: url.searchParams.get('model') || '',
            project: url.searchParams.get('project') || '',
            q: url.searchParams.get('q') || '',
            anomalyOnly: url.searchParams.get('anomalyOnly') === '1',
          }),
        );
      }

      if (pathname === API_ROUTES.DUBIAS) {
        if (method === 'GET') return sendJson(res, 200, await dubias.getState());
        if (method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await dubias.handleAction(body));
        }
        return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Unsupported method', { status: 405 }));
      }

      if (pathname === API_ROUTES.PREFERENCES) {
        if (method === 'GET') {
          const prefs = await prefsStore.get();
          return sendJson(res, 200, buildPreferencesPayload({
            preferences: prefs,
            modifiedKeys: diffFromDefaults(prefs),
            revision: prefs.revision || 0,
          }));
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const saved = await prefsStore.set(body);
          void cdpBridge?.pushPreferences?.(saved).catch(() => {});
          return sendJson(res, 200, buildPreferencesPayload({
            preferences: saved,
            modifiedKeys: diffFromDefaults(saved),
            revision: saved.revision || 0,
          }));
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const action = body.action;
          if (action === 'resetGroup') {
            const saved = await prefsStore.resetGroup(body.group);
            void cdpBridge?.pushPreferences?.(saved).catch(() => {});
            return sendJson(res, 200, buildPreferencesPayload({
              preferences: saved,
              modifiedKeys: diffFromDefaults(saved),
              revision: saved.revision || 0,
            }));
          }
          if (action === 'resetAll') {
            const saved = await prefsStore.resetAll();
            void cdpBridge?.pushPreferences?.(saved).catch(() => {});
            return sendJson(res, 200, buildPreferencesPayload({
              preferences: saved,
              modifiedKeys: diffFromDefaults(saved),
              revision: saved.revision || 0,
            }));
          }
          if (action === 'export') {
            const prefs = await prefsStore.get();
            return sendJson(res, 200, { ok: true, export: exportPortablePreferences(prefs) });
          }
          if (action === 'import') {
            const patch = parsePortablePreferences(body.payload ?? body.data);
            const saved = await prefsStore.set(patch);
            void cdpBridge?.pushPreferences?.(saved).catch(() => {});
            return sendJson(res, 200, buildPreferencesPayload({
              preferences: saved,
              modifiedKeys: diffFromDefaults(saved),
              revision: saved.revision || 0,
            }));
          }
          return sendJson(res, 400, buildApiError('BAD_REQUEST', 'Unknown preferences action', { status: 400 }));
        }
        return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Unsupported method', { status: 405 }));
      }

      if (pathname === API_ROUTES.ACCOUNTS) {
        const prefs = await prefsStore.get().catch(() => ({}));
        const enabled = prefs.accountSwitcher === true;
        if (method === 'GET') {
          return sendJson(res, 200, await acctsService.getStatus({ enabled }));
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const result = await acctsService.handleAction(body, { enabled });
          return sendJson(res, result.status, result.payload);
        }
        return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Unsupported method', { status: 405 }));
      }

      if (pathname === API_ROUTES.NATIVE_I18N) {
        if (method === 'GET') return sendJson(res, 200, await i18nService.getStatus());
        if (method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await i18nService.handleAction(body));
        }
        return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Unsupported method', { status: 405 }));
      }

      if (pathname === API_ROUTES.WALLPAPER) {
        if (method === 'GET') {
          const wantsMeta = url.searchParams.get('meta') === '1';
          const wantsRaw = !wantsMeta && (url.searchParams.get('raw') === '1' || url.searchParams.has('v') || url.searchParams.has('rev'));
          if (wantsRaw) {
            const item = await wpService.read();
            if (!item) return sendJson(res, 404, buildApiError('NOT_FOUND', 'No custom wallpaper stored', { status: 404 }));
            applySecurityHeaders(res, {
              'Content-Type': item.mime,
              'Cache-Control': (url.searchParams.get('v') || url.searchParams.get('rev')) ? 'private, max-age=31536000, immutable' : 'no-store',
            });
            res.statusCode = 200;
            res.end(item.buffer);
            return;
          }
          return sendJson(res, 200, await wpService.getMetadata());
        }
        if (method === 'POST') {
          const contentType = String(req.headers['content-type'] || '').toLowerCase();
          let stored;
          if (contentType.startsWith('image/')) {
            const buf = await readRawBuffer(req, MAX_WALLPAPER_BYTES);
            stored = await wpService.saveBuffer(buf);
          } else {
            const body = await readJsonBody(req, MAX_WALLPAPER_BODY);
            stored = await wpService.saveFromBase64(body.dataBase64 || body.data || '');
          }
          const cur = await prefsStore.get().catch(() => ({}));
          const wp = cur.panelWallpaper || {};
          await prefsStore.set({
            panelWallpaper: {
              type: 'custom',
              scrim: wp.scrim ?? 68,
              blur: wp.blur ?? 4,
              cardOpacity: wp.cardOpacity ?? 82,
              rev: stored.rev,
            },
          });
          return sendJson(res, 200, await wpService.getMetadata());
        }
        if (method === 'DELETE') {
          await wpService.remove();
          const cur = await prefsStore.get().catch(() => ({}));
          const wp = cur.panelWallpaper || {};
          await prefsStore.set({
            panelWallpaper: {
              type: 'none',
              scrim: wp.scrim ?? 68,
              blur: wp.blur ?? 4,
              cardOpacity: wp.cardOpacity ?? 82,
              rev: 0,
            },
          });
          return sendJson(res, 200, await wpService.getMetadata());
        }
        return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Unsupported method', { status: 405 }));
      }

      if (pathname === API_ROUTES.MIGRATE) {
        if (method === 'GET') return sendJson(res, 200, await migService.discover());
        if (method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          return sendJson(res, 200, await migService.migrate({ force: body.force === true }));
        }
        return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Unsupported method', { status: 405 }));
      }

      if (pathname === API_ROUTES.RELAUNCH_DEBUG) {
        if (method === 'GET') return sendJson(res, 200, await relaunchService.probe());
        if (method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await relaunchService.relaunch({
            confirmed: body.confirmed === true || body.confirm === true,
            debugPort: body.debugPort,
          }));
        }
        return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Unsupported method', { status: 405 }));
      }

      if (pathname === API_ROUTES.INTEGRATION) {
        const prefs = await prefsStore.get().catch(() => ({}));
        if (method === 'GET') {
          const updateInfo = await updService.getStatus().catch(() => null);
          return sendJson(res, 200, buildIntegrationPayload({
            pluginId: PLUGIN_ID,
            version: PLUGIN_VERSION,
            sidecarPort: boundPort,
            hostConnected: Boolean(cdpBridge?.connected),
            languageServerFound: Boolean(ls.server),
            autoCheckUpdates: prefs.autoCheckUpdates !== false,
            update: updateInfo,
          }));
        }
        if (method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          if (body.action === 'reconnectCdp' && cdpBridge) {
            await cdpBridge.connectAndInject().catch(() => {});
          }
          if (body.action === 'discoverLs') {
            await ls.discover(true).catch(() => {});
          }
          let updateInfo = null;
          if (body.action === 'checkUpdates') {
            updateInfo = await updService.check({ force: true }).catch(() => null);
          } else if (body.action === 'applyUpdate') {
            updateInfo = await updService.applyUpdate().catch(() => null);
          } else if (body.action === 'acknowledgeUpdate') {
            updateInfo = await updService.acknowledge(body.version || null).catch(() => null);
          } else {
            updateInfo = await updService.getStatus().catch(() => null);
          }
          return sendJson(res, 200, buildIntegrationPayload({
            pluginId: PLUGIN_ID,
            version: PLUGIN_VERSION,
            sidecarPort: boundPort,
            hostConnected: Boolean(cdpBridge?.connected),
            languageServerFound: Boolean(ls.server),
            autoCheckUpdates: prefs.autoCheckUpdates !== false,
            update: updateInfo,
          }));
        }
        return sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Unsupported method', { status: 405 }));
      }

      return sendJson(res, 404, buildApiError('NOT_FOUND', `Route not found: ${pathname}`, { status: 404 }));
    } catch (err) {
      const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 400;
      return sendJson(res, status, buildApiError(status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST', err?.message || 'Request failed', { status }));
    }
  };

  const server = createServer(handler);

  return {
    server,
    services: {
      preferencesStore: prefsStore,
      lsClient: ls,
      ledgerReader: reader,
      aggregator,
      dubiasService: dubias,
      accountsService: acctsService,
      nativeI18nService: i18nService,
      wallpaperService: wpService,
      migrateService: migService,
      debugRelaunchService: relaunchService,
      updateService: updService,
    },
    listen(port = 0) {
      return new Promise((resolveListen, rejectListen) => {
        server.once('error', rejectListen);
        server.listen(port, LOOPBACK_HOST, () => {
          server.removeListener('error', rejectListen);
          const addr = server.address();
          boundPort = typeof addr === 'object' && addr ? addr.port : port;
          resolveListen({ host: LOOPBACK_HOST, port: boundPort });
        });
      });
    },
    async close() {
      await Promise.allSettled([
        Promise.resolve(aggregator?.stopBackgroundSync?.()),
        Promise.resolve(aggregator?.ledgerWriter?.flush?.()),
        Promise.resolve(dubias?.dispose?.()),
        Promise.resolve(updService?.stopScheduler?.()),
        Promise.resolve(cdpBridge?.stop?.()),
      ]);
      await new Promise((resolveClose) => server.close(() => resolveClose()));
    },
  };
}
