// Opt-in, default-off local manual account switcher service.
// When accountSwitcher is false, performs ZERO keychain or filesystem reads.
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildAccountsPayload } from '../../../shared/api-contract.mjs';
import { platformPaths } from '../../../shared/paths.mjs';

const COMPLIANCE_NOTICE = 'Local manual switching only; opt-in and disabled by default.';

async function atomicWriteJson(file, data) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export class AccountsService {
  constructor({ accountsDir = platformPaths().accountsDir } = {}) {
    this.accountsDir = accountsDir;
    this.storeFile = join(accountsDir, 'profiles.json');
  }

  async _loadLocalProfiles() {
    try {
      const raw = JSON.parse((await readFile(this.storeFile, 'utf8')).replace(/^\uFEFF/, ''));
      if (!raw || raw.schema !== 1 || !Array.isArray(raw.accounts)) {
        return { activeAccount: null, accounts: [] };
      }
      const accounts = raw.accounts
        .filter((a) => a && typeof a.id === 'string' && typeof a.label === 'string')
        .map((a) => ({
          id: a.id.slice(0, 64),
          label: a.label.slice(0, 80),
          planTag: typeof a.planTag === 'string' ? a.planTag.slice(0, 24) : null,
          addedAt: typeof a.addedAt === 'string' ? a.addedAt : null,
        }));
      return {
        activeAccount: typeof raw.activeAccount === 'string' ? raw.activeAccount : null,
        accounts,
      };
    } catch {
      return { activeAccount: null, accounts: [] };
    }
  }

  async _saveLocalProfiles(state) {
    await atomicWriteJson(this.storeFile, {
      schema: 1,
      activeAccount: state.activeAccount || null,
      accounts: state.accounts || [],
    });
  }

  async getStatus({ enabled = false } = {}) {
    if (enabled !== true) {
      // Strict compliance guard: zero filesystem/keychain reads when disabled.
      return buildAccountsPayload({
        enabled: false,
        activeAccount: null,
        accounts: [],
        complianceNotice: COMPLIANCE_NOTICE,
      });
    }
    const state = await this._loadLocalProfiles();
    return buildAccountsPayload({
      enabled: true,
      activeAccount: state.activeAccount,
      accounts: state.accounts,
      complianceNotice: COMPLIANCE_NOTICE,
    });
  }

  async handleAction(body = {}, { enabled = false } = {}) {
    if (enabled !== true) {
      return {
        status: 403,
        payload: buildAccountsPayload({
          enabled: false,
          activeAccount: null,
          accounts: [],
          complianceNotice: COMPLIANCE_NOTICE,
        }),
      };
    }

    const action = typeof body.action === 'string' ? body.action : '';
    const state = await this._loadLocalProfiles();

    if (action === 'add') {
      const label = typeof body.label === 'string' ? body.label.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80) : '';
      if (!label) throw new Error('Profile label is required');
      const id = `profile-${randomUUID().slice(0, 8)}`;
      const entry = {
        id,
        label,
        planTag: typeof body.planTag === 'string' ? body.planTag.trim().slice(0, 24) : null,
        addedAt: new Date().toISOString(),
      };
      state.accounts.push(entry);
      if (!state.activeAccount) state.activeAccount = id;
      await this._saveLocalProfiles(state);
      return { status: 200, payload: await this.getStatus({ enabled: true }) };
    }

    if (action === 'select') {
      const id = typeof body.id === 'string' ? body.id : '';
      if (!state.accounts.some((a) => a.id === id)) throw new Error('Unknown account profile');
      state.activeAccount = id;
      await this._saveLocalProfiles(state);
      return { status: 200, payload: await this.getStatus({ enabled: true }) };
    }

    if (action === 'remove') {
      const id = typeof body.id === 'string' ? body.id : '';
      state.accounts = state.accounts.filter((a) => a.id !== id);
      if (state.activeAccount === id) {
        state.activeAccount = state.accounts[0]?.id || null;
      }
      await this._saveLocalProfiles(state);
      return { status: 200, payload: await this.getStatus({ enabled: true }) };
    }

    throw new Error('Unsupported accounts action');
  }
}
