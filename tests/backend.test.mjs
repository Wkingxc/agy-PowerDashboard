import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { API_ROUTES, API_ROUTE_LIST } from '../shared/api-contract.mjs';
import { LOOPBACK_HOST, SECURITY_CSP_DIRECTIVES } from '../shared/constants.mjs';
import { platformPaths } from '../shared/paths.mjs';
import { createPanelServer } from '../sidecars/panel/server.mjs';
import { httpLogPorts, parseQuotaSummary } from '../sidecars/panel/telemetry/ls-client.mjs';
import { LedgerReader } from '../sidecars/panel/telemetry/ledger-reader.mjs';
import { TelemetryAggregator } from '../sidecars/panel/telemetry/aggregator.mjs';
import { UpdateService, UPDATE_CHECK_INTERVAL_MS, compareSemver } from '../sidecars/panel/services/update-service.mjs';

const execFileAsync = promisify(execFile);
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Minimal valid 1x1 transparent PNG
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function sha256(str) {
  return createHash('sha256').update(str).digest('hex');
}

function httpCall(port, { method = 'GET', path = '/', host = `127.0.0.1:${port}`, headers: extraHeaders = null, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const headers = { Host: host, ...(extraHeaders || {}) };
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = request({ hostname: LOOPBACK_HOST, port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        resolve({ status: res.statusCode, headers: res.headers, buf, text, json });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.end(payload);
    else req.end();
  });
}

async function createTempEnv() {
  const root = await mkdtemp(join(tmpdir(), 'apd-backend-test-'));
  const home = join(root, 'home');
  const local = join(home, 'AppData', 'Local');
  const env = {
    LOCALAPPDATA: local,
    APPDATA: join(home, 'AppData', 'Roaming'),
    XDG_DATA_HOME: local,
    XDG_CONFIG_HOME: join(home, '.config'),
    AGY_POWERDASHBOARD_STATE_DIR: join(local, 'AGYPowerDashboard'),
    ANTIGRAVITY_EXECUTABLE_DATA_DIR: join(home, '.gemini', 'antigravity', 'sidecar_data', 'agy-powerdashboard', 'panel', 'data'),
  };
  const paths = platformPaths({ platform: process.platform, home, env });
  const legacyOptions = { platform: process.platform, home, env };
  return { root, home, local, env, paths, legacyOptions };
}

function createMockLsClient() {
  return {
    server: null,
    async discover() { throw new Error('offline in test'); },
    async getUserStatus() { throw new Error('offline in test'); },
    async getQuotaSummary() { return []; },
    async getAllCascadeTrajectories() { return { trajectorySummaries: {} }; },
    async getCascadeTrajectorySteps() { return { steps: [] }; },
    async call() { throw new Error('offline in test'); },
    async callConversation() { throw new Error('offline in test'); },
  };
}

test('HTTP server: all 13 API_ROUTES, loopback 403 rejection, CSP headers, and classic-script UI bundling', async () => {
  const tmp = await createTempEnv();
  const uiDir = join(tmp.root, 'ui');
  await mkdir(join(uiDir, 'styles'), { recursive: true });
  await writeFile(join(uiDir, 'index.html'), '<!doctype html><script defer src="/app.js"></script>', 'utf8');
  await writeFile(join(uiDir, 'manifest.mjs'), 'export const UI_CSS_FILES=["styles/a.css"];export const UI_JS_FILES=["a.js"];\n', 'utf8');
  await writeFile(join(uiDir, 'styles', 'a.css'), 'body{color:#fff;}', 'utf8');
  await writeFile(join(uiDir, 'a.js'), 'window.APD_TEST_LOADED = true;', 'utf8');

  const panel = await createPanelServer({ paths: tmp.paths, uiDir, legacyOptions: tmp.legacyOptions, lsClient: createMockLsClient() });
  const { port } = await panel.listen(0);
  try {
    // 1. Non-loopback Host header MUST be rejected with 403
    const evil = await httpCall(port, { path: API_ROUTES.INTEGRATION, host: 'evil.example.com:80' });
    assert.equal(evil.status, 403);
    assert.equal(evil.json.ok, false);
    assert.equal(evil.json.error.code, 'FORBIDDEN');

    // 2. Every GET route in all 14 API_ROUTES responds 200 with CSP + nosniff
    for (const route of API_ROUTE_LIST) {
      const res = await httpCall(port, { path: route });
      assert.equal(res.status, 200, `GET ${route} should return 200`);
      assert.equal(res.json?.ok, true, `GET ${route} should return ok: true`);
      assert.equal(res.headers['content-security-policy'], SECURITY_CSP_DIRECTIVES.join('; '));
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['cache-control'], 'no-store');
    }

    // 3. plugin:// classic-script UI bundling
    const htmlRes = await httpCall(port, { path: '/' });
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.text.includes('src="/app.js"'));

    const themeRes = await httpCall(port, { path: '/theme.css' });
    assert.equal(themeRes.status, 200);
    assert.ok(themeRes.text.includes('--pt-canvas'));

    const cssRes = await httpCall(port, { path: '/styles.css' });
    assert.equal(cssRes.status, 200);
    assert.ok(cssRes.text.includes('body{color:#fff;}'));

    const jsRes = await httpCall(port, { path: '/app.js' });
    assert.equal(jsRes.status, 200);
    assert.ok(jsRes.text.startsWith('(function(){'));
    assert.ok(jsRes.text.includes('window.APD_TEST_LOADED = true;'));
    assert.ok(!/^\s*import\s+/m.test(jsRes.text), 'classic script must not contain ESM imports');

    const i18nRes = await httpCall(port, { path: '/i18n.json?lang=en' });
    assert.equal(i18nRes.status, 200);
    assert.equal(i18nRes.json.language, 'en');
  } finally {
    await panel.close();
    await rm(tmp.root, { recursive: true, force: true });
  }
});

