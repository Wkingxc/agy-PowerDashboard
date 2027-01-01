// Dubias model fingerprinting service managing isolated LS probes, worker-thread scoring,
// local reference-bank cache, and offline/manual challenge & scoring fallback.
import { join } from 'node:path';
import { DUBIAS_ACTIONS } from '../../../shared/constants.mjs';
import { buildDubiasPayload } from '../../../shared/api-contract.mjs';
import {
  DEFAULT_DATA_URLS,
  generateChallenges,
  inspectBankCache,
  loadDetector,
} from './lmfpd.mjs';
import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  sampleChallengesWithLs,
} from './ls-probe.mjs';
import { projectAnalysisResult, runScoringInWorker } from './dubias-worker.mjs';

function classifyErrorCode(err, signal) {
  if (signal?.aborted || err?.name === 'AbortError' || err?.code === 'CANCELLED') return 'CANCELLED';
  if (typeof err?.code === 'string' && err.code) return err.code;
  const msg = String(err?.message || '');
  if (/tool/i.test(msg)) return 'TOOL_CALL_DETECTED';
  if (/offline|unavailable|econnrefused/i.test(msg)) return 'LS_OFFLINE';
  if (/reference data|cannot download|schema/i.test(msg)) return 'BANK_LOAD_FAILED';
  return 'ERROR';
}

function buildManualChallengesList(genFn) {
  const list = genFn(3);
  return list.map((c, idx) => ({
    id: `challenge-${idx + 1}`,
    index: idx + 1,
    expected_count: c.expected_count,
    prompt: c.prompt,
  }));
}

