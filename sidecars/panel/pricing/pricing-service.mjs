// Pricing service factory managing official Gemini catalog sync, custom tier overrides,
// atomic persistence, and synchronous cost + cache savings estimation.
import { readFile } from 'node:fs/promises';
import { PRICING_TIERS } from '../../../shared/constants.mjs';
import { buildPricingPayload } from '../../../shared/api-contract.mjs';
import {
  PricingCatalog,
  atomicWriteJson,
  normalizePricingLookupKey,
} from './catalog.mjs';
import { DEFAULT_CONTEXT_LIMIT, estimateCost as computeEstimateCost } from './calculator.mjs';

const MAX_OVERRIDE_MODELS_PER_TIER = 128;
const MAX_RATE_VALUE = 1e7;

function emptyOverrides() {
  const out = {};
  for (const tier of PRICING_TIERS) out[tier] = {};
  return out;
}

function validateRateCell(value, fieldName) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > MAX_RATE_VALUE) {
    throw Object.assign(new Error(`Invalid pricing rate for ${fieldName}`), { code: 'INVALID_RATE', status: 400 });
  }
  return Math.round(n * 1_000_000) / 1_000_000;
}

export function normalizeOverrideRow(raw, modelName = '') {
  if (Array.isArray(raw)) {
    if (raw.length !== 4 && raw.length !== 5) {
      throw Object.assign(new Error(`Invalid override tuple length for ${modelName}`), { code: 'INVALID_RATE', status: 400 });
    }
    const tuple = [
      validateRateCell(raw[0], `${modelName}.input`),
      validateRateCell(raw[1], `${modelName}.output`),
      validateRateCell(raw[2], `${modelName}.cacheRead`),
      validateRateCell(raw[3], `${modelName}.cacheWrite30m`),
      validateRateCell(raw.length === 5 ? raw[4] : null, `${modelName}.cacheWrite12h`),
    ];
    return tuple.every((v) => v === null) ? null : tuple;
  }

  if (raw && typeof raw === 'object') {
    const tuple = [
      validateRateCell(raw.input, `${modelName}.input`),
      validateRateCell(raw.output, `${modelName}.output`),
      validateRateCell(raw.cacheRead, `${modelName}.cacheRead`),
      validateRateCell(raw.cacheWrite30m ?? raw.cacheWrite, `${modelName}.cacheWrite30m`),
      validateRateCell(raw.cacheWrite12h ?? raw.cacheWrite, `${modelName}.cacheWrite12h`),
    ];
    return tuple.every((v) => v === null) ? null : tuple;
  }

  throw Object.assign(new Error(`Invalid override entry for ${modelName}`), { code: 'INVALID_RATE', status: 400 });
}

function cloneOverrides(overrides) {
  const out = {};
  for (const tier of PRICING_TIERS) {
    out[tier] = {};
    const tierMap = overrides?.[tier] || {};
    for (const [model, tuple] of Object.entries(tierMap)) {
      out[tier][model] = [...tuple];
    }
  }
  return out;
}

