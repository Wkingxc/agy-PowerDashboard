// Telemetry aggregator powering /api/metrics, /api/overview, /api/sessions,
// /api/session-audit, and /api/request-logs.
import { createHash } from 'node:crypto';
import { USAGE_TIME_RANGES } from '../../../shared/constants.mjs';
import {
  buildMetricsPayload,
  buildOverviewPayload,
  buildRequestLogsPayload,
  buildSessionAuditPayload,
  buildSessionsPayload,
} from '../../../shared/api-contract.mjs';
import { buildContextComposition } from './ledger-reader.mjs';
import { LedgerWriter } from './ledger-writer.mjs';
import { classifyRates, median as medianRate, RATE_VERSION } from './rate-quality.mjs';

const DAY_MS = 86400 * 1000;

function formatDateKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function resolveRangeBounds(range, { now = Date.now(), from = null, to = null, weeklyResetAt = null } = {}) {
  const safeRange = USAGE_TIME_RANGES.includes(range) ? range : '7d';
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  if (safeRange === 'custom') {
    const startMs = Number.isFinite(Date.parse(from)) ? Date.parse(from) : now - 7 * DAY_MS;
    const endMs = Number.isFinite(Date.parse(to)) ? Date.parse(to) : now;
    return { range: 'custom', startMs, endMs };
  }
  if (safeRange === 'cycle') {
    const resetMs = weeklyResetAt ? Date.parse(weeklyResetAt) : NaN;
    if (Number.isFinite(resetMs)) {
      return { range: 'cycle', startMs: resetMs - 7 * DAY_MS, endMs: resetMs };
    }
    return { range: '7d', startMs: now - 7 * DAY_MS, endMs: now };
  }
  if (safeRange === 'today') return { range: 'today', startMs: startOfToday.getTime(), endMs: now };
  if (safeRange === '24h') return { range: '24h', startMs: now - DAY_MS, endMs: now };
  if (safeRange === 'week') {
    const dow = (startOfToday.getDay() + 6) % 7; // Monday = 0
    return { range: 'week', startMs: startOfToday.getTime() - dow * DAY_MS, endMs: now };
  }
  if (safeRange === '7d') return { range: '7d', startMs: now - 7 * DAY_MS, endMs: now };
  if (safeRange === 'month') {
    const first = new Date(startOfToday.getFullYear(), startOfToday.getMonth(), 1).getTime();
    return { range: 'month', startMs: first, endMs: now };
  }
  if (safeRange === '30d') return { range: '30d', startMs: now - 30 * DAY_MS, endMs: now };
  if (safeRange === '90d') return { range: '90d', startMs: now - 90 * DAY_MS, endMs: now };
  return { range: 'all', startMs: 0, endMs: now };
}

function computeQuotaForecast(windowObj, now = Date.now(), windowMs = 7 * DAY_MS) {
  if (!windowObj?.available || typeof windowObj.remaining !== 'number' || !windowObj.resetAt) {
    return null;
  }
  const resetMs = Date.parse(windowObj.resetAt);
  if (!Number.isFinite(resetMs)) return null;
  const startMs = resetMs - windowMs;
  const elapsedMs = Math.max(1, now - startMs);
  const remainingMs = Math.max(0, resetMs - now);
  const usedFraction = Math.max(0, Math.min(1, 1 - windowObj.remaining));
  const expectedUsedFraction = Math.max(0, Math.min(1, elapsedMs / windowMs));
  const paceRatio = expectedUsedFraction > 0.01 ? usedFraction / expectedUsedFraction : 0;
  const burnPerHour = usedFraction / (elapsedMs / 3600000);
  const projectedExhaustHours = burnPerHour > 0 ? windowObj.remaining / burnPerHour : null;
  return {
    usedPercent: Math.round(usedFraction * 1000) / 10,
    remainingPercent: Math.round(windowObj.remaining * 1000) / 10,
    paceRatio: Math.round(paceRatio * 100) / 100,
    status: paceRatio >= 1.2 ? 'fast' : paceRatio >= 0.85 ? 'steady' : 'relaxed',
    remainingMs,
    projectedExhaustAt: projectedExhaustHours !== null && projectedExhaustHours * 3600000 < remainingMs
      ? new Date(now + projectedExhaustHours * 3600000).toISOString()
      : null,
  };
}

function inferModelContextLimit(model) {
  const raw = typeof model === 'string' ? model.toLowerCase() : '';
  if (/gemini[-_\s]?2\.5|gemini[-_\s]?2\.0|gemini[-_\s]?1\.5/i.test(raw)) return 1_000_000;
  if (/gemini[-_\s]?4|neon|carbon|argon|hydrogen|helium|orchestrator|m53[2-7]|m427|m43[78]|m41[7-9]|m52[5-8]|m66[79]|m681/i.test(raw)) return 512_000;
  return 200_000;
}

function normalizeContextMetrics(ctx, model = null) {
  if (!ctx || typeof ctx !== 'object') {
    const maxTokens = inferModelContextLimit(model);
    return { usedTokens: 0, maxTokens, percent: 0, segments: [] };
  }
  const usedTokens = Number.isFinite(Number(ctx.usedTokens)) && Number(ctx.usedTokens) >= 0
    ? Math.round(Number(ctx.usedTokens))
    : 0;
  const rawMax = Number(ctx.maxTokens ?? ctx.limitTokens ?? ctx.windowTokens);
  const maxTokens = Number.isFinite(rawMax) && rawMax > 0
    ? Math.round(rawMax)
    : inferModelContextLimit(ctx.model || model);
  let percent = 0;
  if (typeof ctx.percent === 'number' && Number.isFinite(ctx.percent) && (ctx.percent > 0 || usedTokens === 0)) {
    percent = ctx.percent;
  } else if (typeof ctx.usedFraction === 'number' && Number.isFinite(ctx.usedFraction) && ctx.usedFraction >= 0) {
    percent = Math.round(Math.min(1, ctx.usedFraction) * 1000) / 10;
  } else if (usedTokens > 0 && maxTokens > 0) {
    percent = Math.round(Math.min(1, usedTokens / maxTokens) * 1000) / 10;
  }
  return {
    usedTokens,
    maxTokens,
    percent: Math.max(0, Math.min(100, percent)),
    segments: Array.isArray(ctx.segments) ? ctx.segments : [],
  };
}

function parseIsoMs(iso) {
  if (typeof iso !== 'string' || !iso) return NaN;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : NaN;
}

const TOOL_STEP_RE = /(?:TOOL|RUN_COMMAND|COMMAND_EXECUTION|CODE_ACTION|VIEW_FILE|WRITE_TO_FILE|REPLACE_FILE|GREP_SEARCH|FIND_BY_NAME|SEARCH_WEB|READ_URL|MCP_|BROWSER_|LIST_DIR)/i;

function clampIntervals(intervals, startMs, endMs) {
  if (!Array.isArray(intervals) || !intervals.length) return [];
  const lo = Number.isFinite(startMs) ? startMs : -Infinity;
  const hi = Number.isFinite(endMs) ? endMs : Infinity;
  const out = [];
  for (const [a, b] of intervals) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const s = Math.max(lo, a);
    const e = Math.min(hi, b);
    if (e > s) out.push([s, e]);
  }
  return out;
}

function unionSeconds(intervals) {
  if (!Array.isArray(intervals) || !intervals.length) return 0;
  const sorted = intervals
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .sort((x, y) => x[0] - y[0]);
  if (!sorted.length) return 0;
  let totalMs = 0;
  let [curS, curE] = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    if (s <= curE) {
      if (e > curE) curE = e;
    } else {
      totalMs += curE - curS;
      curS = s;
      curE = e;
    }
  }
  totalMs += curE - curS;
  return totalMs / 1000;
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

function parseTokenInt(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function resolveModelDisplayName(raw, modelAliases) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return modelAliases?.get(trimmed.toLowerCase()) || trimmed;
}

