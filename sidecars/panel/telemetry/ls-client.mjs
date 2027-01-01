// Antigravity Desktop language_server discovery and loopback Connect-RPC client.
// Zero third-party dependencies. Credentials remain in memory and are never logged or persisted.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { open, readdir, readFile, readlink, stat } from 'node:fs/promises';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { LOOPBACK_HOST } from '../../../shared/constants.mjs';
import { platformPaths } from '../../../shared/paths.mjs';

const execFileAsync = promisify(execFile);

const LS_SERVICE = '/exa.language_server_pb.LanguageServerService/';
const CONV_SERVICE = '/product.v1.ConversationService/';
const LS_BINARY_RE = /(?:^|[\/\\])language_server(?:\.native)?(?:_(?:linux|macos|darwin)(?:_(?:x64|arm64))?)?(?:\.exe)?(?:\s|$)/;

const validPid = (v) => Number.isSafeInteger(v) && v > 0 && v <= 0xffffffff;
const validPort = (v) => Number.isInteger(v) && v > 0 && v <= 65535;
const cleanAddr = (v) => (typeof v === 'string' ? v.toLowerCase().replace(/^\[|\]$/g, '') : '');
const isLocalAddr = (v) => ['127.0.0.1', '0.0.0.0', '::1', '::', '0:0:0:0:0:0:0:1', '0:0:0:0:0:0:0:0', 'localhost'].includes(cleanAddr(v));
const isUnspecAddr = (v) => ['0.0.0.0', '::', '0:0:0:0:0:0:0:0', '*'].includes(cleanAddr(v));

export function isProcessAlive(pid) {
  if (!validPid(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function httpLogPorts(logText) {
  const ports = new Set();
  for (const match of String(logText || '').matchAll(/listening on random port at (\d+) for HTTP(?:\s|$)/g)) {
    const port = Number(match[1]);
    if (!validPort(port)) continue;
    ports.delete(port);
    ports.add(port);
  }
  return [...ports].reverse();
}

export async function readLogTail(file, { chunkBytes = 256 * 1024, maxScanBytes = 32 * 1024 * 1024 } = {}) {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    if (size <= 0) return '';
    if (size <= chunkBytes) {
      const buf = Buffer.allocUnsafe(size);
      let offset = 0;
      while (offset < size) {
        const { bytesRead } = await handle.read(buf, offset, size - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      return buf.subarray(0, offset).toString('utf8');
    }
    const buf = Buffer.allocUnsafe(chunkBytes);
    const found = [];
    let end = size;
    let scanned = 0;
    while (end > 0 && scanned < maxScanBytes && found.length < 8) {
      const start = Math.max(0, end - chunkBytes);
      const len = end - start;
      let readTotal = 0;
      while (readTotal < len) {
        const { bytesRead } = await handle.read(buf, readTotal, len - readTotal, start + readTotal);
        if (!bytesRead) break;
        readTotal += bytesRead;
      }
      if (!readTotal) break;
      const ports = httpLogPorts(buf.subarray(0, readTotal).toString('utf8'));
      for (const p of ports) {
        if (!found.includes(p)) found.push(p);
      }
      if (found.length > 0 || start === 0) break;
      scanned += readTotal;
      end = start + Math.min(128, readTotal - 1);
    }
    return [...found].reverse().map((p) => `listening on random port at ${p} for HTTP\n`).join('');
  } finally {
    await handle.close();
  }
}

export function probeLoopbackPort(port, { timeoutMs = 400, connect = createConnection } = {}) {
  if (!validPort(port) || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    let socket;
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket?.destroy(); } catch {}
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), Math.min(500, timeoutMs));
    try {
      socket = connect({ host: LOOPBACK_HOST, port, family: 4 });
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.once('close', () => finish(false));
      socket.unref?.();
    } catch {
      finish(false);
    }
  });
}

