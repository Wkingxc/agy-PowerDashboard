import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PreferencesStore } from '../shared/preferences-schema.mjs';
import { validatePayloadShape } from '../shared/api-contract.mjs';
import {
  OFFICIAL_GEMINI_PRICING_URL,
  PricingCatalog,
  assertSafePricingUrl,
  fetchOfficialGeminiPricing,
  normalizePricingLookupKey,
  parseOfficialGeminiPricingMarkdown,
} from '../sidecars/panel/pricing/catalog.mjs';
import {
  convertCurrency,
  estimateCost,
  formatCurrency,
} from '../sidecars/panel/pricing/calculator.mjs';
import { createPricingService } from '../sidecars/panel/pricing/pricing-service.mjs';

import {
  DEFAULT_DATA_URLS,
  assertSafeDubiasDataUrl,
  generateChallenges,
  inspectBankCache,
  loadDetector,
  parseNumbers,
} from '../sidecars/panel/dubias/lmfpd.mjs';
import {
  CREATE_CONVERSATION_METHOD,
  DELETE_CONVERSATION_METHOD,
  GET_CONVERSATION_METHOD,
  GET_TRAJECTORY_STEPS_METHOD,
  extractPlannerResponseAndCheckTools,
  probeChallengeWithLs,
} from '../sidecars/panel/dubias/ls-probe.mjs';
import {
  projectAnalysisResult,
  runScoringInWorker,
} from '../sidecars/panel/dubias/dubias-worker.mjs';
import { createDubiasService } from '../sidecars/panel/dubias/dubias-service.mjs';

const SAMPLE_OFFICIAL_MARKDOWN = `
## Gemini 2.5 Pro {#gemini-2.5-pro}

Model code: \`gemini-2.5-pro\`

<table>
  <tr><th>Category</th><th>Free Tier</th><th>Paid Tier</th></tr>
  <tr><td>Input price</td><td>Free</td><td>$1.30, prompts &lt;= 200k tokens<br>$2.60, prompts &gt; 200k tokens</td></tr>
  <tr><td>Output price</td><td>Free</td><td>$10.50, prompts &lt;= 200k tokens<br>$15.50, prompts &gt; 200k tokens</td></tr>
  <tr><td>Context caching price</td><td>Not available</td><td>$0.13, prompts &lt;= 200k tokens<br>$0.26, prompts &gt; 200k tokens</td></tr>
</table>

## Gemini 2.5 Flash {#gemini-2.5-flash}

Model code: \`gemini-2.5-flash\`

<table>
  <tr><th>Category</th><th>Free Tier</th><th>Paid Tier</th></tr>
  <tr><td>Input price</td><td>Free</td><td>$0.35</td></tr>
  <tr><td>Output price</td><td>Free</td><td>$2.60</td></tr>
  <tr><td>Context caching price</td><td>Not available</td><td>$0.035</td></tr>
</table>

## Gemini 3.1 Pro Preview {#gemini-3.1-pro-preview}

Model code: \`gemini-3.1-pro-preview\`

<table>
  <tr><th>Category</th><th>Free Tier</th><th>Paid Tier</th></tr>
  <tr><td>Input price</td><td>Not available</td><td>$2.10, prompts &lt;= 200k tokens<br>$4.20, prompts &gt; 200k tokens</td></tr>
  <tr><td>Output price</td><td>Not available</td><td>$12.50, prompts &lt;= 200k tokens<br>$18.50, prompts &gt; 200k tokens</td></tr>
  <tr><td>Context caching price</td><td>Not available</td><td>$0.21, prompts &lt;= 200k tokens<br>$0.42, prompts &gt; 200k tokens</td></tr>
</table>

## Gemini 4 Neon {#gemini-4-neon}

Model code: \`gemini-4-neon\`

<table>
  <tr><th>Category</th><th>Free Tier</th><th>Paid Tier</th></tr>
  <tr><td>Input price</td><td>Not available</td><td>$3.10</td></tr>
  <tr><td>Output price</td><td>Not available</td><td>$15.50</td></tr>
  <tr><td>Context caching price</td><td>Not available</td><td>$0.155</td></tr>
</table>

## Gemini Image Generation {#gemini-image}

Model code: \`gemini-2.5-image\`

<table>
  <tr><th>Category</th><th>Free Tier</th><th>Paid Tier</th></tr>
  <tr><td>Input price</td><td>Free</td><td>$1.00</td></tr>
  <tr><td>Output price</td><td>Free</td><td>$5.00</td></tr>
</table>
`;