// Exact port of agy-context-dashboard's trajectoryMetrics() generatorMetadata + rate-quality (RATE_VERSION=4)
// + per-turn reply footer segmentation (turns & totalCompletedTurns).
function summarizeLiveTrajectory(generators = [], steps = [], modelAliases = null, trajectoryStatus = null) {
  const hasGenUsage = Array.isArray(generators) && generators.some((g) => g?.chatModel?.usage);
  const safeSteps = Array.isArray(steps) ? steps : [];
  if (!hasGenUsage && !safeSteps.length) return null;

  const responseRunning = /RUNNING|STREAMING|GENERATING|IN_PROGRESS/i.test(String(trajectoryStatus || ''));
  let rounds = 0;
  let compactions = 0;
  const compactionSteps = new Set();
  const turnSegments = [];
  let turnSeg = { start: 0, end: -1, hasVisible: false, completed: false, hasStepsAfterReply: false };
  for (let i = 0; i < safeSteps.length; i++) {
    const s = safeSteps[i];
    const type = String(s?.type || '').toUpperCase();
    const isUser = type.includes('USER_INPUT');
    if (isUser) {
      rounds += 1;
      if (turnSeg.hasVisible && turnSeg.completed) turnSegments.push({ start: turnSeg.start, end: i - 1 });
      turnSeg = { start: i, end: i, hasVisible: false, completed: false, hasStepsAfterReply: false };
    }
    if (type.includes('COMPACT') || type.includes('CHECKPOINT')) {
      compactions += 1;
      compactionSteps.add(i);
    }
    turnSeg.end = i;
    if (/PLANNER_RESPONSE/.test(type) && String(s?.plannerResponse?.response || '').trim()) {
      const done = !/RUNNING|PENDING|GENERATING/.test(String(s?.status || ''));
      const hasTools = Array.isArray(s?.plannerResponse?.toolCalls) && s.plannerResponse.toolCalls.length > 0;
      turnSeg.hasVisible = true;
      turnSeg.completed = done;
      turnSeg.hasStepsAfterReply = hasTools;
    } else if (!isUser && turnSeg.hasVisible && !/SYSTEM_MESSAGE/.test(type)) {
      turnSeg.hasStepsAfterReply = true;
      if (/RUNNING|PENDING|GENERATING/.test(String(s?.status || '')) && responseRunning) {
        turnSeg.completed = false;
      }
    }
  }
  if (turnSeg.hasVisible && turnSeg.completed && !(responseRunning && turnSeg.hasStepsAfterReply)) {
    turnSegments.push({ start: turnSeg.start, end: turnSeg.end });
  }

  const turnWindowStart = Math.max(0, turnSegments.length - 64);
  const turnAcc = turnSegments.map((_, idx) => ({
    turnIndex: idx + 1,
    model: '',
    models: new Set(),
    requests: 0,
    toolCalls: 0,
    inputTokens: 0,
    uncachedTokens: 0,
    cachedTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    responseTokens: 0,
    thinkingTokens: 0,
    streamTokens: 0,
    streamSeconds: 0,
    modelSeconds: 0,
    timedRequests: 0,
    startMs: NaN,
    firstStepMs: NaN,
    endMs: NaN,
    postReplyEndMs: NaN,
    lastStepMs: NaN,
    endFromTerminalReply: false,
    status: null,
    toolIntervals: idx >= turnWindowStart ? [] : null,
    plannerIntervals: idx >= turnWindowStart ? [] : null,
  }));
  const stepGenEndMs = new Float64Array(safeSteps.length).fill(NaN);

  // Primary path: authoritative GetCascadeTrajectoryGeneratorMetadata + rate-quality.mjs (RATE_VERSION=4)
  if (hasGenUsage) {
    const ids = new Map();
    const samples = [];
    const contextTrend = [];
    let totalUncached = 0;
    let totalCached = 0;
    let totalCacheWrite = 0;
    let totalInput = 0;
    let totalOutput = 0;
    let bloatCount = 0;
    let prevCtxUsed = 0;
    let lastChat = null;
    let lastSettledContext = null;
    let lastModel = null;

    for (let index = 0; index < generators.length; index++) {
      const generator = generators[index];
      const chat = generator?.chatModel;
      if (!chat) continue;
      lastChat = chat;

      const cwm = chat.chatStartMetadata?.contextWindowMetadata;
      const cwmMax = parseTokenInt(cwm?.maxContextTokens);
      const cwmEst = parseTokenInt(cwm?.estimatedTokensUsed);

      const rawModel = chat.modelDisplayName || chat.responseModel || String(chat.model || chat.usage?.model || '');
      const formattedModel = resolveModelDisplayName(rawModel, modelAliases);
      if (formattedModel) lastModel = formattedModel;

      const gStepIndices = Array.isArray(generator.stepIndices) ? generator.stepIndices : [];
      const genCreatedMs = parseIsoMs(chat.chatStartMetadata?.createdAt);
      const duration = parseProtoSeconds(chat.streamingDuration);
      const ttft = parseProtoSeconds(chat.timeToFirstToken);
      if (Number.isFinite(genCreatedMs)) {
        const genEndMs = genCreatedMs + ((ttft ?? 0) + (duration ?? 0)) * 1000;
        for (const si of gStepIndices) {
          if (Number.isInteger(si) && si >= 0 && si < safeSteps.length) {
            if (!Number.isFinite(stepGenEndMs[si]) || genEndMs > stepGenEndMs[si]) {
              stepGenEndMs[si] = genEndMs;
            }
          }
        }
      }

      if (!chat.usage) continue;
      const usage = chat.usage;

      // Exact deduplication key from original metrics.mjs (responseId / messageId / index)
      const id = usage.responseId
        ? `response:${usage.apiProvider || ''}:${usage.responseId}`
        : usage.messageId
          ? `message:${usage.messageId}`
          : `index:${index}`;
      const signature = JSON.stringify([
        usage.outputTokens,
        usage.responseOutputTokens,
        usage.thinkingOutputTokens,
        duration,
        ttft,
        chat.responseModel,
        chat.model,
        usage.model,
      ]);
      if (ids.has(id)) {
        const previous = ids.get(id);
        if (previous.signature !== signature && !previous.sample.reasons.includes('duplicate-scope')) {
          previous.sample.reasons.push('duplicate-scope');
        }
        continue;
      }

      const input = parseTokenInt(usage.inputTokens);
      const read = usage.cacheReadTokens === undefined && input !== null ? 0 : parseTokenInt(usage.cacheReadTokens);
      const write = usage.cacheWriteTokens === undefined && input !== null ? 0 : parseTokenInt(usage.cacheWriteTokens);
      const output = parseTokenInt(usage.outputTokens);
      const visible = parseTokenInt(usage.responseOutputTokens);
      const thinking = parseTokenInt(usage.thinkingOutputTokens);
      const responseTokens = visible ?? (output !== null && thinking !== null ? Math.max(0, output - thinking) : output);
      const combinedOutput = visible !== null && thinking !== null ? parseTokenInt(thinking + visible) : null;
      const reqThinking = thinking ?? 0;

      // Antigravity chatModel.streamingDuration spans thinking and visible output together,
      // so pair it with total outputTokens (thinking + response).
      const streamTokens = output ?? combinedOutput ?? visible;

      const reqUncached = input ?? 0;
      const reqRead = read ?? 0;
      const reqWrite = write ?? 0;
      const reqInput = reqUncached + reqRead + reqWrite;
      const reqOutput = output ?? 0;

      totalUncached += reqUncached;
      totalCached += reqRead;
      totalCacheWrite += reqWrite;
      totalInput += reqInput;
      totalOutput += reqOutput;

      const settledCtx = reqInput > 0 ? reqInput + reqOutput : null;
      if (cwmMax > 0 && settledCtx !== null) {
        lastSettledContext = { usedTokens: settledCtx, maxTokens: cwmMax, cwmEst, model: formattedModel };
      } else if (settledCtx !== null) {
        lastSettledContext = {
          usedTokens: settledCtx,
          maxTokens: lastSettledContext?.maxTokens || inferModelContextLimit(formattedModel || lastModel),
          cwmEst,
          model: formattedModel,
        };
      }

      if (reqInput > 0) {
        const curUsed = settledCtx ?? reqInput;
        if (reqUncached >= 20000 && prevCtxUsed > 0 && curUsed - prevCtxUsed >= 20000) {
          bloatCount += 1;
        }
        const hasCompactionStep = gStepIndices.some((si) => compactionSteps.has(si));
        const dropped = prevCtxUsed > 0 && curUsed < prevCtxUsed * 0.72;
        contextTrend.push({ tokens: reqInput, compaction: hasCompactionStep || dropped });
        prevCtxUsed = curUsed;
      }

      // Per-turn accumulation (matches original metrics.mjs:513-532)
      let turnSegIdx = -1;
      const firstTurnStep = gStepIndices.find((si) => Number.isInteger(si) && si >= 0 && si < safeSteps.length);
      if (firstTurnStep !== undefined) {
        turnSegIdx = turnSegments.findIndex((seg) => firstTurnStep >= seg.start && firstTurnStep <= seg.end);
        if (turnSegIdx >= 0) {
          const acc = turnAcc[turnSegIdx];
          if (formattedModel) {
            acc.model = formattedModel;
            acc.models.add(formattedModel);
          }
          acc.requests++;
          acc.inputTokens += reqInput;
          acc.uncachedTokens += reqUncached;
          acc.cachedTokens += reqRead;
          acc.cacheWriteTokens += reqWrite;
          acc.outputTokens += reqOutput;
          acc.responseTokens += responseTokens ?? 0;
          acc.thinkingTokens += reqThinking;
          if (ttft !== null || duration !== null) {
            acc.modelSeconds += (ttft ?? 0) + (duration ?? 0);
            acc.timedRequests++;
          }
        }
      }

      const reasons = [];
      if (
        ['outputTokens', 'responseOutputTokens', 'thinkingOutputTokens'].some(
          (k) => usage[k] !== undefined && parseTokenInt(usage[k]) === null,
        )
        || (output !== null && (
          (visible !== null && visible > output)
          || (thinking !== null && thinking > output)
          || (visible !== null && thinking !== null && visible + thinking > output)
        ))
      ) {
        reasons.push('token-scope');
      }

      const attempts = (Array.isArray(chat.retryInfos) ? chat.retryInfos : []).filter((info) => info?.usage);
      if (
        attempts.length > 1
        && attempts.some((info) => ['outputTokens', 'responseOutputTokens', 'thinkingOutputTokens'].some(
          (k) => parseTokenInt(info.usage[k]) !== parseTokenInt(usage[k]),
        ))
      ) {
        reasons.push('retry-scope');
      }

      const planners = gStepIndices
        .map((si) => (Number.isInteger(si) && si >= 0 ? safeSteps[si] : null))
        .filter((step) => /PLANNER_RESPONSE/.test(String(step?.type || '')));
      const toolOnly = planners.length > 0 && planners.every(
        (step) => step.plannerResponse?.toolCalls?.length > 0 && !String(step.plannerResponse?.response || '').trim(),
      );

      const basis = output !== null || combinedOutput !== null ? 'all-output' : (visible !== null ? 'response' : 'all-output');
      const sample = {
        outputTokens: streamTokens,
        responseTokens,
        duration,
        ttft,
        reasons,
        toolOnly,
        turnSegIdx,
        tps: streamTokens !== null && duration > 0 ? streamTokens / duration : null,
        model: formattedModel,
        basis,
        profile: JSON.stringify([
          usage.apiProvider || '',
          chat.responseModel || usage.model || chat.model || chat.modelDisplayName || '',
          basis,
        ]),
      };
      samples.push(sample);
      ids.set(id, { signature, sample });
    }

    classifyRates(samples);

    let streamingSeconds = 0;
    let sampledTokens = 0;
    let e2eTokens = 0;
    let e2eSeconds = 0;
    let peakTps = null;
    let latest = null;
    let lastQualified = null;
    const recentTps = [];
    const ttftValues = [];

    for (const s of samples) {
      latest = s;
      if (typeof s.ttft === 'number' && Number.isFinite(s.ttft)) ttftValues.push(s.ttft);
      if (s.status === 'ok') {
        lastQualified = s;
        streamingSeconds += s.duration;
        sampledTokens += s.outputTokens;
        if (s.turnSegIdx >= 0 && s.duration > 0 && s.outputTokens !== null) {
          turnAcc[s.turnSegIdx].streamTokens += s.outputTokens;
          turnAcc[s.turnSegIdx].streamSeconds += s.duration;
        }
        if (typeof s.ttft === 'number' && Number.isFinite(s.ttft) && s.ttft + s.duration > 0) {
          e2eTokens += s.outputTokens;
          e2eSeconds += s.ttft + s.duration;
        }
        if (typeof s.tps === 'number' && Number.isFinite(s.tps)) {
          if (peakTps === null || s.tps > peakTps) peakTps = s.tps;
          if (recentTps.length === 16) recentTps.shift();
          recentTps.push(Math.round(s.tps * 10) / 10);
        }
      }
    }

    // Per-turn timing & tool calls pass (matches original metrics.mjs:595-668)
    let segCursor = 0;
    for (let i = 0; i < safeSteps.length; i++) {
      const s = safeSteps[i];
      const typeText = String(s?.type || '');
      const isUser = /USER_INPUT/.test(typeText);
      const isTool = TOOL_STEP_RE.test(typeText) || Boolean(s?.metadata?.toolCall);
      const isPlanner = /PLANNER_RESPONSE/.test(typeText);
      while (segCursor < turnSegments.length && i > turnSegments[segCursor].end) segCursor++;
      const activeTurn = segCursor < turnSegments.length && i >= turnSegments[segCursor].start ? turnAcc[segCursor] : null;
      if (!activeTurn) continue;
      const isSystem = /SYSTEM_MESSAGE/.test(typeText);
      const meta = s?.metadata;
      const stepCreate = parseIsoMs(meta?.createdAt);
      const stepStart = parseIsoMs(meta?.startedAt);
      const rawEnd = parseIsoMs(meta?.completedAt);
      const finEnd = parseIsoMs(meta?.finishedGeneratingAt);
      const stepEnd = Number.isFinite(rawEnd) ? rawEnd : (Number.isFinite(finEnd) ? finEnd : (isPlanner ? stepGenEndMs[i] : NaN));
      if (i === turnSegments[segCursor].start) {
        activeTurn.startMs = Number.isFinite(stepStart) ? stepStart : (isUser && Number.isFinite(stepEnd) ? stepEnd : stepCreate);
      }
      if (!isSystem || i === turnSegments[segCursor].start) {
        const earliest = Number.isFinite(stepCreate) && Number.isFinite(stepStart)
          ? Math.min(stepCreate, stepStart)
          : (Number.isFinite(stepCreate) ? stepCreate : stepStart);
        if (Number.isFinite(earliest) && (!Number.isFinite(activeTurn.firstStepMs) || earliest < activeTurn.firstStepMs)) {
          activeTurn.firstStepMs = earliest;
        }
        const latestTs = Number.isFinite(stepEnd) ? stepEnd : stepCreate;
        if (Number.isFinite(latestTs) && (!Number.isFinite(activeTurn.lastStepMs) || latestTs > activeTurn.lastStepMs)) {
          activeTurn.lastStepMs = latestTs;
        }
      }
      if (isPlanner) {
        if (activeTurn.plannerIntervals) {
          const pStart = Number.isFinite(stepCreate) ? stepCreate : stepStart;
          if (Number.isFinite(pStart) && Number.isFinite(stepEnd) && stepEnd >= pStart) {
            activeTurn.plannerIntervals.push([pStart, stepEnd]);
          }
        }
        const hasVisibleReply = Boolean(String(s?.plannerResponse?.response || '').trim());
        const hasTools = Array.isArray(s?.plannerResponse?.toolCalls) && s.plannerResponse.toolCalls.length > 0;
        const plannerEnd = Number.isFinite(stepEnd) ? stepEnd : stepCreate;
        const normStatus = String(s?.status || '').replace(/^CORTEX_STEP_STATUS_/, '').trim();
        if (hasVisibleReply) {
          if (Number.isFinite(plannerEnd)) activeTurn.endMs = plannerEnd;
          activeTurn.endFromTerminalReply = !hasTools;
          activeTurn.postReplyEndMs = NaN;
          if (normStatus) activeTurn.status = normStatus;
        } else {
          activeTurn.endFromTerminalReply = false;
          if (Number.isFinite(plannerEnd)) activeTurn.postReplyEndMs = plannerEnd;
          if (normStatus) activeTurn.status = normStatus;
        }
      }
      if (isTool) {
        activeTurn.toolCalls++;
        const tStart = Number.isFinite(stepStart) ? stepStart : stepCreate;
        if (activeTurn.toolIntervals && Number.isFinite(tStart) && Number.isFinite(stepEnd) && stepEnd >= tStart) {
          activeTurn.toolIntervals.push([tStart, stepEnd]);
        }
        const toolEnd = Number.isFinite(stepEnd) ? stepEnd : tStart;
        if (!activeTurn.endFromTerminalReply && Number.isFinite(toolEnd) && (!Number.isFinite(activeTurn.postReplyEndMs) || toolEnd > activeTurn.postReplyEndMs)) {
          activeTurn.postReplyEndMs = toolEnd;
        }
      }
    }

    const turns = turnAcc.slice(-64).map((item) => {
      const startMs = Number.isFinite(item.startMs) ? item.startMs : item.firstStepMs;
      const settledEndMs = !item.endFromTerminalReply && Number.isFinite(item.postReplyEndMs)
        ? (Number.isFinite(item.endMs) ? Math.max(item.endMs, item.postReplyEndMs) : item.postReplyEndMs)
        : item.endMs;
      const endMs = Number.isFinite(settledEndMs) ? settledEndMs : item.lastStepMs;
      const durationSeconds = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
        ? (endMs - startMs) / 1000
        : null;
      const clampedTools = clampIntervals(item.toolIntervals, startMs, endMs);
      const clampedPlanners = clampIntervals(item.plannerIntervals, startMs, endMs);
      const toolSeconds = clampedTools.length ? unionSeconds(clampedTools) : 0;
      const modelSeconds = item.timedRequests > 0 ? item.modelSeconds : null;
      let otherSeconds = null;
      if (durationSeconds !== null) {
        const activeUnion = unionSeconds([...clampedPlanners, ...clampedTools]);
        const activeEstimate = clampedPlanners.length ? activeUnion : Math.min(durationSeconds, (modelSeconds ?? 0) + toolSeconds);
        otherSeconds = Math.max(0, durationSeconds - activeEstimate);
      }
      return {
        turnIndex: item.turnIndex,
        model: item.model || null,
        multiModel: item.models.size > 1,
        requests: item.requests,
        toolCalls: item.toolCalls,
        inputTokens: item.inputTokens,
        uncachedTokens: item.uncachedTokens,
        cachedTokens: item.cachedTokens,
        cacheWriteTokens: item.cacheWriteTokens,
        outputTokens: item.outputTokens,
        responseTokens: item.responseTokens,
        thinkingTokens: item.thinkingTokens,
        hitRate: item.inputTokens > 0 ? item.cachedTokens / item.inputTokens : null,
        tps: item.streamSeconds > 0 && item.streamTokens > 0 ? item.streamTokens / item.streamSeconds : null,
        durationSeconds,
        modelSeconds,
        toolSeconds,
        otherSeconds,
        completedAt: Number.isFinite(endMs) ? new Date(endMs).toISOString() : null,
        status: item.status,
      };
    });

    const sessionTps = streamingSeconds > 0 ? Math.round((sampledTokens / streamingSeconds) * 10) / 10 : null;
    const latestOkTps = latest?.status === 'ok' && Number.isFinite(latest.tps)
      ? Math.round(latest.tps * 10) / 10
      : null;
    const prevQualifiedTps = lastQualified && Number.isFinite(lastQualified.tps)
      ? Math.round(lastQualified.tps * 10) / 10
      : null;
    // Match original inline-widget.cjs:3079 strip rate selection:
    // latest qualified decode speed when latest is ok, otherwise session decode average (or last qualified).
    const displayTps = latestOkTps ?? sessionTps ?? prevQualifiedTps;
    const e2eTps = e2eSeconds > 0 ? Math.round((e2eTokens / e2eSeconds) * 10) / 10 : null;
    const peakRounded = peakTps !== null ? Math.round(peakTps * 10) / 10 : null;
    const ttftP50 = medianRate(ttftValues);
    const latestTtft = typeof latest?.ttft === 'number' && Number.isFinite(latest.ttft) ? latest.ttft : null;

    // Context window resolution matching original metrics.mjs:740-765
    const lastCwm = lastChat?.chatStartMetadata?.contextWindowMetadata;
    const lastMax = parseTokenInt(lastCwm?.maxContextTokens);
    const lastEst = parseTokenInt(lastCwm?.estimatedTokensUsed);
    const maxTokens = lastMax || lastSettledContext?.maxTokens || inferModelContextLimit(lastModel);
    let usedTokens = lastSettledContext?.usedTokens ?? lastEst ?? 0;
    if (lastMax > 0 && lastEst !== null && lastSettledContext && lastSettledContext.cwmEst !== null && lastEst > lastSettledContext.cwmEst) {
      usedTokens = lastSettledContext.usedTokens + (lastEst - lastSettledContext.cwmEst);
    }
    const composition = buildContextComposition(safeSteps, maxTokens);
    if (!usedTokens && composition.usedTokens) usedTokens = composition.usedTokens;
    const percent = maxTokens > 0 ? Math.min(100, Math.round((usedTokens / maxTokens) * 1000) / 10) : 0;
    const totalTokens = totalInput + totalOutput;

    return {
      model: lastModel,
      status: trajectoryStatus || null,
      rateVersion: RATE_VERSION,
      latestRateStatus: latest?.status ?? 'missing',
      requests: ids.size,
      tps: displayTps,
      latestTps: latestOkTps,
      sessionTps,
      e2eTps,
      peakTps: peakRounded,
      recentTps,
      ttftSeconds: ttftP50 ?? latestTtft,
      latestTtftSeconds: latestTtft,
      turns,
      totalCompletedTurns: turnSegments.length,
      outputTokens: totalOutput,
      inputTokens: totalInput,
      uncachedTokens: totalUncached,
      cachedTokens: totalCached,
      cacheWriteTokens: totalCacheWrite,
      totalTokens,
      hitRate: totalInput > 0 ? totalCached / totalInput : null,
      rounds,
      steps: safeSteps.length,
      compactions,
      bloatCount,
      contextTrend: contextTrend.slice(-60),
      context: {
        usedTokens,
        maxTokens,
        percent,
        rounds,
        steps: safeSteps.length,
        segments: composition.segments,
      },
    };
  }

  // Secondary fallback (when generatorMetadata endpoint is unavailable, e.g. minimal mock tests)
  let model = null;
  let totalUncached = 0;
  let totalInput = 0;
  let totalCached = 0;
  let totalCacheWrite = 0;
  let totalOutput = 0;
  let requests = 0;
  let bloatCount = 0;
  let latestContextUsed = 0;
  let latestMaxTokens = 0;
  const fallbackSamples = [];
  const contextTrend = [];
  let pendingCompactionMark = false;

  for (const step of safeSteps) {
    if (!step || typeof step !== 'object') continue;
    const type = String(step.type || '').toUpperCase();
    if (type.includes('COMPACT') || type.includes('CHECKPOINT')) pendingCompactionMark = true;

    const meta = step.metadata || {};
    const usage = meta.modelUsage || meta.usage || null;
    const rawModel = usage?.model || meta.requestedModel?.model || meta.model || null;
    if (typeof rawModel === 'string' && rawModel.trim()) {
      model = resolveModelDisplayName(rawModel, modelAliases);
    }
    const ctxMeta = meta.contextWindow || meta.contextUsage || step.contextWindow || null;
    const reportedMax = Number(ctxMeta?.maxTokens ?? ctxMeta?.limitTokens ?? meta.maxContextTokens);
    if (Number.isFinite(reportedMax) && reportedMax > 0) latestMaxTokens = Math.round(reportedMax);

    if (usage && typeof usage === 'object') {
      const uncached = Math.max(0, Number(usage.inputTokens) || 0);
      const cacheRead = Math.max(0, Number(usage.cacheReadTokens) || 0);
      const cacheWrite = Math.max(0, Number(usage.cacheWriteTokens) || 0);
      const out = Math.max(0, Number(usage.outputTokens) || 0);
      const reqInput = uncached + cacheRead + cacheWrite;
      if (reqInput > 0 || out > 0) {
        requests += 1;
        totalUncached += uncached;
        totalInput += reqInput;
        totalCached += cacheRead;
        totalCacheWrite += cacheWrite;
        totalOutput += out;
        const prevCtx = latestContextUsed;
        latestContextUsed = reqInput + out;
        if (uncached >= 20000 && prevCtx > 0 && latestContextUsed - prevCtx >= 20000) bloatCount += 1;
        const dropped = prevCtx > 0 && latestContextUsed < prevCtx * 0.72;
        contextTrend.push({ tokens: reqInput, compaction: pendingCompactionMark || dropped });
        pendingCompactionMark = false;
      }
      const ttft = parseProtoSeconds(meta.timeToFirstToken ?? usage.timeToFirstToken);
      const durSec = parseProtoSeconds(meta.streamingDuration ?? meta.generationDuration ?? meta.duration ?? usage.duration);
      if (durSec !== null && durSec > 0 && out > 0) {
        fallbackSamples.push({
          outputTokens: out,
          responseTokens: out,
          duration: durSec,
          ttft,
          reasons: [],
          toolOnly: false,
          tps: out / durSec,
          model: model || '',
          basis: 'all-output',
          profile: model || 'default',
        });
      }
    }
  }

  if (!latestContextUsed && !totalOutput && !rounds) return null;
  classifyRates(fallbackSamples);
  let streamingSec = 0;
  let sampledTok = 0;
  let e2eTok = 0;
  let e2eSec = 0;
  let peakTps = null;
  const recentTps = [];
  const ttfts = [];
  let latest = null;
  for (const s of fallbackSamples) {
    latest = s;
    if (typeof s.ttft === 'number' && Number.isFinite(s.ttft)) ttfts.push(s.ttft);
    if (s.status === 'ok') {
      streamingSec += s.duration;
      sampledTok += s.outputTokens;
      if (typeof s.ttft === 'number' && Number.isFinite(s.ttft) && s.ttft + s.duration > 0) {
        e2eTok += s.outputTokens;
        e2eSec += s.ttft + s.duration;
      }
      if (peakTps === null || s.tps > peakTps) peakTps = s.tps;
      if (recentTps.length === 16) recentTps.shift();
      recentTps.push(Math.round(s.tps * 10) / 10);
    }
  }
  const sessionTps = streamingSec > 0 ? Math.round((sampledTok / streamingSec) * 10) / 10 : null;
  const latestOkTps = latest?.status === 'ok' ? Math.round(latest.tps * 10) / 10 : null;
  const maxTokens = latestMaxTokens > 0 ? latestMaxTokens : inferModelContextLimit(model);
  const composition = buildContextComposition(safeSteps, maxTokens);
  const usedTokens = latestContextUsed || composition.usedTokens || 0;
  const percent = maxTokens > 0 ? Math.min(100, Math.round((usedTokens / maxTokens) * 1000) / 10) : 0;

  return {
    model,
    rateVersion: RATE_VERSION,
    latestRateStatus: latest?.status ?? 'missing',
    requests,
    tps: latestOkTps ?? sessionTps,
    latestTps: latestOkTps,
    sessionTps,
    e2eTps: e2eSec > 0 ? Math.round((e2eTok / e2eSec) * 10) / 10 : null,
    peakTps: peakTps !== null ? Math.round(peakTps * 10) / 10 : null,
    recentTps,
    ttftSeconds: medianRate(ttfts) ?? (typeof latest?.ttft === 'number' ? latest.ttft : null),
    latestTtftSeconds: typeof latest?.ttft === 'number' ? latest.ttft : null,
    outputTokens: totalOutput,
    inputTokens: totalInput,
    uncachedTokens: totalUncached,
    cachedTokens: totalCached,
    cacheWriteTokens: totalCacheWrite,
    totalTokens: totalInput + totalOutput,
    hitRate: totalInput > 0 ? totalCached / totalInput : null,
    rounds,
    steps: safeSteps.length,
    compactions,
    bloatCount,
    contextTrend: contextTrend.slice(-60),
    context: {
      usedTokens,
      maxTokens,
      percent,
      rounds,
      steps: safeSteps.length,
      segments: composition.segments,
    },
  };
}

