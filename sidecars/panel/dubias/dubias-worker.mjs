// Short-lived worker_threads worker isolating Dubias reference bank loading & scoring
// from the main sidecar heap. Supports abort messages and returns bounded summaries only.
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { DUBIAS_DECISIONS } from '../../../shared/constants.mjs';
import { loadDetector } from './lmfpd.mjs';

const DEFAULT_WORKER_TIMEOUT_MS = 120_000;

/**
 * Project raw lmfpd-sdk analysis into a bounded summary safe for the renderer.
 */
export function projectAnalysisResult(raw, builtAt = '') {
  if (!raw || typeof raw !== 'object') {
    throw Object.assign(new Error('Invalid Dubias analysis payload'), { code: 'INVALID_ANALYSIS' });
  }
  const decision = raw.decision;
  const used = raw.used_outputs ?? raw.used ?? 0;
  if (!DUBIAS_DECISIONS.includes(decision) || !Number.isInteger(used) || used < 0 || used > 3) {
    throw Object.assign(new Error('Invalid Dubias analysis decision or count'), { code: 'INVALID_ANALYSIS' });
  }
  const results = Array.isArray(raw.results) ? raw.results : [];
  const rows = results
    .slice(0, 5)
    .filter((item) => item && Number.isFinite(item.score))
    .map((item) => ({
      name: String(item.display_name || item.model || '—').slice(0, 90),
      model: String(item.model || item.display_name || '—').slice(0, 90),
      score: Math.round(item.score * 10000) / 10000,
      probability: Number.isFinite(item.probability) && item.probability >= 0 && item.probability <= 1
        ? Math.round(item.probability * 10000) / 10000
        : null,
    }));

  if (decision === 'scored' && !rows.length) {
    throw Object.assign(new Error('Scored Dubias analysis contained no valid rows'), { code: 'INVALID_ANALYSIS' });
  }

  return {
    decision,
    used,
    date: String(builtAt || '').slice(0, 10) || null,
    rows,
  };
}

// Worker entrypoint when spawned via new Worker(new URL(import.meta.url), { workerData: { dubiasWorker: true, ... } })
if (parentPort && workerData?.dubiasWorker) {
  const controller = new AbortController();
  parentPort.on('message', (msg) => {
    if (msg === 'abort' || msg === 'stop' || msg?.action === 'abort') {
      controller.abort();
    }
  });

  (async () => {
    try {
      if (controller.signal.aborted) {
        parentPort.postMessage({ ok: false, errorCode: 'CANCELLED', error: 'Cancelled' });
        return;
      }

      const detector = await loadDetector({
        cache: workerData.cachePath || undefined,
        source: workerData.source || undefined,
        ttl: workerData.ttl ?? 86400,
      });

      if (controller.signal.aborted) {
        parentPort.postMessage({ ok: false, errorCode: 'CANCELLED', error: 'Cancelled' });
        return;
      }

      const bank = {
        loaded: true,
        date: String(detector.builtAt || '').slice(0, 10) || null,
        modelCount: Number.isFinite(detector.modelCount) ? detector.modelCount : 0,
      };

      if (workerData.mode === 'bank-info') {
        parentPort.postMessage({ ok: true, bank });
        return;
      }

      const analysis = detector.analyze(workerData.answers || []);
      const result = projectAnalysisResult(analysis, detector.builtAt);
      parentPort.postMessage({ ok: true, result, bank });
    } catch (err) {
      const code = controller.signal.aborted
        ? 'CANCELLED'
        : (typeof err?.code === 'string' ? err.code : 'BANK_LOAD_FAILED');
      parentPort.postMessage({
        ok: false,
        errorCode: code,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
}

/**
 * Run reference-bank loading and statistical scoring inside a short-lived Worker thread.
 */
export function runScoringInWorker({
  answers,
  cachePath,
  source = undefined,
  ttl = 86400,
  signal = undefined,
  workerUrl = new URL(import.meta.url),
  timeoutMs = DEFAULT_WORKER_TIMEOUT_MS,
} = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Dubias scoring cancelled'), { name: 'AbortError', code: 'CANCELLED' }));
      return;
    }

    const worker = new Worker(workerUrl, {
      execArgv: [],
      workerData: {
        dubiasWorker: true,
        mode: 'score',
        answers,
        cachePath,
        source,
        ttl,
      },
    });

    let settled = false;
    let killTimer = null;
    let timeoutTimer = null;

    const cleanup = () => {
      clearTimeout(killTimer);
      clearTimeout(timeoutTimer);
      signal?.removeEventListener?.('abort', onAbort);
    };

    const finishResolve = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      void worker.terminate();
      resolve(val);
    };

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      void worker.terminate();
      reject(err);
    };

    const onAbort = () => {
      try { worker.postMessage('abort'); } catch {}
      killTimer = setTimeout(() => {
        finishReject(Object.assign(new Error('Dubias scoring cancelled'), { name: 'AbortError', code: 'CANCELLED' }));
      }, 2000);
      if (typeof killTimer.unref === 'function') killTimer.unref();
    };

    timeoutTimer = setTimeout(() => {
      try { worker.postMessage('abort'); } catch {}
      finishReject(Object.assign(new Error('Dubias worker timed out'), { code: 'TIMEOUT' }));
    }, timeoutMs);
    if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();

    signal?.addEventListener?.('abort', onAbort, { once: true });

    worker.on('message', (msg) => {
      if (msg?.ok) {
        finishResolve({ result: msg.result, bank: msg.bank });
      } else {
        finishReject(Object.assign(new Error(msg?.error || 'Dubias worker failed'), {
          code: msg?.errorCode || 'WORKER_ERROR',
        }));
      }
    });

    worker.once('error', (err) => {
      finishReject(Object.assign(new Error(err?.message || 'Dubias worker crashed'), { code: 'WORKER_ERROR' }));
    });

    worker.once('exit', (code) => {
      if (!settled) {
        finishReject(Object.assign(new Error(`Dubias worker exited with code ${code}`), {
          code: signal?.aborted ? 'CANCELLED' : 'WORKER_ERROR',
        }));
      }
    });
  });
}
