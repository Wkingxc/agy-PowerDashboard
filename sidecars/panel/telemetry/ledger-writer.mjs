// Atomic, deduplicated live ledger writer for AGY PowerDashboard.
// Persists whitelisted numeric token summaries to usage-v1/<accountHash>/<convHash>.json
// and history-v1/<accountHash>/<convId>.json (100% compatible with antigravity-pulse schema).
// Never stores prompts, replies, emails, or credentials.
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { LOCAL_SCOPE_HASH } from './ledger-reader.mjs';

const HASH_RE = /^[a-f0-9]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sha256(str) {
  return createHash('sha256').update(String(str)).digest('hex');
}

function parseTokenInt(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function parseProtoSeconds(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return val;
  if (typeof val === 'string' && /^\d+(?:\.\d+)?s$/.test(val)) return Number(val.slice(0, -1));
  if (val && typeof val === 'object' && (val.seconds !== undefined || val.nanos !== undefined)) {
    const s = Number(val.seconds || 0) + Number(val.nanos || 0) / 1e9;
    return Number.isFinite(s) && s >= 0 ? s : null;
  }
  return null;
}

function roundSec(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 86400) return null;
  return Math.round(val * 10000) / 10000;
}

function parseIsoMs(val) {
  if (typeof val !== 'string' || !val) return null;
  const ms = Date.parse(val);
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
}

function resolveModelLabel(raw, modelAliases) {
  if (typeof raw !== 'string') return 'unknown';
  const trimmed = raw.trim();
  if (!trimmed) return 'unknown';
  const lower = trimmed.toLowerCase();
  if (modelAliases instanceof Map) {
    const hit = modelAliases.get(lower);
    if (hit) return hit.slice(0, 120);
  }
  return trimmed.slice(0, 120);
}

function rowTokenSum(r) {
  return (r.uncached || 0) + (r.cacheRead || 0) + (r.cacheWrite || 0) + (r.output || 0);
}

export function extractUsageRecordsFromTrajectory({
  conversationId,
  generators = [],
  steps = [],
  modelAliases = null,
} = {}) {
  const safeGens = Array.isArray(generators) ? generators : [];
  const safeSteps = Array.isArray(steps) ? steps : [];
  const rows = new Map();

  for (let index = 0; index < safeGens.length; index++) {
    const g = safeGens[index];
    const chat = g?.chatModel;
    const u = chat?.usage;
    if (!u || typeof u !== 'object') continue;

    const input = parseTokenInt(u.inputTokens);
    const read = u.cacheReadTokens === undefined && input !== null ? 0 : parseTokenInt(u.cacheReadTokens);
    const write = u.cacheWriteTokens === undefined && input !== null ? 0 : parseTokenInt(u.cacheWriteTokens);
    const output = parseTokenInt(u.outputTokens);
    if ([input, read, write, output].every((n) => n === null || n === 0)) continue;

    const gSteps = Array.isArray(g.stepIndices) ? g.stepIndices : [];
    const plannerTimes = [];
    for (const si of gSteps) {
      if (!Number.isInteger(si) || si < 0 || si >= safeSteps.length) continue;
      const st = safeSteps[si];
      if (!/PLANNER_RESPONSE/.test(String(st?.type || ''))) continue;
      const ts = parseIsoMs(st?.metadata?.createdAt) ?? parseIsoMs(st?.metadata?.startedAt);
      if (ts !== null) plannerTimes.push(ts);
    }

    const startTs = parseIsoMs(chat.chatStartMetadata?.createdAt);
    const at = startTs ?? (plannerTimes.length ? Math.min(...plannerTimes) : null);
    const timeBasis = startTs !== null ? 'request-start' : (at !== null ? 'planner-created' : 'unknown');

    // Exact identity formula matching agy-context-dashboard usage.mjs for clean deduplication
    const identity = u.responseId
      ? `response:${u.apiProvider || ''}:${u.responseId}`
      : u.messageId
        ? `message:${u.apiProvider || ''}:${u.messageId}`
        : `fallback:${conversationId}:${JSON.stringify(gSteps.length ? gSteps : [index])}:${at ?? 'undated'}`;

    const id = sha256(identity);
    const rawModel = chat.modelDisplayName || chat.responseModel || u.model || chat.model || '';
    const model = resolveModelLabel(String(rawModel), modelAliases);
    const responseOutput = parseTokenInt(u.responseOutputTokens);
    const thinkingOutput = parseTokenInt(u.thinkingOutputTokens);
    const duration = roundSec(parseProtoSeconds(chat.streamingDuration));
    const ttft = roundSec(parseProtoSeconds(chat.timeToFirstToken));
    const stepIndex = gSteps.find((i) => Number.isSafeInteger(i) && i >= 0) ?? null;

    const row = {
      id,
      at,
      model,
      uncached: input ?? 0,
      cacheRead: read ?? 0,
      cacheWrite: write ?? 0,
      output: output ?? 0,
      partial: input === null || read === null || write === null || output === null,
      timeBasis,
      ...(responseOutput !== null ? { responseOutput } : {}),
      ...(thinkingOutput !== null ? { thinkingOutput } : {}),
      ...(duration !== null ? { duration } : {}),
      ...(ttft !== null ? { ttft } : {}),
      ...(stepIndex !== null ? { stepIndex } : {}),
    };

    const prev = rows.get(id);
    if (!prev || rowTokenSum(row) > rowTokenSum(prev)) {
      rows.set(id, prev ? { ...prev, ...row, at: row.at ?? prev.at ?? null } : row);
    }
  }

  return [...rows.values()];
}