test('/api/preferences: patch, resetGroup, resetAll, portable export/import', async () => {
  const tmp = await createTempEnv();
  const panel = await createPanelServer({ paths: tmp.paths, legacyOptions: tmp.legacyOptions });
  const { port } = await panel.listen(0);
  try {
    // Patch
    const patchRes = await httpCall(port, {
      method: 'POST',
      path: API_ROUTES.PREFERENCES,
      body: { defaultRange: '30d', tokenUnit: 'zh', language: 'en' },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.preferences.defaultRange, '30d');
    assert.equal(patchRes.json.modifiedCount, 3);

    // Export portable
    const expRes = await httpCall(port, {
      method: 'PUT',
      path: API_ROUTES.PREFERENCES,
      body: { action: 'export' },
    });
    assert.equal(expRes.status, 200);
    assert.equal(expRes.json.export.preferences.defaultRange, '30d');
    assert.equal(expRes.json.export.preferences.accountSwitcher, undefined);

    // Reset usage group
    const resetRes = await httpCall(port, {
      method: 'PUT',
      path: API_ROUTES.PREFERENCES,
      body: { action: 'resetGroup', group: 'usage' },
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json.preferences.defaultRange, '7d');
    assert.equal(resetRes.json.preferences.language, 'en');

    // Import portable back
    const impRes = await httpCall(port, {
      method: 'PUT',
      path: API_ROUTES.PREFERENCES,
      body: { action: 'import', payload: expRes.json.export },
    });
    assert.equal(impRes.status, 200);
    assert.equal(impRes.json.preferences.defaultRange, '30d');

    // Reset all
    const allRes = await httpCall(port, {
      method: 'PUT',
      path: API_ROUTES.PREFERENCES,
      body: { action: 'resetAll' },
    });
    assert.equal(allRes.status, 200);
    assert.equal(allRes.json.modifiedCount, 0);
  } finally {
    await panel.close();
    await rm(tmp.root, { recursive: true, force: true });
  }
});

test('/api/accounts: strict disabled-by-default compliance guard and opt-in flow', async () => {
  const tmp = await createTempEnv();
  const panel = await createPanelServer({ paths: tmp.paths, legacyOptions: tmp.legacyOptions });
  const { port } = await panel.listen(0);
  try {
    // Disabled by default
    const getDisabled = await httpCall(port, { path: API_ROUTES.ACCOUNTS });
    assert.equal(getDisabled.status, 200);
    assert.equal(getDisabled.json.enabled, false);
    assert.deepEqual(getDisabled.json.accounts, []);

    const postDisabled = await httpCall(port, {
      method: 'POST',
      path: API_ROUTES.ACCOUNTS,
      body: { action: 'add', label: 'Work' },
    });
    assert.equal(postDisabled.status, 403);
    assert.equal(postDisabled.json.enabled, false);

    // Opt-in via preferences
    await httpCall(port, {
      method: 'POST',
      path: API_ROUTES.PREFERENCES,
      body: { accountSwitcher: true },
    });

    const addRes = await httpCall(port, {
      method: 'POST',
      path: API_ROUTES.ACCOUNTS,
      body: { action: 'add', label: 'Personal Profile', planTag: 'Pro' },
    });
    assert.equal(addRes.status, 200);
    assert.equal(addRes.json.enabled, true);
    assert.equal(addRes.json.accounts.length, 1);
    assert.equal(addRes.json.accounts[0].label, 'Personal Profile');
  } finally {
    await panel.close();
    await rm(tmp.root, { recursive: true, force: true });
  }
});

test('/api/wallpaper: upload PNG, binary GET, and DELETE', async () => {
  const tmp = await createTempEnv();
  const panel = await createPanelServer({ paths: tmp.paths, legacyOptions: tmp.legacyOptions });
  const { port } = await panel.listen(0);
  try {
    const up = await httpCall(port, {
      method: 'POST',
      path: API_ROUTES.WALLPAPER,
      body: { dataBase64: `data:image/png;base64,${TINY_PNG_BASE64}` },
    });
    assert.equal(up.status, 200);
    assert.equal(up.json.hasCustom, true);
    assert.equal(up.json.mimeType, 'image/png');

    const raw = await httpCall(port, { path: `${API_ROUTES.WALLPAPER}?rev=${up.json.rev}` });
    assert.equal(raw.status, 200);
    assert.equal(raw.headers['content-type'], 'image/png');
    assert.equal(raw.buf[0], 0x89);

    // Binary image/* POST upload
    const pngBuf = Buffer.from(TINY_PNG_BASE64, 'base64');
    const binUp = await new Promise((resolveReq, rejectReq) => {
      const req = request(
        {
          hostname: LOOPBACK_HOST,
          port,
          method: 'POST',
          path: API_ROUTES.WALLPAPER,
          headers: {
            Host: `127.0.0.1:${port}`,
            'Content-Type': 'image/png',
            'Content-Length': pngBuf.length,
          },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (c) => { text += c; });
          res.on('end', () => resolveReq({ status: res.statusCode, json: JSON.parse(text) }));
        },
      );
      req.on('error', rejectReq);
      req.end(pngBuf);
    });
    assert.equal(binUp.status, 200);
    assert.equal(binUp.json.hasCustom, true);

    const del = await httpCall(port, { method: 'DELETE', path: API_ROUTES.WALLPAPER });
    assert.equal(del.status, 200);
    assert.equal(del.json.hasCustom, false);
  } finally {
    await panel.close();
    await rm(tmp.root, { recursive: true, force: true });
  }
});

test('/api/migrate + telemetry aggregator: migrates synthetic antigravity-pulse data and computes overview/logs', async () => {
  const tmp = await createTempEnv();
  const legacyState = join(tmp.local, 'AntigravityPulse');
  const legacyData = join(tmp.home, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-pulse', 'panel', 'data');
  const bucket = sha256('user@example.com');
  const convId = randomUUID();
  const convHash = sha256(convId);
  const now = Date.now();

  await mkdir(join(legacyState), { recursive: true });
  await mkdir(join(legacyData, 'usage-v1', bucket), { recursive: true });
  await mkdir(join(legacyData, 'history-v1', bucket), { recursive: true });
  await mkdir(join(legacyData, 'insights-cache-v1'), { recursive: true });
  await mkdir(join(legacyData, 'updates'), { recursive: true });

  // Legacy preferences & settings (including managedLaunch which must NOT be copied)
  await writeFile(join(legacyState, 'preferences.json'), JSON.stringify({
    schema: 1,
    language: 'en',
    inlineCacheHit: true,
    quotaDisplay: 'weekly',
    obsoleteKey: 'drop-me',
  }));
  await writeFile(join(legacyState, 'settings.json'), JSON.stringify({
    inline: true,
    mode: 'sidecar',
    managedLaunch: { windowsShortcuts: true },
  }));

  // Synthetic usage-v1 records with a cache-drop anomaly on second request
  await writeFile(join(legacyData, 'usage-v1', bucket, `${convHash}.json`), JSON.stringify({
    schema: 1,
    account: bucket,
    records: [
      { id: sha256('r1'), at: now - 3600_000, model: 'gemini-4-neon', uncached: 1000, cacheRead: 9000, cacheWrite: 0, output: 500, duration: 2.5 },
      { id: sha256('r2'), at: now - 1800_000, model: 'gemini-4-neon', uncached: 9000, cacheRead: 1000, cacheWrite: 0, output: 400, duration: 2.0 },
    ],
  }));

  // Synthetic history-v1 session
  await writeFile(join(legacyData, 'history-v1', bucket, `${convId}.json`), JSON.stringify({
    account: bucket,
    title: 'Test Session',
    metrics: { model: 'gemini-4-neon', requests: 2, rounds: 1, tps: 180, counts: { input: 10000, cacheRead: 10000, cacheWrite: 0, output: 900 } },
    savedAt: new Date(now).toISOString(),
  }));

  // Synthetic insights + catalog + snapshots + transient files that MUST be skipped
  await writeFile(join(legacyData, 'insights-cache-v1', 'sample.json'), JSON.stringify({ skills: ['refactor'], tools: ['edit_file'], commands: ['npm test'] }));
  await writeFile(join(legacyData, 'pricing-catalog-v1.json'), JSON.stringify({ schema: 1, models: {} }));
  await writeFile(join(legacyData, 'quota-snapshots-v1.json'), JSON.stringify({ schema: 1, accounts: [] }));
  await writeFile(join(legacyData, 'active-sidecar.json'), JSON.stringify({ pid: 99999 }));
  await writeFile(join(legacyData, 'updates', 'old-backup.json'), '{}');

  const panel = await createPanelServer({ paths: tmp.paths, legacyOptions: tmp.legacyOptions, lsClient: createMockLsClient() });
  const { port } = await panel.listen(0);
  try {
    const disc = await httpCall(port, { path: API_ROUTES.MIGRATE });
    assert.equal(disc.status, 200);
    assert.equal(disc.json.legacyFound, true);
    assert.equal(disc.json.migrated, false);

    const mig = await httpCall(port, { method: 'POST', path: API_ROUTES.MIGRATE, body: {} });
    assert.equal(mig.status, 200);
    assert.equal(mig.json.migrated, true);
    assert.equal(mig.json.dataCopied.usageFiles, 1);
    assert.equal(mig.json.dataCopied.historyFiles, 1);
    assert.equal(mig.json.dataCopied.insightsFiles, 1);
    assert.equal(mig.json.dataCopied.quotaSnapshots, true);
    assert.equal(mig.json.dataCopied.settings, true);
    assert.ok(mig.json.importedKeys.includes('cacheChipMode'));
    assert.deepEqual(mig.json.skippedKeys, ['obsoleteKey']);

    // Verify transient files were NOT copied and managedLaunch was stripped
    assert.equal(existsSync(join(tmp.paths.dataDir, 'active-sidecar.json')), false);
    assert.equal(existsSync(join(tmp.paths.dataDir, 'updates')), false);
    const migratedSettings = JSON.parse(await readFile(tmp.paths.settingsFile, 'utf8'));
    assert.equal(migratedSettings.inline, true);
    assert.equal(migratedSettings.managedLaunch, undefined);

    // Verify migrated preferences
    const prefsRes = await httpCall(port, { path: API_ROUTES.PREFERENCES });
    assert.equal(prefsRes.json.preferences.language, 'en');
    assert.equal(prefsRes.json.preferences.cacheChipMode, 'both');

    // Verify idempotency (second POST returns migrated without duplicating)
    const mig2 = await httpCall(port, { method: 'POST', path: API_ROUTES.MIGRATE, body: {} });
    assert.equal(mig2.json.migrated, true);

    // Verify aggregator reads migrated ledger cleanly across all 4 cohesive heatmap ranges
    const ov = await httpCall(port, { path: `${API_ROUTES.OVERVIEW}?range=7d` });
    assert.equal(ov.status, 200);
    assert.equal(ov.json.totals.requests, 2);
    assert.equal(ov.json.heatmap.length, 7);
    assert.equal(ov.json.heatmap[0].kind, 'day-tile');
    assert.equal(typeof ov.json.heatmap[0].tokens, 'number');
    assert.equal(ov.json.topActivity.skills[0].name, 'refactor');

    const ov30 = await httpCall(port, { path: `${API_ROUTES.OVERVIEW}?range=30d` });
    assert.equal(ov30.json.heatmap.length, 30);
    assert.equal(ov30.json.heatmap[0].kind, 'day-strip');

    const ovAll = await httpCall(port, { path: `${API_ROUTES.OVERVIEW}?range=all` });
    assert.ok(ovAll.json.heatmap.length >= 176);
    assert.equal(ovAll.json.heatmap[0].kind, 'calendar-day');
    assert.ok(ovAll.json.heatmap[0].month >= 1 && ovAll.json.heatmap[0].month <= 12);

    // Verify cache-drop anomaly detection in /api/request-logs
    const logs = await httpCall(port, { path: `${API_ROUTES.REQUEST_LOGS}?anomalyOnly=1` });
    assert.equal(logs.status, 200);
    assert.equal(logs.json.total, 1);
    assert.equal(logs.json.rows[0].anomaly, 'cache-drop');

    // Verify migrated session appears in /api/sessions
    const sess = await httpCall(port, { path: API_ROUTES.SESSIONS });
    assert.equal(sess.status, 200);
    assert.equal(sess.json.total, 1);
    assert.equal(sess.json.sessions[0].id, convId.toLowerCase());
  } finally {
    await panel.close();
    await rm(tmp.root, { recursive: true, force: true });
  }
});

// Minimal real ZIP builder for testing pure-Node UpdateService ZIP extraction & overwrite
function buildTestZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, content, deflate = false } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const compBuf = deflate ? deflateRawSync(rawBuf) : rawBuf;
    const method = deflate ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lfh, nameBuf, compBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + compBuf.length;
  }
  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('UpdateService: plugin.json 24h check, dismiss-on-focus red dot, and 1-click ZIP overwrite', async () => {
  assert.equal(UPDATE_CHECK_INTERVAL_MS, 24 * 60 * 60 * 1000);
  assert.equal(compareSemver('1.1.0', '1.0.0'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('0.9.9', '1.0.0'), -1);

  const tmp = await createTempEnv();
  const installDir = join(tmp.root, 'installed-plugin');
  await mkdir(join(installDir, 'host'), { recursive: true });
  await mkdir(join(installDir, 'data'), { recursive: true });
  await writeFile(join(installDir, 'plugin.json'), JSON.stringify({ name: 'agy-powerdashboard', version: '1.0.0' }));
  await writeFile(join(installDir, 'host', 'inline-bar.js'), '// old v1.0.0');
  await writeFile(join(installDir, 'host', 'obsolete-file.js'), '// should be cleaned up');
  await writeFile(join(installDir, 'data', 'keep-user-data.txt'), 'preserve-me');

  let clock = Date.parse('2027-01-01T10:00:00Z');
  let manifestFetchCount = 0;
  let zipFetchCount = 0;
  let remoteVersion = '1.2.0';
  const mockFetch = async (urlStr) => {
    if (String(urlStr).includes('raw.githubusercontent.com') && String(urlStr).includes('plugin.json')) {
      manifestFetchCount++;
      return {
        ok: true,
        status: 200,
        async json() {
          return { name: 'agy-powerdashboard', version: remoteVersion };
        },
      };
    }
    if (String(urlStr).includes('codeload.github.com') && String(urlStr).includes('/zip/refs/heads/main')) {
      zipFetchCount++;
      const zip = buildTestZip([
        { name: 'agy-PowerDashboard-main/plugin.json', content: JSON.stringify({ name: 'agy-powerdashboard', version: remoteVersion }), deflate: true },
        { name: 'agy-PowerDashboard-main/host/inline-bar.js', content: `// updated v${remoteVersion}`, deflate: true },
        { name: 'agy-PowerDashboard-main/shared/constants.mjs', content: `export const PLUGIN_VERSION = '${remoteVersion}';`, deflate: false },
        { name: 'agy-PowerDashboard-main/README.md', content: '# ignored non-runtime file', deflate: true },
      ]);
      return {
        ok: true,
        status: 200,
        async arrayBuffer() {
          return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
        },
      };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  const upd = new UpdateService({
    stateDir: tmp.paths.stateDir,
    pluginInstallDir: installDir,
    currentVersion: '1.0.0',
    fetchImpl: mockFetch,
    now: () => clock,
  });

  const panel = await createPanelServer({
    paths: tmp.paths,
    legacyOptions: tmp.legacyOptions,
    lsClient: createMockLsClient(),
    updateService: upd,
  });
  const { port } = await panel.listen(0);
  try {
    // 1. First automatic check reads plugin.json -> finds v1.2.0, hasUpdate=true, showBadge=true, checking=false
    const st1 = await upd.check({ force: false });
    assert.equal(manifestFetchCount, 1);
    assert.equal(st1.checking, false);
    assert.equal(st1.status, 'available');
    assert.equal(st1.hasUpdate, true);
    assert.equal(st1.showBadge, true);
    assert.equal(st1.latestVersion, '1.2.0');

    // 1b. CORS preflight OPTIONS /api/integration from Antigravity renderer origin returns 204
    const optRes = await httpCall(port, {
      method: 'OPTIONS',
      path: API_ROUTES.INTEGRATION,
      headers: { Origin: 'vscode-file://vscode-app' },
    });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers['access-control-allow-origin'], 'vscode-file://vscode-app');
    assert.ok(String(optRes.headers['access-control-allow-methods'] || '').includes('POST'));

    // 2. Second non-forced check within 24h is skipped
    clock += 12 * 3600 * 1000;
    await upd.check({ force: false });
    assert.equal(manifestFetchCount, 1, 'must throttle automatic checks to 1 per day');

    // 3. /api/metrics exposes update.showBadge=true for the status bar red dot
    const met1 = await httpCall(port, { path: API_ROUTES.METRICS });
    assert.equal(met1.json.update.showBadge, true);

    // 4. User focuses update control -> acknowledgeUpdate clears red dot permanently for v1.2.0
    const ackRes = await httpCall(port, {
      method: 'POST',
      path: API_ROUTES.INTEGRATION,
      body: { action: 'acknowledgeUpdate', version: '1.2.0' },
    });
    assert.equal(ackRes.status, 200);
    assert.equal(ackRes.json.update.hasUpdate, true);
    assert.equal(ackRes.json.update.showBadge, false, 'red dot must disappear after user focuses update');

    // 5. Even after reload from disk, red dot stays dismissed for v1.2.0
    const updReloaded = new UpdateService({
      stateDir: tmp.paths.stateDir,
      pluginInstallDir: installDir,
      currentVersion: '1.0.0',
      fetchImpl: mockFetch,
      now: () => clock,
    });
    const stReloaded = await updReloaded.getStatus();
    assert.equal(stReloaded.hasUpdate, true);
    assert.equal(stReloaded.showBadge, false);

    // 6. After 24h when plugin.json bumps to 1.3.0, red dot reappears
    clock += 24 * 3600 * 1000 + 1000;
    remoteVersion = '1.3.0';
    const stNew = await upd.check({ force: false });
    assert.equal(manifestFetchCount, 2);
    assert.equal(stNew.latestVersion, '1.3.0');
    assert.equal(stNew.showBadge, true);

    // 7. 1-click applyUpdate downloads ZIP and overwrites runtime files while preserving user data
    const applyRes = await httpCall(port, {
      method: 'POST',
      path: API_ROUTES.INTEGRATION,
      body: { action: 'applyUpdate' },
    });
    assert.equal(applyRes.status, 200);
    assert.equal(zipFetchCount, 1);
    assert.equal(applyRes.json.update.needsRestart, true);
    assert.equal(applyRes.json.update.installedVersion, '1.3.0');
    assert.equal(applyRes.json.update.hasUpdate, false);
    assert.equal(applyRes.json.update.showBadge, false);

    const installedManifest = JSON.parse(await readFile(join(installDir, 'plugin.json'), 'utf8'));
    assert.equal(installedManifest.version, '1.3.0');
    assert.equal(await readFile(join(installDir, 'host', 'inline-bar.js'), 'utf8'), '// updated v1.3.0');
    assert.equal(existsSync(join(installDir, 'host', 'obsolete-file.js')), false, 'stale runtime files must be removed');
    assert.equal(existsSync(join(installDir, 'README.md')), false, 'non-runtime files must not be copied into plugin dir');
    assert.equal(await readFile(join(installDir, 'data', 'keep-user-data.txt'), 'utf8'), 'preserve-me', 'user data must be preserved');

    // 8. After sidecar restarts at v1.3.0, needsRestart clears automatically
    const updPostRestart = new UpdateService({
      stateDir: tmp.paths.stateDir,
      pluginInstallDir: installDir,
      currentVersion: '1.3.0',
      fetchImpl: mockFetch,
      now: () => clock,
    });
    const stAfter = await updPostRestart.getStatus();
    assert.equal(stAfter.needsRestart, false);
    assert.equal(stAfter.hasUpdate, false);
  } finally {
    await panel.close();
    await rm(tmp.root, { recursive: true, force: true });
  }
});

test('LedgerWriter + TelemetryAggregator: persists live LS trajectory requests into usage-v1 & history-v1', async () => {
  const tmp = await createTempEnv();
  const convId = '11223344-5566-4777-8888-99aabbccddee';
  const accountHash = 'de531367c27d60a510f748d894006de1f4e2308e5d4b1933bbbf75c102909234';
  const reqIso = new Date().toISOString();

  const mockLs = {
    ...createMockLsClient(),
    modelAliases: new Map([['model_placeholder_m535', 'Gemini Neon (XHigh)']]),
    async getUserStatus() {
      return { identity: accountHash, accountLabel: 't***@example.com', credits: null, modelAliases: this.modelAliases };
    },
    async getQuotaSummary() {
      return [
        {
          id: 'gemini',
          name: 'Gemini',
          windows: {
            '5h': { available: true, remaining: 0.85, resetAt: '2027-01-01T20:00:00Z' },
            weekly: { available: true, remaining: 0.75, resetAt: '2027-01-08T12:00:00Z' },
          },
        },
      ];
    },
    async getAllCascadeTrajectories() {
      return {
        trajectorySummaries: {
          [convId]: {
            summary: 'Live Sync Test Session',
            status: 'CASCADE_RUN_STATUS_IDLE',
            stepCount: 4,
            lastModifiedTime: reqIso,
          },
        },
      };
    },
    async getAllCascadeTrajectoryGeneratorMetadata() {
      return [
        {
          stepIndices: [1],
          chatModel: {
            model: 'MODEL_PLACEHOLDER_M535',
            streamingDuration: '2.5s',
            timeToFirstToken: '1.2s',
            chatStartMetadata: { createdAt: reqIso, contextWindowMetadata: { maxContextTokens: 512000 } },
            usage: {
              apiProvider: 'google',
              responseId: 'resp-live-001',
              inputTokens: 4200,
              cacheReadTokens: 38000,
              cacheWriteTokens: 0,
              outputTokens: 640,
              responseOutputTokens: 240,
              thinkingOutputTokens: 400,
            },
          },
        },
      ];
    },
    async getAllCascadeTrajectorySteps() {
      return [
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: { createdAt: reqIso } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: reqIso }, plannerResponse: { response: 'Done' } },
      ];
    },
  };

  const panel = await createPanelServer({ paths: tmp.paths, legacyOptions: tmp.legacyOptions, lsClient: mockLs });
  const { port } = await panel.listen(0);
  try {
    const logs = await httpCall(port, { path: API_ROUTES.REQUEST_LOGS });
    assert.equal(logs.status, 200);
    assert.equal(logs.json.total, 1, 'live LS request must be persisted and returned in /api/request-logs');
    assert.equal(logs.json.rows[0].model, 'Gemini Neon (XHigh)');
    assert.equal(logs.json.rows[0].project, 'Live Sync Test Session');
    assert.equal(logs.json.rows[0].uncachedTokens, 4200);
    assert.equal(logs.json.rows[0].cachedTokens, 38000);
    assert.equal(logs.json.rows[0].outputTokens, 640);

    const ov = await httpCall(port, { path: `${API_ROUTES.OVERVIEW}?range=24h` });
    assert.equal(ov.status, 200);
    assert.equal(ov.json.totals.requests, 1);
    assert.equal(ov.json.totals.outputTokens, 640);

    const sess = await httpCall(port, { path: API_ROUTES.SESSIONS });
    assert.equal(sess.status, 200);
    assert.equal(sess.json.sessions[0].id, convId);
    assert.equal(sess.json.sessions[0].title, 'Live Sync Test Session');

    // Strict new-chat /api/metrics?strict=1 must NOT leak the previous conversation's speed/context/cache
    const newChatMet = await httpCall(port, { path: `${API_ROUTES.METRICS}?strict=1` });
    assert.equal(newChatMet.status, 200);
    assert.equal(newChatMet.json.newChat, true);
    assert.equal(newChatMet.json.conversationId, null);
    assert.equal(newChatMet.json.speed.tokensPerSec, null);
    assert.equal(newChatMet.json.context.usedTokens, 0);
    assert.equal(newChatMet.json.context.percent, null);
    assert.equal(newChatMet.json.cache.totalTokens, 0);
    assert.equal(newChatMet.json.quota.weeklyPercent, 75, 'account-wide quota must remain visible on new chat');
  } finally {
    await panel.close();
    await rm(tmp.root, { recursive: true, force: true });
  }
});