function resolveQuotaFamily(value) {
  const s = String(value || '');
  if (!s) return null;
  if (/(?:^|[^a-z])argon(?:$|[^a-z])/i.test(s)) return 'gemini-argon';
  if (/gemini|hydrogen|carbon|neon|orchestrator/i.test(s)) return 'gemini';
  if (/claude|sonnet|opus|haiku|anthropic|gpt|openai|perplexity|fable/i.test(s) || /(?:^|[^a-z0-9])o[134](?:$|[^a-z0-9])/i.test(s) || /^3p(?:$|[-_])/i.test(s)) {
    return '3p';
  }
  return null;
}

function choosePrimaryQuotaGroup(groups, activeModel) {
  if (!Array.isArray(groups) || !groups.length) return null;
  const want = resolveQuotaFamily(activeModel);
  if (want) {
    const exact = groups.find((g) => resolveQuotaFamily(`${g.id || ''} ${g.name || ''}`) === want);
    if (exact) return exact;
    if (want === 'gemini-argon') {
      const gemini = groups.find((g) => resolveQuotaFamily(`${g.id || ''} ${g.name || ''}`) === 'gemini');
      if (gemini) return gemini;
    }
  }
  return groups.find((g) => /gemini/i.test(String(g.id || ''))) || groups[0] || null;
}

