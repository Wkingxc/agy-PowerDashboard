// Loopback CDP debug port probe and user-confirmed safe relaunch helper.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import { buildRelaunchDebugPayload } from '../../../shared/api-contract.mjs';
import { DEFAULT_DEBUG_PORT, LOOPBACK_HOST } from '../../../shared/constants.mjs';
import { agentExecutables, platformPaths } from '../../../shared/paths.mjs';

function probeCdpVersion(port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = request(
      { hostname: LOOPBACK_HOST, port, path: '/json/version', method: 'GET' },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          body += c;
          if (body.length > 65536) req.destroy();
        });
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve(null);
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on('error', () => resolve(null));
    req.setTimeout(timeoutMs, () => {
      try { req.destroy(); } catch {}
      resolve(null);
    });
    req.end();
  });
}

async function resolveActiveDebugPort(profileDir) {
  try {
    const text = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8');
    const port = Number(text.split(/\r?\n/)[0]);
    if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
  } catch {}
  return DEFAULT_DEBUG_PORT;
}

function findDesktopExecutable(paths) {
  const lsCandidates = agentExecutables();
  for (const lsPath of lsCandidates) {
    // <app>/resources/bin/language_server.exe -> <app>/Antigravity.exe
    const resourcesDir = dirname(dirname(lsPath));
    const appDir = dirname(resourcesDir);
    if (process.platform === 'win32') {
      for (const name of ['Antigravity.exe', 'antigravity.exe']) {
        const exe = join(appDir, name);
        if (existsSync(exe)) return exe;
      }
    } else if (process.platform === 'darwin') {
      const exe = join(dirname(resourcesDir), 'MacOS', 'Antigravity');
      if (existsSync(exe)) return exe;
    } else {
      for (const name of ['antigravity', 'Antigravity']) {
        const exe = join(appDir, name);
        if (existsSync(exe)) return exe;
      }
    }
  }
  return null;
}

export class DebugRelaunchService {
  constructor({ paths = platformPaths(), probeFn = probeCdpVersion, spawnFn = spawn } = {}) {
    this.paths = paths;
    this.probeFn = probeFn;
    this.spawnFn = spawnFn;
  }

  async probe() {
    const port = await resolveActiveDebugPort(this.paths.profile);
    const info = await this.probeFn(port);
    const exe = findDesktopExecutable(this.paths);
    return buildRelaunchDebugPayload({
      debugPort: port,
      reachable: Boolean(info),
      pid: null,
      relaunchSupported: Boolean(exe),
      relaunched: false,
    });
  }

  async relaunch({ confirmed = false, debugPort = DEFAULT_DEBUG_PORT } = {}) {
    const status = await this.probe();
    if (!confirmed) {
      return status;
    }
    const exe = findDesktopExecutable(this.paths);
    if (!exe) {
      throw new Error('Antigravity desktop executable not found');
    }
    const port = Number.isInteger(debugPort) && debugPort > 0 && debugPort <= 65535 ? debugPort : DEFAULT_DEBUG_PORT;
    const child = this.spawnFn(
      exe,
      [`--remote-debugging-port=${port}`, `--remote-debugging-address=${LOOPBACK_HOST}`],
      { detached: true, stdio: 'ignore', windowsHide: false },
    );
    child.unref?.();
    return buildRelaunchDebugPayload({
      debugPort: port,
      reachable: status.reachable,
      pid: child.pid || null,
      relaunchSupported: true,
      relaunched: true,
    });
  }
}
