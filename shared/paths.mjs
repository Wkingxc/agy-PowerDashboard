// Cross-platform user-owned paths for AGY PowerDashboard and read-only legacy antigravity-pulse discovery.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import {
  DATA_DIR_NAME,
  LEGACY_DATA_DIR_NAME,
  LEGACY_PLUGIN_ID,
  PLUGIN_ID,
} from './constants.mjs';

function hubServerLogCandidates(home) {
  const dir = join(home, '.antigravity-hub-server', 'data');
  try {
    const dirInfo = lstatSync(dir);
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) return [];
    const matched = [];
    for (const name of readdirSync(dir)) {
      if (!/^ls-[^/\\]+\.log$/i.test(name)) continue;
      const full = join(dir, name);
      try {
        const info = lstatSync(full);
        if (info.isSymbolicLink() || !info.isFile()) continue;
        matched.push({ full, mtimeMs: Number.isFinite(info.mtimeMs) ? info.mtimeMs : 0 });
      } catch {
        // Ignore unreadable log entries.
      }
    }
    matched.sort((a, b) => b.mtimeMs - a.mtimeMs || b.full.localeCompare(a.full));
    return matched.slice(0, 16).map((item) => item.full);
  } catch {
    return [];
  }
}

function platformRoots({ platform = process.platform, home = homedir(), env = process.env } = {}) {
  if (platform === 'win32') {
    return {
      config: env.APPDATA || join(home, 'AppData', 'Roaming'),
      local: env.LOCALAPPDATA || join(home, 'AppData', 'Local'),
    };
  }
  if (platform === 'darwin') {
    const support = join(home, 'Library', 'Application Support');
    return { config: support, local: support };
  }
  if (platform === 'linux') {
    return {
      config: env.XDG_CONFIG_HOME || join(home, '.config'),
      local: env.XDG_DATA_HOME || join(home, '.local', 'share'),
    };
  }
  throw new Error('Supported platforms: Windows, Linux, macOS');
}

function readJsonSafe(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return {};
  }
}

export function isRemoteHeadlessHost({
  env = process.env,
  platform = process.platform,
  server = null,
  hasLocalHostApp = false,
} = {}) {
  if (server?.remoteHub === true) return true;
  if (platform !== 'linux' || hasLocalHostApp) return false;
  const hasDisplay = Boolean(
    (typeof env?.DISPLAY === 'string' && env.DISPLAY.trim())
    || (typeof env?.WAYLAND_DISPLAY === 'string' && env.WAYLAND_DISPLAY.trim()),
  );
  const isSsh = Boolean(
    (typeof env?.SSH_CONNECTION === 'string' && env.SSH_CONNECTION.trim())
    || (typeof env?.SSH_CLIENT === 'string' && env.SSH_CLIENT.trim())
    || (typeof env?.SSH_TTY === 'string' && env.SSH_TTY.trim()),
  );
  const isWsl = Boolean(
    (typeof env?.WSL_DISTRO_NAME === 'string' && env.WSL_DISTRO_NAME.trim())
    || (typeof env?.WSL_INTEROP === 'string' && env.WSL_INTEROP.trim()),
  );
  if (isSsh) return true;
  if (isWsl && !hasDisplay) return true;
  return !hasDisplay;
}

export function platformPaths({
  platform = process.platform,
  home = homedir(),
  env = process.env,
} = {}) {
  const { config, local } = platformRoots({ platform, home, env });
  const appStateDir = env.AGY_POWERDASHBOARD_STATE_DIR || join(local, DATA_DIR_NAME);
  const settingsFile = join(appStateDir, 'settings.json');
  const preferencesFile = join(appStateDir, 'preferences.json');
  const saved = readJsonSafe(settingsFile);

  const profile = env.AGY_POWERDASHBOARD_PROFILE
    || env.AG_PULSE_PROFILE
    || (typeof saved.profile === 'string' ? saved.profile : null)
    || join(config, 'Antigravity');

  const profileLog = join(profile, 'logs', 'language_server.log');
  const log = env.AGY_POWERDASHBOARD_LOG
    || env.AG_PULSE_LOG
    || (platform === 'darwin'
      ? join(home, 'Library', 'Logs', 'Antigravity', 'language_server.log')
      : profileLog);

  const hubLogs = !env.AGY_POWERDASHBOARD_LOG && !env.AG_PULSE_LOG && (platform === 'linux' || platform === 'darwin')
    ? hubServerLogCandidates(home)
    : [];

  const logCandidates = (env.AGY_POWERDASHBOARD_LOG || env.AG_PULSE_LOG)
    ? [log]
    : [...new Set([
        log,
        profileLog,
        ...(platform === 'win32' ? [join(home, '.gemini', 'antigravity', 'logs', 'language_server.log')] : []),
        ...hubLogs,
      ])];

  const dataDir = env.ANTIGRAVITY_EXECUTABLE_DATA_DIR
    || join(home, '.gemini', 'antigravity', 'sidecar_data', PLUGIN_ID, 'panel', 'data');

  return {
    pluginId: PLUGIN_ID,
    profile,
    log,
    logCandidates,
    stateDir: appStateDir,
    settingsFile,
    preferencesFile,
    dataDir,
    wallpaperDir: join(appStateDir, 'wallpapers'),
    pricingFile: join(appStateDir, 'pricing-overrides.json'),
    pricingCacheFile: join(dataDir, 'pricing-official-cache.json'),
    dubiasCacheDir: join(dataDir, 'dubias'),
    accountsDir: join(appStateDir, 'accounts'),
    migrationSentinelFile: join(dataDir, '.migrated-from-pulse-v1.json'),
    pluginConfig: join(home, '.gemini', 'config', 'config.json'),
    pluginsDir: join(home, '.gemini', 'config', 'plugins'),
    pluginInstallDir: join(home, '.gemini', 'config', 'plugins', PLUGIN_ID),
  };
}

