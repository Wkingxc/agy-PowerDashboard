// Sidecar entrypoint for AGY PowerDashboard.
// Supports both Antigravity Sidecar runtime (ANTIGRAVITY_SIDECAR_WEB_PORT)
// and standalone loopback preview (node sidecars/panel/main.mjs, default port 17892).
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { LOOPBACK_HOST, PLUGIN_ID } from '../../shared/constants.mjs';
import { platformPaths } from '../../shared/paths.mjs';
import { PreferencesStore } from '../../shared/preferences-schema.mjs';
import { CdpBridge } from './services/cdp-bridge.mjs';
import { createPanelServer } from './server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const DEFAULT_PREVIEW_PORT = 17892;

async function writeOwnerLease(dataDir, lease) {
  const file = join(dataDir, 'active-sidecar.json');
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(lease, null, 2)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
  return file;
}

export async function startSidecar({ env = process.env } = {}) {
  const paths = platformPaths({ env });
  const sdkPortRaw = Number(env.ANTIGRAVITY_SIDECAR_WEB_PORT);
  const overridePortRaw = Number(env.AGY_POWERDASHBOARD_PORT);
  const desiredPort = Number.isInteger(sdkPortRaw) && sdkPortRaw > 0 && sdkPortRaw <= 65535
    ? sdkPortRaw
    : (Number.isInteger(overridePortRaw) && overridePortRaw >= 0 && overridePortRaw <= 65535
        ? overridePortRaw
        : DEFAULT_PREVIEW_PORT);

  const preferencesStore = new PreferencesStore({ file: paths.preferencesFile });
  let cdpBridge = null;

  const panel = await createPanelServer({
    paths,
    preferencesStore,
    get cdpBridge() {
      return cdpBridge;
    },
  });

  const { host, port } = await panel.listen(desiredPort);
  panel.services.updateService?.startScheduler?.();
  panel.services.aggregator?.startBackgroundSync?.();
  const leaseId = randomUUID();
  const leaseFile = await writeOwnerLease(paths.dataDir, {
    pluginId: PLUGIN_ID,
    pid: process.pid,
    leaseId,
    host,
    port,
    startedAt: new Date().toISOString(),
  }).catch(() => null);

  if (env.AGY_POWERDASHBOARD_DISABLE_CDP !== '1') {
    const webPort = env.ANTIGRAVITY_SIDECAR_WEB_PORT;
    const uiToken = env.ANTIGRAVITY_SIDECAR_UI_TOKEN;
    const panelUrl = (webPort && uiToken)
      ? `plugin://${PLUGIN_ID}--panel-${encodeURIComponent(webPort)}/?token=${encodeURIComponent(uiToken)}`
      : `http://${host}:${port}/`;
    cdpBridge = new CdpBridge({
      repoRoot: REPO_ROOT,
      paths,
      sidecarPort: port,
      panelUrl,
      preferencesStore,
      getMetrics: (opts) => panel.services.aggregator.getMetrics(opts),
      onPreferencePatch: (patch) => preferencesStore.set(patch),
    });
    cdpBridge.startBackgroundLoop(2500);
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    cdpBridge?.stop();
    await panel.close().catch(() => {});
    if (leaseFile) await rm(leaseFile, { force: true }).catch(() => {});
  };

  return { host, port, panel, cdpBridge, shutdown };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startSidecar()
    .then(({ host, port, shutdown }) => {
      process.stdout.write(`[sidecar] listening on ${host}:${port}\n`);
      process.stdout.write(`[${PLUGIN_ID}] listening on http://${host}:${port}/\n`);
      const onSignal = () => {
        void shutdown().finally(() => process.exit(0));
      };
      process.once('SIGINT', onSignal);
      process.once('SIGTERM', onSignal);
    })
    .catch((err) => {
      process.stderr.write(`[${PLUGIN_ID}] failed to start: ${err?.message || err}\n`);
      process.exit(1);
    });
}
