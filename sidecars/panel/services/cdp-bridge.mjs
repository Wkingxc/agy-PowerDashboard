// Loopback CDP bridge: discovers Antigravity Desktop renderer target, injects host scripts
// (inline-layout-engine, inline-bar, sidebar-shell, host-i18n-bridge + inline-bar.css) with
// shared theme tokens & i18n, pushes live metrics/preferences, and relays navigation/updates.
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { DEFAULT_DEBUG_PORT, LOOPBACK_HOST } from '../../../shared/constants.mjs';
import { getLocaleBundle } from '../../../shared/i18n.mjs';
import { platformPaths } from '../../../shared/paths.mjs';
import { generateBarShadowCss } from '../../../shared/theme-tokens.mjs';

const LOOPBACK_SET = new Set(['127.0.0.1', 'localhost', '[::1]']);
const BINDING_NAME = '__apdHostBridgeCallV1';

function isValidLoopbackTarget(target, expectedPort) {
  try {
    const page = new URL(target.url);
    const ws = new URL(target.webSocketDebuggerUrl);
    return (
      target.type === 'page'
      && ['http:', 'https:'].includes(page.protocol)
      && LOOPBACK_SET.has(page.hostname)
      && ws.protocol === 'ws:'
      && LOOPBACK_SET.has(ws.hostname)
      && Number(ws.port) === expectedPort
    );
  } catch {
    return false;
  }
}

function httpGetJson(port, path) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: LOOPBACK_HOST, port, path, method: 'GET' }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        body += c;
        if (body.length > 1048576) req.destroy(new Error('CDP discovery response too large'));
      });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`CDP discovery HTTP ${res.statusCode}`));
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(2000, () => req.destroy(new Error('CDP discovery timeout')));
    req.end();
  });
}

async function readOptionalFile(file) {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return '';
  }
}

export class CdpBridge {
  constructor({
    repoRoot,
    paths = platformPaths(),
    sidecarPort = null,
    panelUrl = null,
    preferencesStore = null,
    onNavigate = null,
    onPreferencePatch = null,
    getMetrics = null,
    WebSocketImpl = globalThis.WebSocket,
  } = {}) {
    this.repoRoot = repoRoot;
    this.paths = paths;
    this.sidecarPort = sidecarPort;
    this.panelUrl = panelUrl || (sidecarPort ? `http://${LOOPBACK_HOST}:${sidecarPort}/` : null);
    this.preferencesStore = preferencesStore;
    this.onNavigate = onNavigate;
    this.onPreferencePatch = onPreferencePatch;
    this.getMetrics = getMetrics;
    this.WebSocketImpl = WebSocketImpl;

    this.ws = null;
    this.connected = false;
    this.nextId = 0;
    this.pending = new Map();
    this._pollTimer = null;
    this._stopped = false;
  }

  async discoverTargets() {
    let port = DEFAULT_DEBUG_PORT;
    try {
      const text = await readFile(join(this.paths.profile, 'DevToolsActivePort'), 'utf8');
      const parsed = Number(text.split(/\r?\n/)[0]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) port = parsed;
    } catch {}
    const targets = await httpGetJson(port, '/json/list');
    if (!Array.isArray(targets)) return [];
    return targets.filter((t) => isValidLoopbackTarget(t, port));
  }