export async function resolveDaemonCredential({ commandLine = '', pid, ports = [], home = homedir(), daemonDir = null } = {}) {
  const inlineCsrf = String(commandLine || '').match(/--csrf_token(?:=|\s+)"?([^\s"]+)/)?.[1];
  if (inlineCsrf) return { csrf: inlineCsrf, daemonHttpPort: null };
  if (!validPid(pid)) return null;
  const rawAppDir = String(commandLine || '').match(/--app_data_dir(?:=|\s+)"?([^\s"]+)/)?.[1] || 'antigravity';
  const appDir = /^[a-zA-Z0-9._-]+$/.test(rawAppDir) ? rawAppDir : 'antigravity';
  const dir = daemonDir || join(home, '.gemini', appDir, 'daemon');
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  const portSet = new Set([ports].flat().map(Number).filter(validPort));
  let fallback = null;
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const data = JSON.parse(await readFile(join(dir, name), 'utf8'));
      if (Number(data?.pid) !== pid || typeof data?.csrfToken !== 'string' || !data.csrfToken) continue;
      const httpPort = Number(data.httpPort);
      const httpsPort = Number(data.httpsPort);
      const validHttp = validPort(httpPort) ? httpPort : null;
      const entry = { csrf: data.csrfToken, daemonHttpPort: validHttp };
      if ((validHttp && portSet.has(validHttp)) || (validPort(httpsPort) && portSet.has(httpsPort))) {
        return entry;
      }
      if (!fallback) fallback = entry;
    } catch {
      // Ignore unreadable daemon metadata files.
    }
  }
  return fallback;
}

export function parseNetstat(text) {
  const ports = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+(\S+)\s+(\S+)\s+(?:LISTENING|LISTEN|侦听|监听)\s+(\d+)\s*$/i);
    if (!m) continue;
    const localMatch = m[1].match(/^(\[[^\]]+\]|[^:\s]+):(\d+)$/);
    const remoteMatch = m[2].match(/^(\[[^\]]+\]|[^:\s]+):(\d+|\*)$/);
    const pid = Number(m[3]);
    if (!localMatch || !remoteMatch || !validPid(pid)) continue;
    const port = Number(localMatch[2]);
    if (!isLocalAddr(localMatch[1]) || !validPort(port) || !isUnspecAddr(remoteMatch[1])) continue;
    if (remoteMatch[2] !== '0' && remoteMatch[2] !== '*') continue;
    if (!ports.has(pid)) ports.set(pid, new Set());
    ports.get(pid).add(port);
  }
  return new Map([...ports].map(([pid, set]) => [pid, [...set]]));
}

export function parsePs(text, uid) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/);
    if (!m) continue;
    if (uid !== undefined && Number(m[2]) !== uid) continue;
    if (!LS_BINARY_RE.test(m[3]) || !/--standalone\b/.test(m[3])) continue;
    out.push({ ProcessId: Number(m[1]), CommandLine: m[3] });
  }
  return out;
}

export function parseLsof(text) {
  const ports = new Map();
  let pid = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^p\d+$/.test(line)) {
      pid = Number(line.slice(1));
      if (!ports.has(pid)) ports.set(pid, []);
    } else if (pid && line[0] === 'n') {
      const p = Number(line.match(/:(\d+)(?:\s|$)/)?.[1]);
      if (validPort(p) && !ports.get(pid).includes(p)) ports.get(pid).push(p);
    }
  }
  return ports;
}

export function parseProcNet(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields[3] !== '0A' || !/^\d+$/.test(fields[9] || '')) continue;
    const hex = fields[1]?.split(':')[1];
    const port = /^[0-9A-F]{4}$/i.test(hex || '') ? parseInt(hex, 16) : 0;
    if (validPort(port)) rows.push({ inode: fields[9], port });
  }
  return rows;
}

async function discoverLinuxPorts(pid, proc = '/proc') {
  const inodes = new Set();
  try {
    for (const fd of await readdir(join(proc, String(pid), 'fd'))) {
      try {
        const link = await readlink(join(proc, String(pid), 'fd', fd));
        const m = link.match(/^socket:\[(\d+)\]$/);
        if (m) inodes.add(m[1]);
      } catch {}
    }
  } catch {
    return [];
  }
  const rows = [];
  for (const name of ['tcp', 'tcp6']) {
    try {
      rows.push(...parseProcNet(await readFile(join(proc, String(pid), 'net', name), 'utf8')));
    } catch {}
  }
  return [...new Set(rows.filter((r) => inodes.has(r.inode)).map((r) => r.port))];
}