function makeResponse(body, { status = 200, headers = { 'content-type': 'text/markdown; charset=utf-8' } } = {}) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headerMap.get(String(k).toLowerCase()) ?? null },
    async arrayBuffer() {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    async text() {
      return buf.toString('utf8');
    },
  };
}

/**
 * Create a minimal valid lmfpd-sdk data.bin cache file on disk for offline tests.
 * Uses the exact binary header format parsed by decodeDetector() and readCache().
 */
function buildSyntheticDataBin({ builtAt = '2026-04-01T00:00:00Z' } = {}) {
  const bundle = {
    schema: 'lmfpd-data-v1',
    detector_schema: 'shared-detector-v2',
    built_at: builtAt,
    models: [
      { id: 'gemini-4-neon', display_name: 'Gemini 4 Neon', response_count: 10 },
      { id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6', response_count: 10 },
    ],
    files: {
      'shared_detector.bin': {
        sha256: 'synthetic-sha256-test',
        parts: ['part-000.zst'],
      },
    },
  };
  const detectorObj = {
    schema: 'shared-detector-v2',
    bank_built_at: builtAt,
    model_ids: ['gemini-4-neon', 'claude-sonnet-4-6'],
    response_counts: [10, 10],
  };

  const detectorHeader = Buffer.from(JSON.stringify(detectorObj), 'utf8');
  const padLen = (4 - ((4 + detectorHeader.length) % 4)) % 4;
  const detectorLenBuf = Buffer.alloc(4);
  detectorLenBuf.writeUInt32LE(detectorHeader.length, 0);
  const detectorBytes = Buffer.concat([detectorLenBuf, detectorHeader, Buffer.alloc(padLen)]);

  const bundleBytes = Buffer.from(JSON.stringify(bundle), 'utf8');
  const bundleLenBuf = Buffer.alloc(4);
  bundleLenBuf.writeUInt32LE(bundleBytes.length, 0);
  return Buffer.concat([bundleLenBuf, bundleBytes, detectorBytes]);
}

function makeNumericReply(count = 300) {
  const nums = [];
  for (let i = 0; i < count; i++) {
    nums.push(((i * 37 + 19) % 355) + 1);
  }
  return nums.join(', ');
}

// ============================================================================
// 1. Pricing Engine Tests
// ============================================================================

test('pricing/catalog: strict HTTPS allowlist and official markdown parser', async () => {
  assert.equal(
    assertSafePricingUrl('https://aistudio.google.com/docs/pricing'),
    'https://aistudio.google.com/docs/pricing',
  );
  assert.equal(
    assertSafePricingUrl('https://ai.google.dev/gemini-api/docs/pricing'),
    'https://ai.google.dev/gemini-api/docs/pricing',
  );

  assert.throws(() => assertSafePricingUrl('http://aistudio.google.com/docs/pricing'), /HTTPS/);
  assert.throws(() => assertSafePricingUrl('https://evil.example.com/docs/pricing'), /allowlisted/);
  assert.throws(() => assertSafePricingUrl('https://aistudio.google.com/other/path'), /allowlisted/);
  assert.throws(() => assertSafePricingUrl('https://user:pass@aistudio.google.com/docs/pricing'), /allowlisted/);
  assert.throws(() => assertSafePricingUrl('https://aistudio.google.com:8443/docs/pricing'), /allowlisted/);

  const parsed = parseOfficialGeminiPricingMarkdown(SAMPLE_OFFICIAL_MARKDOWN);
  assert.equal(parsed.length, 4, 'excludes image section and keeps 4 chat/text Gemini models');

  const pro25 = parsed.find((m) => m.key === 'gemini-2.5-pro');
  assert.ok(pro25);
  assert.equal(pro25.input, 1.3);
  assert.equal(pro25.output, 10.5);
  assert.equal(pro25.cacheRead, 0.13);
  assert.equal(pro25.longAt, 200_000);
  assert.equal(pro25.long.input, 2.6);
  assert.equal(pro25.long.output, 15.5);
  assert.equal(pro25.long.cacheRead, 0.26);

  // Redirect allowlist validation
  let hops = 0;
  const fetched = await fetchOfficialGeminiPricing({
    url: OFFICIAL_GEMINI_PRICING_URL,
    fetchImpl: async (url) => {
      hops++;
      if (url === OFFICIAL_GEMINI_PRICING_URL) {
        return makeResponse('', {
          status: 302,
          headers: { location: 'https://ai.google.dev/gemini-api/docs/pricing' },
        });
      }
      return makeResponse(SAMPLE_OFFICIAL_MARKDOWN);
    },
  });
  assert.equal(hops, 2);
  assert.equal(fetched.source, 'https://ai.google.dev/gemini-api/docs/pricing');
  assert.equal(fetched.models.length, 4);

  // Reject redirect to non-allowlisted host
  await assert.rejects(
    () => fetchOfficialGeminiPricing({
      fetchImpl: async () => makeResponse('', {
        status: 302,
        headers: { location: 'https://attacker.invalid/pricing' },
      }),
    }),
    /allowlisted/,
  );

  assert.equal(normalizePricingLookupKey('Gemini 4 Neon (High)'), 'gemini-4-neon');
});

test('pricing/calculator: tiers, short/long context, cache writes, savedUsd, overrides precedence, USD/CNY', () => {
  const catalog = new PricingCatalog({ now: () => Date.parse('2026-06-01T00:00:00Z') });
  const official = catalog.buildOfficialCatalog();
  const resolveModel = (name, opts) => catalog.resolveModel(name, opts);

  // Gemini 4 Neon standard tier with cache read savings
  const neon = estimateCost(
    { model: 'model_placeholder_m465', inputTokens: 100_000, outputTokens: 50_000, cachedTokens: 400_000 },
    { official, resolveModel, currency: 'USD', fxRate: 7.2 },
  );
  assert.ok(neon);
  assert.equal(neon.rateKey, 'gemini-4-neon');
  assert.equal(neon.source, 'official');
  // input: 0.1M * 3.00 = 0.30, output: 0.05M * 15.00 = 0.75, cacheRead: 0.4M * 0.15 = 0.06 => 1.11
  assert.ok(Math.abs(neon.totalUsd - 1.11) < 1e-9);
  // savedUsd: 0.4M * (3.00 - 0.15) = 1.14
  assert.ok(Math.abs(neon.savedUsd - 1.14) < 1e-9);

  // Fast tier (1.5x) and batch tier (0.5x)
  const neonFast = estimateCost(
    { model: 'gemini-4-neon', tier: 'fast', inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 },
    { official, resolveModel },
  );
  assert.ok(Math.abs(neonFast.totalUsd - 4.5) < 1e-9);

  const neonBatch = estimateCost(
    { model: 'gemini-4-neon', tier: 'batch', inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 },
    { official, resolveModel },
  );
  assert.ok(Math.abs(neonBatch.totalUsd - 1.5) < 1e-9);

  // Short vs Long context (>200k) for Gemini 2.5 Pro
  const shortPro = estimateCost(
    { model: 'gemini-2.5-pro', inputTokens: 150_000, outputTokens: 10_000, cachedTokens: 0 },
    { official, resolveModel },
  );
  assert.equal(shortPro.isLongContext, false);
  // 0.15 * 1.25 + 0.01 * 10 = 0.1875 + 0.10 = 0.2875
  assert.ok(Math.abs(shortPro.totalUsd - 0.2875) < 1e-9);

  const longPro = estimateCost(
    { model: 'gemini-2.5-pro', inputTokens: 250_000, outputTokens: 10_000, cachedTokens: 0 },
    { official, resolveModel },
  );
  assert.equal(longPro.isLongContext, true);
  // 0.25 * 2.50 + 0.01 * 15 = 0.625 + 0.15 = 0.775
  assert.ok(Math.abs(longPro.totalUsd - 0.775) < 1e-9);

  // Claude Sonnet cache write 30m vs 12h vs skip (short context <= 200k)
  const claude30m = estimateCost(
    { model: 'claude-sonnet-4-6', inputTokens: 0, outputTokens: 0, cachedTokens: 0, written: 100_000 },
    { official, resolveModel, writeTtl: '30m' },
  );
  assert.equal(claude30m.isLongContext, false);
  assert.ok(Math.abs(claude30m.cacheWriteUsd - 0.375) < 1e-9);

  const claude12h = estimateCost(
    { model: 'claude-sonnet-4-6', inputTokens: 0, outputTokens: 0, cachedTokens: 0, written: 100_000 },
    { official, resolveModel, writeTtl: '12h' },
  );
  assert.ok(Math.abs(claude12h.cacheWriteUsd - 0.6) < 1e-9);

  const claudeLongWrite = estimateCost(
    { model: 'claude-sonnet-4-6', inputTokens: 0, outputTokens: 0, cachedTokens: 0, written: 1_000_000 },
    { official, resolveModel, writeTtl: '30m' },
  );
  assert.equal(claudeLongWrite.isLongContext, true);
  assert.ok(Math.abs(claudeLongWrite.cacheWriteUsd - 7.5) < 1e-9);

  const claudeSkip = estimateCost(
    { model: 'claude-sonnet-4-6', inputTokens: 0, outputTokens: 0, cachedTokens: 0, written: 100_000 },
    { official, resolveModel, writeTtl: 'skip' },
  );
  assert.equal(claudeSkip, null);

  // Custom override precedence vs official basis
  const overrides = { standard: { 'gemini-4-neon': [10, 20, 1, 0, 0] } };
  const customCost = estimateCost(
    { model: 'gemini-4-neon', inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 1_000_000 },
    { official, overrides, basis: 'custom', currency: 'CNY', fxRate: 7.2, resolveModel },
  );
  assert.equal(customCost.source, 'custom');
  // 10 + 1 = 11 USD; saved = 10 - 1 = 9 USD; CNY = 11 * 7.2 = 79.2
  assert.ok(Math.abs(customCost.totalUsd - 11) < 1e-9);
  assert.ok(Math.abs(customCost.savedUsd - 9) < 1e-9);
  assert.ok(Math.abs(customCost.totalDisplay - 79.2) < 1e-9);

  const officialBasisCost = estimateCost(
    { model: 'gemini-4-neon', inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 1_000_000 },
    { official, overrides, basis: 'official', resolveModel },
  );
  assert.equal(officialBasisCost.source, 'official');
  assert.ok(Math.abs(officialBasisCost.totalUsd - 3.15) < 1e-9);

  assert.equal(convertCurrency(10, { currency: 'CNY', fxRate: 7.25 }), 72.5);
  assert.equal(formatCurrency(10, { currency: 'CNY', fxRate: 7.25 }), '¥72.50');
  assert.equal(formatCurrency(0.002, { currency: 'USD' }), '<$0.01');
});

test('pricing/pricing-service: official refresh, atomic persistence, overrides save & reset', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'apd-pricing-'));
  try {
    const paths = {
      pricingFile: join(dir, 'pricing-overrides.json'),
      pricingCacheFile: join(dir, 'pricing-official-cache.json'),
      preferencesFile: join(dir, 'preferences.json'),
    };
    const preferencesStore = new PreferencesStore({ file: paths.preferencesFile });
    await preferencesStore.set({ currency: 'CNY', fxRate: 7.3, pricingBasis: 'custom' });

    const mockFetch = async () => makeResponse(SAMPLE_OFFICIAL_MARKDOWN);
    const service = createPricingService({
      paths,
      preferencesStore,
      fetchImpl: mockFetch,
      now: () => Date.parse('2026-06-15T12:00:00Z'),
    });

    const initial = await service.getState();
    assert.equal(validatePayloadShape(initial, ['ok', 'official', 'overrides', 'tiers']).valid, true);
    assert.equal(initial.currency, 'CNY');
    assert.equal(initial.fxRate, 7.3);
    assert.equal(initial.stale, true);

    // Refresh official pricing & verify atomic cache file written
    const refreshed = await service.refreshOfficial();
    assert.equal(refreshed.stale, false);
    assert.equal(refreshed.official.syncedCount, 4);
    assert.equal(refreshed.official.models['gemini-2.5-pro'].tiers.standard.short[0], 1.3);

    const cacheDisk = JSON.parse(await readFile(paths.pricingCacheFile, 'utf8'));
    assert.equal(cacheDisk.version, 1);
    assert.equal(cacheDisk.models.length, 4);

    // Save custom override & verify atomic persistence
    const afterSave = await service.saveOverrides({
      tier: 'standard',
      overrides: {
        'gemini-4-neon': [4.5, 18, 0.25, 0, 0],
      },
    });
    assert.deepEqual(afterSave.overrides.standard['gemini-4-neon'], [4.5, 18, 0.25, 0, 0]);

    const est = service.estimateCost({
      model: 'gemini-4-neon',
      inputTokens: 1_000_000,
      outputTokens: 0,
      cachedTokens: 0,
    });
    assert.equal(est.source, 'custom');
    assert.equal(est.totalUsd, 4.5);
    assert.equal(est.currency, 'CNY');
    assert.ok(Math.abs(est.totalDisplay - 4.5 * 7.3) < 1e-9);

    // Reload in a fresh service instance to verify durable persistence
    const service2 = createPricingService({
      paths,
      preferencesStore,
      fetchImpl: async () => { throw new Error('should not fetch on reload'); },
      now: () => Date.parse('2026-06-15T12:05:00Z'),
    });
    const reloaded = await service2.getState();
    assert.equal(reloaded.official.syncedCount, 4);
    assert.deepEqual(reloaded.overrides.standard['gemini-4-neon'], [4.5, 18, 0.25, 0, 0]);

    // Reset single model override
    const afterReset = await service2.resetOverride({ tier: 'standard', model: 'gemini-4-neon' });
    assert.equal(afterReset.overrides.standard['gemini-4-neon'], undefined);

    service.dispose();
    service2.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. Dubias Fingerprinting Tests
// ============================================================================

test('dubias/lmfpd: challenge generation, strict HTTPS allowlist, parseNumbers, and disk cache inspection', async () => {
  const challenges = generateChallenges(3);
  assert.equal(challenges.length, 3);
  const lengths = new Set();
  for (const c of challenges) {
    assert.ok(typeof c.prompt === 'string' && c.prompt.length > 50);
    assert.ok(Number.isInteger(c.expected_count) && c.expected_count >= 292 && c.expected_count <= 332);
    lengths.add(c.expected_count);
  }
  assert.equal(lengths.size, 3, 'all 3 challenges have unique expected counts');

  assert.equal(DEFAULT_DATA_URLS[0], 'https://cdn.jsdelivr.net/npm/lmfpd-data@latest/');
  assert.equal(DEFAULT_DATA_URLS[1], 'https://cdn.jsdmirror.com/npm/lmfpd-data@latest/');

  assert.equal(
    assertSafeDubiasDataUrl('https://cdn.jsdelivr.net/npm/lmfpd-data@latest/bundle.json'),
    'https://cdn.jsdelivr.net/npm/lmfpd-data@latest/bundle.json',
  );
  assert.equal(
    assertSafeDubiasDataUrl('https://cdn.jsdmirror.com/npm/lmfpd-data@latest/chunks/part-0.zst'),
    'https://cdn.jsdmirror.com/npm/lmfpd-data@latest/chunks/part-0.zst',
  );
  assert.throws(() => assertSafeDubiasDataUrl('http://cdn.jsdelivr.net/npm/lmfpd-data@latest/bundle.json'), /HTTPS/);
  assert.throws(() => assertSafeDubiasDataUrl('https://evil.example.com/bundle.json'), /allowlisted/);

  const parsed = parseNumbers('12, 345, 7, 355, 1');
  assert.deepEqual(parsed, [12, 345, 7, 355, 1]);

  // Verify local disk cache loading without network access
  const dir = await mkdtemp(join(tmpdir(), 'apd-dubias-cache-'));
  try {
    const cachePath = join(dir, 'data.bin');
    assert.equal((await inspectBankCache(cachePath)).loaded, false);

    await writeFile(cachePath, buildSyntheticDataBin({ builtAt: '2026-04-01T00:00:00Z' }));
    const meta = await inspectBankCache(cachePath);
    assert.deepEqual(meta, { loaded: true, date: '2026-04-01', modelCount: 2 });

    let fetchCalled = false;
    const detector = await loadDetector({
      cache: cachePath,
      ttl: 86400,
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error('should not hit network when cache is fresh');
      },
    });
    assert.equal(fetchCalled, false);
    assert.equal(detector.builtAt, '2026-04-01T00:00:00Z');
    assert.equal(detector.modelCount, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('dubias/ls-probe: CreateConversation -> GetConversation -> GetCascadeTrajectorySteps -> DeleteConversation in finally', async () => {
  // 1) Happy path
  const calls = [];
  let pollCount = 0;
  const happyRpc = async (method, body) => {
    calls.push({ method, body });
    if (method === CREATE_CONVERSATION_METHOD) {
      assert.equal(body.title, 'Dubias Probe');
      assert.deepEqual(body.tags, ['dubias-probe']);
      assert.equal(Object.hasOwn(body, 'projectId'), false, 'must omit projectId');
      assert.equal(Object.hasOwn(body, 'environmentId'), false, 'must omit environmentId');
      return { conversationId: 'probe-conv-1' };
    }
    if (method === GET_CONVERSATION_METHOD) {
      pollCount++;
      return { state: { runState: pollCount >= 2 ? 'RUN_STATE_IDLE' : 'RUN_STATE_RUNNING' } };
    }
    if (method === GET_TRAJECTORY_STEPS_METHOD) {
      return {
        steps: [
          { type: 'CORTEX_STEP_TYPE_USER_INPUT', text: 'challenge' },
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: '11, 22, 33, 44' } },
        ],
      };
    }
    if (method === DELETE_CONVERSATION_METHOD) {
      return { ok: true };
    }
    throw new Error(`Unexpected RPC: ${method}`);
  };

  const reply = await probeChallengeWithLs({
    callLsRpc: happyRpc,
    model: 'gemini-4-neon',
    prompt: 'Give 300 integers',
    pollIntervalMs: 5,
  });
  assert.equal(reply, '11, 22, 33, 44');
  assert.equal(calls.at(-1).method, DELETE_CONVERSATION_METHOD);
  assert.deepEqual(calls.at(-1).body, { conversationId: 'probe-conv-1' });

  // 2) Tool-call rejection MUST still call DeleteConversation in finally
  let deletedOnTool = false;
  await assert.rejects(
    () => probeChallengeWithLs({
      prompt: 'Give 300 integers',
      pollIntervalMs: 5,
      callLsRpc: async (method) => {
        if (method === CREATE_CONVERSATION_METHOD) return { conversationId: 'probe-tool-1' };
        if (method === GET_CONVERSATION_METHOD) return { state: { runState: 'RUN_STATE_IDLE' } };
        if (method === GET_TRAJECTORY_STEPS_METHOD) {
          return {
            steps: [
              { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', runCommand: { command: 'python -c ...' } },
              { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: '1, 2, 3' } },
            ],
          };
        }
        if (method === DELETE_CONVERSATION_METHOD) {
          deletedOnTool = true;
          return {};
        }
        return {};
      },
    }),
    (err) => err.code === 'TOOL_CALL_DETECTED',
  );
  assert.equal(deletedOnTool, true, 'DeleteConversation must run in finally on tool-call rejection');

  // 3) Abort during polling MUST still call DeleteConversation in finally
  const controller = new AbortController();
  let deletedOnAbort = false;
  let abortPolls = 0;
  await assert.rejects(
    () => probeChallengeWithLs({
      prompt: 'Give 300 integers',
      signal: controller.signal,
      pollIntervalMs: 10,
      callLsRpc: async (method) => {
        if (method === CREATE_CONVERSATION_METHOD) return { conversationId: 'probe-abort-1' };
        if (method === GET_CONVERSATION_METHOD) {
          abortPolls++;
          if (abortPolls === 1) setTimeout(() => controller.abort(), 5);
          return { state: { runState: 'RUN_STATE_RUNNING' } };
        }
        if (method === DELETE_CONVERSATION_METHOD) {
          deletedOnAbort = true;
          return {};
        }
        return {};
      },
    }),
    (err) => err.code === 'CANCELLED' || err.name === 'AbortError',
  );
  assert.equal(deletedOnAbort, true, 'DeleteConversation must run in finally on abort');

  // 4) Error during polling MUST still call DeleteConversation in finally
  let deletedOnError = false;
  await assert.rejects(
    () => probeChallengeWithLs({
      prompt: 'Give 300 integers',
      pollIntervalMs: 5,
      callLsRpc: async (method) => {
        if (method === CREATE_CONVERSATION_METHOD) return { conversationId: 'probe-err-1' };
        if (method === GET_CONVERSATION_METHOD) throw new Error('LS socket dropped');
        if (method === DELETE_CONVERSATION_METHOD) {
          deletedOnError = true;
          return {};
        }
        return {};
      },
    }),
    /LS socket dropped/,
  );
  assert.equal(deletedOnError, true, 'DeleteConversation must run in finally on RPC error');

  // Direct unit check on extractPlannerResponseAndCheckTools
  assert.throws(
    () => extractPlannerResponseAndCheckTools({
      steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { toolCalls: [{ name: 'calc' }] } }],
    }),
    (err) => err.code === 'TOOL_CALL_DETECTED',
  );
});

