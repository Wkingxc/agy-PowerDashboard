// Token cost & cache savings calculator supporting tiers, short/long context thresholds,
// cache read/write TTLs, custom override precedence, and USD/CNY conversion.
import { PRICING_TIERS } from '../../../shared/constants.mjs';
import { normalizePricingLookupKey } from './catalog.mjs';

export const DEFAULT_CONTEXT_LIMIT = 200_000;

function nonNegNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function validRateValue(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e7;
}

function resolveWriteCounts(row, writeTtl) {
  const written = nonNegNumber(row.written ?? row.cacheWriteTokens ?? row.cacheWrite ?? 0);
  const w30 = nonNegNumber(row.w30 ?? row.cacheWrite30m ?? 0);
  const w12 = nonNegNumber(row.w12 ?? row.cacheWrite12h ?? 0);
  if (written === null || w30 === null || w12 === null) return null;
  if (row.invalidWrites) return null;

  // If explicit w30/w12 were provided without written, treat written as their sum.
  const totalWritten = written > 0 ? written : (w30 + w12);
  if (w30 + w12 > totalWritten) return null;

  const assumed = totalWritten - w30 - w12;
  if (assumed > 0 && writeTtl === 'skip') return null;
  if (writeTtl === '12h') return [w30, w12 + assumed];
  return [w30 + assumed, w12];
}

function lookupOfficialEntry(modelName, official, resolveModel, date) {
  if (typeof resolveModel === 'function') {
    const resolved = resolveModel(modelName, { date });
    if (resolved) return resolved;
  }
  const modelsMap = official?.models && typeof official.models === 'object' ? official.models : official;
  if (!modelsMap || typeof modelsMap !== 'object') return null;

  if (Object.hasOwn(modelsMap, modelName)) return modelsMap[modelName];
  const normalized = normalizePricingLookupKey(modelName);
  if (normalized && Object.hasOwn(modelsMap, normalized)) return modelsMap[normalized];
  return null;
}

function lookupCustomRate(modelName, canonicalKey, tier, overrides) {
  const tierMap = overrides?.[tier];
  if (!tierMap || typeof tierMap !== 'object') return null;
  const candidate = (canonicalKey && Object.hasOwn(tierMap, canonicalKey) ? tierMap[canonicalKey] : null)
    ?? (Object.hasOwn(tierMap, modelName) ? tierMap[modelName] : null)
    ?? (Object.hasOwn(tierMap, normalizePricingLookupKey(modelName)) ? tierMap[normalizePricingLookupKey(modelName)] : null);

  if (!Array.isArray(candidate) || (candidate.length !== 4 && candidate.length !== 5)) return null;
  return candidate.length === 4 ? [...candidate, null] : candidate;
}

export function convertCurrency(usd, { currency = 'USD', fxRate = 7.2 } = {}) {
  if (typeof usd !== 'number' || !Number.isFinite(usd)) return null;
  if (currency === 'CNY') {
    const rate = typeof fxRate === 'number' && Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 7.2;
    return usd * rate;
  }
  return usd;
}

export function formatCurrency(usd, { currency = 'USD', fxRate = 7.2 } = {}) {
  const amount = convertCurrency(usd, { currency, fxRate });
  if (amount === null || amount < 0) return '—';
  const symbol = currency === 'CNY' ? '¥' : '$';
  if (amount > 0 && amount < 0.01) return `<${symbol}0.01`;
  if (amount >= 100) return `${symbol}${amount.toFixed(0)}`;
  return `${symbol}${amount.toFixed(2)}`;
}

/**
 * Estimate cost and cache savings for a single request or aggregated model row.
 *
 * @param {object} row
 * @param {object} [opts]
 * @returns {object|null}
 */