export async function discoverProcesses({ platform = process.platform, run = execFileAsync, uid = process.getuid?.(), proc = '/proc' } = {}) {
  if (platform === 'win32') {
    const script = "Get-CimInstance Win32_Process -Filter \"Name='language_server.exe'\" | Where-Object { $_.CommandLine -match '(?:^|\\s)--standalone(?:\\s|=|$)' } | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 1048576,
    });
    const raw = stdout.replace(/^\uFEFF/, '').trim();
    const parsed = raw ? JSON.parse(raw) : [];
    const rows = (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (r) => validPid(r?.ProcessId) && /(?:^|\s)--standalone(?:\s|=|$)/.test(r.CommandLine || ''),
    );
    if (!rows.length) return [];
    const netOut = await run('netstat.exe', ['-ano', '-p', 'tcp'], {
      windowsHide: true,
      timeout: 4000,
      maxBuffer: 4194304,
    }).catch(() => ({ stdout: '' }));
    const portMap = parseNetstat(netOut.stdout);
    return rows.map((r) => ({ ...r, Ports: portMap.get(r.ProcessId) || [] }));
  }

  const { stdout } = await run('ps', ['-eo', 'pid=,uid=,args='], { timeout: 5000, maxBuffer: 2097152 });
  const rows = parsePs(stdout, uid);
  if (!rows.length) return [];
  if (platform === 'darwin') {
    const pids = rows.map((r) => r.ProcessId).join(',');
    const lsofOut = await run('lsof', ['-a', '-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn', '-p', pids], {
      timeout: 5000,
      maxBuffer: 2097152,
    }).catch(() => ({ stdout: '' }));
    const portMap = parseLsof(lsofOut.stdout);
    return rows.map((r) => ({ ...r, Ports: portMap.get(r.ProcessId) || [] }));
  }
  return Promise.all(rows.map(async (r) => ({ ...r, Ports: await discoverLinuxPorts(r.ProcessId, proc) })));
}

export function maskEmail(email) {
  if (typeof email !== 'string') return null;
  const cleaned = email.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 256);
  if (!cleaned) return null;
  const at = cleaned.indexOf('@');
  if (at > 0 && at < cleaned.length - 1) {
    return `${[...cleaned.slice(0, at)][0] || '*'}***@${cleaned.slice(at + 1).slice(0, 64)}`;
  }
  return `${[...cleaned][0] || '*'}***`;
}

export function parseQuotaSummary(response, now = Date.now()) {
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const str = (v) => (typeof v === 'string' ? v : '');
  const root = isObj(response?.response) ? response.response : isObj(response) ? response : {};
  const bucketFamily = (b) => str(b?.bucketId).replace(/-(5h|weekly)$/, '');
  const cadence = (b) => {
    if (Object.hasOwn(b, 'window')) return ['5h', 'weekly'].includes(b.window) ? b.window : null;
    return str(b.bucketId).match(/-(5h|weekly)$/)?.[1] || null;
  };
  const remField = (b, field) => (Object.hasOwn(b, field) ? b[field] : isObj(b.remaining) ? b.remaining[field] : undefined);
  const parseFraction = (v) => {
    if (typeof v !== 'number' && !(typeof v === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v))) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
  };
  const parseIntSafe = (v) => {
    const n = Number(v);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  };

  let groups = Array.isArray(root.groups) ? root.groups.filter(isObj) : [];
  if (!groups.length && Array.isArray(root.buckets)) {
    const families = new Map();
    for (const [idx, bucket] of root.buckets.entries()) {
      if (!isObj(bucket)) continue;
      const key = bucketFamily(bucket) || `group-${idx}`;
      if (!families.has(key)) families.set(key, { displayName: str(bucket.displayName) || key, buckets: [] });
      families.get(key).buckets.push(bucket);
    }
    groups = [...families.values()];
  }

  return groups.map((group, idx) => ({
    id: (Array.isArray(group.buckets) ? group.buckets.filter(isObj).map(bucketFamily).find(Boolean) : null) || `group-${idx}`,
    name: str(group.displayName) || `Group ${idx + 1}`,
    description: str(group.description),
    windows: Object.fromEntries(
      ['5h', 'weekly'].map((win) => {
        const bucket = (Array.isArray(group.buckets) ? group.buckets : []).find((b) => isObj(b) && cadence(b) === win);
        if (!bucket) return [win, { available: false }];
        const remaining = parseFraction(remField(bucket, 'remainingFraction'));
        const resetMs = typeof bucket.resetTime === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(bucket.resetTime)
          ? Date.parse(bucket.resetTime)
          : NaN;
        return [
          win,
          {
            available: true,
            id: str(bucket.bucketId),
            remaining,
            amount: parseIntSafe(remField(bucket, 'remainingAmount')),
            resetAt: Number.isFinite(resetMs) ? new Date(resetMs).toISOString() : null,
            expired: Number.isFinite(resetMs) && resetMs <= now,
            disabled: bucket.disabled === true,
          },
        ];
      }),
    ),
  }));
}