export class TelemetryAggregator {
  constructor({ lsClient, ledgerReader, ledgerWriter = null, preferencesStore = null, now = Date.now } = {}) {
    this.lsClient = lsClient;
    this.ledgerReader = ledgerReader;
    this.ledgerWriter = ledgerWriter || (ledgerReader?.dataDir ? new LedgerWriter({ dataDir: ledgerReader.dataDir }) : null);
    this.preferencesStore = preferencesStore;
    this.now = now;

    this._lastUserStatus = null;
    this._lastQuotaGroups = [];
    this._lastQuotaAt = 0;
    this._liveTrajectoryCache = new Map();
    this._syncedConvSignatures = new Map();
    this._pendingPersists = new Set();
    this._syncPromise = null;
    this._lastSyncAt = 0;
    this._startupSyncTimer = null;
    this._syncTimer = null;
  }

  async _fetchGeneratorsAndSteps(conversationId) {
    const key = String(conversationId).toLowerCase();
    const hasStepsFn = typeof this.lsClient?.getCascadeTrajectorySteps === 'function';
    const fetchGenerators = async () => {
      if (typeof this.lsClient?.getAllCascadeTrajectoryGeneratorMetadata === 'function') {
        return await this.lsClient.getAllCascadeTrajectoryGeneratorMetadata(key);
      }
      if (typeof this.lsClient?.getCascadeTrajectoryGeneratorMetadata === 'function') {
        const page = await this.lsClient.getCascadeTrajectoryGeneratorMetadata(key, { generatorMetadataOffset: 0 });
        return Array.isArray(page?.generatorMetadata)
          ? page.generatorMetadata
          : (Array.isArray(page?.generatorMetadatas) ? page.generatorMetadatas : []);
      }
      return [];
    };
    const fetchSteps = async () => {
      if (typeof this.lsClient?.getAllCascadeTrajectorySteps === 'function') {
        return await this.lsClient.getAllCascadeTrajectorySteps(key);
      }
      if (!hasStepsFn) return [];
      const res = await this.lsClient.getCascadeTrajectorySteps(key, { startIndex: 0, endIndex: 1000 });
      return Array.isArray(res?.steps) ? res.steps : [];
    };
    return Promise.all([
      fetchGenerators().catch(() => []),
      fetchSteps().catch(() => []),
    ]);
  }

