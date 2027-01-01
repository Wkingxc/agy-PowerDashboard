// Safe host native Chinese, UI localization, Swarm i18n, and opt-in menu patch status service.
// Never touches app.asar by default; app_storage.json edits are atomic with timestamped backups.
import { mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { buildNativeI18nPayload } from '../../../shared/api-contract.mjs';
import { platformPaths } from '../../../shared/paths.mjs';

const FLAG_OVERRIDES_KEY = 'jetski.developer.customFlagOverrides';
const I18N_FLAG = 'enable-i18n';
const LOCALE_KEY = 'agy.locale';
const NATIVE_LOCALE = 'zh-CN';

export function resolveAppStoragePath({ platform = process.platform, home = homedir(), env = process.env } = {}) {
  if (env.AGY_POWERDASHBOARD_APP_STORAGE) return env.AGY_POWERDASHBOARD_APP_STORAGE;
  if (platform === 'win32') {
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Antigravity', 'app_storage.json');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Antigravity', 'app_storage.json');
  }
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Antigravity', 'app_storage.json');
}

async function atomicWrite(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export class NativeI18nService {
  constructor({
    storageFile = resolveAppStoragePath(),
    dataDir = platformPaths().dataDir,
    preferencesStore = null,
  } = {}) {
    this.storageFile = storageFile;
    this.stateFile = join(dataDir, 'native-i18n-state.json');
    this.backupDir = join(dataDir, 'native-i18n-backups');
    this.preferencesStore = preferencesStore;
    this.queue = Promise.resolve();
  }

  _enqueue(fn) {
    const op = this.queue.then(fn, fn);
    this.queue = op.catch(() => {});
    return op;
  }

  async _readStorage() {
    try {
      const raw = await readFile(this.storageFile, 'utf8');
      if (!raw.trim()) return { exists: true, raw, items: {} };
      const items = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!items || typeof items !== 'object' || Array.isArray(items)) {
        throw new Error('Host storage is not a JSON object');
      }
      return { exists: true, raw, items };
    } catch (err) {
      if (err?.code === 'ENOENT') return { exists: false, raw: null, items: {} };
      throw err;
    }
  }

  _parseOverrides(items) {
    if (!Object.hasOwn(items, FLAG_OVERRIDES_KEY)) return {};
    const raw = items[FLAG_OVERRIDES_KEY];
    if (!raw || typeof raw !== 'string') return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  }

  async _backup(rawText) {
    if (typeof rawText !== 'string') return null;
    await mkdir(this.backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const file = join(this.backupDir, `app_storage.json.${stamp}.bak`);
    await writeFile(file, rawText, { encoding: 'utf8', mode: 0o600 });
    return file;
  }

  async enableNativeChinese() {
    return this._enqueue(async () => {
      const { raw, items } = await this._readStorage();
      const overrides = this._parseOverrides(items);
      if (raw !== null) await this._backup(raw);
      overrides[I18N_FLAG] = true;
      const next = {
        ...items,
        [FLAG_OVERRIDES_KEY]: JSON.stringify(overrides),
        [LOCALE_KEY]: NATIVE_LOCALE,
      };
      await atomicWrite(this.storageFile, `${JSON.stringify(next, null, 2)}\n`);
      await atomicWrite(this.stateFile, `${JSON.stringify({ schema: 1, enabledAt: new Date().toISOString() })}\n`);
      return true;
    });
  }

  async disableNativeChinese() {
    return this._enqueue(async () => {
      const { exists, raw, items } = await this._readStorage();
      if (!exists) return false;
      const overrides = this._parseOverrides(items);
      if (raw !== null) await this._backup(raw);
      delete overrides[I18N_FLAG];
      const next = { ...items };
      if (Object.keys(overrides).length) {
        next[FLAG_OVERRIDES_KEY] = JSON.stringify(overrides);
      } else {
        delete next[FLAG_OVERRIDES_KEY];
      }
      if (next[LOCALE_KEY] === NATIVE_LOCALE) delete next[LOCALE_KEY];
      await atomicWrite(this.storageFile, `${JSON.stringify(next, null, 2)}\n`);
      await rm(this.stateFile, { force: true });
      return true;
    });
  }

  async getStatus(prefs = null) {
    const p = prefs || (await this.preferencesStore?.get().catch(() => ({}))) || {};
    let hostLocale = null;
    let nativeChineseActive = false;
    try {
      const { items } = await this._readStorage();
      const overrides = this._parseOverrides(items);
      hostLocale = typeof items[LOCALE_KEY] === 'string' ? items[LOCALE_KEY] : null;
      nativeChineseActive = overrides[I18N_FLAG] === true;
    } catch {
      // Unreadable host storage degrades cleanly.
    }
    return buildNativeI18nPayload({
      hostLocale,
      nativeChineseActive,
      uiLocalizationActive: p.hostUiLocalization === true,
      swarmLocalizationActive: p.hostSwarmLocalization === true,
      menuPatchSupported: process.platform === 'win32' || process.platform === 'darwin',
      menuPatchApplied: false,
    });
  }

  async handleAction(body = {}) {
    const action = typeof body.action === 'string' ? body.action : 'status';
    if (action === 'setNativeChinese') {
      const enabled = body.enabled === true;
      if (enabled) await this.enableNativeChinese();
      else await this.disableNativeChinese();
      if (this.preferencesStore) {
        await this.preferencesStore.set({ hostNativeChinese: enabled });
      }
    } else if (action === 'setUiLocalization' && this.preferencesStore) {
      await this.preferencesStore.set({ hostUiLocalization: body.enabled === true });
    } else if (action === 'setSwarmLocalization' && this.preferencesStore) {
      await this.preferencesStore.set({ hostSwarmLocalization: body.enabled === true });
    } else if (action === 'setMenuPatchDesired' && this.preferencesStore) {
      // Strictly opt-in preference recording; never modifies app.asar automatically.
      await this.preferencesStore.set({ hostMenuPatchDesired: body.enabled === true });
    } else if (action !== 'status') {
      throw new Error(`Unsupported native-i18n action: ${action}`);
    }
    return this.getStatus();
  }
}
