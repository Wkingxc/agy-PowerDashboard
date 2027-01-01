// Lightweight, zero-dependency 24-hour GitHub release update checker.
// Strict HTTPS allowlist (api.github.com only), atomic state persistence,
// and dismiss-on-focus red-dot badge tracking (seenVersion).
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PLUGIN_VERSION } from '../../../shared/constants.mjs';

export const DEFAULT_UPDATE_REPO = 'Wkingxc/agy-PowerDashboard';
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // 1 day
const FETCH_TIMEOUT_MS = 12_000;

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

export function buildReleaseApiUrl(repo = DEFAULT_UPDATE_REPO) {
  const clean = String(repo || DEFAULT_UPDATE_REPO).trim();
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(clean)) {
    throw new Error('Invalid GitHub repository slug');
  }
  const url = new URL(`https://api.github.com/repos/${clean}/releases/latest`);
  if (url.protocol !== 'https:' || url.hostname !== 'api.github.com') {
    throw new Error('Update URL must use HTTPS api.github.com');
  }
  return url.toString();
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

export class UpdateService {
  constructor({
    stateDir,
    currentVersion = PLUGIN_VERSION,
    repo = process.env.AGY_POWERDASHBOARD_UPDATE_REPO || DEFAULT_UPDATE_REPO,
    preferencesStore = null,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    intervalMs = UPDATE_CHECK_INTERVAL_MS,
  } = {}) {
    this.stateFile = stateDir ? join(stateDir, 'update-state.json') : null;
    this.currentVersion = currentVersion;
    this.repo = repo;
    this.preferencesStore = preferencesStore;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.intervalMs = intervalMs;

    this._loaded = false;
    this._checking = false;
    this._timer = null;
    this._startupTimer = null;
    this._state = {
      checkedAt: 0,
      latestVersion: null,
      releaseUrl: `https://github.com/${this.repo}/releases`,
      releaseName: null,
      seenVersion: null,
      status: 'idle', // 'idle' | 'checking' | 'available' | 'up-to-date' | 'error'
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
      if (typeof saved.releaseUrl === 'string' && /^https:\/\/github\.com\//.test(saved.releaseUrl)) {
        this._state.releaseUrl = saved.releaseUrl;
      }
      if (typeof saved.releaseName === 'string') this._state.releaseName = saved.releaseName;
      if (typeof saved.seenVersion === 'string') this._state.seenVersion = saved.seenVersion;
    }
  }

  async _saveState() {
    if (!this.stateFile) return;
    await atomicWriteJson(this.stateFile, {
      schema: 1,
      checkedAt: this._state.checkedAt,
      latestVersion: this._state.latestVersion,
      releaseUrl: this._state.releaseUrl,
      releaseName: this._state.releaseName,
      seenVersion: this._state.seenVersion,
    }).catch(() => {});
  }

  getSnapshot() {
    const latest = this._state.latestVersion;
    const hasUpdate = Boolean(latest && compareSemver(latest, this.currentVersion) > 0);
    const showBadge = Boolean(hasUpdate && this._state.seenVersion !== latest);
    const status = this._checking
      ? 'checking'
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
      hasUpdate,
      showBadge,
      seenVersion: this._state.seenVersion,
      checkedAt: this._state.checkedAt || null,
      releaseUrl: this._state.releaseUrl || `https://github.com/${this.repo}/releases`,
      releaseName: this._state.releaseName,
      checking: this._checking,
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
    if (this._checking) return this.getSnapshot();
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
      const apiUrl = buildReleaseApiUrl(this.repo);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      timeout.unref?.();
      let res;
      try {
        res = await this.fetchImpl(apiUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `agy-powerdashboard/${this.currentVersion}`,
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (res.status === 404) {
        // Repository exists without published releases yet: treat cleanly as up-to-date.
        this._state.checkedAt = this.now();
        this._state.latestVersion = this.currentVersion;
        this._state.error = null;
        await this._saveState();
        return this.getSnapshot();
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      const rawTag = String(data?.tag_name || data?.name || '').trim();
      const cleanVersion = rawTag.replace(/^v/i, '');
      const htmlUrl = typeof data?.html_url === 'string' && /^https:\/\/github\.com\//.test(data.html_url)
        ? data.html_url
        : `https://github.com/${this.repo}/releases`;

      this._state.checkedAt = this.now();
      if (parseSemver(cleanVersion)) {
        this._state.latestVersion = cleanVersion;
      }
      this._state.releaseUrl = htmlUrl;
      this._state.releaseName = typeof data?.name === 'string' ? data.name.slice(0, 120) : null;
      this._state.error = null;
      await this._saveState();
      return this.getSnapshot();
    } catch (err) {
      this._state.error = err?.name === 'AbortError' ? 'Timeout' : (err?.message || 'Check failed');
      return this.getSnapshot();
    } finally {
      this._checking = false;
    }
  }

  startBackgroundSchedule() {
    if (this._timer || this._startupTimer) return;
    const maybeAutoCheck = async () => {
      try {
        const prefs = await this.preferencesStore?.get().catch(() => ({})) || {};
        if (prefs.autoCheckUpdates === false) return;
        await this.check({ force: false });
      } catch {}
    };
    this._startupTimer = setTimeout(() => {
      this._startupTimer = null;
      void maybeAutoCheck();
    }, 5000);
    this._startupTimer.unref?.();

    // Poll local clock every 1 hour; network check runs only when >= 24h elapsed.
    this._timer = setInterval(() => {
      void maybeAutoCheck();
    }, 60 * 60 * 1000);
    this._timer.unref?.();
  }

  dispose() {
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
