// End-to-end integration verification suite for AGY PowerDashboard.
// Boots the real integrated createPanelServer with real pricing-service, dubias-service,
// migrate-service, ledger-reader, aggregator, and classic-script UI bundler on 127.0.0.1:0.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { API_ROUTES, API_ROUTE_LIST } from '../shared/api-contract.mjs';
import { platformPaths } from '../shared/paths.mjs';
import { CdpBridge } from '../sidecars/panel/services/cdp-bridge.mjs';
import { createPanelServer } from '../sidecars/panel/server.mjs';
import { LedgerReader } from '../sidecars/panel/telemetry/ledger-reader.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(import.meta.dirname, '..');

// Minimal valid 1x1 PNG (67 bytes)
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489'
  + '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

function sha256(str) {
  return createHash('sha256').update(str).digest('hex');
}

function makeTempPaths(root) {
  const home = join(root, 'target-home');
  const local = join(home, 'AppData', 'Local');
  const env = {
    LOCALAPPDATA: local,
    APPDATA: join(home, 'AppData', 'Roaming'),
    XDG_DATA_HOME: local,
    XDG_CONFIG_HOME: join(home, '.config'),
    AGY_POWERDASHBOARD_STATE_DIR: join(local, 'AGYPowerDashboard'),
    ANTIGRAVITY_EXECUTABLE_DATA_DIR: join(home, '.gemini', 'antigravity', 'sidecar_data', 'agy-powerdashboard', 'panel', 'data'),
  };
  return platformPaths({ platform: process.platform, home, env });
}

function httpRaw({ port, path = '/', method = 'GET', headers = {}, body = null }) {
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: { Host: `127.0.0.1:${port}`, ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          let json = null;
          try {
            json = JSON.parse(buf.toString('utf8'));
          } catch {}
          resolveReq({ status: res.statusCode, headers: res.headers, buffer: buf, text: buf.toString('utf8'), json });
        });
      },
    );
    req.on('error', rejectReq);
    if (body !== null && body !== undefined) req.end(body);
    else req.end();
  });
}