  async buildInjectionBundle(prefs = {}) {
    const hostDir = join(this.repoRoot, 'host');
    const [layoutJs, barJs, sidebarJs, i18nBridgeJs, barCss] = await Promise.all([
      readOptionalFile(join(hostDir, 'inline-layout-engine.js')),
      readOptionalFile(join(hostDir, 'inline-bar.js')),
      readOptionalFile(join(hostDir, 'sidebar-shell.js')),
      readOptionalFile(join(hostDir, 'host-i18n-bridge.js')),
      readOptionalFile(join(hostDir, 'inline-bar.css')),
    ]);

    const localeBundle = getLocaleBundle(prefs.language || 'zh-CN');
    const shadowThemeCss = generateBarShadowCss();
    const combinedCss = `${shadowThemeCss}\n${barCss}`;

    const bootstrapConfig = {
      sidecarUrl: this.sidecarPort ? `http://${LOOPBACK_HOST}:${this.sidecarPort}` : null,
      panelUrl: this.panelUrl || (this.sidecarPort ? `http://${LOOPBACK_HOST}:${this.sidecarPort}/` : null),
      binding: BINDING_NAME,
      preferences: prefs,
      i18n: localeBundle,
      barCss: combinedCss,
    };

    return [
      '(function(){',
      '  "use strict";',
      '  try { window.__apdInlineBar && window.__apdInlineBar.dispose && window.__apdInlineBar.dispose(); } catch {}',
      '  try { window.__apdSidebarShell && window.__apdSidebarShell.dispose && window.__apdSidebarShell.dispose(); } catch {}',
      '  try { window.__apdHostBridge && window.__apdHostBridge.dispose && window.__apdHostBridge.dispose(); } catch {}',
      `  const __cfg = ${JSON.stringify(bootstrapConfig)};`,
      '  window.__APD_BOOTSTRAP__ = __cfg;',
      '  window.__apdPanelUrl = __cfg.panelUrl || __cfg.sidecarUrl;',
      '  window.__apdSidecarUrl = __cfg.sidecarUrl;',
      '  window.__apdInlineBarCss = __cfg.barCss;',
      '  window.__APD_SEND__ = function(type, payload) {',
      `    try { if (typeof window.${BINDING_NAME} === 'function') window.${BINDING_NAME}(JSON.stringify({ type, payload })); } catch {}`,
      '  };',
      layoutJs,
      barJs,
      sidebarJs,
      i18nBridgeJs,
      '  if (!window.__apdBridgeEventsWired) {',
      '    window.__apdBridgeEventsWired = true;',
      '    window.addEventListener("apd:metrics", function(e) {',
      '      try { window.__apdInlineBar && window.__apdInlineBar.updateMetrics && window.__apdInlineBar.updateMetrics(e.detail); } catch {}',
      '    });',
      '    window.addEventListener("apd:preferences", function(e) {',
      '      try { window.__apdInlineBar && window.__apdInlineBar.updatePreferences && window.__apdInlineBar.updatePreferences(e.detail); } catch {}',
      '    });',
      '  }',
      '  try { window.__apdInlineBar && window.__apdInlineBar.updatePreferences && window.__apdInlineBar.updatePreferences(__cfg.preferences); } catch {}',
      '})();',
    ].join('\n');
  }