export function createPricingService({
  paths = {},
  preferencesStore = null,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  contextLimit = DEFAULT_CONTEXT_LIMIT,
} = {}) {
  const catalog = new PricingCatalog({
    cacheFile: paths?.pricingCacheFile || null,
    fetchImpl,
    now,
  });

  const overridesFile = paths?.pricingFile || null;
  let overrides = emptyOverrides();
  let initialized = false;
  let initPromise = null;
  let writeQueue = Promise.resolve();
  let cachedPrefs = {
    basis: 'custom',
    currency: 'USD',
    fxRate: 7.2,
  };

  async function loadOverridesFromDisk() {
    if (!overridesFile) return;
    try {
      const raw = await readFile(overridesFile, 'utf8');
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      const source = parsed?.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : parsed;
      const next = emptyOverrides();
      for (const tier of PRICING_TIERS) {
        const tierObj = source?.[tier];
        if (!tierObj || typeof tierObj !== 'object' || Array.isArray(tierObj)) continue;
        let count = 0;
        for (const [model, entry] of Object.entries(tierObj)) {
          if (count >= MAX_OVERRIDE_MODELS_PER_TIER) break;
          const key = String(model || '').trim().slice(0, 128);
          if (!key) continue;
          try {
            const tuple = normalizeOverrideRow(entry, key);
            if (tuple) {
              next[tier][key] = tuple;
              count++;
            }
          } catch {
            // Skip corrupt override entry on disk.
          }
        }
      }
      overrides = next;
    } catch {
      // Missing or unreadable overrides file defaults cleanly to empty overrides.
    }
  }

  async function persistOverrides() {
    if (!overridesFile) return;
    const payload = {
      version: 1,
      updatedAt: new Date(now()).toISOString(),
      overrides: cloneOverrides(overrides),
    };
    const op = writeQueue.then(() => atomicWriteJson(overridesFile, payload));
    writeQueue = op.catch(() => {});
    return op;
  }

  async function readPreferences() {
    if (!preferencesStore || typeof preferencesStore.get !== 'function') {
      return cachedPrefs;
    }
    try {
      const prefs = await preferencesStore.get();
      cachedPrefs = {
        basis: prefs?.pricingBasis === 'official' ? 'official' : 'custom',
        currency: prefs?.currency === 'CNY' ? 'CNY' : 'USD',
        fxRate: typeof prefs?.fxRate === 'number' && Number.isFinite(prefs.fxRate) && prefs.fxRate > 0
          ? prefs.fxRate
          : 7.2,
      };
    } catch {
      // Keep last known good preferences.
    }
    return cachedPrefs;
  }

  async function ensureInit() {
    if (initialized) return;
    if (!initPromise) {
      initPromise = Promise.all([
        catalog.load(),
        loadOverridesFromDisk(),
        readPreferences(),
      ]).then(() => {
        initialized = true;
      });
    }
    await initPromise;
  }

  function buildPayload(prefs) {
    return buildPricingPayload({
      checkedAt: catalog.fetchedAt,
      contextLimit,
      basis: prefs.basis,
      currency: prefs.currency,
      fxRate: prefs.fxRate,
      tiers: PRICING_TIERS,
      official: catalog.buildOfficialCatalog(),
      overrides: cloneOverrides(overrides),
      stale: catalog.isStale(),
    });
  }

  return {
    async getState() {
      await ensureInit();
      const prefs = await readPreferences();
      return buildPayload(prefs);
    },

    async refreshOfficial() {
      await ensureInit();
      await catalog.sync({ force: true });
      const prefs = await readPreferences();
      return buildPayload(prefs);
    },

    async saveOverrides({ tier = 'standard', overrides: incoming } = {}) {
      await ensureInit();
      if (!PRICING_TIERS.includes(tier)) {
        throw Object.assign(new Error(`Invalid pricing tier: ${tier}`), { code: 'INVALID_TIER', status: 400 });
      }
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw Object.assign(new Error('Overrides payload must be an object'), { code: 'INVALID_OVERRIDES', status: 400 });
      }

      const entries = Object.entries(incoming);
      if (entries.length > MAX_OVERRIDE_MODELS_PER_TIER) {
        throw Object.assign(new Error('Too many pricing overrides'), { code: 'TOO_MANY_OVERRIDES', status: 400 });
      }

      const nextTier = { ...overrides[tier] };
      for (const [rawModel, rawValue] of entries) {
        const key = String(rawModel || '').trim().slice(0, 128);
        if (!key) continue;
        if (rawValue === null || rawValue === undefined) {
          delete nextTier[key];
          continue;
        }
        const tuple = normalizeOverrideRow(rawValue, key);
        if (tuple === null) {
          delete nextTier[key];
        } else {
          nextTier[key] = tuple;
        }
      }

      overrides[tier] = nextTier;
      await persistOverrides();
      const prefs = await readPreferences();
      return buildPayload(prefs);
    },

    async resetOverride({ tier = 'standard', model = null } = {}) {
      await ensureInit();
      if (tier === 'all') {
        overrides = emptyOverrides();
      } else {
        if (!PRICING_TIERS.includes(tier)) {
          throw Object.assign(new Error(`Invalid pricing tier: ${tier}`), { code: 'INVALID_TIER', status: 400 });
        }
        if (typeof model === 'string' && model.trim()) {
          const cleanModel = model.trim();
          const normalized = normalizePricingLookupKey(cleanModel);
          delete overrides[tier][cleanModel];
          if (normalized) delete overrides[tier][normalized];
        } else {
          overrides[tier] = {};
        }
      }
      await persistOverrides();
      const prefs = await readPreferences();
      return buildPayload(prefs);
    },

    estimateCost(row, opts = {}) {
      return computeEstimateCost(row, {
        official: opts.official ?? catalog.buildOfficialCatalog({ date: opts.date }),
        overrides: opts.overrides ?? overrides,
        basis: opts.basis ?? cachedPrefs.basis,
        contextLimit: opts.contextLimit ?? contextLimit,
        writeTtl: opts.writeTtl ?? '30m',
        currency: opts.currency ?? cachedPrefs.currency,
        fxRate: opts.fxRate ?? cachedPrefs.fxRate,
        date: opts.date,
        resolveModel: (modelName, resolveOpts) => catalog.resolveModel(modelName, resolveOpts),
      });
    },

    dispose() {
      // No persistent timers or open handles to tear down.
    },
  };
}
