// Compatible ledger & history reader for AGY PowerDashboard and migrated antigravity-pulse data.
// Preserves <sha256> bucket validation. Never persists or returns raw prompt text or credentials.
import { lstat, open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { SEG_COLOR_KEYS } from '../../../shared/constants.mjs';
import { platformPaths } from '../../../shared/paths.mjs';

const HASH_RE = /^[a-f0-9]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILE_BYTES = 16 * 1024 * 1024;

export const LOCAL_SCOPE_HASH = createHash('sha256').update('ag-pulse:local-unauthenticated').digest('hex');

async function readBoundedJson(file, maxBytes = MAX_FILE_BYTES) {
  let info;
  try {
    info = await lstat(file);
  } catch {
    return null;
  }
  if (info.isSymbolicLink() || !info.isFile() || info.size <= 0 || info.size > maxBytes) {
    return null;
  }
  const handle = await open(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(info.size);
    let offset = 0;
    while (offset < info.size) {
      const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return JSON.parse(buf.subarray(0, offset).toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

async function listHashBuckets(rootDir) {
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const buckets = [];
  for (const entry of entries) {
    if (!HASH_RE.test(entry.name)) continue;
    const full = join(rootDir, entry.name);
    try {
      const st = await lstat(full);
      if (!st.isSymbolicLink() && st.isDirectory()) {
        buckets.push({ bucket: entry.name, dir: full });
      }
    } catch {}
  }
  return buckets;
}

const safeNonNegInt = (v) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);
const safeNullableNum = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

export class LedgerReader {
  constructor({ dataDir = platformPaths().dataDir } = {}) {
    this.dataDir = dataDir;
  }

  get usageDir() {
    return join(this.dataDir, 'usage-v1');
  }

  get historyDir() {
    return join(this.dataDir, 'history-v1');
  }

  get insightsDir() {
    return join(this.dataDir, 'insights-cache-v1');
  }

  get quotaSnapshotsFile() {
    return join(this.dataDir, 'quota-snapshots-v1.json');
  }

  async readUsageRecords({ scope = 'local', accountHash = null } = {}) {
    const buckets = await listHashBuckets(this.usageDir);
    const records = [];
    let filesRead = 0;
    let filesSkipped = 0;
    let invalidRecords = 0;

    for (const { bucket, dir } of buckets) {
      if (scope === 'account' && accountHash && bucket !== accountHash) continue;
      let files;
      try {
        files = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of files) {
        if (!name.endsWith('.json') || name === 'backfill-v1.json') continue;
        const stem = name.slice(0, -5);
        if (!HASH_RE.test(stem)) {
          filesSkipped++;
          continue;
        }
        const parsed = await readBoundedJson(join(dir, name));
        // Enforce strict antigravity-pulse bucket validation: record.account === bucketDir
        if (!parsed || parsed.schema !== 1 || parsed.account !== bucket || !Array.isArray(parsed.records)) {
          filesSkipped++;
          continue;
        }
        filesRead++;
        for (const r of parsed.records) {
          if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !HASH_RE.test(r.id)) {
            invalidRecords++;
            continue;
          }
          records.push({
            id: r.id,
            conversationHash: stem,
            account: bucket,
            at: typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : null,
            model: typeof r.model === 'string' && r.model ? r.model.slice(0, 120) : 'unknown',
            project: typeof r.project === 'string' && r.project ? r.project.slice(0, 120) : null,
            uncached: safeNonNegInt(r.uncached),
            cacheRead: safeNonNegInt(r.cacheRead),
            cacheWrite: safeNonNegInt(r.cacheWrite),
            output: safeNonNegInt(r.output),
            responseOutput: safeNullableNum(r.responseOutput),
            thinkingOutput: safeNullableNum(r.thinkingOutput),
            duration: safeNullableNum(r.duration),
            ttft: safeNullableNum(r.ttft),
            stepIndex: safeNullableNum(r.stepIndex),
            role: typeof r.role === 'string' ? r.role : 'main',
            partial: r.partial === true,
          });
        }
      }
    }

    return {
      records,
      stats: {
        buckets: buckets.length,
        filesRead,
        filesSkipped,
        invalidRecords,
        totalRecords: records.length,
      },
    };
  }

  async readHistorySessions({ accountHash = null } = {}) {
    const buckets = await listHashBuckets(this.historyDir);
    const sessions = [];

    for (const { bucket, dir } of buckets) {
      if (accountHash && bucket !== accountHash) continue;
      let files;
      try {
        files = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of files) {
        if (!name.endsWith('.json')) continue;
        const id = name.slice(0, -5);
        if (!UUID_RE.test(id)) continue;
        const parsed = await readBoundedJson(join(dir, name), 4 * 1024 * 1024);
        if (!parsed || typeof parsed !== 'object') continue;
        if (parsed.account && parsed.account !== bucket) continue;
        const m = parsed.metrics && typeof parsed.metrics === 'object' ? parsed.metrics : parsed;
        const tokens = m.tokens || {};
        const counts = m.counts || {};
        const uncachedTokens = safeNonNegInt(tokens.uncachedTokens ?? counts.input);
        const cachedTokens = safeNonNegInt(tokens.cachedTokens ?? counts.cacheRead);
        const cacheWriteTokens = safeNonNegInt(tokens.cacheWriteTokens ?? counts.cacheWrite);
        const inputTokens = safeNonNegInt(tokens.inputTokens ?? (uncachedTokens + cachedTokens + cacheWriteTokens));
        const outputTokens = safeNonNegInt(tokens.outputTokens ?? counts.output);
        const totalTokens = safeNonNegInt(tokens.totalTokens ?? (inputTokens + outputTokens));
        const recentTps = Array.isArray(m.recentTps)
          ? m.recentTps.filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0).slice(-24)
          : [];
        sessions.push({
          id: id.toLowerCase(),
          account: bucket,
          title: typeof parsed.title === 'string' ? parsed.title.slice(0, 120) : `Session ${id.slice(0, 8)}`,
          model: typeof m.model === 'string' ? m.model.slice(0, 120) : null,
          status: typeof m.status === 'string' ? m.status : 'IDLE',
          running: false,
          requests: safeNonNegInt(m.requests),
          rounds: safeNonNegInt(m.rounds),
          steps: safeNonNegInt(m.steps),
          tps: safeNullableNum(m.latestTps ?? m.tps),
          sessionTps: safeNullableNum(m.tps),
          e2eTps: safeNullableNum(m.e2eTps),
          peakTps: safeNullableNum(m.peakTps),
          recentTps,
          ttftSeconds: safeNullableNum(m.ttftMedianSeconds ?? m.ttftSeconds),
          latestTtftSeconds: safeNullableNum(m.latestTtftSeconds ?? m.ttftSeconds),
          inputTokens,
          uncachedTokens,
          cachedTokens,
          cacheWriteTokens,
          outputTokens,
          totalTokens,
          hitRate: inputTokens > 0 ? cachedTokens / inputTokens : safeNullableNum(m.cache?.hitRate),
          context: m.context || null,
          contextComposition: m.contextComposition || null,
          contextTrend: Array.isArray(m.contextTrend) ? m.contextTrend.slice(-60) : null,
          compactions: safeNonNegInt(m.transcriptStats?.compactionMarkers),
          bloatCount: Array.isArray(m.transcriptStats?.bloatWarnings) ? m.transcriptStats.bloatWarnings.length : 0,
          toolSummary: m.toolSummary || null,
          stepBreakdown: m.stepBreakdown || null,
          lastActiveAt: typeof m.lastActiveAt === 'string' ? m.lastActiveAt : (typeof parsed.savedAt === 'string' ? parsed.savedAt : null),
        });
      }
    }

    sessions.sort((a, b) => Date.parse(b.lastActiveAt || 0) - Date.parse(a.lastActiveAt || 0));
    return sessions;
  }

  async readInsightsActivity() {
    const skills = new Map();
    const tools = new Map();
    const commands = new Map();

    let names;
    try {
      names = await readdir(this.insightsDir);
    } catch {
      return { skills: [], tools: [], commands: [] };
    }

    const bump = (map, name, count = 1) => {
      if (typeof name !== 'string' || !name.trim()) return;
      const key = name.trim().slice(0, 80);
      map.set(key, (map.get(key) || 0) + (Number.isFinite(count) && count > 0 ? count : 1));
    };

    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const parsed = await readBoundedJson(join(this.insightsDir, name), 2 * 1024 * 1024);
      if (!parsed || typeof parsed !== 'object') continue;
      const listSkills = parsed.skills || parsed.topActivity?.skills || [];
      const listTools = parsed.tools || parsed.topActivity?.tools || [];
      const listCommands = parsed.commands || parsed.topActivity?.commands || [];
      for (const item of Array.isArray(listSkills) ? listSkills : []) {
        if (typeof item === 'string') bump(skills, item, 1);
        else if (item?.name) bump(skills, item.name, item.count ?? item.calls ?? 1);
      }
      for (const item of Array.isArray(listTools) ? listTools : []) {
        if (typeof item === 'string') bump(tools, item, 1);
        else if (item?.name) bump(tools, item.name, item.count ?? item.calls ?? 1);
      }
      for (const item of Array.isArray(listCommands) ? listCommands : []) {
        if (typeof item === 'string') bump(commands, item, 1);
        else if (item?.name) bump(commands, item.name, item.count ?? item.calls ?? 1);
      }
    }

    const toSorted = (map) => [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 12)
      .map(([name, count]) => ({ name, count }));

    return {
      skills: toSorted(skills),
      tools: toSorted(tools),
      commands: toSorted(commands),
    };
  }

  async readQuotaSnapshots() {
    const parsed = await readBoundedJson(this.quotaSnapshotsFile, 512 * 1024);
    if (!parsed || parsed.schema !== 1 || !Array.isArray(parsed.accounts)) {
      return [];
    }
    return parsed.accounts.filter((a) => a && typeof a.key === 'string' && HASH_RE.test(a.key) && Array.isArray(a.groups));
  }
}

// Compute 8+ category context composition segments from live trajectory steps or persisted session audit.
// Never includes raw prompt text or tool output contents.
export function buildContextComposition(steps = [], maxTokens = 200000) {
  const buckets = new Map();
  for (const key of SEG_COLOR_KEYS) buckets.set(key, 0);

  let filesCount = 0;
  let commandsCount = 0;
  const turns = [];
  let turnIndex = 0;

  for (const [idx, step] of (Array.isArray(steps) ? steps : []).entries()) {
    if (!step || typeof step !== 'object') continue;
    const type = String(step.type || '').toUpperCase();
    const usage = step.metadata?.modelUsage || {};
    const inTok = safeNonNegInt(Number(usage.inputTokens));
    const outTok = safeNonNegInt(Number(usage.outputTokens));
    const thinkTok = safeNonNegInt(Number(usage.thinkingOutputTokens));
    const estTok = inTok + outTok;

    if (type.includes('USER_INPUT')) {
      turnIndex++;
      buckets.set('seg-chat', (buckets.get('seg-chat') || 0) + Math.max(estTok, 200));
      turns.push({
        turnIndex,
        stepIndex: idx,
        kind: 'user',
        inputTokens: inTok,
        outputTokens: outTok,
        model: step.metadata?.generatorModel || null,
        createdAt: step.metadata?.createdAt || null,
      });
    } else if (type.includes('SYSTEM')) {
      buckets.set('seg-system', (buckets.get('seg-system') || 0) + Math.max(estTok, 400));
    } else if (type.includes('RULE')) {
      buckets.set('seg-rules', (buckets.get('seg-rules') || 0) + Math.max(estTok, 200));
    } else if (type.includes('SKILL')) {
      buckets.set('seg-skills', (buckets.get('seg-skills') || 0) + Math.max(estTok, 200));
    } else if (type.includes('SUBAGENT') || type.includes('SWARM')) {
      buckets.set('seg-subagents', (buckets.get('seg-subagents') || 0) + Math.max(estTok, 250));
    } else if (type.includes('MCP')) {
      buckets.set('seg-mcp', (buckets.get('seg-mcp') || 0) + Math.max(estTok, 200));
    } else if (type.includes('COMMAND') || type.includes('TERMINAL')) {
      commandsCount++;
      buckets.set('seg-tool', (buckets.get('seg-tool') || 0) + Math.max(estTok, 300));
    } else if (type.includes('READ') || type.includes('WRITE') || type.includes('EDIT') || type.includes('VIEW') || type.includes('TOOL')) {
      if (type.includes('READ') || type.includes('WRITE') || type.includes('EDIT') || type.includes('VIEW')) {
        filesCount++;
      }
      buckets.set('seg-tool', (buckets.get('seg-tool') || 0) + Math.max(estTok, 250));
    } else if (type.includes('PLANNER_RESPONSE')) {
      if (thinkTok > 0) {
        buckets.set('seg-thinking', (buckets.get('seg-thinking') || 0) + thinkTok);
      }
      const replyTok = Math.max(0, outTok - thinkTok);
      buckets.set('seg-reply', (buckets.get('seg-reply') || 0) + Math.max(replyTok, 150));
      turns.push({
        turnIndex: Math.max(1, turnIndex),
        stepIndex: idx,
        kind: 'assistant',
        inputTokens: inTok,
        outputTokens: outTok,
        thinkingTokens: thinkTok,
        model: step.metadata?.generatorModel || null,
        createdAt: step.metadata?.createdAt || null,
      });
    } else {
      buckets.set('seg-other', (buckets.get('seg-other') || 0) + estTok);
    }
  }

  const segments = [];
  let usedTokens = 0;
  for (const [key, tokens] of buckets.entries()) {
    if (tokens <= 0) continue;
    usedTokens += tokens;
    segments.push({ key, tokens });
  }
  const denom = Math.max(1, maxTokens || usedTokens || 1);
  for (const seg of segments) {
    seg.percent = Math.round((seg.tokens / denom) * 1000) / 10;
  }

  return {
    contextWindow: {
      usedTokens,
      maxTokens: maxTokens || 200000,
      percent: Math.min(100, Math.round((usedTokens / denom) * 1000) / 10),
    },
    segments,
    turns: turns.slice(-64),
    auditCounts: {
      files: filesCount,
      commands: commandsCount,
      steps: Array.isArray(steps) ? steps.length : 0,
    },
  };
}