  _sendCdp(method, params = {}) {
    if (!this.connected || !this.ws || this.ws.readyState !== 1) {
      return Promise.reject(new Error('CDP not connected'));
    }
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command ${method} timed out`));
      }, 5000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async _handleBindingCall(payloadStr) {
    let msg;
    try {
      msg = JSON.parse(payloadStr);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'navigate' && typeof msg.payload?.tab === 'string') {
      this.onNavigate?.(msg.payload.tab);
    } else if (msg.type === 'patchPreferences' && msg.payload && typeof msg.payload === 'object') {
      if (this.onPreferencePatch) {
        await this.onPreferencePatch(msg.payload).catch(() => {});
      }
    } else if (msg.type === 'requestMetrics' && this.getMetrics) {
      const conversationId = typeof msg.payload?.conversationId === 'string' ? msg.payload.conversationId : null;
      const metrics = await this.getMetrics({ conversationId, strictConversation: true }).catch(() => null);
      if (metrics) await this.pushMetrics(metrics).catch(() => {});
    }
  }

  async readActiveConversationId() {
    if (!this.connected) return null;
    try {
      const res = await this._sendCdp('Runtime.evaluate', {
        expression: `(() => {
          const m = String(location.pathname || '').match(/\\/c\\/([0-9a-f-]{36})/i);
          if (m) return m[1].toLowerCase();
          const views = Array.from(document.querySelectorAll('[data-testid="conversation-view"][data-cascade-id]'));
          for (const el of views) {
            if (el.closest('[hidden],[inert]')) continue;
            const r = el.getBoundingClientRect();
            if (!r || r.width <= 0 || r.height <= 0) continue;
            const id = el.getAttribute('data-cascade-id');
            if (id && /^[0-9a-f-]{36}$/i.test(id)) return id.toLowerCase();
          }
          return null;
        })()`,
        returnByValue: true,
      });
      const val = res?.result?.value;
      return typeof val === 'string' && /^[0-9a-f-]{36}$/i.test(val) ? val.toLowerCase() : null;
    } catch {
      return null;
    }
  }

  async connectAndInject() {
    if (!this.WebSocketImpl || this._stopped) return false;
    const targets = await this.discoverTargets().catch(() => []);
    if (!targets.length) return false;
    const target = targets[0];

    await new Promise((resolve, reject) => {
      const ws = new this.WebSocketImpl(target.webSocketDebuggerUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('CDP WebSocket open timeout'));
      }, 5000);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        this.connected = true;
        resolve();
      }, { once: true });

      ws.addEventListener('error', () => {
        clearTimeout(timer);
        this.connected = false;
        reject(new Error('CDP WebSocket error'));
      }, { once: true });

      ws.addEventListener('close', () => {
        this.connected = false;
        for (const item of this.pending.values()) {
          clearTimeout(item.timer);
          item.reject(new Error('CDP closed'));
        }
        this.pending.clear();
      });

      ws.addEventListener('message', (event) => {
        try {
          const data = JSON.parse(String(event.data || ''));
          if (data.id && this.pending.has(data.id)) {
            const item = this.pending.get(data.id);
            this.pending.delete(data.id);
            clearTimeout(item.timer);
            if (data.error) item.reject(new Error(data.error.message || 'CDP error'));
            else item.resolve(data.result || {});
          } else if (data.method === 'Runtime.bindingCalled' && data.params?.name === BINDING_NAME) {
            void this._handleBindingCall(data.params.payload);
          }
        } catch {}
      });
    });

    await this._sendCdp('Runtime.enable');
    await this._sendCdp('Runtime.addBinding', { name: BINDING_NAME });
    const prefs = await this.preferencesStore?.get().catch(() => ({})) || {};
    const source = await this.buildInjectionBundle(prefs);
    await this._sendCdp('Runtime.evaluate', { expression: source, awaitPromise: false });
    return true;
  }

  async pushMetrics(metrics) {
    if (!this.connected) return false;
    const expr = `try { window.dispatchEvent(new CustomEvent('apd:metrics', { detail: ${JSON.stringify(metrics)} })); } catch {}`;
    await this._sendCdp('Runtime.evaluate', { expression: expr });
    return true;
  }

  async pushPreferences(prefs) {
    if (!this.connected) return false;
    const expr = `try { window.dispatchEvent(new CustomEvent('apd:preferences', { detail: ${JSON.stringify(prefs)} })); } catch {}`;
    await this._sendCdp('Runtime.evaluate', { expression: expr });
    return true;
  }

  startBackgroundLoop(intervalMs = 2500) {
    if (this._pollTimer) return;
    this._stopped = false;
    let lastPrefsRev = -1;
    const tick = async () => {
      if (this._stopped) return;
      if (!this.connected) {
        await this.connectAndInject().catch(() => {});
      }
      if (this.connected) {
        try {
          const prefs = await this.preferencesStore?.get().catch(() => null);
          if (prefs && typeof prefs.revision === 'number' && prefs.revision !== lastPrefsRev) {
            lastPrefsRev = prefs.revision;
            await this.pushPreferences(prefs).catch(() => {});
          }
        } catch {}
        if (this.getMetrics) {
          const conversationId = await this.readActiveConversationId().catch(() => null);
          const metrics = await this.getMetrics({ conversationId, strictConversation: true }).catch(() => null);
          if (metrics) await this.pushMetrics(metrics).catch(() => {});
        }
      }
    };
    void tick();
    this._pollTimer = setInterval(tick, intervalMs);
    this._pollTimer.unref?.();
  }

  stop() {
    this._stopped = true;
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    this.connected = false;
    try { this.ws?.close(); } catch {}
    this.ws = null;
  }
}