test('dubias/worker: bounded result projection and worker_threads abort handling', async () => {
  const projected = projectAnalysisResult(
    {
      decision: 'scored',
      used_outputs: 3,
      results: [
        { model: 'm1', display_name: 'Model One', score: 0.912345, probability: 0.85 },
        { model: 'm2', display_name: 'Model Two', score: 0.412345, probability: 0.15 },
        { model: 'm3', display_name: 'Model Three', score: 0.1, probability: 0 },
        { model: 'm4', display_name: 'Model Four', score: 0.05, probability: 0 },
        { model: 'm5', display_name: 'Model Five', score: 0.02, probability: 0 },
        { model: 'm6', display_name: 'Model Six', score: 0.01, probability: 0 },
      ],
    },
    '2026-04-01T00:00:00Z',
  );
  assert.equal(projected.decision, 'scored');
  assert.equal(projected.used, 3);
  assert.equal(projected.date, '2026-04-01');
  assert.equal(projected.rows.length, 5, 'bounded to top 5 rows');

  // Pre-aborted signal rejects immediately without spawning a hung worker
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    () => runScoringInWorker({ answers: [], signal: aborted.signal }),
    (err) => err.code === 'CANCELLED',
  );
});

test('dubias/dubias-service: start/stop, offline fallback, manual-challenges, and manual-score', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'apd-dubias-svc-'));
  try {
    const createdIds = [];
    const deletedIds = [];
    let seq = 0;

    const mockLmfpd = {
      generateChallenges,
      inspectBankCache: async () => ({ loaded: true, date: '2026-04-01', modelCount: 42 }),
      loadDetector: async () => ({
        builtAt: '2026-04-01T00:00:00Z',
        modelCount: 42,
        analyze(answers) {
          assert.ok(answers.length >= 1 && answers.length <= 3);
          return {
            used_outputs: answers.length,
            decision: 'scored',
            results: [
              { model: 'gemini-4-neon', display_name: 'Gemini 4 Neon', score: 0.94, probability: 0.88 },
              { model: 'gemini-4-carbon', display_name: 'Gemini 4 Carbon', score: 0.51, probability: 0.12 },
            ],
          };
        },
      }),
    };

    const callLsRpc = async (method, body) => {
      if (method === CREATE_CONVERSATION_METHOD) {
        const id = `conv-${++seq}`;
        createdIds.push(id);
        return { conversationId: id };
      }
      if (method === GET_CONVERSATION_METHOD) {
        return { state: { runState: 'RUN_STATE_IDLE' } };
      }
      if (method === GET_TRAJECTORY_STEPS_METHOD) {
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: makeNumericReply(300) } },
          ],
        };
      }
      if (method === DELETE_CONVERSATION_METHOD) {
        deletedIds.push(body.conversationId);
        return {};
      }
      throw new Error(`Unexpected RPC: ${method}`);
    };

    const service = createDubiasService({
      paths: { dubiasCacheDir: dir },
      getTargetContext: async () => ({ model: 'gemini-4-neon', displayName: 'Gemini 4 Neon' }),
      callLsRpc,
      lmfpdModule: mockLmfpd,
      useWorker: false,
      pollIntervalMs: 5,
    });

    // 1) Full automated start (3 challenges -> 3 probes created & deleted -> scored)
    const afterStart = await service.handleAction({ action: 'start', wait: true });
    assert.equal(validatePayloadShape(afterStart, ['ok', 'enabled', 'job', 'bank']).valid, true);
    assert.equal(afterStart.job.status, 'done');
    assert.equal(afterStart.job.result.decision, 'scored');
    assert.equal(afterStart.job.result.used, 3);
    assert.equal(afterStart.job.result.rows[0].name, 'Gemini 4 Neon');
    assert.equal(afterStart.bank.modelCount, 42);
    assert.deepEqual(createdIds, ['conv-1', 'conv-2', 'conv-3']);
    assert.deepEqual(deletedIds, ['conv-1', 'conv-2', 'conv-3']);

    // 2) Manual challenges + manual score flow (zero LS RPCs)
    const rpcCountBeforeManual = createdIds.length;
    const manualCh = await service.handleAction({ action: 'manual-challenges' });
    assert.equal(manualCh.manualFallback.challenges.length, 3);
    assert.ok(manualCh.manualFallback.challenges[0].prompt.length > 50);

    const manualScored = await service.handleAction({
      action: 'manual-score',
      answers: [makeNumericReply(300), makeNumericReply(300), makeNumericReply(300)],
    });
    assert.equal(manualScored.job.mode, 'manual');
    assert.equal(manualScored.job.status, 'done');
    assert.equal(manualScored.job.result.decision, 'scored');
    assert.equal(createdIds.length, rpcCountBeforeManual, 'manual-score must not invoke LS RPC');

    await service.dispose();

    // 3) Offline LS degrades to typed error + manualFallback
    const offlineService = createDubiasService({
      paths: { dubiasCacheDir: dir },
      callLsRpc: null,
      lmfpdModule: mockLmfpd,
      useWorker: false,
    });
    const offlineRes = await offlineService.handleAction({ action: 'start' });
    assert.equal(offlineRes.job.errorCode, 'LS_OFFLINE');
    assert.equal(offlineRes.manualFallback.challenges.length, 3);
    await offlineService.dispose();

    // 4) Stop aborts an in-flight probe and triggers DeleteConversation
    let slowDeleted = false;
    const slowService = createDubiasService({
      paths: { dubiasCacheDir: dir },
      lmfpdModule: mockLmfpd,
      useWorker: false,
      pollIntervalMs: 15,
      callLsRpc: async (method) => {
        if (method === CREATE_CONVERSATION_METHOD) return { conversationId: 'slow-conv-1' };
        if (method === GET_CONVERSATION_METHOD) return { state: { runState: 'RUN_STATE_RUNNING' } };
        if (method === DELETE_CONVERSATION_METHOD) {
          slowDeleted = true;
          return {};
        }
        return {};
      },
    });
    const started = await slowService.handleAction({ action: 'start' });
    assert.equal(started.job.busy, true);
    await new Promise((r) => setTimeout(r, 25));
    const stopped = await slowService.handleAction({ action: 'stop' });
    assert.equal(stopped.job.busy, false);
    assert.equal(stopped.job.status, 'cancelled');
    assert.equal(slowDeleted, true, 'stop must trigger DeleteConversation cleanup');
    await slowService.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