export function createDubiasService({
  paths = {},
  getTargetContext = null,
  getAvailableModels = null,
  callLsRpc = null,
  workerUrl = undefined,
  fetchImpl = undefined,
  lmfpdModule = null,
  useWorker = true,
  source = DEFAULT_DATA_URLS,
  now = Date.now,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  probeTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
} = {}) {
  const cachePath = paths?.dubiasCacheDir ? join(paths.dubiasCacheDir, 'data.bin') : undefined;
  const genChallenges = lmfpdModule?.generateChallenges || generateChallenges;
  const loadDetectorFn = lmfpdModule?.loadDetector || loadDetector;
  const inspectCacheFn = lmfpdModule?.inspectBankCache || inspectBankCache;

  let enabled = true;
  let target = null;
  let models = [];
  let history = [];
  let bank = { loaded: false, date: null, modelCount: 0 };
  let manualFallback = null;
  let activeController = null;
  let activePromise = null;
  let job = null;

  // Non-blocking initial cache inspection (zero network).
  if (cachePath) {
    Promise.resolve(inspectCacheFn(cachePath))
      .then((info) => {
        if (info?.loaded) bank = info;
      })
      .catch(() => {});
  }

  async function refreshContext() {
    const tasks = [];
    if (typeof getTargetContext === 'function') {
      tasks.push(
        Promise.resolve(getTargetContext())
          .then((ctx) => {
            target = ctx && typeof ctx === 'object' ? ctx : null;
          })
          .catch(() => {
            target = null;
          }),
      );
    }
    if (typeof getAvailableModels === 'function') {
      tasks.push(
        Promise.resolve(getAvailableModels())
          .then((list) => {
            if (Array.isArray(list)) models = list;
          })
          .catch(() => {}),
      );
    }
    if (tasks.length) await Promise.all(tasks);
    return target;
  }

  function resolveModelLabel(modelId, explicitLabel = null) {
    if (typeof explicitLabel === 'string' && explicitLabel.trim()) return explicitLabel.trim();
    if (typeof modelId === 'string' && modelId.trim()) {
      const hit = models.find((m) => m.id === modelId.trim() || m.label === modelId.trim());
      if (hit?.label) return hit.label;
      return modelId.trim();
    }
    return target?.model || 'Active Model';
  }

  function pushHistory(entry) {
    history.unshift({
      id: `run-${now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: new Date(now()).toISOString(),
      ...entry,
    });
    if (history.length > 30) history = history.slice(0, 30);
  }

  async function scoreAnswers(answers, signal) {
    // Use worker_threads by default for heap isolation; fall back to in-process when
    // a custom fetchImpl or mocked lmfpdModule is injected (e.g. unit tests).
    const shouldUseWorker = useWorker && !fetchImpl && !lmfpdModule;
    if (shouldUseWorker) {
      return await runScoringInWorker({
        answers,
        cachePath,
        source,
        signal,
        ...(workerUrl ? { workerUrl } : {}),
      });
    }

    if (signal?.aborted) {
      throw Object.assign(new Error('Dubias scoring cancelled'), { name: 'AbortError', code: 'CANCELLED' });
    }
    const detector = await loadDetectorFn({
      cache: cachePath,
      source,
      fetchImpl,
    });
    if (signal?.aborted) {
      throw Object.assign(new Error('Dubias scoring cancelled'), { name: 'AbortError', code: 'CANCELLED' });
    }
    const analysis = detector.analyze(answers);
    const result = projectAnalysisResult(analysis, detector.builtAt);
    const nextBank = {
      loaded: true,
      date: String(detector.builtAt || '').slice(0, 10) || null,
      modelCount: Number.isFinite(detector.modelCount) ? detector.modelCount : 0,
    };
    return { result, bank: nextBank };
  }

  function snapshot() {
    return buildDubiasPayload({
      enabled,
      target,
      models: models.map((m) => ({ ...m })),
      job: job ? { ...job } : null,
      history: history.map((h) => ({ ...h })),
      bank: { ...bank },
      manualFallback: manualFallback
        ? {
            ...manualFallback,
            challenges: Array.isArray(manualFallback.challenges)
              ? manualFallback.challenges.map((c) => ({ ...c }))
              : [],
          }
        : null,
    });
  }

  function abortActive() {
    if (activeController && !activeController.signal.aborted) {
      activeController.abort();
    }
  }

  async function handleStart(body = {}) {
    if (activePromise) {
      throw Object.assign(new Error('A Dubias detection job is already running'), {
        code: 'ALREADY_RUNNING',
        status: 409,
      });
    }

    await refreshContext();
    const model = typeof body?.model === 'string' && body.model.trim()
      ? body.model.trim()
      : null;
    const modelLabel = resolveModelLabel(model, body?.modelLabel);

    if (typeof callLsRpc !== 'function') {
      const challenges = buildManualChallengesList(genChallenges);
      manualFallback = {
        reason: 'LS_OFFLINE',
        challenges,
      };
      job = {
        mode: 'auto',
        model,
        modelLabel,
        busy: false,
        step: 0,
        totalSteps: 3,
        startedAt: now(),
        seconds: 0,
        status: 'error',
        errorCode: 'LS_OFFLINE',
        error: 'Antigravity Language Server is offline; use manual challenges below.',
        result: null,
      };
      return snapshot();
    }

    const controller = new AbortController();
    activeController = controller;
    const startedAt = now();
    const challenges = buildManualChallengesList(genChallenges);

    job = {
      mode: 'auto',
      model,
      modelLabel,
      busy: true,
      step: 0,
      totalSteps: challenges.length,
      startedAt,
      seconds: 0,
      status: 'sampling',
      errorCode: null,
      error: null,
      result: null,
    };

    const runPromise = (async () => {
      try {
        const answers = await sampleChallengesWithLs({
          callLsRpc,
          model,
          challenges,
          signal: controller.signal,
          timeoutMs: probeTimeoutMs,
          pollIntervalMs,
          onProgress: ({ step }) => {
            if (job) {
              job.step = step;
              job.status = 'sampling';
            }
          },
        });

        if (job) job.status = 'scoring';
        const { result, bank: nextBank } = await scoreAnswers(answers, controller.signal);
        if (nextBank) bank = nextBank;
        manualFallback = null;
        const seconds = Math.max(0, Math.round((now() - startedAt) / 1000));
        job = {
          ...job,
          busy: false,
          seconds,
          status: 'done',
          errorCode: null,
          error: null,
          result,
        };
        pushHistory({
          mode: 'auto',
          modelId: model,
          modelLabel,
          status: 'done',
          seconds,
          result,
          error: null,
        });
      } catch (err) {
        const errorCode = classifyErrorCode(err, controller.signal);
        if (errorCode === 'LS_OFFLINE' || errorCode === 'CREATE_FAILED') {
          manualFallback = {
            reason: errorCode,
            challenges,
          };
        }
        const seconds = Math.max(0, Math.round((now() - startedAt) / 1000));
        const errMsg = err instanceof Error ? err.message : String(err);
        job = {
          ...job,
          busy: false,
          seconds,
          status: errorCode === 'CANCELLED' ? 'cancelled' : 'error',
          errorCode,
          error: errMsg,
          result: null,
        };
        if (errorCode !== 'CANCELLED') {
          pushHistory({
            mode: 'auto',
            modelId: model,
            modelLabel,
            status: 'error',
            seconds,
            result: null,
            error: errMsg,
          });
        }
      } finally {
        if (activeController === controller) activeController = null;
        if (activePromise === runPromise) activePromise = null;
      }
    })();

    activePromise = runPromise;

    // Optional waitForCompletion flag for deterministic synchronous callers/tests.
    if (body?.wait === true) {
      await runPromise;
    }

    return snapshot();
  }

  async function handleStop() {
    abortActive();
    if (activePromise) {
      await activePromise.catch(() => {});
    }
    return snapshot();
  }

  async function handleManualChallenges() {
    await refreshContext();
    const challenges = buildManualChallengesList(genChallenges);
    manualFallback = {
      reason: 'MANUAL',
      challenges,
    };
    return snapshot();
  }

  async function handleManualScore(body = {}) {
    if (activePromise) {
      throw Object.assign(new Error('Cannot score manually while an active probe is running'), {
        code: 'ALREADY_RUNNING',
        status: 409,
      });
    }
    const rawAnswers = body?.answers;
    if (!Array.isArray(rawAnswers) || rawAnswers.length < 1 || rawAnswers.length > 3) {
      throw Object.assign(new Error('answers must be an array of 1 to 3 replies'), {
        code: 'INVALID_ANSWERS',
        status: 400,
      });
    }

    const storedChallenges = manualFallback?.challenges || [];
    const answers = rawAnswers.map((item, idx) => {
      if (typeof item === 'string') {
        return {
          text: item,
          expected_count: storedChallenges[idx]?.expected_count ?? 300,
        };
      }
      if (item && typeof item === 'object' && typeof item.text === 'string') {
        return {
          text: item.text,
          expected_count: Number.isSafeInteger(item.expected_count)
            ? item.expected_count
            : (storedChallenges[idx]?.expected_count ?? 300),
        };
      }
      throw Object.assign(new Error(`Invalid answer at index ${idx}`), {
        code: 'INVALID_ANSWERS',
        status: 400,
      });
    });

    const startedAt = now();
    const controller = new AbortController();
    activeController = controller;
    const manualModelLabel = resolveModelLabel(body?.model || null, body?.modelLabel || 'Manual Paste');

    try {
      const { result, bank: nextBank } = await scoreAnswers(answers, controller.signal);
      if (nextBank) bank = nextBank;
      const seconds = Math.max(0, Math.round((now() - startedAt) / 1000));
      job = {
        mode: 'manual',
        model: body?.model || target?.model || null,
        modelLabel: manualModelLabel,
        busy: false,
        step: answers.length,
        totalSteps: answers.length,
        startedAt,
        seconds,
        status: 'done',
        errorCode: null,
        error: null,
        result,
      };
      pushHistory({
        mode: 'manual',
        modelId: body?.model || null,
        modelLabel: manualModelLabel,
        status: 'done',
        seconds,
        result,
        error: null,
      });
      return snapshot();
    } catch (err) {
      const errorCode = classifyErrorCode(err, controller.signal);
      const seconds = Math.max(0, Math.round((now() - startedAt) / 1000));
      job = {
        mode: 'manual',
        model: body?.model || target?.model || null,
        modelLabel: manualModelLabel,
        busy: false,
        step: answers.length,
        totalSteps: answers.length,
        startedAt,
        seconds,
        status: 'error',
        errorCode,
        error: err instanceof Error ? err.message : String(err),
        result: null,
      };
      return snapshot();
    } finally {
      if (activeController === controller) activeController = null;
    }
  }

  return {
    async getState() {
      await refreshContext();
      return snapshot();
    },

    async handleAction(body = {}) {
      const action = body?.action;
      if (!DUBIAS_ACTIONS.includes(action)) {
        throw Object.assign(new Error(`Unsupported Dubias action: ${String(action)}`), {
          code: 'INVALID_ACTION',
          status: 400,
        });
      }
      if (action === 'start') return handleStart(body);
      if (action === 'stop') return handleStop();
      if (action === 'manual-challenges') return handleManualChallenges();
      if (action === 'manual-score') return handleManualScore(body);
      if (action === 'clear-history') {
        history = [];
        return snapshot();
      }
      return snapshot();
    },

    async dispose() {
      abortActive();
      if (activePromise) {
        await activePromise.catch(() => {});
      }
    },
  };
}
