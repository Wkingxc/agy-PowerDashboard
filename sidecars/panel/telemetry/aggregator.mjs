// Telemetry aggregator powering /api/metrics, /api/overview, /api/sessions,
// /api/session-audit, and /api/request-logs.
import { USAGE_TIME_RANGES } from '../../../shared/constants.mjs';
import {
  buildMetricsPayload,
  buildOverviewPayload,
  buildRequestLogsPayload,
  buildSessionAuditPayload,
  buildSessionsPayload,
} from '../../../shared/api-contract.mjs';
import { buildContextComposition } from './ledger-reader.mjs';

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

function parseIsoDurationMs(startIso, endIso) {
  const a = typeof startIso === 'string' ? Date.parse(startIso) : NaN;
  const b = typeof endIso === 'string' ? Date.parse(endIso) : NaN;
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? b - a : null;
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

function medianOf(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarizeLiveTrajectorySteps(steps = [], modelAliases = null) {
  if (!Array.isArray(steps) || !steps.length) return null;
  let model = null;
  let totalUncached = 0;
  let totalInput = 0;
  let totalCached = 0;
  let totalCacheWrite = 0;
  let totalOutput = 0;
  let rounds = 0;
  let requests = 0;
  let compactions = 0;
  let bloatCount = 0;
  let latestContextUsed = 0;
  let latestMaxTokens = 0;
  let latestTps = null;
  let peakTps = null;
  let totalMeasuredOut = 0;
  let totalMeasuredSec = 0;
  let totalE2eSec = 0;
  let latestTtftSec = null;
  const ttftSamples = [];
  const recentTps = [];
  const contextTrend = [];
  let pendingCompactionMark = false;

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const type = String(step.type || '').toUpperCase();
    if (type.includes('USER_INPUT')) rounds += 1;
    if (type.includes('COMPACT') || type.includes('CHECKPOINT')) {
      compactions += 1;
      pendingCompactionMark = true;
    }

    const meta = step.metadata || {};
    const usage = meta.modelUsage || meta.usage || null;
    const rawModel = usage?.model || meta.requestedModel?.model || meta.model || null;
    if (typeof rawModel === 'string' && rawModel.trim()) {
      const key = rawModel.trim().toLowerCase();
      model = modelAliases?.get(key) || rawModel.trim();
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
        if (uncached >= 20000 && prevCtx > 0 && latestContextUsed - prevCtx >= 20000) {
          bloatCount += 1;
        }
        const dropped = prevCtx > 0 && latestContextUsed < prevCtx * 0.72;
        contextTrend.push({
          tokens: reqInput,
          compaction: pendingCompactionMark || dropped,
        });
        pendingCompactionMark = false;
      }
      const ttft = parseProtoSeconds(meta.timeToFirstToken ?? usage.timeToFirstToken);
      if (ttft !== null && ttft > 0) {
        latestTtftSec = ttft;
        ttftSamples.push(ttft);
      }

      let durSec = parseProtoSeconds(meta.generationDuration ?? meta.duration ?? usage.duration);
      if (durSec === null) {
        const ms = parseIsoDurationMs(meta.createdAt || step.createdAt, meta.completedAt || step.completedAt);
        if (ms !== null) durSec = Math.max(0.05, (ms / 1000) - (ttft || 0));
      }
      if (durSec !== null && durSec >= 0.2 && out >= 8) {
        const rate = out / durSec;
        if (Number.isFinite(rate) && rate > 0 && rate < 5000) {
          const rounded = Math.round(rate * 10) / 10;
          latestTps = rounded;
          if (peakTps === null || rounded > peakTps) peakTps = rounded;
          recentTps.push(rounded);
          totalMeasuredOut += out;
          totalMeasuredSec += durSec;
          totalE2eSec += durSec + (ttft || 0);
        }
      }
    }
  }

  if (!latestContextUsed && !totalOutput && !rounds) return null;
  const maxTokens = latestMaxTokens > 0 ? latestMaxTokens : inferModelContextLimit(model);
  const composition = buildContextComposition(steps, maxTokens);
  const usedTokens = latestContextUsed || composition.usedTokens || 0;
  const percent = maxTokens > 0 ? Math.min(100, Math.round((usedTokens / maxTokens) * 1000) / 10) : 0;
  const sessionTps = totalMeasuredSec > 0 ? Math.round((totalMeasuredOut / totalMeasuredSec) * 10) / 10 : latestTps;
  const e2eTps = totalE2eSec > 0 ? Math.round((totalMeasuredOut / totalE2eSec) * 10) / 10 : null;
  const ttftP50 = medianOf(ttftSamples);
  const totalTokens = totalInput + totalOutput;

  return {
    model,
    requests,
    tps: latestTps ?? sessionTps,
    sessionTps,
    e2eTps,
    peakTps,
    recentTps: recentTps.slice(-24),
    ttftSeconds: ttftP50 ?? latestTtftSec,
    latestTtftSeconds: latestTtftSec,
    outputTokens: totalOutput,
    inputTokens: totalInput,
    uncachedTokens: totalUncached,
    cachedTokens: totalCached,
    cacheWriteTokens: totalCacheWrite,
    totalTokens,
    hitRate: totalInput > 0 ? totalCached / totalInput : null,
    rounds,
    steps: steps.length,
    compactions,
    bloatCount,
    contextTrend: contextTrend.slice(-60),
    context: {
      usedTokens,
      maxTokens,
      percent,
      rounds,
      steps: steps.length,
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

function defaultEstimateCost(record) {
  // Conservative fallback per-1M rates when pricing service is unavailable
  const inRate = 2.0 / 1e6;
  const readRate = 0.2 / 1e6;
  const writeRate = 2.5 / 1e6;
  const outRate = 8.0 / 1e6;
  const actual = (record.uncached * inRate) + (record.cacheRead * readRate) + (record.cacheWrite * writeRate) + (record.output * outRate);
  const withoutCache = ((record.uncached + record.cacheRead + record.cacheWrite) * inRate) + (record.output * outRate);
  return {
    costUsd: Math.round(actual * 1e6) / 1e6,
    savedUsd: Math.max(0, Math.round((withoutCache - actual) * 1e6) / 1e6),
  };
}

export class TelemetryAggregator {
  constructor({ lsClient, ledgerReader, pricingService = null, preferencesStore = null, now = Date.now } = {}) {
    this.lsClient = lsClient;
    this.ledgerReader = ledgerReader;
    this.pricingService = pricingService;
    this.preferencesStore = preferencesStore;
    this.now = now;

    this._lastUserStatus = null;
    this._lastQuotaGroups = [];
    this._lastQuotaAt = 0;
    this._liveTrajectoryCache = new Map();
  }

  async _getLiveConversationMetrics(conversationId) {
    if (!conversationId || typeof this.lsClient?.getCascadeTrajectorySteps !== 'function') return null;
    const key = String(conversationId).toLowerCase();
    const cached = this._liveTrajectoryCache.get(key);
    if (cached && this.now() - cached.at < 2000) {
      return cached.value;
    }
    try {
      const res = await this.lsClient.getCascadeTrajectorySteps(key, { startIndex: 0, endIndex: 1000 });
      const steps = Array.isArray(res?.steps) ? res.steps : [];
      const value = summarizeLiveTrajectorySteps(steps, this.lsClient?.modelAliases || null);
      this._liveTrajectoryCache.set(key, { at: this.now(), value });
      if (this._liveTrajectoryCache.size > 16) {
        const oldest = this._liveTrajectoryCache.keys().next().value;
        this._liveTrajectoryCache.delete(oldest);
      }
      return value;
    } catch {
      return null;
    }
  }

  _estimateRecordCost(record, prefs = {}) {
    const fn = this.pricingService?.estimateCost || this.pricingService?.estimateRecord;
    if (typeof fn === 'function') {
      try {
        const res = fn.call(this.pricingService, record, { basis: prefs.pricingBasis || 'custom' });
        if (res && typeof res.costUsd === 'number') {
          return { costUsd: res.costUsd, savedUsd: Number(res.savedUsd) || 0 };
        }
      } catch {}
    }
    return defaultEstimateCost(record);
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

  async getMetrics({ conversationId = null, forceQuota = false } = {}) {
    const [{ connected, groups }, liveList, historyList] = await Promise.all([
      this._refreshLiveQuota(forceQuota),
      this._getLiveSessions(),
      this.ledgerReader.readHistorySessions().catch(() => []),
    ]);

    const normalizedCid = typeof conversationId === 'string' && conversationId.trim()
      ? conversationId.trim().toLowerCase()
      : null;
    const targetCid = normalizedCid
      || liveList.find((s) => s.running)?.id
      || liveList[0]?.id
      || null;

    const liveMetrics = targetCid ? await this._getLiveConversationMetrics(targetCid) : null;
    const matchedHistory = normalizedCid
      ? historyList.find((h) => h.id === normalizedCid) || null
      : (historyList[0] || null);
    const activeSession = liveMetrics || matchedHistory || (!normalizedCid ? historyList[0] : null) || null;
    const normCtx = normalizeContextMetrics(activeSession?.context, activeSession?.model);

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
      model: activeSession?.model || null,
      speed: {
        tokensPerSec: activeSession?.tps ?? null,
        sessionTokensPerSec: activeSession?.sessionTps ?? activeSession?.tps ?? null,
        e2eTokensPerSec: activeSession?.e2eTps ?? null,
        peakTokensPerSec: activeSession?.peakTps ?? null,
        recentTps: Array.isArray(activeSession?.recentTps) ? activeSession.recentTps : [],
        ttftSeconds: activeSession?.ttftSeconds ?? null,
        latestTtftSeconds: activeSession?.latestTtftSeconds ?? null,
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

  async getOverview({ range = 'cycle', scope = 'local', from = null, to = null } = {}) {
    const prefs = await this.preferencesStore?.get().catch(() => ({})) || {};
    const [{ groups }, usageData, topActivity] = await Promise.all([
      this._refreshLiveQuota(false),
      this.ledgerReader.readUsageRecords({
        scope,
        accountHash: scope === 'account' ? this._lastUserStatus?.identity || null : null,
      }),
      this.ledgerReader.readInsightsActivity(),
    ]);

    const primaryWeekly = (groups.find((g) => /gemini/i.test(g.id)) || groups[0])?.windows?.weekly || null;
    const bounds = resolveRangeBounds(range, {
      now: this.now(),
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
    let totalCostUsd = 0;
    let totalSavedUsd = 0;
    let datedCount = 0;

    const dailyMap = new Map();
    const modelMap = new Map();
    const projectMap = new Map();
    // 7 days (0=Sun..6=Sat) x 48 half-hour slots (0..47)
    const heatmapGrid = Array.from({ length: 7 }, () => new Array(48).fill(0));

    for (const r of filtered) {
      const inputTokens = r.uncached + r.cacheRead + r.cacheWrite;
      const { costUsd, savedUsd } = this._estimateRecordCost(r, prefs);
      totalInput += inputTokens;
      totalOutput += r.output;
      totalCached += r.cacheRead;
      totalCostUsd += costUsd;
      totalSavedUsd += savedUsd;

      if (r.at !== null) {
        datedCount++;
        const dayKey = formatDateKey(r.at);
        const dayEntry = dailyMap.get(dayKey) || { date: dayKey, requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0 };
        dayEntry.requests++;
        dayEntry.inputTokens += inputTokens;
        dayEntry.outputTokens += r.output;
        dayEntry.cachedTokens += r.cacheRead;
        dayEntry.costUsd += costUsd;
        dailyMap.set(dayKey, dayEntry);

        const dt = new Date(r.at);
        const dow = dt.getDay();
        const bin = dt.getHours() * 2 + (dt.getMinutes() >= 30 ? 1 : 0);
        heatmapGrid[dow][bin] += inputTokens + r.output;
      }

      const mEntry = modelMap.get(r.model) || { model: r.model, requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0 };
      mEntry.requests++;
      mEntry.inputTokens += inputTokens;
      mEntry.outputTokens += r.output;
      mEntry.cachedTokens += r.cacheRead;
      mEntry.costUsd += costUsd;
      modelMap.set(r.model, mEntry);

      const projKey = r.project || r.conversationHash.slice(0, 12);
      const pEntry = projectMap.get(projKey) || { project: prefs.maskProjectNames ? `proj-${projKey.slice(0, 6)}` : projKey, requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
      pEntry.requests++;
      pEntry.inputTokens += inputTokens;
      pEntry.outputTokens += r.output;
      pEntry.costUsd += costUsd;
      projectMap.set(projKey, pEntry);
    }

    const daily = [...dailyMap.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ ...d, costUsd: Math.round(d.costUsd * 1e4) / 1e4 }));

    const byModel = [...modelMap.values()]
      .sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens))
      .map((m) => ({
        ...m,
        cacheHitRate: m.inputTokens > 0 ? Math.round((m.cachedTokens / m.inputTokens) * 1000) / 1000 : null,
        costUsd: Math.round(m.costUsd * 1e4) / 1e4,
      }));

    const byProject = [...projectMap.values()]
      .sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens))
      .slice(0, 20)
      .map((p) => ({ ...p, costUsd: Math.round(p.costUsd * 1e4) / 1e4 }));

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
          forecastWeekly: computeQuotaForecast(g.windows?.weekly, this.now(), 7 * DAY_MS),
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
        estimatedCostUsd: Math.round(totalCostUsd * 1e4) / 1e4,
        savedCostUsd: Math.round(totalSavedUsd * 1e4) / 1e4,
        cacheHitRate: totalInput > 0 ? Math.round((totalCached / totalInput) * 1000) / 1000 : null,
      },
      daily,
      heatmap: heatmapGrid,
      byModel,
      byProject,
      topActivity,
      integrity,
      quotaStrip,
    });
  }

  async getSessions() {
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
    const prefs = await this.preferencesStore?.get().catch(() => ({})) || {};
    const { records } = await this.ledgerReader.readUsageRecords({ scope: prefs.usageScope || 'local' });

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
        const { costUsd, savedUsd } = this._estimateRecordCost(r, prefs);
        const proj = r.project || r.conversationHash.slice(0, 12);
        return {
          id: r.id,
          at: r.at ? new Date(r.at).toISOString() : null,
          model: r.model,
          project: prefs.maskProjectNames ? `proj-${proj.slice(0, 6)}` : proj,
          uncachedTokens: r.uncached,
          cachedTokens: r.cacheRead,
          cacheWriteTokens: r.cacheWrite,
          inputTokens,
          outputTokens: r.output,
          hitRate: hitRate !== null ? Math.round(hitRate * 1000) / 1000 : null,
          duration: r.duration,
          ttft: r.ttft,
          tps: r.duration && r.duration > 0 && r.output > 0 ? Math.round((r.output / r.duration) * 10) / 10 : null,
          costUsd,
          savedUsd,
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