async function readJsonSafe(file) {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

async function atomicWriteJson(file, payload) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(payload), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export class LedgerWriter {
  constructor({ dataDir } = {}) {
    this.dataDir = dataDir || null;
    this._queues = new Map();
  }

  _enqueue(key, fn) {
    const prev = this._queues.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    this._queues.set(key, next);
    const cleanup = () => {
      if (this._queues.get(key) === next) this._queues.delete(key);
    };
    next.then(cleanup, cleanup);
    return next;
  }

  async flush() {
    if (!this._queues.size) return;
    await Promise.allSettled([...this._queues.values()]);
  }

  async persistConversation({
    accountHash = null,
    conversationId,
    generators = [],
    steps = [],
    modelAliases = null,
    summary = null,
    title = null,
  } = {}) {
    if (!this.dataDir || !conversationId) return { written: false, records: 0 };
    const cleanConvId = String(conversationId).trim().toLowerCase();
    if (!cleanConvId) return { written: false, records: 0 };

    const bucket = typeof accountHash === 'string' && HASH_RE.test(accountHash)
      ? accountHash
      : LOCAL_SCOPE_HASH;
    const convHash = sha256(cleanConvId);
    const usageFile = join(this.dataDir, 'usage-v1', bucket, `${convHash}.json`);

    const incoming = extractUsageRecordsFromTrajectory({
      conversationId: cleanConvId,
      generators,
      steps,
      modelAliases,
    });

    let usageWritten = false;
    if (incoming.length > 0) {
      usageWritten = await this._enqueue(usageFile, async () => {
        const existing = await readJsonSafe(usageFile);
        const byId = new Map();
        if (existing && existing.schema === 1 && existing.account === bucket && Array.isArray(existing.records)) {
          for (const r of existing.records) {
            if (r && typeof r.id === 'string' && HASH_RE.test(r.id)) {
              byId.set(r.id, r);
            }
          }
        }

        let changed = false;
        for (const row of incoming) {
          const old = byId.get(row.id);
          if (!old) {
            byId.set(row.id, row);
            changed = true;
          } else {
            const merged = {
              ...old,
              ...row,
              at: row.at ?? old.at ?? null,
              timeBasis: row.at === null && old.at !== null ? old.timeBasis : row.timeBasis,
            };
            if (rowTokenSum(row) >= rowTokenSum(old)) {
              if (JSON.stringify(merged) !== JSON.stringify(old)) {
                byId.set(row.id, merged);
                changed = true;
              }
            }
          }
        }

        if (!changed && existing) return false;

        const records = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
        await atomicWriteJson(usageFile, {
          schema: 1,
          account: bucket,
          records,
        });
        return true;
      });
    }

    // Also update history-v1/<bucket>/<conversationId>.json for Sessions tab
    if (summary && UUID_RE.test(cleanConvId)) {
      const historyFile = join(this.dataDir, 'history-v1', bucket, `${cleanConvId}.json`);
      await this._enqueue(historyFile, async () => {
        const existing = await readJsonSafe(historyFile);
        const prevCounts = existing?.metrics?.counts || {};
        const nextTotal = (summary.inputTokens || 0) + (summary.outputTokens || 0);
        const prevTotal = (prevCounts.input || 0) + (prevCounts.cacheRead || 0) + (prevCounts.cacheWrite || 0) + (prevCounts.output || 0);
        if (existing && nextTotal === prevTotal && (summary.requests || 0) === (existing.metrics?.cache?.measuredRequests || 0)) {
          return;
        }
        await atomicWriteJson(historyFile, {
          schema: 1,
          account: bucket,
          conversationId: cleanConvId,
          savedAt: new Date().toISOString(),
          metrics: {
            conversationId: cleanConvId,
            title: title || existing?.metrics?.title || null,
            model: summary.model || existing?.metrics?.model || null,
            counts: {
              input: summary.uncachedTokens || 0,
              output: summary.outputTokens || 0,
              cacheRead: summary.cachedTokens || 0,
              cacheWrite: summary.cacheWriteTokens || 0,
            },
            cache: {
              inputTokens: summary.inputTokens || 0,
              cachedTokens: summary.cachedTokens || 0,
              cacheWriteTokens: summary.cacheWriteTokens || 0,
              uncachedTokens: summary.uncachedTokens || 0,
              outputTokens: summary.outputTokens || 0,
              measuredRequests: summary.requests || incoming.length,
              totalTokens: nextTotal,
              hitRate: summary.hitRate ?? null,
            },
            context: summary.context || null,
            speed: {
              tokensPerSec: summary.tps ?? null,
              sessionTokensPerSec: summary.sessionTps ?? null,
              e2eTokensPerSec: summary.e2eTps ?? null,
              peakTokensPerSec: summary.peakTps ?? null,
              ttftSeconds: summary.ttftSeconds ?? null,
            },
            updatedAt: new Date().toISOString(),
          },
        });
      });
    }

    return { written: usageWritten, records: incoming.length };
  }
}