  async _ensureUserIdentity() {
    if (this._lastUserStatus?.identity) return this._lastUserStatus.identity;
    if (typeof this.lsClient?.getUserStatus !== 'function') return null;
    try {
      const status = await this.lsClient.getUserStatus();
      if (status) this._lastUserStatus = status;
      return status?.identity || null;
    } catch {
      return null;
    }
  }

  async syncRecentConversations({ maxConversations = 8, lookbackDays = 7, force = false } = {}) {
    if (!this.ledgerWriter) return { synced: 0 };
    if (this._syncPromise) return this._syncPromise;
    if (!force && this._lastSyncAt > 0 && this.now() - this._lastSyncAt < 10_000) {
      return { synced: 0, throttled: true };
    }

    const hasGenFn = typeof this.lsClient?.getAllCascadeTrajectoryGeneratorMetadata === 'function'
      || typeof this.lsClient?.getCascadeTrajectoryGeneratorMetadata === 'function';
    if (!hasGenFn) return { synced: 0 };

    this._syncPromise = (async () => {
      let synced = 0;
      try {
        const liveList = await this._getLiveSessions();
        if (!liveList.length) return { synced: 0 };
        const accountHash = await this._ensureUserIdentity();
        const cutoffMs = this.now() - lookbackDays * DAY_MS;

        const candidates = liveList
          .filter((s) => {
            if (!s.id || s.steps <= 0) return false;
            if (/^Dubias Probe$/i.test(String(s.title || '').trim())) return false;
            const modMs = s.lastActiveAt ? Date.parse(s.lastActiveAt) : NaN;
            if (!s.running && Number.isFinite(modMs) && modMs < cutoffMs) return false;
            const sig = `${s.status || ''}|${s.steps}|${s.lastActiveAt || ''}`;
            return this._syncedConvSignatures.get(s.id) !== sig;
          })
          .sort((a, b) => Date.parse(b.lastActiveAt || 0) - Date.parse(a.lastActiveAt || 0))
          .slice(0, maxConversations);

        for (const s of candidates) {
          const sig = `${s.status || ''}|${s.steps}|${s.lastActiveAt || ''}`;
          try {
            const [generators, steps] = await this._fetchGeneratorsAndSteps(s.id);
            if (generators.length > 0) {
              const summary = summarizeLiveTrajectory(generators, steps, this.lsClient?.modelAliases || null, s.status);
              await this.ledgerWriter.persistConversation({
                accountHash,
                conversationId: s.id,
                generators,
                steps,
                modelAliases: this.lsClient?.modelAliases || null,
                summary,
                title: s.title || null,
              });
              synced++;
            }
            this._syncedConvSignatures.set(s.id, sig);
          } catch {
            // Skip transient per-conversation RPC errors; retry on next tick.
          }
        }
        this._lastSyncAt = this.now();
        return { synced };
      } finally {
        this._syncPromise = null;
      }
    })();

    return this._syncPromise;
  }

