// Lightweight, zero-dependency 24-hour GitHub plugin.json update checker & 1-click overwrite updater.
// Strict HTTPS allowlist (raw.githubusercontent.com / codeload.github.com / github.com),
// atomic state persistence, dismiss-on-focus red-dot badge tracking (seenVersion),
// and safe runtime-only overwrite into ~/.gemini/config/plugins/agy-powerdashboard
// (never touches user data, config.json, or app.asar).
import { cp, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { PLUGIN_ID, PLUGIN_VERSION } from '../../../shared/constants.mjs';

export const DEFAULT_UPDATE_REPO = 'Wkingxc/agy-PowerDashboard';
export const DEFAULT_UPDATE_BRANCH = 'main';
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // 1 day
const FETCH_TIMEOUT_MS = 12_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_ARCHIVE_BYTES = 30 * 1024 * 1024; // 30 MiB hard cap

export const RUNTIME_ENTRIES = Object.freeze(['plugin.json', 'assets', 'shared', 'sidecars', 'host']);
export const PRESERVED_RUNTIME_DIRS = new Set([
  'data',
  'usage-v1',
  'history-v1',
  'insights-cache-v1',
  'dubias',
  'sdk',
  '.data',
  'node_modules',
]);

export function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] || null,
  };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && pb.pre) return pa.pre.localeCompare(pb.pre);
  return 0;
}

function validateRepoSlug(repo = DEFAULT_UPDATE_REPO) {
  const clean = String(repo || DEFAULT_UPDATE_REPO).trim();
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(clean)) {
    throw new Error('Invalid GitHub repository slug');
  }
  return clean;
}

function validateBranchName(branch = DEFAULT_UPDATE_BRANCH) {
  const clean = String(branch || DEFAULT_UPDATE_BRANCH).trim();
  if (!/^[A-Za-z0-9._/-]+$/.test(clean) || clean.includes('..') || clean.startsWith('/') || clean.endsWith('/')) {
    throw new Error('Invalid GitHub branch name');
  }
  return clean;
}

export function buildManifestRawUrl(repo = DEFAULT_UPDATE_REPO, branch = DEFAULT_UPDATE_BRANCH) {
  const cleanRepo = validateRepoSlug(repo);
  const cleanBranch = validateBranchName(branch);
  const url = new URL(`https://raw.githubusercontent.com/${cleanRepo}/${cleanBranch}/plugin.json`);
  if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com') {
    throw new Error('Manifest URL must use HTTPS raw.githubusercontent.com');
  }
  return url.toString();
}

export function buildArchiveZipUrl(repo = DEFAULT_UPDATE_REPO, branch = DEFAULT_UPDATE_BRANCH) {
  const cleanRepo = validateRepoSlug(repo);
  const cleanBranch = validateBranchName(branch);
  const url = new URL(`https://codeload.github.com/${cleanRepo}/zip/refs/heads/${cleanBranch}`);
  if (url.protocol !== 'https:' || url.hostname !== 'codeload.github.com') {
    throw new Error('Archive URL must use HTTPS codeload.github.com');
  }
  return url.toString();
}

// Keep alias export for backwards compatibility with any caller importing buildReleaseApiUrl
export const buildReleaseApiUrl = buildManifestRawUrl;