test('ls-client helpers: httpLogPorts and multi-group parseQuotaSummary', () => {
  const ports = httpLogPorts('foo\nlistening on random port at 41001 for HTTP\nlistening on random port at 41002 for HTTP\n');
  assert.deepEqual(ports, [41002, 41001]);

  const groups = parseQuotaSummary({
    groups: [
      {
        displayName: 'Gemini',
        buckets: [
          { bucketId: 'gemini-5h', remainingFraction: 0.85, resetTime: '2027-01-01T15:00:00Z' },
          { bucketId: 'gemini-weekly', remainingFraction: 0.62, resetTime: '2027-01-05T00:00:00Z' },
        ],
      },
      {
        displayName: 'Claude 3p',
        buckets: [
          { bucketId: '3p-weekly', remainingFraction: 0.4, resetTime: '2027-01-05T00:00:00Z' },
        ],
      },
    ],
  });
  assert.equal(groups.length, 2);
  assert.equal(groups[0].id, 'gemini');
  assert.equal(groups[0].windows['5h'].remaining, 0.85);
  assert.equal(groups[0].windows.weekly.remaining, 0.62);
  assert.equal(groups[1].id, '3p');
  assert.equal(groups[1].windows.weekly.remaining, 0.4);
});

test('manage.py: temp-dir install, migrate, status, disable/enable, uninstall', async () => {
  const root = await mkdtemp(join(tmpdir(), 'apd-manage-py-'));
  const fakeHome = join(root, 'home');
  const legacyState = process.platform === 'win32'
    ? join(fakeHome, 'AppData', 'Local', 'AntigravityPulse')
    : process.platform === 'darwin'
      ? join(fakeHome, 'Library', 'Application Support', 'AntigravityPulse')
      : join(fakeHome, '.local', 'share', 'AntigravityPulse');
  const legacyData = join(fakeHome, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-pulse', 'panel', 'data');
  const bucket = sha256('py-test');

  await mkdir(legacyState, { recursive: true });
  await mkdir(join(legacyData, 'usage-v1', bucket), { recursive: true });
  await writeFile(join(legacyState, 'preferences.json'), JSON.stringify({ schema: 1, language: 'zh-TW', inlineCacheHit: false }));
  await writeFile(join(legacyData, 'usage-v1', bucket, `${sha256('c1')}.json`), JSON.stringify({ schema: 1, account: bucket, records: [] }));

  const env = { ...process.env, AGY_POWERDASHBOARD_HOME: fakeHome };
  const pyCmd = process.platform === 'win32' ? 'python' : 'python3';

  try {
    const inst = await execFileAsync(pyCmd, [join(ROOT, 'manage.py'), 'install', '--migrate'], { env });
    const instJson = JSON.parse(inst.stdout);
    assert.equal(instJson.installed, true);
    assert.ok(typeof instJson.hint === 'string' && instJson.hint.includes('agy-powerdashboard'));
    assert.equal(instJson.migration.migrated, true);
    assert.equal(instJson.migration.dataCopied.usageFiles, 1);

    // Security guardrail: manage.py MUST NEVER create or modify ~/.gemini/config/config.json
    const hostConfigJson = join(fakeHome, '.gemini', 'config', 'config.json');
    assert.equal(existsSync(hostConfigJson), false, 'manage.py must never write ~/.gemini/config/config.json');

    const status = await execFileAsync(pyCmd, [join(ROOT, 'manage.py'), 'status'], { env });
    const statusJson = JSON.parse(status.stdout);
    assert.equal(statusJson.installed, true);
    assert.equal(statusJson.enabled, true);
    assert.equal(statusJson.migratedFromPulse, true);

    await execFileAsync(pyCmd, [join(ROOT, 'manage.py'), 'disable'], { env });
    const stDisabled = JSON.parse((await execFileAsync(pyCmd, [join(ROOT, 'manage.py'), 'status'], { env })).stdout);
    assert.equal(stDisabled.enabled, false);
    assert.equal(existsSync(hostConfigJson), false);

    await execFileAsync(pyCmd, [join(ROOT, 'manage.py'), 'enable'], { env });
    const stEnabled = JSON.parse((await execFileAsync(pyCmd, [join(ROOT, 'manage.py'), 'status'], { env })).stdout);
    assert.equal(stEnabled.enabled, true);
    assert.equal(existsSync(hostConfigJson), false);

    const uninst = JSON.parse((await execFileAsync(pyCmd, [join(ROOT, 'manage.py'), 'uninstall'], { env })).stdout);
    assert.equal(uninst.uninstalled, true);
    assert.equal(existsSync(hostConfigJson), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