export function extractAccountCredits(userStatus) {
  if (!userStatus || typeof userStatus !== 'object') return null;
  const planInfo = userStatus.planStatus?.planInfo || {};
  const availablePromptCredits = Number(userStatus.planStatus?.availablePromptCredits);
  const availableFlowCredits = Number(userStatus.planStatus?.availableFlowCredits);
  const tierName = typeof userStatus.userTier?.name === 'string' ? userStatus.userTier.name : null;
  const planName = typeof planInfo.planName === 'string' ? planInfo.planName : null;
  return {
    planName,
    tierName,
    availablePromptCredits: Number.isFinite(availablePromptCredits) && availablePromptCredits >= 0 ? Math.round(availablePromptCredits) : null,
    availableFlowCredits: Number.isFinite(availableFlowCredits) && availableFlowCredits >= 0 ? Math.round(availableFlowCredits) : null,
  };
}

export class AntigravityLsClient {
  constructor({
    paths = platformPaths,
    readLog = readLogTail,
    logStat = stat,
    processes = discoverProcesses,
    probe = probeLoopbackPort,
    pidAlive = isProcessAlive,
    resolveDaemon = resolveDaemonCredential,
    now = Date.now,
    requestImpl = request,
  } = {}) {
    this.paths = typeof paths === 'function' ? paths : () => paths;
    this.readLog = readLog;
    this.logStat = logStat;
    this.processes = processes;
    this.probe = probe;
    this.pidAlive = pidAlive;
    this.resolveDaemon = resolveDaemon;
    this.now = now;
    this.requestImpl = requestImpl;

    this.server = null;
    this.discoveredAt = 0;
    this.discovering = null;
    this.retryAt = 0;
    this.discoveryFailures = 0;
    this.discoveryError = null;
    this.modelAliases = new Map();
  }

  async verifyCachedServer(server) {
    if (!server || !this.pidAlive(server.pid)) return false;
    return this.probe(server.port, { timeoutMs: 400 }).catch(() => false);
  }

  async discover(force = false) {
    if (!force && this.server && this.now() - this.discoveredAt < 15000) return this.server;
    if (this.discovering) return this.discovering;
    if (!force && this.discoveryError && this.now() < this.retryAt) throw this.discoveryError;
    const cached = !force ? this.server : null;
    this.discovering = (async () => {
      if (cached && (await this.verifyCachedServer(cached)) && this.server === cached) {
        this.discoveredAt = this.now();
        return cached;
      }
      const server = await this.discoverNow();
      this.discoveredAt = this.now();
      this.discoveryFailures = 0;
      this.discoveryError = null;
      this.retryAt = 0;
      return server;
    })()
      .catch((err) => {
        this.discoveryError = err;
        this.discoveryFailures++;
        this.retryAt = this.now() + Math.min(30000, 3000 * 2 ** Math.min(4, this.discoveryFailures - 1));
        throw err;
      })
      .finally(() => {
        this.discovering = null;
      });
    return this.discovering;
  }