async function seedAuthenticLegacyPulseFixture(fakeHome, fakeLocalAppData, accountHash) {
  const legacyAppData = process.platform === 'win32'
    ? join(fakeLocalAppData, 'AntigravityPulse')
    : process.platform === 'darwin'
      ? join(fakeHome, 'Library', 'Application Support', 'AntigravityPulse')
      : join(fakeLocalAppData, 'AntigravityPulse');
  const legacySidecarData = join(fakeHome, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-pulse', 'panel', 'data');
  const usageBucketDir = join(legacySidecarData, 'usage-v1', accountHash);
  const historyBucketDir = join(legacySidecarData, 'history-v1', accountHash);
  const insightsDir = join(legacySidecarData, 'insights-cache-v1');

  await mkdir(legacyAppData, { recursive: true });
  await mkdir(usageBucketDir, { recursive: true });
  await mkdir(historyBucketDir, { recursive: true });
  await mkdir(insightsDir, { recursive: true });

  await writeFile(
    join(legacyAppData, 'preferences.json'),
    JSON.stringify({
      schema: 1,
      language: 'zh-CN',
      quotaDisplay: 'weekly',
      inlineCacheHit: false,
      barOrder: ['speed', 'context', 'cache', 'quota'],
      barVisualStyle: 'pill',
      revision: 3,
    }),
    'utf8',
  );

  await writeFile(
    join(legacyAppData, 'settings.json'),
    JSON.stringify({
      inline: true,
      mode: 'sidecar',
      enabled: true,
      managedLaunch: { windowsShortcuts: ['DO_NOT_MIGRATE'] },
    }),
    'utf8',
  );

  const convHash = sha256('conv-authentic-1');
  const now = Date.now();
  await writeFile(
    join(usageBucketDir, `${convHash}.json`),
    JSON.stringify({
      schema: 1,
      account: accountHash,
      records: [
        {
          id: sha256('rec-1'),
          at: now - 3600_000,
          model: 'gemini-4-hydrogen',
          uncached: 4000,
          cacheRead: 36000,
          cacheWrite: 1000,
          output: 1200,
          partial: false,
          timeBasis: 'model',
          responseOutput: 900,
          thinkingOutput: 300,
          duration: 10.5,
          ttft: 0.85,
          stepIndex: 2,
          role: 'main',
        },
        {
          id: sha256('rec-2'),
          at: now - 1800_000,
          model: 'claude-sonnet-4-6',
          uncached: 15000,
          cacheRead: 2000,
          cacheWrite: 500,
          output: 800,
          partial: false,
          timeBasis: 'model',
          responseOutput: 650,
          thinkingOutput: 150,
          duration: 8.0,
          ttft: 1.1,
          stepIndex: 4,
          role: 'main',
        },
      ],
    }),
    'utf8',
  );

  const sessionUuid = '11111111-2222-4333-8444-555555555555';
  await writeFile(
    join(historyBucketDir, `${sessionUuid}.json`),
    JSON.stringify({
      schema: 1,
      account: accountHash,
      conversationId: sessionUuid,
      savedAt: new Date(now - 900_000).toISOString(),
      metrics: {
        conversationId: sessionUuid,
        model: 'gemini-4-hydrogen',
        status: 'IDLE',
        requests: 2,
        rounds: 2,
        steps: 6,
        tps: 114.3,
        latestTps: 114.3,
        ttftSeconds: 0.85,
        counts: { input: 19000, cacheRead: 38000, cacheWrite: 1500, output: 2000 },
        tokens: { inputTokens: 58500, cachedTokens: 38000, outputTokens: 2000 },
        context: { usedTokens: 42000, maxTokens: 200000, percent: 21 },
        lastActiveAt: new Date(now - 900_000).toISOString(),
      },
    }),
    'utf8',
  );

  await writeFile(
    join(legacySidecarData, 'quota-snapshots-v1.json'),
    JSON.stringify({
      schema: 1,
      accounts: [
        {
          key: accountHash,
          label: 'u***@example.com',
          groups: [
            {
              id: 'gemini',
              name: 'Gemini',
              windows: {
                '5h': { available: true, remaining: 0.82, resetAt: new Date(now + 3 * 3600_000).toISOString() },
                weekly: { available: true, remaining: 0.68, resetAt: new Date(now + 4 * 86400_000).toISOString() },
              },
            },
          ],
        },
      ],
    }),
    'utf8',
  );

  return { legacyAppData, legacySidecarData };
}

test('e2e: zero third-party runtime/dev dependencies in package.json', async () => {
  const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(Object.keys(pkg.dependencies || {}).length, 0, 'package.json must have zero dependencies');
  assert.equal(Object.keys(pkg.devDependencies || {}).length, 0, 'package.json must have zero devDependencies');
});

test('e2e: full integrated createPanelServer — all 14 API routes, security headers, classic /app.js, real pricing/dubias/migrate/wallpaper seams', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'apd-e2e-'));
  const paths = makeTempPaths(tmp);
  const fakeHome = join(tmp, 'home');
  const fakeLocalAppData = join(fakeHome, 'AppData', 'Local');
  const accountHash = sha256('e2e-user@example.com');
  await seedAuthenticLegacyPulseFixture(fakeHome, fakeLocalAppData, accountHash);
  const legacyEnv = {
    LOCALAPPDATA: fakeLocalAppData,
    APPDATA: join(fakeHome, 'AppData', 'Roaming'),
    XDG_DATA_HOME: fakeLocalAppData,
    XDG_CONFIG_HOME: join(fakeHome, '.config'),
  };

  // Mock LS client that records Dubias RPC calls through server.mjs -> ls-probe.mjs
  const rpcCalls = [];
  const fakeLsClient = {
    server: { port: 12345, csrf: 'test-csrf', pid: process.pid },
    async discover() { return this.server; },
    async getUserStatus() {
      return {
        identity: accountHash,
        accountLabel: 'e***@example.com',
        credits: { planName: 'Pro', tierName: 'Tier 1', availablePromptCredits: 500, availableFlowCredits: 100 },
        modelAliases: new Map(),
        rawModels: [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }],
      };
    },
    async getQuotaSummary() {
      return [
        {
          id: 'gemini',
          name: 'Gemini',
          windows: {
            '5h': { available: true, remaining: 0.85, resetAt: new Date(Date.now() + 2 * 3600_000).toISOString() },
            weekly: { available: true, remaining: 0.72, resetAt: new Date(Date.now() + 5 * 86400_000).toISOString() },
          },
        },
      ];
    },
    async getAllCascadeTrajectories() {
      return { trajectorySummaries: {} };
    },
    async getCascadeTrajectorySteps() {
      return {
        steps: [
          { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: { modelUsage: { inputTokens: 1200, outputTokens: 0 } } },
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { modelUsage: { inputTokens: 1200, outputTokens: 450, thinkingOutputTokens: 150 }, generatorModel: 'gemini-4-hydrogen' } },
        ],
      };
    },
    async callConversation(method, body) {
      rpcCalls.push({ service: 'conversation', method, body });
      if (method === 'CreateConversation') return { conversationId: 'dubias-probe-conv-1' };
      if (method === 'GetConversation') return { state: { runState: 'RUN_STATE_IDLE' } };
      if (method === 'DeleteConversation') return {};
      throw new Error(`Unexpected conversation RPC: ${method}`);
    },
    async call(method, body) {
      rpcCalls.push({ service: 'ls', method, body });
      if (method === 'GetCascadeTrajectorySteps') {
        return {
          steps: [
            {
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              plannerResponse: {
                response: Array.from({ length: 300 }, (_, i) => String((i % 355) + 1)).join(' '),
              },
            },
          ],
        };
      }
      throw new Error(`Unexpected LS RPC: ${method}`);
    },
  };

  const panel = await createPanelServer({
    paths,
    lsClient: fakeLsClient,
    legacyOptions: {
      platform: process.platform,
      home: fakeHome,
      env: legacyEnv,
    },
  });

  try {
    const { port } = await panel.listen(0);
    assert.ok(port > 0);

    // 1. Strict 403 on non-loopback Host header
    const evilRes = await httpRaw({ port, path: API_ROUTES.INTEGRATION, headers: { Host: 'evil.example.com:80' } });
    assert.equal(evilRes.status, 403);
    assert.equal(evilRes.json.ok, false);

    // 2. Classic-script UI bundle & index.html CSP/plugin:// invariants
    const htmlRes = await httpRaw({ port, path: '/' });
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.headers['content-security-policy']?.includes("default-src 'self'"));
    assert.equal(htmlRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(htmlRes.headers['cache-control'], 'no-store');
    assert.ok(!/<script[^>]+type=["']module["']/i.test(htmlRes.text), 'index.html must not use type="module"');
    assert.ok(!/\son[a-z]+\s*=/i.test(htmlRes.text), 'index.html must not contain inline event handlers');

    const appJsRes = await httpRaw({ port, path: '/app.js' });
    assert.equal(appJsRes.status, 200);
    assert.ok(appJsRes.text.length > 5000);
    assert.ok(!/^\s*(?:import|export)\s/m.test(appJsRes.text), '/app.js must contain zero ES module import/export');
    assert.doesNotThrow(() => new Function(appJsRes.text), '/app.js must parse as valid classic JS');

    const cssRes = await httpRaw({ port, path: '/styles.css' });
    assert.equal(cssRes.status, 200);
    assert.ok(cssRes.text.length > 500);

    // 3. Migrate legacy antigravity-pulse fixture -> verify authentic schema parsing
    const migDiscover = await httpRaw({ port, path: API_ROUTES.MIGRATE });
    assert.equal(migDiscover.status, 200);
    assert.equal(migDiscover.json.legacyFound, true);

    const migRun = await httpRaw({
      port,
      path: API_ROUTES.MIGRATE,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(migRun.status, 200);
    assert.equal(migRun.json.migrated, true);
    assert.equal(migRun.json.dataCopied.usageFiles, 1);
    assert.equal(migRun.json.dataCopied.historyFiles, 1);

    // 4. Verify all 13 API_ROUTES respond with ok:true and security headers
    for (const route of API_ROUTE_LIST) {
      const r = await httpRaw({ port, path: route });
      assert.equal(r.status, 200, `GET ${route} should return 200`);
      assert.equal(r.json?.ok, true, `GET ${route} should return ok:true`);
      assert.ok(r.headers['content-security-policy'], `${route} missing CSP`);
      assert.equal(r.headers['x-content-type-options'], 'nosniff', `${route} missing nosniff`);
    }

    // Verify removed /api/pricing returns 404
    const pr404 = await httpRaw({ port, path: '/api/pricing' });
    assert.equal(pr404.status, 404);

    // 5. Verify overview, sessions, session-audit, request-logs contain real migrated data (zero pricing fields)
    const ov = await httpRaw({ port, path: `${API_ROUTES.OVERVIEW}?range=all` });
    assert.equal(ov.json.totals.requests, 2);
    assert.ok(ov.json.totals.inputTokens > 50000);
    assert.equal(ov.json.totals.estimatedCostUsd, undefined);
    assert.equal(ov.json.byModel.length, 2);

    const logs = await httpRaw({ port, path: `${API_ROUTES.REQUEST_LOGS}?page=1&pageSize=10` });
    assert.equal(logs.json.total, 2);
    assert.equal(logs.json.rows.length, 2);
    assert.equal(logs.json.rows[0].costUsd, undefined);

    // 6. Verify real Dubias multi-model discovery + manual-challenges + server.mjs <-> ls-probe.mjs callLsRpc seam
    const dubGet = await httpRaw({ port, path: API_ROUTES.DUBIAS });
    assert.equal(dubGet.status, 200);
    assert.equal(dubGet.json.models.length, 1);
    assert.equal(dubGet.json.models[0].id, 'gemini-4-hydrogen');

    const dubManual = await httpRaw({
      port,
      path: API_ROUTES.DUBIAS,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'manual-challenges' }),
    });
    assert.equal(dubManual.status, 200);
    assert.equal(dubManual.json.manualFallback?.challenges?.length, 3);

    // Start auto-probe through server.mjs (will run CreateConversation -> GetConversation -> GetCascadeTrajectorySteps -> DeleteConversation;
    // scoring may fail offline if bank cache is absent, which is fine — we are verifying the LS RPC dispatch seam!)
    const dubStart = await httpRaw({
      port,
      path: API_ROUTES.DUBIAS,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', model: 'gemini-4-hydrogen', wait: true }),
    });
    assert.equal(dubStart.status, 200);
    assert.ok(rpcCalls.some((c) => c.service === 'conversation' && c.method === 'CreateConversation'), 'server.mjs must dispatch CreateConversation to ls.callConversation');
    assert.ok(rpcCalls.some((c) => c.service === 'conversation' && c.method === 'GetConversation'), 'server.mjs must dispatch GetConversation to ls.callConversation');
    assert.ok(rpcCalls.some((c) => c.service === 'ls' && c.method === 'GetCascadeTrajectorySteps'), 'server.mjs must dispatch GetCascadeTrajectorySteps to ls.call');
    assert.ok(rpcCalls.some((c) => c.service === 'conversation' && c.method === 'DeleteConversation'), 'ls-probe.mjs must always DeleteConversation in finally');

    // 8. Verify /api/wallpaper binary upload + ?rev= binary GET + ?meta=1 JSON GET + DELETE
    const wpPost = await httpRaw({
      port,
      path: API_ROUTES.WALLPAPER,
      method: 'POST',
      headers: { 'Content-Type': 'image/png', 'Content-Length': String(TINY_PNG.length) },
      body: TINY_PNG,
    });
    assert.equal(wpPost.status, 200, `Binary wallpaper upload failed: ${wpPost.text}`);
    assert.equal(wpPost.json.hasCustom, true);

    const wpMeta = await httpRaw({ port, path: `${API_ROUTES.WALLPAPER}?meta=1` });
    assert.equal(wpMeta.status, 200);
    assert.equal(wpMeta.json.hasCustom, true);

    const wpBin = await httpRaw({ port, path: `${API_ROUTES.WALLPAPER}?rev=${wpPost.json.rev}` });
    assert.equal(wpBin.status, 200);
    assert.equal(wpBin.headers['content-type'], 'image/png');
    assert.equal(Buffer.compare(wpBin.buffer, TINY_PNG), 0);

    const wpDel = await httpRaw({ port, path: API_ROUTES.WALLPAPER, method: 'DELETE' });
    assert.equal(wpDel.status, 200);
    assert.equal(wpDel.json.hasCustom, false);

    // 9. Verify /api/preferences export -> import round-trip
    const prefExp = await httpRaw({
      port,
      path: API_ROUTES.PREFERENCES,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export' }),
    });
    assert.equal(prefExp.status, 200);
    assert.equal(prefExp.json.export?.format, 'agy-powerdashboard.preferences.v1');

    const prefImp = await httpRaw({
      port,
      path: API_ROUTES.PREFERENCES,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'import', data: prefExp.json.export }),
    });
    assert.equal(prefImp.status, 200);
    assert.equal(prefImp.json.ok, true);
  } finally {
    await panel.close();
    await rm(tmp, { recursive: true, force: true });
  }
});

