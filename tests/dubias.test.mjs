import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { validatePayloadShape } from '../shared/api-contract.mjs';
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
  const calls = [];
  let pollCount = 0;
  const happyRpc = async (method, body) => {
    calls.push({ method, body });
    if (method === CREATE_CONVERSATION_METHOD) {
      assert.equal(body.title, 'Dubias Probe');
      assert.deepEqual(body.tags, ['dubias-probe']);
      assert.equal(Object.hasOwn(body, 'projectId'), false, 'must omit projectId');
      assert.equal(Object.hasOwn(body, 'environmentId'), false, 'must omit environmentId');
      assert.equal(body.model, 'MODEL_PLACEHOLDER_M535');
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
    model: 'MODEL_PLACEHOLDER_M535',
    prompt: 'Give 300 integers',
    pollIntervalMs: 5,
  });
  assert.equal(reply, '11, 22, 33, 44');
  assert.equal(calls.at(-1).method, DELETE_CONVERSATION_METHOD);
  assert.deepEqual(calls.at(-1).body, { conversationId: 'probe-conv-1' });

  // Tool-call rejection MUST still call DeleteConversation in finally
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

  // Abort during polling MUST still call DeleteConversation in finally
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

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    () => runScoringInWorker({ answers: [], signal: aborted.signal }),
    (err) => err.code === 'CANCELLED',
  );
});

test('dubias/dubias-service: multi-model selection, history comparison, clear-history, stop & manual fallback', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'apd-dubias-svc-'));
  try {
    const createdModels = [];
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
        createdModels.push(body.model || null);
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
      getTargetContext: async () => ({ model: 'Gemini Neon (XHigh)', connected: true }),
      getAvailableModels: async () => [
        { id: 'MODEL_PLACEHOLDER_M535', label: 'Gemini Neon (XHigh)', family: 'Gemini' },
        { id: 'MODEL_PLACEHOLDER_M402', label: 'Claude Opus 5.5 (High)', family: 'Claude' },
      ],
      callLsRpc,
      lmfpdModule: mockLmfpd,
      useWorker: false,
      pollIntervalMs: 5,
    });

    // 1) Initial state exposes available models
    const st0 = await service.getState();
    assert.equal(st0.models.length, 2);
    assert.equal(st0.models[1].label, 'Claude Opus 5.5 (High)');

    // 2) Run detection targeting Model #1 (Gemini Neon XHigh)
    const run1 = await service.handleAction({ action: 'start', model: 'MODEL_PLACEHOLDER_M535', wait: true });
    assert.equal(validatePayloadShape(run1, ['ok', 'enabled', 'models', 'job', 'history', 'bank']).valid, true);
    assert.equal(run1.job.status, 'done');
    assert.equal(run1.job.modelLabel, 'Gemini Neon (XHigh)');
    assert.equal(run1.history.length, 1);
    assert.deepEqual(createdModels.slice(0, 3), ['MODEL_PLACEHOLDER_M535', 'MODEL_PLACEHOLDER_M535', 'MODEL_PLACEHOLDER_M535']);

    // 3) Run detection targeting Model #2 (Claude Opus 5.5 High) -> history now has 2 models to compare!
    const run2 = await service.handleAction({ action: 'start', model: 'MODEL_PLACEHOLDER_M402', wait: true });
    assert.equal(run2.job.modelLabel, 'Claude Opus 5.5 (High)');
    assert.equal(run2.history.length, 2);
    assert.equal(run2.history[0].modelLabel, 'Claude Opus 5.5 (High)');
    assert.equal(run2.history[1].modelLabel, 'Gemini Neon (XHigh)');
    assert.deepEqual(createdModels.slice(3, 6), ['MODEL_PLACEHOLDER_M402', 'MODEL_PLACEHOLDER_M402', 'MODEL_PLACEHOLDER_M402']);
    assert.equal(deletedIds.length, 6);

    // 4) Manual scoring appends to history without invoking LS RPC
    const rpcCountBeforeManual = createdModels.length;
    await service.handleAction({ action: 'manual-challenges' });
    const manualScored = await service.handleAction({
      action: 'manual-score',
      modelLabel: 'External Model X',
      answers: [makeNumericReply(300), makeNumericReply(300), makeNumericReply(300)],
    });
    assert.equal(manualScored.job.mode, 'manual');
    assert.equal(manualScored.job.modelLabel, 'External Model X');
    assert.equal(manualScored.history.length, 3);
    assert.equal(createdModels.length, rpcCountBeforeManual);

    // 5) Clear history
    const cleared = await service.handleAction({ action: 'clear-history' });
    assert.equal(cleared.history.length, 0);

    await service.dispose();

    // 6) Offline LS degrades to typed error + manualFallback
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

    // 7) Stop aborts an in-flight probe and triggers DeleteConversation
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

    // 8) Durable checkpoint + automatic resume after sidecar restart!
    const resumeDir = await mkdtemp(join(tmpdir(), 'apd-dubias-resume-'));
    try {
      const challenges = generateChallenges(3).map((c, idx) => ({
        id: `challenge-${idx + 1}`,
        index: idx + 1,
        expected_count: c.expected_count,
        prompt: c.prompt,
      }));
      // Simulate a crash mid-step-2: answer #1 already saved, probe conv-step-2 already created on LS!
      await writeFile(join(resumeDir, 'dubias-state.json'), JSON.stringify({
        schema: 1,
        history: [],
        lastJob: null,
        activeJob: {
          model: 'MODEL_PLACEHOLDER_M535',
          modelLabel: 'Gemini Neon (XHigh)',
          startedAt: Date.now() - 15000,
          challenges,
          answers: [{ text: makeNumericReply(300), expected_count: challenges[0].expected_count }],
          activeConversationId: 'conv-resumed-step-2',
        },
      }), 'utf8');

      const resumeCreates = [];
      const resumeDeletes = [];
      const resumeRpc = async (method, body) => {
        if (method === CREATE_CONVERSATION_METHOD) {
          resumeCreates.push(body.model);
          return { conversationId: `conv-new-${resumeCreates.length}` };
        }
        if (method === GET_CONVERSATION_METHOD) {
          return { state: { runState: 'RUN_STATE_IDLE' } };
        }
        if (method === GET_TRAJECTORY_STEPS_METHOD) {
          return {
            steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: makeNumericReply(300) } }],
          };
        }
        if (method === DELETE_CONVERSATION_METHOD) {
          resumeDeletes.push(body.conversationId);
          return {};
        }
        throw new Error(`Unexpected RPC: ${method}`);
      };

      const resumedSvc = createDubiasService({
        paths: { stateDir: resumeDir, dubiasCacheDir: resumeDir },
        callLsRpc: resumeRpc,
        lmfpdModule: mockLmfpd,
        useWorker: false,
        pollIntervalMs: 5,
      });
      await resumedSvc.getState();
      await resumedSvc.waitForActive();
      const finalState = await resumedSvc.getState();

      assert.equal(finalState.job.status, 'done', 'resumed job must auto-complete');
      assert.equal(finalState.job.result.used, 3, 'resumed job must combine saved step 1 + resumed step 2 + new step 3');
      assert.equal(resumeCreates.length, 1, 'must only create 1 new probe for step 3 (reusing step 2 conv)');
      assert.deepEqual(resumeDeletes, ['conv-resumed-step-2', 'conv-new-1'], 'must clean up both resumed and new probes');
      assert.equal(finalState.history.length, 1, 'completed run must be persisted in history');
      await resumedSvc.dispose();
    } finally {
      await rm(resumeDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