  async discoverNow() {
    this.server = null;
    const p = this.paths();
    const files = [...new Set(p.logCandidates || [p.log])];
    const logs = [];
    for (const file of files) {
      try {
        let mtimeMs = -Infinity;
        try {
          const info = await this.logStat(file);
          if (Number.isFinite(info?.mtimeMs)) mtimeMs = info.mtimeMs;
        } catch {}
        logs.push({ ports: httpLogPorts(await this.readLog(file)), mtimeMs });
      } catch (err) {
        logs.push({ error: err, mtimeMs: -Infinity });
      }
    }
    logs.sort((a, b) => b.mtimeMs - a.mtimeMs);

    const procs = await this.processes();
    const standalone = (Array.isArray(procs) ? procs : []).filter((proc) => /--standalone\b/.test(proc.CommandLine || ''));
    if (!standalone.length) throw new Error('Antigravity language server not running');
    if (standalone.length > 1) throw new Error('Multiple Antigravity instances detected');

    const target = standalone[0];
    const livePorts = new Set([target.Ports].flat().map(Number).filter(validPort));
    const daemon = await this.resolveDaemon({
      commandLine: target.CommandLine,
      pid: target.ProcessId,
      ports: [...livePorts],
    }).catch(() => null);

    let port = null;
    for (const entry of logs) {
      if (entry.error || !Array.isArray(entry.ports)) continue;
      const match = entry.ports.find((candidate) => livePorts.has(candidate));
      if (match) {
        port = match;
        break;
      }
    }
    if (!port && daemon?.daemonHttpPort && livePorts.has(daemon.daemonHttpPort)) {
      port = daemon.daemonHttpPort;
    }
    if (!port) throw new Error('Waiting for Antigravity local HTTP port');

    const csrf = target.CommandLine.match(/--csrf_token(?:=|\s+)"?([^\s"]+)/)?.[1] || daemon?.csrf || null;
    if (!csrf) throw new Error('Missing local language server CSRF token');

    this.server = { port, csrf, pid: target.ProcessId };
    return this.server;
  }

  async _rpc(servicePrefix, method, body = {}, { timeoutMs = 15000, maxBytes = 16 * 1024 * 1024, retry = true } = {}) {
    if (typeof method !== 'string' || !/^[A-Za-z][A-Za-z0-9]{1,64}$/.test(method)) {
      throw new Error('Invalid RPC method name');
    }
    const server = await this.discover();
    const payload = JSON.stringify(body ?? {});
    try {
      return await new Promise((resolve, reject) => {
        let settled = false;
        const done = (err, val) => {
          if (settled) return;
          settled = true;
          clearTimeout(deadline);
          if (err) reject(err);
          else resolve(val);
        };
        const req = this.requestImpl(
          {
            hostname: LOOPBACK_HOST,
            port: server.port,
            method: 'POST',
            path: `${servicePrefix}${method}`,
            agent: false,
            headers: {
              'Content-Type': 'application/json',
              'Connect-Protocol-Version': '1',
              'x-codeium-csrf-token': server.csrf,
              'x-antigravity-csrf-token': server.csrf,
              'Content-Length': Buffer.byteLength(payload),
            },
          },
          (res) => {
            let text = '';
            let bytes = 0;
            res.setEncoding('utf8');
            res.on('error', (err) => done(err));
            res.on('data', (chunk) => {
              bytes += Buffer.byteLength(chunk);
              if (bytes > maxBytes) {
                req.destroy(new Error('RPC response exceeded size limit'));
                return;
              }
              text += chunk;
            });
            res.on('end', () => {
              if (res.statusCode !== 200) {
                done(Object.assign(new Error(`RPC ${method} returned HTTP ${res.statusCode}`), { status: res.statusCode }));
                return;
              }
              try {
                const parsed = text ? JSON.parse(text) : {};
                if (this.server === server) this.discoveredAt = this.now();
                done(null, parsed);
              } catch {
                done(new Error(`RPC ${method} returned invalid JSON`));
              }
            });
          },
        );
        req.on('error', (err) => done(err));
        const deadline = setTimeout(() => {
          try { req.destroy(); } catch {}
          done(new Error(`RPC ${method} timed out`));
        }, timeoutMs);
        deadline.unref?.();
        req.end(payload);
      });
    } catch (err) {
      const lost = [401, 403].includes(err?.status) || ['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ENOTCONN'].includes(err?.code);
      if (lost && this.server === server) {
        this.server = null;
        this.discoveryError = err;
      }
      if (lost && retry) {
        await this.discover(true);
        return this._rpc(servicePrefix, method, body, { timeoutMs, maxBytes, retry: false });
      }
      throw err;
    }
  }

  call(method, body = {}, options = {}) {
    return this._rpc(LS_SERVICE, method, body, options);
  }

  callConversation(method, body = {}, options = {}) {
    return this._rpc(CONV_SERVICE, method, body, { maxBytes: 4 * 1024 * 1024, ...options });
  }

  async getUserStatus() {
    const res = await this.call('GetUserStatus', {});
    const userStatus = res?.userStatus || {};
    const email = typeof userStatus.email === 'string' ? userStatus.email : null;
    const identity = email ? createHash('sha256').update(email).digest('hex') : null;
    const modelConfigs = userStatus.cascadeModelConfigData?.clientModelConfigs;
    if (Array.isArray(modelConfigs)) {
      const aliases = new Map();
      for (const cfg of modelConfigs) {
        const m = cfg?.modelOrAlias?.model;
        const lbl = cfg?.label;
        if (typeof m === 'string' && typeof lbl === 'string' && m && lbl) {
          aliases.set(m.toLowerCase(), lbl);
        }
      }
      if (aliases.size) this.modelAliases = aliases;
    }
    return {
      identity,
      accountLabel: maskEmail(email),
      credits: extractAccountCredits(userStatus),
      modelAliases: this.modelAliases,
      rawModels: Array.isArray(modelConfigs)
        ? modelConfigs.map((c) => ({ id: c?.modelOrAlias?.model || null, label: c?.label || null })).filter((c) => c.id)
        : [],
    };
  }

  async getQuotaSummary(forceRefresh = false) {
    const res = await this.call('RetrieveUserQuotaSummary', forceRefresh ? { forceRefresh: true } : {});
    return parseQuotaSummary(res, this.now());
  }

  async getAllCascadeTrajectories() {
    return this.call('GetAllCascadeTrajectories', {});
  }

  async getCascadeTrajectorySteps(cascadeId, { startIndex = 0, endIndex = 500, stepOffset = undefined } = {}) {
    if (stepOffset !== undefined) {
      return this.call('GetCascadeTrajectorySteps', { cascadeId, stepOffset, trajectoryVerbosity: 3 });
    }
    return this.call('GetCascadeTrajectorySteps', { cascadeId, startIndex, endIndex });
  }

  async getCascadeTrajectoryGeneratorMetadata(cascadeId, { generatorMetadataOffset = 0 } = {}) {
    return this.call('GetCascadeTrajectoryGeneratorMetadata', {
      cascadeId,
      generatorMetadataOffset,
      includeMessages: false,
    });
  }

  async getAllCascadeTrajectorySteps(cascadeId, { maxPages = 128 } = {}) {
    const all = [];
    let offset = 0;
    const seenOffsets = new Set();
    const seenFingerprints = new Set();
    for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
      if (seenOffsets.has(offset)) break;
      seenOffsets.add(offset);
      const page = await this.getCascadeTrajectorySteps(cascadeId, { stepOffset: offset });
      const items = Array.isArray(page?.steps) ? page.steps : [];
      if (!items.length) break;
      const ids = items.map((it) => it?.id ?? it?.stepId ?? it?.metadata?.id).filter(Boolean);
      if (ids.length === items.length) {
        const fp = JSON.stringify(ids);
        if (seenFingerprints.has(fp)) break;
        seenFingerprints.add(fp);
      }
      all.push(...items);
      offset += items.length;
    }
    return all;
  }

  async getAllCascadeTrajectoryGeneratorMetadata(cascadeId, { maxPages = 128 } = {}) {
    const all = [];
    let offset = 0;
    const seenOffsets = new Set();
    const seenFingerprints = new Set();
    for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
      if (seenOffsets.has(offset)) break;
      seenOffsets.add(offset);
      const page = await this.getCascadeTrajectoryGeneratorMetadata(cascadeId, { generatorMetadataOffset: offset });
      const items = Array.isArray(page?.generatorMetadata)
        ? page.generatorMetadata
        : (Array.isArray(page?.generatorMetadatas) ? page.generatorMetadatas : []);
      if (!items.length) break;
      const ids = items
        .map((it) => it?.id ?? it?.generatorId ?? it?.responseId ?? it?.chatModel?.responseId ?? it?.chatModel?.usage?.responseId)
        .filter(Boolean);
      if (ids.length === items.length) {
        const fp = JSON.stringify(ids);
        if (seenFingerprints.has(fp)) break;
        seenFingerprints.add(fp);
      }
      all.push(...items);
      offset += items.length;
    }
    return all;
  }

  async getCascadeTrajectory(cascadeId) {
    return this.call('GetCascadeTrajectory', { cascadeId });
  }
}
