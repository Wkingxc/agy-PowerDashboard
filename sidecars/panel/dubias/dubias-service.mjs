// Dubias model fingerprinting service managing isolated LS probes, worker-thread scoring,
// local reference-bank cache, durable checkpoint/auto-resume across restarts & tab switches,
// multi-model comparison history, and offline/manual challenge & scoring fallback.
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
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

const MAX_RESUME_AGE_MS = 30 * 60 * 1000;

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

async function readJsonSafe(file) {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

async function atomicWriteJson(file, obj) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(obj, null, 2)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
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
  const stateDir = paths?.stateDir || paths?.dubiasCacheDir || null;
  const stateFile = stateDir ? join(stateDir, 'dubias-state.json') : null;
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
  let checkpoint = null; // { model, modelLabel, startedAt, challenges, answers, activeConversationId }
  let stateLoadPromise = null;
  let persistQueue = Promise.resolve();

  // Non-blocking initial cache inspection (zero network).
  if (cachePath) {
    Promise.resolve(inspectCacheFn(cachePath))
      .then((info) => {
        if (info?.loaded) bank = info;
      })
      .catch(() => {});
  }

  function persistState() {
    if (!stateFile) return Promise.resolve();
    const payload = {
      schema: 1,
      history: history.slice(0, 30),
      lastJob: job && !job.busy ? { ...job } : null,
      activeJob: checkpoint ? {
        model: checkpoint.model,
        modelLabel: checkpoint.modelLabel,
        startedAt: checkpoint.startedAt,
        challenges: checkpoint.challenges,
        answers: checkpoint.answers,
        activeConversationId: checkpoint.activeConversationId,
      } : null,
    };
    const op = persistQueue.then(() => atomicWriteJson(stateFile, payload).catch(() => {}));
    persistQueue = op.catch(() => {});
    return op;
  }

  function ensureStateLoaded({ autoResume = true } = {}) {
    if (stateLoadPromise) return stateLoadPromise;
    stateLoadPromise = (async () => {
      if (!stateFile) return;
      const saved = await readJsonSafe(stateFile);
      if (!saved || typeof saved !== 'object') return;
      if (Array.isArray(saved.history)) {
        history = saved.history.slice(0, 30);
      }
      if (saved.lastJob && typeof saved.lastJob === 'object' && !job) {
        job = { ...saved.lastJob, busy: false };
      }
      const savedActive = saved.activeJob;
      if (
        autoResume
        && savedActive
        && typeof savedActive === 'object'
        && Array.isArray(savedActive.challenges)
        && savedActive.challenges.length > 0
        && typeof callLsRpc === 'function'
        && (!savedActive.startedAt || (now() - savedActive.startedAt) < MAX_RESUME_AGE_MS)
      ) {
        // Seamlessly resume unfinished detection from saved checkpoint (including existing conversationId)!
        launchSamplingRun({
          model: savedActive.model || null,
          modelLabel: savedActive.modelLabel || 'Active Model',
          startedAt: savedActive.startedAt || now(),
          challenges: savedActive.challenges,
          initialAnswers: Array.isArray(savedActive.answers) ? savedActive.answers : [],
          resumeConversationId: savedActive.activeConversationId || null,
        });
      } else if (savedActive) {
        // Stale or unresumable checkpoint: clear it cleanly
        checkpoint = null;
        await persistState();
      }
    })();
    return stateLoadPromise;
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

  function launchSamplingRun({
    model,
    modelLabel,
    startedAt,
    challenges,
    initialAnswers = [],
    resumeConversationId = null,
  }) {
    const controller = new AbortController();
    activeController = controller;

    checkpoint = {
      model,
      modelLabel,
      startedAt,
      challenges,
      answers: initialAnswers.slice(),
      activeConversationId: resumeConversationId || null,
    };

    job = {
      mode: 'auto',
      model,
      modelLabel,
      busy: true,
      step: Math.min(challenges.length, initialAnswers.length + 1),
      totalSteps: challenges.length,
      startedAt,
      seconds: Math.max(0, Math.round((now() - startedAt) / 1000)),
      status: initialAnswers.length >= challenges.length ? 'scoring' : 'sampling',
      errorCode: null,
      error: null,
      result: null,
    };
    void persistState();

    const runPromise = (async () => {
      try {
        const answers = await sampleChallengesWithLs({
          callLsRpc,
          model,
          challenges,
          initialAnswers,
          resumeConversationId,
          signal: controller.signal,
          timeoutMs: probeTimeoutMs,
          pollIntervalMs,
          onProgress: ({ step }) => {
            if (job) {
              job.step = step;
              job.status = 'sampling';
              job.seconds = Math.max(0, Math.round((now() - startedAt) / 1000));
            }
          },
          onConversationCreated: async ({ conversationId }) => {
            if (checkpoint) {
              checkpoint.activeConversationId = conversationId;
              await persistState();
            }
          },
          onStepComplete: async ({ answers: nextAnswers }) => {
            if (checkpoint) {
              checkpoint.answers = nextAnswers;
              checkpoint.activeConversationId = null;
              await persistState();
            }
          },
        });

        if (job) {
          job.status = 'scoring';
          job.step = challenges.length;
        }
        const { result, bank: nextBank } = await scoreAnswers(answers, controller.signal);
        if (nextBank) bank = nextBank;
        manualFallback = null;
        checkpoint = null;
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
        await persistState();
      } catch (err) {
        const errorCode = classifyErrorCode(err, controller.signal);
        if (errorCode === 'LS_OFFLINE' || errorCode === 'CREATE_FAILED') {
          manualFallback = {
            reason: errorCode,
            challenges,
          };
        }
        checkpoint = null;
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
        await persistState();
      } finally {
        if (activeController === controller) activeController = null;
        if (activePromise === runPromise) activePromise = null;
      }
    })();

    activePromise = runPromise;
    return runPromise;
  }

  async function handleStart(body = {}) {
    await ensureStateLoaded({ autoResume: false });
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
      await persistState();
      return snapshot();
    }

    const startedAt = now();
    const challenges = buildManualChallengesList(genChallenges);
    const runPromise = launchSamplingRun({
      model,
      modelLabel,
      startedAt,
      challenges,
      initialAnswers: [],
      resumeConversationId: null,
    });

    // Optional waitForCompletion flag for deterministic synchronous callers/tests.
    if (body?.wait === true) {
      await runPromise;
    }

    return snapshot();
  }

  async function handleStop() {
    await ensureStateLoaded({ autoResume: false });
    checkpoint = null;
    abortActive();
    if (activePromise) {
      await activePromise.catch(() => {});
    }
    await persistState();
    return snapshot();
  }

  async function handleManualChallenges() {
    await ensureStateLoaded();
    await refreshContext();
    const challenges = buildManualChallengesList(genChallenges);
    manualFallback = {
      reason: 'MANUAL',
      challenges,
    };
    return snapshot();
  }

  async function handleManualScore(body = {}) {
    await ensureStateLoaded();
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
      await persistState();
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
      await persistState();
      return snapshot();
    } finally {
      if (activeController === controller) activeController = null;
    }
  }

  // Trigger non-blocking state hydration & auto-resume shortly after creation.
  if (stateFile) {
    void ensureStateLoaded({ autoResume: true }).catch(() => {});
  }

  return {
    async getState() {
      await ensureStateLoaded({ autoResume: true });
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
        await ensureStateLoaded();
        history = [];
        await persistState();
        return snapshot();
      }
      return snapshot();
    },

    async waitForActive() {
      if (activePromise) await activePromise.catch(() => {});
    },

    async dispose() {
      if (stateLoadPromise) await stateLoadPromise.catch(() => {});
      abortActive();
      if (activePromise) {
        await activePromise.catch(() => {});
      }
      await persistQueue.catch(() => {});
    },
  };
}