  async _syncWithBudget(budgetMs = 3500, opts = {}) {
    const p = this.syncRecentConversations(opts).catch(() => ({ synced: 0 }));
    let timer = null;
    try {
      await Promise.race([
        p,
        new Promise((resolve) => {
          timer = setTimeout(resolve, budgetMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  startBackgroundSync() {
    this.stopBackgroundSync();
    if (!this.ledgerWriter) return;
    this._startupSyncTimer = setTimeout(() => {
      this._startupSyncTimer = null;
      void this.syncRecentConversations({ maxConversations: 15, lookbackDays: 14, force: true }).catch(() => {});
    }, 4_000);
    this._startupSyncTimer.unref?.();

    this._syncTimer = setInterval(() => {
      void this.syncRecentConversations({ maxConversations: 6, lookbackDays: 7, force: true }).catch(() => {});
    }, 45_000);
    this._syncTimer.unref?.();
  }

  async flushPersists() {
    if (this._pendingPersists.size) {
      await Promise.allSettled([...this._pendingPersists]);
    }
    await this.ledgerWriter?.flush?.();
  }

  stopBackgroundSync() {
    if (this._startupSyncTimer) {
      clearTimeout(this._startupSyncTimer);
      this._startupSyncTimer = null;
    }
    if (this._syncTimer) {
      clearInterval(this._syncTimer);
      this._syncTimer = null;
    }
  }

  async _getLiveConversationMetrics(conversationId, liveMeta = null) {
    if (!conversationId) return null;
    const hasGenFn = typeof this.lsClient?.getAllCascadeTrajectoryGeneratorMetadata === 'function'
      || typeof this.lsClient?.getCascadeTrajectoryGeneratorMetadata === 'function';
    const hasStepsFn = typeof this.lsClient?.getCascadeTrajectorySteps === 'function';
    if (!hasGenFn && !hasStepsFn) return null;

    const key = String(conversationId).toLowerCase();
    const trajectoryStatus = typeof liveMeta === 'string' ? liveMeta : (liveMeta?.status || null);
    const isRunning = Boolean(liveMeta && typeof liveMeta === 'object' ? liveMeta.running : /RUNNING|STREAMING|GENERATING|EXECUTING|IN_PROGRESS/i.test(String(trajectoryStatus || '')));
    const metaSig = liveMeta && typeof liveMeta === 'object'
      ? `${liveMeta.status || ''}|${liveMeta.steps ?? ''}|${liveMeta.lastActiveAt || ''}`
      : null;

    const cached = this._liveTrajectoryCache.get(key);
    if (cached) {
      const age = this.now() - cached.at;
      // When idle and trajectory metadata (status + stepCount + lastModifiedTime) hasn't changed,
      // skip re-fetching thousands of steps completely (eliminates OOM & GC churn!).
      if (metaSig && cached.metaSig === metaSig && (!isRunning || age < 3500)) {
        return cached.value;
      }
      if (!metaSig && age < 3500 && cached.status === trajectoryStatus) {
        return cached.value;
      }
    }
    try {
      const [generators, steps] = await this._fetchGeneratorsAndSteps(key);
      const value = summarizeLiveTrajectory(generators, steps, this.lsClient?.modelAliases || null, trajectoryStatus);
      this._liveTrajectoryCache.set(key, { at: this.now(), status: trajectoryStatus, metaSig, value });
      if (this._liveTrajectoryCache.size > 4) {
        const oldest = this._liveTrajectoryCache.keys().next().value;
        this._liveTrajectoryCache.delete(oldest);
      }
      if (this.ledgerWriter && generators.length > 0) {
        const title = liveMeta && typeof liveMeta === 'object' ? (liveMeta.title || null) : null;
        if (!/^Dubias Probe$/i.test(String(title || '').trim())) {
          const task = this._ensureUserIdentity()
            .then((accountHash) => this.ledgerWriter.persistConversation({
              accountHash,
              conversationId: key,
              generators,
              steps,
              modelAliases: this.lsClient?.modelAliases || null,
              summary: value,
              title,
            }))
            .then(() => {
              if (metaSig) this._syncedConvSignatures.set(key, metaSig);
            })
            .catch(() => {});
          this._pendingPersists.add(task);
          task.then(() => this._pendingPersists.delete(task), () => this._pendingPersists.delete(task));
        }
      }
      return value;
    } catch {
      return null;
    }
  }

  async _refreshLiveQuota(force = false) {
    const prefs = await this.preferencesStore?.get().catch(() => ({})) || {};
    if (prefs.quotaFetch === false) return { connected: false, groups: this._lastQuotaGroups };
    if (!force && this._lastQuotaGroups.length && this.now() - this._lastQuotaAt < 30000) {
      return { connected: Boolean(this.lsClient?.server), groups: this._lastQuotaGroups };
    }
    try {
      const status = await this.lsClient.getUserStatus();
      this._lastUserStatus = status;
      const groups = await this.lsClient.getQuotaSummary(force);
      this._lastQuotaGroups = groups;
      this._lastQuotaAt = this.now();
      return { connected: true, groups };
    } catch {
      const snapshots = await this.ledgerReader.readQuotaSnapshots().catch(() => []);
      if (snapshots.length && !this._lastQuotaGroups.length) {
        this._lastQuotaGroups = snapshots[0].groups || [];
      }
      return { connected: false, groups: this._lastQuotaGroups };
    }
  }

  async _getLiveSessions() {
    try {
      const res = await this.lsClient.getAllCascadeTrajectories();
      const summaries = res?.trajectorySummaries || res?.trajectories || {};
      const list = Array.isArray(summaries)
        ? summaries
        : Object.entries(summaries).map(([id, val]) => ({ id, ...val }));
      return list.map((item) => {
        const status = String(item.status || 'IDLE');
        const running = /RUNNING|STREAMING|GENERATING|EXECUTING|IN_PROGRESS/i.test(status);
        return {
          id: String(item.cascadeId || item.id || '').toLowerCase(),
          title: typeof item.summary === 'string' ? item.summary.slice(0, 120) : (typeof item.title === 'string' ? item.title.slice(0, 120) : ''),
          status,
          running,
          model: typeof item.model === 'string' ? item.model : null,
          steps: Number(item.stepCount) || 0,
          lastActiveAt: item.lastModifiedTime || item.updatedAt || null,
        };
      }).filter((s) => s.id);
    } catch {
      return [];
    }
  }

  async getMetrics({ conversationId = null, strictConversation = false, forceQuota = false } = {}) {
    const [{ connected, groups }, liveList, historyList] = await Promise.all([
      this._refreshLiveQuota(forceQuota),
      this._getLiveSessions(),
      this.ledgerReader.readHistorySessions().catch(() => []),
    ]);

    const normalizedCid = typeof conversationId === 'string' && conversationId.trim() && conversationId.trim().toLowerCase() !== 'none'
      ? conversationId.trim().toLowerCase()
      : null;
    const isEmptyNewChat = Boolean(strictConversation && !normalizedCid);
    const targetCid = isEmptyNewChat
      ? null
      : (normalizedCid
        || liveList.find((s) => s.running)?.id
        || liveList[0]?.id
        || null);

    const targetLiveMeta = targetCid ? liveList.find((s) => s.id === targetCid) || null : null;
    const liveMetrics = targetCid ? await this._getLiveConversationMetrics(targetCid, targetLiveMeta) : null;
    const matchedHistory = isEmptyNewChat
      ? null
      : (normalizedCid
        ? historyList.find((h) => h.id === normalizedCid) || null
        : (historyList[0] || null));
    const activeSession = isEmptyNewChat
      ? null
      : (liveMetrics || matchedHistory || (!normalizedCid ? historyList[0] : null) || null);
    const normCtx = activeSession
      ? normalizeContextMetrics(activeSession.context, activeSession.model)
      : { usedTokens: 0, maxTokens: 0, percent: null, segments: [] };

    const primaryGroup = choosePrimaryQuotaGroup(groups, activeSession?.model);
    const activeFamily = primaryGroup
      ? resolveQuotaFamily(`${primaryGroup.id || ''} ${primaryGroup.name || ''}`)
      : resolveQuotaFamily(activeSession?.model);
    const weeklyWin = primaryGroup?.windows?.weekly || null;
    const sessionWin = primaryGroup?.windows?.['5h'] || null;

    const weeklyPercent = typeof weeklyWin?.remaining === 'number' ? Math.round(weeklyWin.remaining * 1000) / 10 : null;
    const sessionPercent = typeof sessionWin?.remaining === 'number' ? Math.round(sessionWin.remaining * 1000) / 10 : null;
    const forecast = computeQuotaForecast(weeklyWin, this.now(), 7 * DAY_MS);

    const enrichedGroups = groups.map((g) => ({
      ...g,
      family: resolveQuotaFamily(`${g.id || ''} ${g.name || ''}`),
      forecast5h: computeQuotaForecast(g.windows?.['5h'], this.now(), 5 * 3600 * 1000),
      forecastWeekly: computeQuotaForecast(g.windows?.weekly, this.now(), 7 * DAY_MS),
    }));

    const sessionTotalTokens = activeSession?.totalTokens
      ?? ((activeSession?.inputTokens || 0) + (activeSession?.outputTokens || 0));
    const sessionUncached = activeSession?.uncachedTokens
      ?? Math.max(0, (activeSession?.inputTokens || 0) - (activeSession?.cachedTokens || 0) - (activeSession?.cacheWriteTokens || 0));

    // Quota hover card focuses on Gemini only (exclude Claude/3p from hover card display)
    const geminiGroup = groups.find((g) => resolveQuotaFamily(`${g.id || ''} ${g.name || ''}`) === 'gemini')
      || groups.find((g) => /gemini/i.test(String(g.id || g.name || '')))
      || primaryGroup;
    const gFiveWin = geminiGroup?.windows?.['5h'] || sessionWin || null;
    const gWeekWin = geminiGroup?.windows?.weekly || weeklyWin || null;
    const nowMs = this.now();
    const cycleRemainingOf = (win, durationMs) => {
      const resetMs = Date.parse(win?.resetAt || win?.resetTime || '');
      if (!Number.isFinite(resetMs) || resetMs <= nowMs) return null;
      return Math.max(0, Math.min(1, (resetMs - nowMs) / durationMs));
    };

    const payload = buildMetricsPayload({
      timestamp: nowMs,
      connected,
      conversationId: targetCid,
      newChat: isEmptyNewChat,
      model: activeSession?.model || null,
      speed: {
        tokensPerSec: activeSession?.tps ?? null,
        sessionTokensPerSec: activeSession?.sessionTps ?? activeSession?.tps ?? null,
        e2eTokensPerSec: activeSession?.e2eTps ?? null,
        peakTokensPerSec: activeSession?.peakTps ?? null,
        recentTps: Array.isArray(activeSession?.recentTps) ? activeSession.recentTps : [],
        ttftSeconds: activeSession?.ttftSeconds ?? null,
        latestTtftSeconds: activeSession?.latestTtftSeconds ?? null,
        turns: Array.isArray(activeSession?.turns) ? activeSession.turns : [],
        totalCompletedTurns: Number.isSafeInteger(activeSession?.totalCompletedTurns) ? activeSession.totalCompletedTurns : 0,
        status: activeSession?.status || targetLiveMeta?.status || null,
        outputTokens: activeSession?.outputTokens ?? 0,
        durationMs: 0,
      },
      context: {
        usedTokens: normCtx.usedTokens,
        maxTokens: normCtx.maxTokens,
        remainingTokens: Math.max(0, normCtx.maxTokens - normCtx.usedTokens),
        percent: normCtx.percent,
        rounds: activeSession?.rounds ?? 0,
        steps: activeSession?.steps ?? 0,
        requests: activeSession?.requests ?? 0,
        compactions: activeSession?.compactions ?? 0,
        bloatCount: activeSession?.bloatCount ?? 0,
        segments: normCtx.segments,
        composition: activeSession?.contextComposition || null,
        trend: Array.isArray(activeSession?.contextTrend) ? activeSession.contextTrend : [],
      },
      cache: {
        totalTokens: sessionTotalTokens,
        readTokens: activeSession?.cachedTokens ?? 0,
        uncachedTokens: sessionUncached,
        writeTokens: activeSession?.cacheWriteTokens ?? 0,
        outputTokens: activeSession?.outputTokens ?? 0,
        hitRate: activeSession?.hitRate ?? null,
      },
      quota: {
        weeklyPercent,
        sessionPercent,
        activeGroupId: primaryGroup?.id || null,
        activeFamily,
        resetAt: weeklyWin?.resetAt || sessionWin?.resetAt || null,
        fiveHour: gFiveWin ? {
          available: gFiveWin.available !== false,
          remaining: typeof gFiveWin.remaining === 'number' ? gFiveWin.remaining : null,
          resetAt: gFiveWin.resetAt || gFiveWin.resetTime || null,
          cycleRemaining: cycleRemainingOf(gFiveWin, 5 * 3600 * 1000),
        } : null,
        weekly: gWeekWin ? {
          available: gWeekWin.available !== false,
          remaining: typeof gWeekWin.remaining === 'number' ? gWeekWin.remaining : null,
          resetAt: gWeekWin.resetAt || gWeekWin.resetTime || null,
          cycleRemaining: cycleRemainingOf(gWeekWin, 7 * DAY_MS),
        } : null,
        forecast,
        groups: enrichedGroups,
        credits: this._lastUserStatus?.credits || null,
      },
      liveSessions: liveList.filter((s) => s.running).slice(0, 8),
    });

    return payload;
  }

  async _buildSessionHashLookup() {
    const [liveList, historyList] = await Promise.all([
      this._getLiveSessions().catch(() => []),
      this.ledgerReader.readHistorySessions().catch(() => []),
    ]);
    const lookup = new Map();
    const put = (item) => {
      if (!item?.id) return;
      const title = typeof item.title === 'string' && item.title.trim() && !/^Session [0-9a-f]{8}$/i.test(item.title.trim())
        ? item.title.trim()
        : null;
      const existing = lookup.get(createHash('sha256').update(item.id.toLowerCase()).digest('hex'));
      const entry = {
        id: item.id,
        title: title || existing?.title || item.title || null,
      };
      for (const variant of new Set([item.id, item.id.toLowerCase(), item.id.toUpperCase()])) {
        const h = createHash('sha256').update(variant).digest('hex');
        lookup.set(h, entry);
      }
    };
    for (const h of historyList) put(h);
    for (const l of liveList) put(l);
    return lookup;
  }

  async getOverview({ range = '7d', scope = 'local', from = null, to = null } = {}) {
    await this._syncWithBudget(3500, { maxConversations: 6 });
    const prefs = await this.preferencesStore?.get().catch(() => ({})) || {};
    const [{ groups }, usageData, topActivity, sessionLookup] = await Promise.all([
      this._refreshLiveQuota(false),
      this.ledgerReader.readUsageRecords({
        scope,
        accountHash: scope === 'account' ? this._lastUserStatus?.identity || null : null,
      }),
      this.ledgerReader.readInsightsActivity(),
      this._buildSessionHashLookup(),
    ]);

    const nowMs = this.now();
    const primaryWeekly = (groups.find((g) => /gemini/i.test(g.id)) || groups[0])?.windows?.weekly || null;
    const bounds = resolveRangeBounds(range, {
      now: nowMs,
      from,
      to,
      weeklyResetAt: primaryWeekly?.resetAt || null,
    });

    const filtered = usageData.records.filter((r) => {
      if (bounds.range === 'all') return true;
      if (r.at === null) return false;
      return r.at >= bounds.startMs && r.at <= bounds.endMs;
    });

    let totalInput = 0;
    let totalOutput = 0;
    let totalCached = 0;
    let totalUncached = 0;
    let datedCount = 0;
    let earliestRecordMs = Infinity;

    const dailyMap = new Map();
    const hourlyMap = new Map();
    const modelMap = new Map();
    const projectMap = new Map();

    for (const r of filtered) {
      const inputTokens = r.uncached + r.cacheRead + r.cacheWrite;
      totalInput += inputTokens;
      totalOutput += r.output;
      totalCached += r.cacheRead;
      totalUncached += r.uncached;

      if (r.at !== null) {
        datedCount++;
        if (r.at < earliestRecordMs) earliestRecordMs = r.at;
        const dayKey = formatDateKey(r.at);
        const dayEntry = dailyMap.get(dayKey) || { date: dayKey, requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, uncachedTokens: 0 };
        dayEntry.requests++;
        dayEntry.inputTokens += inputTokens;
        dayEntry.outputTokens += r.output;
        dayEntry.cachedTokens += r.cacheRead;
        dayEntry.uncachedTokens += r.uncached;
        dailyMap.set(dayKey, dayEntry);

        const dt = new Date(r.at);
        const hourKey = `${dayKey} ${String(dt.getHours()).padStart(2, '0')}:00`;
        const hEntry = hourlyMap.get(hourKey) || { date: hourKey, tokens: 0, requests: 0 };
        hEntry.tokens += inputTokens + r.output;
        hEntry.requests++;
        hourlyMap.set(hourKey, hEntry);
      }

      const mEntry = modelMap.get(r.model) || { model: r.model, requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
      mEntry.requests++;
      mEntry.inputTokens += inputTokens;
      mEntry.outputTokens += r.output;
      mEntry.cachedTokens += r.cacheRead;
      modelMap.set(r.model, mEntry);

      const sessionMeta = sessionLookup.get(r.conversationHash) || null;
      const projKey = r.conversationHash || r.project || 'unknown';
      const resolvedTitle = sessionMeta?.title || r.project || null;
      const displayName = prefs.maskProjectNames
        ? `session-${projKey.slice(0, 6)}`
        : (resolvedTitle || projKey.slice(0, 12));
      const pEntry = projectMap.get(projKey) || {
        project: displayName,
        title: resolvedTitle,
        conversationId: sessionMeta?.id || null,
        conversationHash: r.conversationHash || null,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      pEntry.requests++;
      pEntry.inputTokens += inputTokens;
      pEntry.outputTokens += r.output;
      projectMap.set(projKey, pEntry);
    }

    // Build cohesive, range-aware heatmap cells:
    // 24h -> 24 hourly tiles | 7d -> 7 rich day tiles | 30d -> 30 continuous daily tiles | all -> 26..52w fixed-square calendar
    const heatmap = [];
    if (bounds.range === '24h' || bounds.range === 'today') {
      const endHour = new Date(nowMs);
      endHour.setMinutes(0, 0, 0);
      for (let i = 23; i >= 0; i--) {
        const slot = new Date(endHour.getTime() - i * 3600 * 1000);
        const dayKey = formatDateKey(slot.getTime());
        const hh = String(slot.getHours()).padStart(2, '0');
        const hourKey = `${dayKey} ${hh}:00`;
        const h = hourlyMap.get(hourKey);
        heatmap.push({
          kind: 'hour',
          date: hourKey,
          label: `${hh}:00`,
          tokens: h ? h.tokens : 0,
          requests: h ? h.requests : 0,
        });
      }
    } else if (bounds.range === '7d') {
      const todayStart = new Date(nowMs);
      todayStart.setHours(0, 0, 0, 0);
      for (let i = 6; i >= 0; i--) {
        const d = new Date(todayStart.getTime() - i * DAY_MS);
        const key = formatDateKey(d.getTime());
        const entry = dailyMap.get(key);
        heatmap.push({
          kind: 'day-tile',
          date: key,
          label: key.slice(5),
          dow: d.getDay(),
          tokens: entry ? entry.inputTokens + entry.outputTokens : 0,
          requests: entry ? entry.requests : 0,
        });
      }
    } else if (bounds.range === '30d' || bounds.range === 'month') {
      const todayStart = new Date(nowMs);
      todayStart.setHours(0, 0, 0, 0);
      for (let i = 29; i >= 0; i--) {
        const d = new Date(todayStart.getTime() - i * DAY_MS);
        const key = formatDateKey(d.getTime());
        const entry = dailyMap.get(key);
        heatmap.push({
          kind: 'day-strip',
          date: key,
          label: key.slice(5),
          dow: d.getDay(),
          tokens: entry ? entry.inputTokens + entry.outputTokens : 0,
          requests: entry ? entry.requests : 0,
        });
      }
    } else {
      // Fixed-square GitHub-style calendar grid: 26..52 weeks, aligned Monday..Today
      const todayStart = new Date(nowMs);
      todayStart.setHours(0, 0, 0, 0);
      const todayDowMon = (todayStart.getDay() + 6) % 7; // Mon=0 .. Sun=6
      let spanWeeks = 26;
      if (Number.isFinite(earliestRecordMs) && earliestRecordMs < todayStart.getTime()) {
        const rawWeeks = Math.ceil((todayStart.getTime() - earliestRecordMs) / (7 * DAY_MS)) + 1;
        spanWeeks = Math.max(26, Math.min(52, rawWeeks));
      }
      const totalDays = (spanWeeks - 1) * 7 + (todayDowMon + 1);
      const startDayMs = todayStart.getTime() - (totalDays - 1) * DAY_MS;
      for (let i = 0; i < totalDays; i++) {
        const d = new Date(startDayMs + i * DAY_MS);
        const key = formatDateKey(d.getTime());
        const entry = dailyMap.get(key);
        heatmap.push({
          kind: 'calendar-day',
          date: key,
          label: key.slice(5),
          month: d.getMonth() + 1,
          dayOfMonth: d.getDate(),
          dow: (d.getDay() + 6) % 7, // Mon=0 .. Sun=6
          tokens: entry ? entry.inputTokens + entry.outputTokens : 0,
          requests: entry ? entry.requests : 0,
        });
      }
    }

    const daily = [...dailyMap.values()]
      .sort((a, b) => a.date.localeCompare(b.date));

    const byModel = [...modelMap.values()]
      .sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens))
      .map((m) => ({
        ...m,
        cacheHitRate: m.inputTokens > 0 ? Math.round((m.cachedTokens / m.inputTokens) * 1000) / 1000 : null,
      }));

    const byProject = [...projectMap.values()]
      .sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens))
      .slice(0, 20);

    const integrity = {
      buckets: usageData.stats.buckets,
      filesRead: usageData.stats.filesRead,
      filesSkipped: usageData.stats.filesSkipped,
      totalRecords: usageData.stats.totalRecords,
      coverage: filtered.length > 0 ? Math.round((datedCount / filtered.length) * 1000) / 1000 : 1,
    };

    const quotaStrip = groups.length
      ? groups.map((g) => ({
          id: g.id,
          name: g.name,
          weekly: g.windows?.weekly || { available: false },
          session5h: g.windows?.['5h'] || { available: false },
          forecastWeekly: computeQuotaForecast(g.windows?.weekly, nowMs, 7 * DAY_MS),
        }))
      : null;

    return buildOverviewPayload({
      range: bounds.range,
      scope,
      totals: {
        requests: filtered.length,
        inputTokens: totalInput,
        outputTokens: totalOutput,
        cachedTokens: totalCached,
        uncachedTokens: totalUncached,
        cacheHitRate: totalInput > 0 ? Math.round((totalCached / totalInput) * 1000) / 1000 : null,
      },
      daily,
      heatmap,
      byModel,
      byProject,
      topActivity,
      integrity,
      quotaStrip,
    });
  }

  async getSessions() {
    await this._syncWithBudget(2500, { maxConversations: 6 });
    const [liveList, historyList] = await Promise.all([
      this._getLiveSessions(),
      this.ledgerReader.readHistorySessions().catch(() => []),
    ]);

    const merged = new Map();
    for (const h of historyList) merged.set(h.id, h);
    for (const l of liveList) {
      const existing = merged.get(l.id);
      merged.set(l.id, {
        ...(existing || {
          id: l.id,
          requests: 0,
          rounds: 0,
          inputTokens: 0,
          cachedTokens: 0,
          outputTokens: 0,
          hitRate: null,
        }),
        ...l,
        title: l.title || existing?.title || `Session ${l.id.slice(0, 8)}`,
      });
    }

    const sessions = [...merged.values()].sort((a, b) => {
      if (a.running !== b.running) return a.running ? -1 : 1;
      return Date.parse(b.lastActiveAt || 0) - Date.parse(a.lastActiveAt || 0);
    });

    const active = sessions.find((s) => s.running) || sessions[0] || null;
    return buildSessionsPayload({
      sessions,
      activeSessionId: active?.id || null,
      total: sessions.length,
    });
  }

  async getSessionAudit({ sessionId = null } = {}) {
    const sessionsPayload = await this.getSessions();
    const targetId = sessionId || sessionsPayload.activeSessionId;
    if (!targetId) {
      return buildSessionAuditPayload({ sessionId: null });
    }
    const meta = sessionsPayload.sessions.find((s) => s.id === targetId) || null;
    let steps = [];
    try {
      const res = await this.lsClient.getCascadeTrajectorySteps(targetId, { startIndex: 0, endIndex: 500 });
      steps = Array.isArray(res?.steps) ? res.steps : [];
    } catch {
      steps = [];
    }

    const maxTokens = meta?.context?.maxTokens || 200000;
    const comp = buildContextComposition(steps, maxTokens);
    return {
      ...buildSessionAuditPayload({
        sessionId: targetId,
        title: meta?.title || `Session ${targetId.slice(0, 8)}`,
        model: meta?.model || null,
        contextWindow: comp.contextWindow,
        segments: comp.segments,
        turns: comp.turns,
      }),
      auditCounts: comp.auditCounts,
      toolSummary: meta?.toolSummary || { totalCalls: 0, tools: [] },
    };
  }

  async getRequestLogs({ page = 1, pageSize = 50, model = '', project = '', q = '', anomalyOnly = false } = {}) {
    await this._syncWithBudget(3500, { maxConversations: 6 });
    const prefs = await this.preferencesStore?.get().catch(() => ({})) || {};
    const [{ records }, sessionLookup] = await Promise.all([
      this.ledgerReader.readUsageRecords({ scope: prefs.usageScope || 'local' }),
      this._buildSessionHashLookup(),
    ]);

    const sorted = [...records].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));

    // Detect cache-drop anomalies per conversation (hit rate drops by >35 percentage points after a warm request)
    const convLastHit = new Map();
    const enriched = sorted
      .slice()
      .reverse()
      .map((r) => {
        const inputTokens = r.uncached + r.cacheRead + r.cacheWrite;
        const hitRate = inputTokens > 0 ? r.cacheRead / inputTokens : null;
        const prevHit = convLastHit.get(r.conversationHash);
        const cacheDrop = prevHit !== undefined && prevHit >= 0.5 && hitRate !== null && prevHit - hitRate >= 0.35;
        if (hitRate !== null) convLastHit.set(r.conversationHash, hitRate);
        const sessionMeta = sessionLookup.get(r.conversationHash) || null;
        const proj = sessionMeta?.title || r.project || r.conversationHash.slice(0, 12);
        return {
          id: r.id,
          at: r.at ? new Date(r.at).toISOString() : null,
          model: r.model,
          project: prefs.maskProjectNames ? `proj-${r.conversationHash.slice(0, 6)}` : proj,
          conversationId: sessionMeta?.id || null,
          uncachedTokens: r.uncached,
          cachedTokens: r.cacheRead,
          cacheWriteTokens: r.cacheWrite,
          inputTokens,
          outputTokens: r.output,
          hitRate: hitRate !== null ? Math.round(hitRate * 1000) / 1000 : null,
          duration: r.duration,
          ttft: r.ttft,
          tps: r.duration && r.duration > 0 && r.output > 0 ? Math.round((r.output / r.duration) * 10) / 10 : null,
          anomaly: cacheDrop ? 'cache-drop' : null,
          role: r.role,
        };
      })
      .reverse();

    const modelFilter = String(model || '').trim().toLowerCase();
    const projFilter = String(project || '').trim().toLowerCase();
    const queryFilter = String(q || '').trim().toLowerCase();

    const filtered = enriched.filter((row) => {
      if (modelFilter && !row.model.toLowerCase().includes(modelFilter)) return false;
      if (projFilter && !row.project.toLowerCase().includes(projFilter)) return false;
      if (anomalyOnly && !row.anomaly) return false;
      if (queryFilter) {
        const hay = `${row.model} ${row.project} ${row.role || ''} ${row.anomaly || ''}`.toLowerCase();
        if (!hay.includes(queryFilter)) return false;
      }
      return true;
    });

    const safePageSize = Math.min(200, Math.max(1, Number(pageSize) || 50));
    const safePage = Math.max(1, Number(page) || 1);
    const start = (safePage - 1) * safePageSize;
    const rows = filtered.slice(start, start + safePageSize);

    return buildRequestLogsPayload({
      page: safePage,
      pageSize: safePageSize,
      total: filtered.length,
      filters: { model: modelFilter || null, project: projFilter || null, q: queryFilter || null, anomalyOnly: Boolean(anomalyOnly) },
      rows,
    });
  }
}
