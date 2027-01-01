// Non-destructive, idempotent migrator from legacy antigravity-pulse -> agy-powerdashboard.
// Preserves exact <sha256> bucket directories, skips symlinks and transient/lock/update files.
import { copyFile, lstat, mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildMigratePayload } from '../../../shared/api-contract.mjs';
import { discoverLegacyPulse, platformPaths } from '../../../shared/paths.mjs';
import { mapLegacyPreferences } from '../../../shared/preferences-schema.mjs';
import { detectImageType, MAX_WALLPAPER_BYTES } from './wallpaper-service.mjs';

const SAFE_SETTINGS_KEYS = ['inline', 'mode', 'enabled', 'appResources', 'profile'];
const SKIP_NAMES = new Set([
  'active-sidecar.json',
  'debug-relaunch-guard.json',
  'debug-relaunch-worker.log',
  'integration-state.json',
  'updates',
]);

function isSkippedEntryName(name) {
  if (SKIP_NAMES.has(name)) return true;
  if (name.endsWith('.tmp') || name.endsWith('-journal') || name.endsWith('.lock') || name.endsWith('.log')) return true;
  return false;
}

async function readJsonSafe(file) {
  try {
    const st = await lstat(file);
    if (st.isSymbolicLink() || !st.isFile() || st.size > 4 * 1024 * 1024) return null;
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

async function copyFileIfMissing(src, dst) {
  let srcStat;
  try {
    srcStat = await lstat(src);
  } catch {
    return false;
  }
  if (srcStat.isSymbolicLink() || !srcStat.isFile()) return false;
  if (existsSync(dst)) return false;
  await mkdir(dirname(dst), { recursive: true });
  await copyFile(src, dst);
  return true;
}

async function copyDirTreeNonDestructive(srcDir, dstDir) {
  let count = 0;
  let rootStat;
  try {
    rootStat = await lstat(srcDir);
  } catch {
    return 0;
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return 0;

  await mkdir(dstDir, { recursive: true });
  const entries = await readdir(srcDir);
  for (const name of entries) {
    if (isSkippedEntryName(name)) continue;
    const srcPath = join(srcDir, name);
    const dstPath = join(dstDir, name);
    let st;
    try {
      st = await lstat(srcPath);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      count += await copyDirTreeNonDestructive(srcPath, dstPath);
    } else if (st.isFile()) {
      if (await copyFileIfMissing(srcPath, dstPath)) count++;
    }
  }
  return count;
}

async function findLegacyWallpaperFile(legacy) {
  const candidates = [
    legacy.wallpaperFile,
    join(legacy.stateDir, 'panel-wallpaper.png'),
    join(legacy.stateDir, 'panel-wallpaper.jpg'),
    join(legacy.stateDir, 'panel-wallpaper.webp'),
    join(legacy.stateDir, 'panel-wallpaper.gif'),
  ];
  for (const file of candidates) {
    try {
      const st = await lstat(file);
      if (!st.isSymbolicLink() && st.isFile() && st.size > 0 && st.size <= MAX_WALLPAPER_BYTES) {
        const buf = await readFile(file);
        if (detectImageType(buf)) return { file, buffer: buf };
      }
    } catch {}
  }
  return null;
}

export class MigrateService {
  constructor({
    targetPaths = null,
    legacyOptions = {},
    preferencesStore = null,
    wallpaperService = null,
  } = {}) {
    this.targetPaths = targetPaths || platformPaths();
    this.legacyOptions = legacyOptions;
    this.preferencesStore = preferencesStore;
    this.wallpaperService = wallpaperService;
  }

  async discover() {
    const info = discoverLegacyPulse(this.legacyOptions);
    const sentinel = await readJsonSafe(this.targetPaths.migrationSentinelFile);
    return buildMigratePayload({
      legacyFound: info.found,
      artifacts: info.artifacts,
      migrated: Boolean(sentinel?.migratedAt),
      importedKeys: Array.isArray(sentinel?.importedKeys) ? sentinel.importedKeys : [],
      skippedKeys: Array.isArray(sentinel?.skippedKeys) ? sentinel.skippedKeys : [],
      wallpaperCopied: Boolean(sentinel?.wallpaperCopied),
      dataCopied: sentinel?.dataCopied || {
        usageFiles: 0,
        historyFiles: 0,
        insightsFiles: 0,
        pricingCatalog: false,
        quotaSnapshots: false,
        settings: false,
      },
    });
  }

  async migrate({ force = false } = {}) {
    const info = discoverLegacyPulse(this.legacyOptions);
    const sentinelFile = this.targetPaths.migrationSentinelFile;
    const existingSentinel = await readJsonSafe(sentinelFile);

    if (existingSentinel?.migratedAt && !force) {
      return buildMigratePayload({
        legacyFound: info.found,
        artifacts: info.artifacts,
        migrated: true,
        importedKeys: existingSentinel.importedKeys || [],
        skippedKeys: existingSentinel.skippedKeys || [],
        wallpaperCopied: Boolean(existingSentinel.wallpaperCopied),
        dataCopied: existingSentinel.dataCopied || {},
      });
    }

    if (!info.found) {
      return buildMigratePayload({
        legacyFound: false,
        artifacts: info.artifacts,
        migrated: false,
      });
    }

    const legacy = info.paths;
    const dataCopied = {
      usageFiles: 0,
      historyFiles: 0,
      insightsFiles: 0,
      pricingCatalog: false,
      quotaSnapshots: false,
      settings: false,
    };

    // 1. Copy sidecar data directories preserving exact <sha256> bucket dirs
    dataCopied.usageFiles = await copyDirTreeNonDestructive(legacy.usageDir, join(this.targetPaths.dataDir, 'usage-v1'));
    dataCopied.historyFiles = await copyDirTreeNonDestructive(legacy.historyDir, join(this.targetPaths.dataDir, 'history-v1'));
    dataCopied.insightsFiles = await copyDirTreeNonDestructive(legacy.insightsDir, join(this.targetPaths.dataDir, 'insights-cache-v1'));

    dataCopied.pricingCatalog = await copyFileIfMissing(
      legacy.pricingCatalogFile,
      join(this.targetPaths.dataDir, 'pricing-catalog-v1.json'),
    );
    dataCopied.quotaSnapshots = await copyFileIfMissing(
      legacy.quotaSnapshotsFile,
      join(this.targetPaths.dataDir, 'quota-snapshots-v1.json'),
    );

    // 2. Migrate preferences.json via mapLegacyPreferences
    let importedKeys = [];
    let skippedKeys = [];
    const legacyPrefs = await readJsonSafe(legacy.preferencesFile);
    if (legacyPrefs && this.preferencesStore) {
      const { mapped, skipped } = mapLegacyPreferences(legacyPrefs);
      skippedKeys = skipped;
      if (Object.keys(mapped).length > 0) {
        await this.preferencesStore.set(mapped);
        importedKeys = Object.keys(mapped);
      }
    }

    // 3. Copy ONLY safe keys from settings.json (never managedLaunch)
    const legacySettings = await readJsonSafe(legacy.settingsFile);
    if (legacySettings && typeof legacySettings === 'object' && !Array.isArray(legacySettings)) {
      const safeOut = {};
      for (const key of SAFE_SETTINGS_KEYS) {
        if (Object.hasOwn(legacySettings, key) && legacySettings[key] !== undefined) {
          safeOut[key] = legacySettings[key];
        }
      }
      if (Object.keys(safeOut).length > 0 && !existsSync(this.targetPaths.settingsFile)) {
        await atomicWriteJson(this.targetPaths.settingsFile, safeOut);
        dataCopied.settings = true;
      }
    }

    // 4. Validate and copy custom wallpaper if present
    let wallpaperCopied = false;
    if (this.wallpaperService) {
      const foundWp = await findLegacyWallpaperFile(legacy);
      if (foundWp) {
        const stored = await this.wallpaperService.saveBuffer(foundWp.buffer);
        wallpaperCopied = true;
        if (this.preferencesStore) {
          const cur = await this.preferencesStore.get().catch(() => ({}));
          const wp = cur.panelWallpaper || {};
          await this.preferencesStore.set({
            panelWallpaper: {
              type: 'custom',
              scrim: wp.scrim ?? 68,
              blur: wp.blur ?? 4,
              cardOpacity: wp.cardOpacity ?? 82,
              rev: stored.rev,
            },
          });
        }
      }
    }

    // 5. Write atomic sentinel
    const sentinel = {
      schema: 1,
      from: 'antigravity-pulse',
      migratedAt: new Date().toISOString(),
      importedKeys,
      skippedKeys,
      wallpaperCopied,
      dataCopied,
    };
    await atomicWriteJson(sentinelFile, sentinel);

    return buildMigratePayload({
      legacyFound: true,
      artifacts: info.artifacts,
      migrated: true,
      importedKeys,
      skippedKeys,
      wallpaperCopied,
      dataCopied,
    });
  }
}