export function estimateCost(row, {
  official = null,
  overrides = null,
  basis = 'custom',
  contextLimit = DEFAULT_CONTEXT_LIMIT,
  writeTtl = '30m',
  currency = 'USD',
  fxRate = 7.2,
  date = undefined,
  resolveModel = null,
} = {}) {
  if (!row || typeof row !== 'object' || row.kind) return null;
  const modelName = typeof row.model === 'string' ? row.model.trim() : '';
  if (!modelName) return null;

  const tier = PRICING_TIERS.includes(row.tier) ? row.tier : 'standard';
  const output = nonNegNumber(row.outputTokens ?? row.output ?? 0);
  const cached = nonNegNumber(row.cachedTokens ?? row.cacheReadTokens ?? row.cacheRead ?? row.cached ?? 0);
  const writes = resolveWriteCounts(row, writeTtl);
  if (output === null || cached === null || !writes) return null;

  const writeTotal = writes[0] + writes[1];
  let uncached;
  let totalInput;

  if (row.uncached !== undefined || row.uncachedInputTokens !== undefined) {
    uncached = nonNegNumber(row.uncached ?? row.uncachedInputTokens);
    if (uncached === null) return null;
    totalInput = uncached + cached + writeTotal;
  } else {
    const rawInput = nonNegNumber(row.inputTokens ?? row.input ?? 0);
    if (rawInput === null) return null;
    if (row.inputIncludesCache === true) {
      if (rawInput < cached + writeTotal) return null;
      uncached = rawInput - cached - writeTotal;
      totalInput = rawInput;
    } else {
      uncached = rawInput;
      totalInput = rawInput + cached + writeTotal;
    }
  }

  const officialEntry = lookupOfficialEntry(modelName, official, resolveModel, date);
  const canonicalKey = officialEntry?.key || normalizePricingLookupKey(modelName) || modelName;

  const customRate = basis === 'official'
    ? null
    : lookupCustomRate(modelName, canonicalKey, tier, overrides);

  const reqs = typeof row.requests === 'number' && Number.isFinite(row.requests) && row.requests > 0
    ? row.requests
    : 1;
  const effectiveThreshold = Number.isFinite(officialEntry?.longAt) && officialEntry.longAt > 0
    ? officialEntry.longAt
    : (Number.isFinite(contextLimit) && contextLimit > 0 ? contextLimit : DEFAULT_CONTEXT_LIMIT);

  const avgInput = totalInput / reqs;
  const isLongContext = avgInput > effectiveThreshold;

  const officialTierBand = officialEntry?.tiers?.[tier] ?? officialEntry?.tiers?.standard ?? null;
  const officialRate = officialTierBand
    ? (isLongContext && Array.isArray(officialTierBand.long) ? officialTierBand.long : officialTierBand.short)
    : null;

  const rate = customRate || officialRate;
  if (!rate) return null;

  const counts = [uncached, output, cached, writes[0], writes[1]];
  // If any non-zero token bucket has a null/missing rate, cannot price accurately.
  if (counts.some((n, i) => n > 0 && !validRateValue(rate[i]))) {
    return null;
  }

  const inputUsd = (uncached * (rate[0] ?? 0)) / 1e6;
  const outputUsd = (output * (rate[1] ?? 0)) / 1e6;
  const cacheReadUsd = (cached * (rate[2] ?? 0)) / 1e6;
  const cacheWriteUsd = ((writes[0] * (rate[3] ?? 0)) + (writes[1] * (rate[4] ?? 0))) / 1e6;
  const totalUsd = inputUsd + outputUsd + cacheReadUsd + cacheWriteUsd;

  const savedUsd = cached > 0 && validRateValue(rate[0]) && validRateValue(rate[2])
    ? (cached * Math.max(0, rate[0] - rate[2])) / 1e6
    : 0;

  return {
    totalUsd,
    inputUsd,
    outputUsd,
    cacheReadUsd,
    cacheWriteUsd,
    savedUsd,
    totalDisplay: convertCurrency(totalUsd, { currency, fxRate }),
    savedDisplay: convertCurrency(savedUsd, { currency, fxRate }),
    currency,
    fxRate,
    tier,
    isLongContext,
    source: customRate ? 'custom' : 'official',
    rateKey: canonicalKey,
    rate: [...rate],
    estimated: true,
  };
}