// Zero-dependency pure-Node ZIP extractor supporting STORED (0) and DEFLATE (8).
// Validates all paths against zip-slip traversal and strips the single top-level GitHub root directory.
export function parseZipBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error('Invalid ZIP archive buffer');
  }
  if (buf.length > MAX_ARCHIVE_BYTES) {
    throw new Error('ZIP archive exceeds maximum allowed size');
  }

  // Locate End of Central Directory record (0x06054b50) searching backwards within last 65557 bytes
  const minPos = Math.max(0, buf.length - 65557);
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('ZIP archive missing central directory footer');

  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);
  if (cdOffset + cdSize > buf.length) {
    throw new Error('ZIP central directory out of bounds');
  }

  const rawEntries = [];
  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('Corrupt ZIP central directory entry');
    }
    const method = buf.readUInt16LE(ptr + 10);
    const compressedSize = buf.readUInt32LE(ptr + 20);
    const uncompressedSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // directory marker
    if (name.includes('\0') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
      throw new Error(`Unsafe ZIP entry path: ${name}`);
    }
    const segs = name.replace(/\\/g, '/').split('/').filter(Boolean);
    if (segs.some((s) => s === '..' || s === '.')) {
      throw new Error(`Path traversal detected in ZIP entry: ${name}`);
    }

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Corrupt local file header for ${name}`);
    }
    const lhNameLen = buf.readUInt16LE(localOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`Compressed payload out of bounds for ${name}`);
    }
    const slice = buf.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = Buffer.from(slice);
    } else if (method === 8) {
      data = inflateRawSync(slice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }
    if (uncompressedSize > 0 && data.length !== uncompressedSize) {
      throw new Error(`Size mismatch for ${name}`);
    }
    rawEntries.push({ path: segs.join('/'), data });
  }

  // Strip common top-level archive folder (GitHub zipball always wraps in <repo>-<branch>/)
  if (rawEntries.length > 0) {
    const firstRoot = rawEntries[0].path.split('/')[0];
    const allShareRoot = firstRoot && rawEntries.every((e) => e.path.startsWith(`${firstRoot}/`));
    if (allShareRoot) {
      return rawEntries.map((e) => ({
        path: e.path.slice(firstRoot.length + 1),
        data: e.data,
      }));
    }
  }
  return rawEntries;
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

async function syncDirectoryContents(srcDir, dstDir) {
  await mkdir(dstDir, { recursive: true });
  const srcItems = await readdir(srcDir, { withFileTypes: true });
  const srcNames = new Set(srcItems.map((d) => d.name));

  // Remove stale files/dirs that no longer exist in the new runtime tree (never touch preserved dirs)
  const existing = await readdir(dstDir, { withFileTypes: true }).catch(() => []);
  for (const item of existing) {
    if (PRESERVED_RUNTIME_DIRS.has(item.name)) continue;
    if (!srcNames.has(item.name)) {
      await rm(join(dstDir, item.name), { recursive: true, force: true }).catch(() => {});
    }
  }

  for (const item of srcItems) {
    if (item.name === '__pycache__' || item.name === '.git' || item.name === 'node_modules' || item.name.endsWith('.pyc')) {
      continue;
    }
    const sPath = join(srcDir, item.name);
    const dPath = join(dstDir, item.name);
    if (item.isDirectory()) {
      await syncDirectoryContents(sPath, dPath);
    } else if (item.isFile()) {
      await cp(sPath, dPath, { force: true });
    }
  }
}

export class UpdateService {
  constructor({
    stateDir,
    pluginInstallDir = null,
    currentVersion = PLUGIN_VERSION,
    repo = process.env.AGY_POWERDASHBOARD_UPDATE_REPO || DEFAULT_UPDATE_REPO,
    branch = process.env.AGY_POWERDASHBOARD_UPDATE_BRANCH || DEFAULT_UPDATE_BRANCH,
    preferencesStore = null,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    intervalMs = UPDATE_CHECK_INTERVAL_MS,
  } = {}) {
    this.stateDir = stateDir || null;
    this.stateFile = stateDir ? join(stateDir, 'update-state.json') : null;
    this.pluginInstallDir = pluginInstallDir || null;
    this.currentVersion = currentVersion;
    this.repo = repo;
    this.branch = branch;
    this.preferencesStore = preferencesStore;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.intervalMs = intervalMs;

    this._loaded = false;
    this._checking = false;
    this._applying = false;
    this._timer = null;
    this._startupTimer = null;
    this._state = {
      checkedAt: 0,
      latestVersion: null,
      installedVersion: null,
      appliedAt: 0,
      releaseUrl: `https://github.com/${this.repo}`,
      seenVersion: null,
      status: 'idle', // 'idle' | 'checking' | 'applying' | 'updated' | 'available' | 'up-to-date' | 'error'
      error: null,
    };
  }

  async _ensureLoaded() {
    if (this._loaded) return;
    this._loaded = true;
    if (!this.stateFile) return;
    const saved = await readJsonSafe(this.stateFile);
    if (saved && typeof saved === 'object') {
      if (Number.isFinite(saved.checkedAt)) this._state.checkedAt = saved.checkedAt;
      if (typeof saved.latestVersion === 'string') this._state.latestVersion = saved.latestVersion;
      if (typeof saved.installedVersion === 'string') this._state.installedVersion = saved.installedVersion;
      if (Number.isFinite(saved.appliedAt)) this._state.appliedAt = saved.appliedAt;
      if (typeof saved.releaseUrl === 'string' && /^https:\/\/github\.com\//.test(saved.releaseUrl)) {
        this._state.releaseUrl = saved.releaseUrl;
      }
      if (typeof saved.seenVersion === 'string') this._state.seenVersion = saved.seenVersion;
    }
    // If sidecar restarted and is now running >= installedVersion, clear pending restart state
    if (this._state.installedVersion && compareSemver(this._state.installedVersion, this.currentVersion) <= 0) {
      this._state.installedVersion = null;
      this._state.appliedAt = 0;
    }
  }

  async _saveState() {
    if (!this.stateFile) return;
    await atomicWriteJson(this.stateFile, {
      schema: 2,
      checkedAt: this._state.checkedAt,
      latestVersion: this._state.latestVersion,
      installedVersion: this._state.installedVersion,
      appliedAt: this._state.appliedAt,
      releaseUrl: this._state.releaseUrl,
      seenVersion: this._state.seenVersion,
    }).catch(() => {});
  }

  getSnapshot() {
    const latest = this._state.latestVersion;
    const installed = this._state.installedVersion;
    const needsRestart = Boolean(installed && compareSemver(installed, this.currentVersion) > 0);
    const effectiveBase = needsRestart ? installed : this.currentVersion;
    const hasUpdate = Boolean(latest && compareSemver(latest, effectiveBase) > 0);
    const showBadge = Boolean(hasUpdate && this._state.seenVersion !== latest);
    const status = this._applying
      ? 'applying'
      : this._checking
        ? 'checking'
        : needsRestart && !hasUpdate
          ? 'updated'
          : hasUpdate
            ? 'available'
            : this._state.error
              ? 'error'
              : this._state.checkedAt > 0
                ? 'up-to-date'
                : 'idle';
    return {
      currentVersion: this.currentVersion,
      latestVersion: latest,
      installedVersion: needsRestart ? installed : null,
      needsRestart,
      canSelfUpdate: Boolean(this.pluginInstallDir),
      hasUpdate,
      showBadge,
      seenVersion: this._state.seenVersion,
      checkedAt: this._state.checkedAt || null,
      appliedAt: this._state.appliedAt || null,
      releaseUrl: this._state.releaseUrl || `https://github.com/${this.repo}`,
      checking: this._checking,
      applying: this._applying,
      status,
      error: this._state.error,
      intervalMs: this.intervalMs,
    };
  }

  async getStatus() {
    await this._ensureLoaded();
    return this.getSnapshot();
  }

  async acknowledge(version = null) {
    await this._ensureLoaded();
    const targetVer = (typeof version === 'string' && version.trim())
      ? version.trim().replace(/^v/i, '')
      : this._state.latestVersion;
    if (targetVer && this._state.seenVersion !== targetVer) {
      this._state.seenVersion = targetVer;
      await this._saveState();
    }
    return this.getSnapshot();
  }

  async check({ force = false } = {}) {
    await this._ensureLoaded();
    if (this._checking || this._applying) return this.getSnapshot();
    const elapsed = this.now() - (this._state.checkedAt || 0);
    if (!force && this._state.checkedAt > 0 && elapsed < this.intervalMs) {
      return this.getSnapshot();
    }
    if (typeof this.fetchImpl !== 'function') {
      return this.getSnapshot();
    }

    this._checking = true;
    this._state.error = null;
    try {
      const baseUrl = buildManifestRawUrl(this.repo, this.branch);
      const urlWithBust = `${baseUrl}?t=${Math.floor(this.now() / 1000)}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      timeout.unref?.();
      let res;
      try {
        res = await this.fetchImpl(urlWithBust, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'Cache-Control': 'no-cache',
            'User-Agent': `agy-powerdashboard/${this.currentVersion}`,
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data?.name && data.name !== PLUGIN_ID) {
        throw new Error(`Unexpected plugin manifest name: ${data.name}`);
      }
      const cleanVersion = String(data?.version || '').trim().replace(/^v/i, '');
      if (!parseSemver(cleanVersion)) {
        throw new Error('Remote plugin.json missing valid semver version');
      }

      this._state.checkedAt = this.now();
      this._state.latestVersion = cleanVersion;
      this._state.releaseUrl = `https://github.com/${this.repo}`;
      this._state.error = null;
      await this._saveState();
      this._checking = false;
      return this.getSnapshot();
    } catch (err) {
      this._state.error = err?.name === 'AbortError' ? 'Update check timed out' : String(err?.message || err || 'Check failed');
      this._checking = false;
      return this.getSnapshot();
    } finally {
      this._checking = false;
    }
  }

  async applyUpdate() {
    await this._ensureLoaded();
    if (this._applying) return this.getSnapshot();
    if (!this.pluginInstallDir) {
      this._state.error = 'Plugin install directory is not configured';
      return this.getSnapshot();
    }
    if (typeof this.fetchImpl !== 'function') {
      this._state.error = 'Network fetch is unavailable';
      return this.getSnapshot();
    }

    this._applying = true;
    this._state.error = null;
    const stageBase = this.stateDir || dirname(this.pluginInstallDir);
    const stageDir = join(stageBase, `.update-stage-${process.pid}-${randomUUID()}`);

    try {
      const zipUrl = buildArchiveZipUrl(this.repo, this.branch);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
      timeout.unref?.();
      let res;
      try {
        res = await this.fetchImpl(zipUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/zip, application/octet-stream',
            'User-Agent': `agy-powerdashboard/${this.currentVersion}`,
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!res.ok) {
        throw new Error(`Archive download failed (HTTP ${res.status})`);
      }

      const arrBuf = await res.arrayBuffer();
      const zipBuf = Buffer.from(arrBuf);
      if (!zipBuf.length || zipBuf.length > MAX_ARCHIVE_BYTES) {
        throw new Error('Downloaded archive is empty or too large');
      }

      const entries = parseZipBuffer(zipBuf);
      const manifestEntry = entries.find((e) => e.path === 'plugin.json');
      if (!manifestEntry) {
        throw new Error('Downloaded archive is missing plugin.json');
      }
      const manifest = JSON.parse(manifestEntry.data.toString('utf8').replace(/^\uFEFF/, ''));
      if (manifest?.name !== PLUGIN_ID) {
        throw new Error(`Invalid archive plugin name: ${manifest?.name || 'unknown'}`);
      }
      const newVersion = String(manifest?.version || '').trim().replace(/^v/i, '');
      if (!parseSemver(newVersion)) {
        throw new Error('Downloaded archive plugin.json has invalid version');
      }

      // Extract only allowed RUNTIME_ENTRIES to staging dir
      const allowedRoots = new Set(RUNTIME_ENTRIES);
      const stageResolved = resolve(stageDir);
      await mkdir(stageResolved, { recursive: true });
      let extractedFiles = 0;

      for (const entry of entries) {
        const topSeg = entry.path.split('/')[0];
        if (!allowedRoots.has(topSeg)) continue;
        const targetPath = resolve(stageResolved, normalize(entry.path));
        if (targetPath !== stageResolved && !targetPath.startsWith(`${stageResolved}${join('/', '.').slice(0, 1)}`) && !targetPath.startsWith(`${stageResolved}\\`) && !targetPath.startsWith(`${stageResolved}/`)) {
          throw new Error(`Unsafe extraction target: ${entry.path}`);
        }
        await mkdir(dirname(targetPath), { recursive: true });
        await writeFile(targetPath, entry.data);
        extractedFiles++;
      }

      if (extractedFiles < 2) {
        throw new Error('Downloaded archive did not contain runtime plugin files');
      }

      // Overwrite ONLY runtime entries into pluginInstallDir (preserving user data dirs)
      await mkdir(this.pluginInstallDir, { recursive: true });
      for (const entryName of RUNTIME_ENTRIES) {
        const srcPath = join(stageResolved, entryName);
        const info = await stat(srcPath).catch(() => null);
        if (!info) continue;
        const dstPath = join(this.pluginInstallDir, entryName);
        if (info.isDirectory()) {
          await syncDirectoryContents(srcPath, dstPath);
        } else if (info.isFile()) {
          await cp(srcPath, dstPath, { force: true });
        }
      }

      this._state.latestVersion = newVersion;
      this._state.installedVersion = newVersion;
      this._state.seenVersion = newVersion;
      this._state.checkedAt = this.now();
      this._state.appliedAt = this.now();
      this._state.error = null;
      await this._saveState();
      this._applying = false;
      return this.getSnapshot();
    } catch (err) {
      this._state.error = err?.name === 'AbortError'
        ? 'Update download timed out'
        : String(err?.message || err || 'Update failed');
      this._applying = false;
      return this.getSnapshot();
    } finally {
      this._applying = false;
      await rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  startScheduler() {
    this.stopScheduler();
    const runIfEnabled = async () => {
      try {
        const prefs = this.preferencesStore ? await this.preferencesStore.get() : null;
        if (prefs && prefs.autoCheckUpdates === false) return;
        await this.check({ force: false });
      } catch {
        // Non-fatal background check
      }
    };
    this._startupTimer = setTimeout(() => {
      this._startupTimer = null;
      void runIfEnabled();
    }, 8_000);
    this._startupTimer.unref?.();

    const pollPeriod = Math.min(this.intervalMs, 60 * 60 * 1000);
    this._timer = setInterval(() => {
      void runIfEnabled();
    }, pollPeriod);
    this._timer.unref?.();
  }

  startBackgroundSchedule() {
    return this.startScheduler();
  }

  dispose() {
    return this.stopScheduler();
  }

  stopScheduler() {
    if (this._startupTimer) {
      clearTimeout(this._startupTimer);
      this._startupTimer = null;
    }
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}