test('e2e: CdpBridge injection bundle exposes host globals and parses as valid classic JS', async () => {
  const bridge = new CdpBridge({ repoRoot: REPO_ROOT, sidecarPort: 17892 });
  const bundle = await bridge.buildInjectionBundle({ language: 'zh-CN', quotaDisplay: 'weekly' });
  assert.doesNotThrow(() => new Function(bundle), 'CDP injection bundle must parse as valid JS');
  assert.ok(bundle.includes('window.__APD_BOOTSTRAP__'), 'must set __APD_BOOTSTRAP__');
  assert.ok(bundle.includes('window.__apdPanelUrl'), 'must set __apdPanelUrl for sidebar-shell.js');
  assert.ok(bundle.includes('window.__apdSidecarUrl'), 'must set __apdSidecarUrl for inline-bar.js');
  assert.ok(bundle.includes('window.__apdInlineBarCss'), 'must set __apdInlineBarCss for inline-bar.js');
});

test('e2e: manage.py isolated temp-dir install + migrate + status + uninstall (never touches real ~/.gemini)', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'apd-manage-e2e-'));
  const fakeHome = join(tmp, 'home');
  const legacyAppData = process.platform === 'win32'
    ? join(fakeHome, 'AppData', 'Local', 'AntigravityPulse')
    : process.platform === 'darwin'
      ? join(fakeHome, 'Library', 'Application Support', 'AntigravityPulse')
      : join(fakeHome, '.local', 'share', 'AntigravityPulse');
  const legacySidecar = join(fakeHome, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-pulse', 'panel', 'data');
  const acct = sha256('manage-test');
  await mkdir(legacyAppData, { recursive: true });
  await mkdir(join(legacySidecar, 'usage-v1', acct), { recursive: true });
  await writeFile(join(legacyAppData, 'preferences.json'), JSON.stringify({ schema: 1, language: 'en', quotaDisplay: 'weekly' }), 'utf8');

  const env = {
    ...process.env,
    AGY_POWERDASHBOARD_HOME: fakeHome,
    PYTHONIOENCODING: 'utf-8',
  };

  try {
    const inst = await execFileAsync('python', [join(REPO_ROOT, 'manage.py'), 'install', '--migrate'], { env, cwd: REPO_ROOT });
    const instJson = JSON.parse(inst.stdout);
    assert.equal(instJson.installed, true);
    assert.equal(instJson.migration.migrated, true);
    assert.ok(existsSync(join(fakeHome, '.gemini', 'config', 'plugins', 'agy-powerdashboard', 'plugin.json')));
    assert.ok(!existsSync(join(fakeHome, '.gemini', 'config', 'config.json')), 'manage.py MUST NEVER create or mutate ~/.gemini/config/config.json');

    const st = await execFileAsync('python', [join(REPO_ROOT, 'manage.py'), 'status'], { env, cwd: REPO_ROOT });
    const stJson = JSON.parse(st.stdout);
    assert.equal(stJson.installed, true);
    assert.equal(stJson.migratedFromPulse, true);
    assert.ok(!existsSync(join(fakeHome, '.gemini', 'config', 'config.json')), 'manage.py status MUST NEVER touch config.json');

    const uninst = await execFileAsync('python', [join(REPO_ROOT, 'manage.py'), 'uninstall'], { env, cwd: REPO_ROOT });
    assert.equal(JSON.parse(uninst.stdout).uninstalled, true);
    assert.ok(!existsSync(join(fakeHome, '.gemini', 'config', 'plugins', 'agy-powerdashboard')));
    assert.ok(!existsSync(join(fakeHome, '.gemini', 'config', 'config.json')), 'manage.py uninstall MUST NEVER touch config.json');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('e2e: LedgerReader read-only smoke test on real local antigravity-pulse directory (if present)', async () => {
  const realLegacyDir = join(process.env.USERPROFILE || process.env.HOME || '', '.gemini', 'antigravity', 'sidecar_data', 'antigravity-pulse', 'panel', 'data');
  if (!existsSync(join(realLegacyDir, 'usage-v1'))) {
    return; // Skip gracefully on machines without legacy antigravity-pulse data
  }
  const reader = new LedgerReader({ dataDir: realLegacyDir });
  const usage = await reader.readUsageRecords();
  assert.ok(usage.stats.filesRead > 0, 'should read real legacy usage files');
  assert.equal(usage.stats.filesSkipped, 0, 'should skip zero valid legacy usage files');
  assert.ok(usage.records.length > 0, 'should parse non-zero usage records');
});

test('e2e regression: plugin:// panelUrl, non-zero context percent from usedFraction & live trajectory, and no stray composer footer', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'apd-live-fix-'));
  try {
    const paths = {
      pluginId: 'agy-powerdashboard',
      profile: tmp,
      log: join(tmp, 'ls.log'),
      logCandidates: [],
      stateDir: join(tmp, 'state'),
      settingsFile: join(tmp, 'state', 'settings.json'),
      preferencesFile: join(tmp, 'state', 'preferences.json'),
      dataDir: join(tmp, 'data'),
      wallpaperDir: join(tmp, 'state', 'wallpapers'),
      pricingFile: join(tmp, 'state', 'pricing-overrides.json'),
      pricingCacheFile: join(tmp, 'data', 'pricing-official-cache.json'),
      dubiasCacheDir: join(tmp, 'data', 'dubias'),
      accountsDir: join(tmp, 'state', 'accounts'),
      migrationSentinelFile: join(tmp, 'data', '.migrated-from-pulse-v1.json'),
      pluginConfig: join(tmp, 'config.json'),
      pluginsDir: join(tmp, 'plugins'),
      pluginInstallDir: join(tmp, 'plugins', 'agy-powerdashboard'),
    };
    const bucket = sha256('ctx-regression');
    const histDir = join(paths.dataDir, 'history-v1', bucket);
    await mkdir(histDir, { recursive: true });
    // Authentic antigravity-pulse history schema: has usedFraction, NO percent field
    const convId = '11111111-2222-4333-8444-555555555555';
    await writeFile(join(histDir, `${convId}.json`), JSON.stringify({
      schema: 1,
      account: bucket,
      conversationId: convId,
      savedAt: new Date().toISOString(),
      metrics: {
        model: 'Gemini 4 Neon (XHigh)',
        tps: 142.5,
        rounds: 4,
        tokens: { inputTokens: 165600, cachedTokens: 120000, outputTokens: 3200 },
        context: { usedTokens: 165600, maxTokens: 512000, usedFraction: 165600 / 512000 },
      },
    }), 'utf8');

    const liveCid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const fakeLs = {
      server: { port: 12345, csrf: 'c', pid: process.pid },
      modelAliases: new Map([['model_placeholder_m535', 'Gemini 4 Neon (XHigh)']]),
      async getUserStatus() { return { identity: bucket, accountLabel: 'u***@e.com', credits: null, modelAliases: this.modelAliases, rawModels: [] }; },
      async getQuotaSummary() { return [{ id: 'gemini', name: 'Gemini', windows: { weekly: { available: true, remaining: 0.96, resetAt: new Date(Date.now() + 86400000).toISOString() } } }]; },
      async getAllCascadeTrajectories() { return { trajectorySummaries: {} }; },
      async getCascadeTrajectorySteps(cid) {
        if (cid !== liveCid) return { steps: [] };
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT' },
            {
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              metadata: {
                model: 'model_placeholder_m535',
                generationDuration: '2.0s',
                modelUsage: { inputTokens: 40000, cacheReadTokens: 120000, cacheWriteTokens: 0, outputTokens: 300 },
              },
            },
          ],
        };
      },
    };

    const panel = await createPanelServer({ paths, lsClient: fakeLs });
    const { port } = await panel.listen(0);
    try {
      // 1. History fallback computes non-zero percent from usedFraction
      const histRes = await httpRaw({ port, path: `/api/metrics?conversationId=${convId}` });
      assert.equal(histRes.status, 200);
      assert.equal(histRes.json.context.usedTokens, 165600);
      assert.equal(histRes.json.context.maxTokens, 512000);
      assert.ok(histRes.json.context.percent > 30, `expected >30% context from usedFraction, got ${histRes.json.context.percent}`);

      // 2. Live conversation trajectory computes real active session context % and tokens
      const liveRes = await httpRaw({ port, path: `/api/metrics?conversationId=${liveCid}` });
      assert.equal(liveRes.status, 200);
      assert.equal(liveRes.json.context.usedTokens, 160300);
      assert.equal(liveRes.json.context.maxTokens, 512000);
      assert.ok(liveRes.json.context.percent > 31, `expected >31% live context, got ${liveRes.json.context.percent}`);
      assert.equal(liveRes.json.cache.totalTokens, 160300);

      // 3. plugin:// proxy Host header allowed over loopback + CSP allows plugin: & frame-ancestors
      const pluginRes = await httpRaw({ port, path: '/', headers: { Host: `agy-powerdashboard--panel-${port}` } });
      assert.equal(pluginRes.status, 200);
      const csp = String(pluginRes.headers['content-security-policy'] || '');
      assert.ok(csp.includes('plugin:'), 'CSP must allow plugin: scheme');
      assert.ok(csp.includes('frame-ancestors') && csp.includes('http://localhost:*'), 'CSP frame-ancestors must allow host renderer');
    } finally {
      await panel.close();
    }

    // 4. CdpBridge passes plugin:// URL into window.__apdPanelUrl
    const bridge = new CdpBridge({
      repoRoot: REPO_ROOT,
      paths,
      sidecarPort: 57721,
      panelUrl: 'plugin://agy-powerdashboard--panel-57721/?token=tok123',
    });
    const bundle = await bridge.buildInjectionBundle({ language: 'zh-CN' });
    assert.ok(bundle.includes('plugin://agy-powerdashboard--panel-57721/?token=tok123'), 'bundle must inject plugin:// panelUrl');

    // 5. host/inline-bar.js & CSS preserve verbatim original agy-context-dashboard bar parity
    //    (12px conic-gradient .context-ring, 14px 2.35-stroke .quota-ring, compat/theme.cjs sync, no stray footer)
    const barSrc = await readFile(join(REPO_ROOT, 'host', 'inline-bar.js'), 'utf8');
    const barCss = await readFile(join(REPO_ROOT, 'host', 'inline-bar.css'), 'utf8');
    assert.ok(!barSrc.includes('composer.box.parentElement.insertBefore(turnFooterNode'), 'must not inject stray footer below composer box');
    assert.ok(barSrc.includes('buildContextRingSpan'), 'must render verbatim original conic-gradient context-ring span');
    assert.ok(barSrc.includes('attachThemeController') && barSrc.includes('--color-primary'), 'must reuse verbatim compat/theme.cjs host color/surface engine');
    assert.ok(!barSrc.includes('hostNode.style.cssText ='), 'must never wipe --apd-* theme vars via style.cssText');
    assert.ok(barCss.includes('width: 12px') && barCss.includes('radial-gradient(circle, transparent 43%, #000 47%)'), 'context-ring must match verbatim 12px 43%/47% conic-gradient mask');
    assert.ok(barCss.includes('width: 14px') && barCss.includes('stroke-width: 2.35'), 'quota-ring must match verbatim 14px 2.35 stroke-width');
    assert.ok(/\.cache-total\s*\{\s*display:\s*inline;/.test(barCss), '.cache-total must use display: inline so space before " tok" is never collapsed');
    assert.ok(barSrc.includes("return 'Ctx';") && barSrc.includes("return 'Wk';"), 'inline status bar labels must stay English regardless of panel language');
    assert.ok(barSrc.includes('Latest decode') && barSrc.includes('Session Token · Cache') && barSrc.includes('Five-hour quota'), 'hover cards must match original upper-half layouts');
    assert.ok(barSrc.includes('GEMINI ONLY') && !barSrc.includes('quota-siblings'), 'quota hover card must show Gemini only without Claude siblings');
    assert.ok(barSrc.includes('syncTurnFooters') && barSrc.includes('cascade-system-message-toolbar') && barCss.includes('.turn-popover'), 'inline-bar must render per-turn reply footer and detail popover');
    assert.ok(barSrc.includes('quota-update-btn') && barSrc.includes('acknowledgeUpdate') && barCss.includes('data-update-dot'), 'quota card must include update button with dismiss-on-focus red dot');
    const ovSrc = await readFile(join(REPO_ROOT, 'sidecars', 'panel', 'ui', 'views', 'overview-view.js'), 'utf8');
    assert.ok(!ovSrc.includes('heat-legend') && ovSrc.includes('data-heat-tip'), 'heatmap must omit Less/More legend and use instant custom tooltip');
    assert.ok(bundle.includes('window.__apdInlineBar.dispose'), 'CDP bundle must hot-swap dispose stale instances on sidecar reload');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('e2e regression: exact original GetCascadeTrajectoryGeneratorMetadata + rate-quality (RATE_VERSION=4) TPS calculation', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'apd-rate-v4-'));
  try {
    const paths = {
      pluginId: 'agy-powerdashboard',
      profile: tmp,
      log: join(tmp, 'ls.log'),
      logCandidates: [],
      stateDir: join(tmp, 'state'),
      settingsFile: join(tmp, 'state', 'settings.json'),
      preferencesFile: join(tmp, 'state', 'preferences.json'),
      dataDir: join(tmp, 'data'),
      wallpaperDir: join(tmp, 'state', 'wallpapers'),
      pricingFile: join(tmp, 'state', 'pricing-overrides.json'),
      pricingCacheFile: join(tmp, 'data', 'pricing-official-cache.json'),
      dubiasCacheDir: join(tmp, 'data', 'dubias'),
      accountsDir: join(tmp, 'state', 'accounts'),
      migrationSentinelFile: join(tmp, 'data', '.migrated-from-pulse-v1.json'),
      pluginConfig: join(tmp, 'config.json'),
      pluginsDir: join(tmp, 'plugins'),
      pluginInstallDir: join(tmp, 'plugins', 'agy-powerdashboard'),
    };
    const cid = '22222222-3333-4444-8555-666666666666';
    const fakeLs = {
      server: { port: 12345, csrf: 'c', pid: process.pid },
      modelAliases: new Map([['model_placeholder_m535', 'Gemini Neon (XHigh)']]),
      async getUserStatus() { return { identity: sha256('rate-test'), accountLabel: 'u***@e.com', credits: null, modelAliases: this.modelAliases, rawModels: [] }; },
      async getQuotaSummary() { return [{ id: 'gemini', name: 'Gemini', windows: { '5h': { available: true, remaining: 0.9, resetAt: new Date(Date.now() + 3600000).toISOString() }, weekly: { available: true, remaining: 0.94, resetAt: new Date(Date.now() + 86400000).toISOString() } } }]; },
      async getAllCascadeTrajectories() { return { trajectorySummaries: {} }; },
      async getCascadeTrajectorySteps() {
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: { createdAt: '2027-01-01T10:00:00.000Z' } },
            {
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              status: 'CORTEX_STEP_STATUS_DONE',
              metadata: { createdAt: '2027-01-01T10:00:01.000Z', completedAt: '2027-01-01T10:00:10.000Z' },
              plannerResponse: { response: 'Done!', toolCalls: [] },
            },
          ],
        };
      },
      async getAllCascadeTrajectoryGeneratorMetadata() {
        return [
          // Qualified sample #1: 300 out / 2.0s = 150.0 tok/s, TTFT = 1.0s
          {
            stepIndices: [1],
            chatModel: {
              model: 'model_placeholder_m535',
              streamingDuration: '2.0s',
              timeToFirstToken: '1.0s',
              chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 512000, estimatedTokensUsed: 50000 } },
              usage: { responseId: 'r1', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: 10000, cacheReadTokens: 40000, cacheWriteTokens: 0, outputTokens: 300 },
            },
          },
          // Quarantined short-window sample (< 1s): 40 out / 0.2s = 200 tok/s -> MUST be excluded from TPS & peak!
          {
            stepIndices: [2],
            chatModel: {
              model: 'model_placeholder_m535',
              streamingDuration: '0.2s',
              timeToFirstToken: '4.0s',
              usage: { responseId: 'r2', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: 500, cacheReadTokens: 50000, cacheWriteTokens: 0, outputTokens: 40 },
            },
          },
          // Qualified sample #2: 600 out / 3.0s = 200.0 tok/s, TTFT = 3.0s
          {
            stepIndices: [3],
            chatModel: {
              model: 'model_placeholder_m535',
              streamingDuration: '3.0s',
              timeToFirstToken: '3.0s',
              chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 512000, estimatedTokensUsed: 65000 } },
              usage: { responseId: 'r3', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: 5000, cacheReadTokens: 60000, cacheWriteTokens: 0, outputTokens: 600 },
            },
          },
        ];
      },
    };

    const panel = await createPanelServer({ paths, lsClient: fakeLs });
    const { port } = await panel.listen(0);
    try {
      const res = await httpRaw({ port, path: `/api/metrics?conversationId=${cid}` });
      assert.equal(res.status, 200);
      // Latest qualified decode: 600 / 3.0s = 200.0 tok/s
      assert.equal(res.json.speed.tokensPerSec, 200);
      // Token-weighted session decode across qualified samples only: (300 + 600) / (2.0 + 3.0) = 180.0 tok/s
      assert.equal(res.json.speed.sessionTokensPerSec, 180);
      // E2E speed across qualified samples: (300 + 600) / ((1+2) + (3+3)) = 900 / 9 = 100.0 tok/s
      assert.equal(res.json.speed.e2eTokensPerSec, 100);
      // Peak decode: 200.0 tok/s
      assert.equal(res.json.speed.peakTokensPerSec, 200);
      // TTFT P50 across all 3 samples [1.0, 3.0, 4.0] = 3.0s, latest = 3.0s
      assert.equal(res.json.speed.ttftSeconds, 3);
      assert.equal(res.json.speed.latestTtftSeconds, 3);
      // Cache & tokens include ALL 3 requests (quarantine preserves usage!)
      assert.equal(res.json.cache.readTokens, 150000);
      assert.equal(res.json.cache.uncachedTokens, 15500);
      assert.equal(res.json.cache.outputTokens, 940);
      assert.deepEqual(res.json.speed.recentTps, [150, 200]);
      // Per-turn reply footer summary populated
      assert.equal(res.json.speed.totalCompletedTurns, 1);
      assert.equal(res.json.speed.turns.length, 1);
      assert.equal(res.json.speed.turns[0].model, 'Gemini Neon (XHigh)');
      assert.equal(res.json.speed.turns[0].inputTokens, 50000);
      assert.equal(res.json.speed.turns[0].outputTokens, 300);
      assert.equal(res.json.speed.turns[0].durationSeconds, 10);
    } finally {
      await panel.close();
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