export function legacyPulsePaths({
  platform = process.platform,
  home = homedir(),
  env = process.env,
} = {}) {
  const { local } = platformRoots({ platform, home, env });
  const stateDir = join(local, LEGACY_DATA_DIR_NAME);
  const dataDir = join(home, '.gemini', 'antigravity', 'sidecar_data', LEGACY_PLUGIN_ID, 'panel', 'data');
  return {
    pluginId: LEGACY_PLUGIN_ID,
    stateDir,
    settingsFile: join(stateDir, 'settings.json'),
    preferencesFile: join(stateDir, 'preferences.json'),
    dataDir,
    usageDir: join(dataDir, 'usage-v1'),
    historyDir: join(dataDir, 'history-v1'),
    insightsDir: join(dataDir, 'insights-cache-v1'),
    pricingCatalogFile: join(dataDir, 'pricing-catalog-v1.json'),
    quotaSnapshotsFile: join(dataDir, 'quota-snapshots-v1.json'),
    wallpaperFile: join(dataDir, 'wallpaper'),
    pluginInstallDir: join(home, '.gemini', 'config', 'plugins', LEGACY_PLUGIN_ID),
  };
}

export function discoverLegacyPulse(options = {}) {
  const legacy = legacyPulsePaths(options);
  const hasPreferences = existsSync(legacy.preferencesFile);
  const hasSettings = existsSync(legacy.settingsFile);
  const hasDataDir = existsSync(legacy.dataDir);
  const hasUsageDir = existsSync(legacy.usageDir);
  const hasHistoryDir = existsSync(legacy.historyDir);
  const hasInsightsDir = existsSync(legacy.insightsDir);
  const hasPricingCatalog = existsSync(legacy.pricingCatalogFile);
  const hasQuotaSnapshots = existsSync(legacy.quotaSnapshotsFile);
  const hasWallpaper = existsSync(legacy.wallpaperFile);
  const hasPluginInstall = existsSync(legacy.pluginInstallDir);
  return {
    found: hasPreferences || hasSettings || hasDataDir || hasPluginInstall,
    paths: legacy,
    artifacts: {
      preferences: hasPreferences,
      settings: hasSettings,
      dataDir: hasDataDir,
      usageDir: hasUsageDir,
      historyDir: hasHistoryDir,
      insightsDir: hasInsightsDir,
      pricingCatalog: hasPricingCatalog,
      quotaSnapshots: hasQuotaSnapshots,
      wallpaper: hasWallpaper,
      pluginInstall: hasPluginInstall,
    },
  };
}

export function agentExecutables({
  platform = process.platform,
  home = homedir(),
  env = process.env,
  arch = process.arch,
} = {}) {
  if (env.ANTIGRAVITY_AGENTAPI_EXE) return [env.ANTIGRAVITY_AGENTAPI_EXE];
  const roots = platform === 'win32'
    ? [join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'antigravity', 'resources')]
    : platform === 'darwin'
      ? [
          '/Applications/Antigravity.app/Contents/Resources',
          join(home, 'Applications', 'Antigravity.app', 'Contents', 'Resources'),
        ]
      : ['/opt/Antigravity/resources', '/opt/antigravity/resources', '/usr/share/antigravity/resources'];

  if (env.AGY_POWERDASHBOARD_APP_RESOURCES) roots.unshift(env.AGY_POWERDASHBOARD_APP_RESOURCES);
  else if (env.AG_PULSE_APP_RESOURCES) roots.unshift(env.AG_PULSE_APP_RESOURCES);

  const saved = readJsonSafe(platformPaths({ platform, home, env }).settingsFile);
  if (typeof saved.appResources === 'string' && saved.appResources.trim()) {
    roots.unshift(saved.appResources);
  }

  const names = platform === 'win32'
    ? ['language_server.exe']
    : [
        'language_server',
        `language_server_${platform === 'darwin' ? 'macos' : 'linux'}_${arch === 'arm64' ? 'arm' : 'x'}64`,
        `language_server_${platform === 'darwin' ? 'macos' : 'linux'}`,
      ];

  return roots.flatMap((root) => names.map((name) => join(root, 'bin', name)));
}

export function installedAgentExecutable(options) {
  const candidates = agentExecutables(options);
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) {
    throw new Error('Bundled language server not found; set ANTIGRAVITY_AGENTAPI_EXE to the installed host binary.');
  }
  return file;
}
