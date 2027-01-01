// Official Gemini + 3p baseline pricing catalog and safe allowlisted HTTPS sync.
// Zero third-party dependencies. Never sends credentials or user telemetry.
import { mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PRICING_TIERS } from '../../../shared/constants.mjs';

export const OFFICIAL_GEMINI_PRICING_URL = 'https://aistudio.google.com/docs/pricing';
export const ALLOWED_PRICING_PATHS = new Map([
  ['aistudio.google.com', '/docs/pricing'],
  ['ai.google.dev', '/gemini-api/docs/pricing'],
]);

export const MAX_PRICING_DOC_BYTES = 512 * 1024;
export const MAX_CACHE_BYTES = 64 * 1024;
export const MIN_VALID_CATALOG_MODELS = 4;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 2;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const BASE_RETRY_MS = 15 * 60 * 1000;
const MAX_RETRY_MS = 6 * 60 * 60 * 1000;

const MAX_DYNAMIC_PRICE_RULES = 64;
const MAX_INPUT_RATE_USD = 200;
const MAX_OUTPUT_RATE_USD = 500;
const EXCLUDED_DYNAMIC_MEDIA_RE = /\b(?:tts|image|live|transcribe|omni|embedding|lyria|genie|decision|robotics|nano-banana)\b/;
const EXCLUDED_SECTION_RE = /\b(?:tts|image|live|transcribe|omni|embedding|lyria|genie|decision|robotics|nano[\s-]*banana|gemma)\b/i;
const STORAGE_OR_NON_TOKEN_RE = /storage price|per hour|per image|per 10s|per 1,000|\/min\b|requests? per/i;
const DYNAMIC_SUFFIX_RE = /-(?:n|xhigh|extra-high|extrahigh|extra|high|medium|low|max|thinking|trial|tiered|orchestrator)$/;

const MONTHS = new Map([
  ['january', '01'], ['february', '02'], ['march', '03'], ['april', '04'],
  ['may', '05'], ['june', '06'], ['july', '07'], ['august', '08'],
  ['september', '09'], ['october', '10'], ['november', '11'], ['december', '12'],
]);

// Tier multipliers relative to standard paid-tier rates.
export const TIER_MULTIPLIERS = Object.freeze({
  standard: 1.0,
  fast: 1.5,
  ultrafast: 2.0,
  batch: 0.5,
  flex: 0.5,
});

function cleanText(value, max = 128) {
  return typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max)
    : '';
}

function countOrNull(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

function roundRate(value) {
  if (value === null || value === undefined) return null;
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function normalizePricingDay(date) {
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date.trim())) return date.trim().slice(0, 10);
  if (date instanceof Date && Number.isFinite(date.getTime())) return date.toISOString().slice(0, 10);
  if (typeof date === 'number' && Number.isFinite(date)) return new Date(date).toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

/**
 * Normalize a model name or slug into a canonical lookup key without
 * effort/tier suffixes.
 */
export function normalizePricingLookupKey(value) {
  let s = cleanText(value, 128).toLowerCase();
  if (!s) return '';
  s = s
    .replace(/^word\//, '')
    .replace(/@(?:default|\d{8})(?=$|[-_\s()])/g, '')
    .replace(/(\d)[._-](\d)/g, '$1.$2')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '');
  for (let i = 0; i < 4; i++) {
    const next = s.replace(DYNAMIC_SUFFIX_RE, '');
    if (next === s) break;
    s = next;
  }
  return s;
}

// Verified baseline reference rates in USD per 1M tokens.
// Format: [input, output, cacheRead, cacheWrite30m, cacheWrite12h]
export const BUILTIN_PRICE_RULES = Object.freeze([
  // Gemini 4 family
  {
    key: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    provider: 'google',
    test: (s) => /gemini[-._\s]*(?:4[-._\s]*)?hydrogen(?![a-z0-9])|gemini-flash-worker|model_placeholder_m(?:432|433|434|525|526|527|528|529|530|531|578|669)\b/.test(s),
    input: 1.50, output: 7.50, cacheRead: 0.075, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-helium',
    label: 'Gemini 4 Helium',
    provider: 'google',
    test: (s) => /gemini[-._\s]*(?:4[-._\s]*)?helium(?![a-z0-9])|model_placeholder_m(?:556|557|558|559)\b/.test(s),
    input: 1.50, output: 7.50, cacheRead: 0.075, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    provider: 'google',
    test: (s) => /gemini[-._\s]*(?:4[-._\s]*)?neon(?![a-z0-9])|orchestrator[-._\s()]*neon|model_placeholder_m(?:465|466|467|468|532|533|534|535|536|537)\b/.test(s),
    input: 3.00, output: 15.00, cacheRead: 0.15, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-4-argon',
    label: 'Gemini 4 Argon',
    provider: 'google',
    test: (s) => /gemini[-._\s]*(?:4[-._\s]*)?argon(?![a-z0-9])|orchestrator[-._\s()]*argon|gemini-pro-orchestrator-g1-pro|model_placeholder_m(?:417|418|419|681)\b/.test(s),
    input: 2.00, output: 10.00, cacheRead: 0.10, cacheWrite30m: 0, cacheWrite12h: 0,
    scheduledFrom: '2026-12-01',
    scheduled: { input: 4.00, output: 20.00, cacheRead: 0.20, cacheWrite30m: 0, cacheWrite12h: 0 },
  },
  {
    key: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    provider: 'google',
    test: (s) => /gemini[-._\s]*(?:4[-._\s]*)?carbon(?![a-z0-9])|orchestrator|model_placeholder_m(?:420|421|427|437|438|667|668|670)\b/.test(s),
    input: 2.00, output: 10.00, cacheRead: 0.10, cacheWrite30m: 0, cacheWrite12h: 0,
    scheduledFrom: '2026-12-01',
    scheduled: { input: 4.00, output: 20.00, cacheRead: 0.20, cacheWrite30m: 0, cacheWrite12h: 0 },
  },

  // Gemini 3.x / 2.5 / 2.0 family
  {
    key: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    provider: 'google',
    test: (s) => /gemini[-._\s]*3[._-]5[-._\s]*flash[-._\s]*lite/.test(s),
    input: 0.30, output: 2.50, cacheRead: 0.03, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash-Lite',
    provider: 'google',
    test: (s) => /gemini[-._\s]*3[._-]1[-._\s]*flash[-._\s]*lite/.test(s),
    input: 0.25, output: 1.50, cacheRead: 0.025, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash-Lite',
    provider: 'google',
    test: (s) => /gemini[-._\s]*2[._-]5[-._\s]*flash[-._\s]*lite/.test(s),
    input: 0.10, output: 0.40, cacheRead: 0.01, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    provider: 'google',
    test: (s) => /gemini[-._\s]*3[._-][678][-._\s]*flash(?!\s*[-._]?\s*lite\b)|model_placeholder_m(?:71|72|73|124|196|264|265|266|298|299|300|317|318|319|320|322)\b/.test(s),
    input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite30m: 0, cacheWrite12h: 0,
    scheduledFrom: '2027-01-01',
    scheduled: { input: 1.50, output: 7.50, cacheRead: 0.15, cacheWrite30m: 0, cacheWrite12h: 0 },
  },
  {
    key: 'gemini-3.5-flash',
    label: 'Gemini 3.5 Flash',
    provider: 'google',
    test: (s) => /gemini[-._\s]*3[._-]5[-._\s]*flash(?!\s*[-._]?\s*lite\b)|gemini-3-flash-agent|model_placeholder_m(?:20|84|132|133|149|187)\b/.test(s),
    input: 1.50, output: 9.00, cacheRead: 0.15, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-3-flash',
    label: 'Gemini 3 Flash',
    provider: 'google',
    test: (s) => /gemini[-._\s]*3[-._\s]*flash(?!\s*[-._]?\s*lite\b)|model_placeholder_m47\b/.test(s),
    input: 0.50, output: 3.00, cacheRead: 0.05, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    provider: 'google',
    test: (s) => /gemini[-._\s]*2[._-]5[-._\s]*flash(?!\s*[-._]?\s*lite\b)|model_placeholder_m(?:50|198)\b/.test(s),
    input: 0.30, output: 2.50, cacheRead: 0.03, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-2.0-flash',
    label: 'Gemini 2.0 Flash',
    provider: 'google',
    test: (s) => /gemini[-._\s]*2[._-]0[-._\s]*flash(?!\s*[-._]?\s*lite\b)/.test(s),
    input: 0.10, output: 0.40, cacheRead: 0.025, cacheWrite30m: 0, cacheWrite12h: 0,
  },
  {
    key: 'gemini-3.1-pro',
    label: 'Gemini 3.1 Pro',
    provider: 'google',
    test: (s) => /gemini[-._\s]*3(?:[._-]1)?[-._\s]*pro|model_placeholder_m36\b/.test(s),
    input: 2.00, output: 12.00, cacheRead: 0.20, cacheWrite30m: 0, cacheWrite12h: 0,
    longAt: 200_000,
    long: { input: 4.00, output: 18.00, cacheRead: 0.40, cacheWrite30m: 0, cacheWrite12h: 0 },
  },
  {
    key: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    provider: 'google',
    test: (s) => /gemini[-._\s]*2[._-]5[-._\s]*pro|model_placeholder_m(?:18|148)\b/.test(s),
    input: 1.25, output: 10.00, cacheRead: 0.125, cacheWrite30m: 0, cacheWrite12h: 0,
    longAt: 200_000,
    long: { input: 2.50, output: 15.00, cacheRead: 0.25, cacheWrite30m: 0, cacheWrite12h: 0 },
  },

  // Anthropic Claude (3p)
  {
    key: 'claude-opus-5.5',
    label: 'Claude Opus 5.5',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:opus[-._\s]*5[._-]5|5[._-]5[-._\s]*opus)(?!\.[0-9]|[_-][0-9](?![0-9]))|model_placeholder_m(?:368|400|401|402|406)\b/.test(s),
    input: 4.00, output: 20.00, cacheRead: 0.20, cacheWrite30m: 5.00, cacheWrite12h: 8.00,
  },
  {
    key: 'claude-opus',
    label: 'Claude Opus 4.6',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:opus[-._\s]*(?:4[._-][5678]|5(?:[._-]0)?)|(?:4[._-][5678]|5(?:[._-]0)?)[-._\s]*opus)(?!\.[0-9]|[_-][0-9](?![0-9]))|model_placeholder_m(?:11|12|26|254)\b/.test(s),
    input: 5.00, output: 25.00, cacheRead: 0.50, cacheWrite30m: 6.25, cacheWrite12h: 10.00,
  },
  {
    key: 'claude-opus-legacy',
    label: 'Claude Opus 4.1',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:opus[-._\s]*(?:3(?:[._-]0)?|4(?:[._-][01])?)|(?:3(?:[._-]0)?|4(?:[._-][01])?)[-._\s]*opus)(?!\.[0-9]|[_-][0-9](?![0-9]))/.test(s),
    input: 15.00, output: 75.00, cacheRead: 1.50, cacheWrite30m: 18.75, cacheWrite12h: 30.00,
  },
  {
    key: 'claude-sonnet-5.5',
    label: 'Claude Sonnet 5.5',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:sonnet[-._\s]*5[._-]5|5[._-]5[-._\s]*sonnet)(?!\.[0-9]|[_-][0-9](?![0-9]))|model_placeholder_m(?:377|403|404|405|407)\b/.test(s),
    input: 2.00, output: 10.00, cacheRead: 0.10, cacheWrite30m: 2.50, cacheWrite12h: 4.00,
  },
  {
    key: 'claude-sonnet-5',
    label: 'Claude Sonnet 5',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:sonnet[-._\s]*5(?:[._-]0)?|5(?:[._-]0)?[-._\s]*sonnet)(?!\.[0-9]|[_-][0-9](?![0-9]))/.test(s),
    input: 2.00, output: 10.00, cacheRead: 0.20, cacheWrite30m: 2.50, cacheWrite12h: 4.00,
  },
  {
    key: 'claude-sonnet',
    label: 'Claude Sonnet 4.6',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:sonnet[-._\s]*(?:4(?:[._-][567])?|3[._-][57])|(?:4(?:[._-][567])?|3[._-][57])[-._\s]*sonnet)(?!\.[0-9]|[_-][0-9](?![0-9]))|model_placeholder_m35\b/.test(s),
    input: 3.00, output: 15.00, cacheRead: 0.30, cacheWrite30m: 3.75, cacheWrite12h: 6.00,
    longAt: 200_000,
    long: { input: 6.00, output: 22.50, cacheRead: 0.60, cacheWrite30m: 7.50, cacheWrite12h: 12.00 },
  },
  {
    key: 'claude-haiku-5.5',
    label: 'Claude Haiku 5.5',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:haiku[-._\s]*5[._-]5|5[._-]5[-._\s]*haiku)(?!\.[0-9]|[_-][0-9](?![0-9]))/.test(s),
    input: 0.10, output: 0.50, cacheRead: 0.01, cacheWrite30m: 0.125, cacheWrite12h: 0.20,
    longAt: 100_000,
    long: { input: 0.50, output: 2.50, cacheRead: 0.05, cacheWrite30m: 0.625, cacheWrite12h: 1.00 },
  },
  {
    key: 'claude-haiku-3.5',
    label: 'Claude Haiku 3.5',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:haiku[-._\s]*3[._-]5|3[._-]5[-._\s]*haiku)(?!\.[0-9]|[_-][0-9](?![0-9]))/.test(s),
    input: 0.80, output: 4.00, cacheRead: 0.08, cacheWrite30m: 1.00, cacheWrite12h: 1.60,
  },
  {
    key: 'claude-haiku',
    label: 'Claude Haiku 4.5',
    provider: 'anthropic',
    test: (s) => /claude[-._\s]*(?:haiku[-._\s]*4[._-]5|4[._-]5[-._\s]*haiku)(?!\.[0-9]|[_-][0-9](?![0-9]))/.test(s),
    input: 1.00, output: 5.00, cacheRead: 0.10, cacheWrite30m: 1.25, cacheWrite12h: 2.00,
  },

  // OpenAI / 3p models
  {
    key: 'gpt-5.4-nano',
    label: 'GPT-5.4 Nano',
    provider: 'openai',
    test: (s) => /^gpt-5\.4-nano(?:-|$)/.test(s),
    input: 0.20, output: 1.25, cacheRead: 0.02, cacheWrite30m: 0.20, cacheWrite12h: 0.20,
  },
  {
    key: 'gpt-5.4-mini',
    label: 'GPT-5.4 Mini',
    provider: 'openai',
    test: (s) => /^gpt-5\.4-mini(?:-|$)/.test(s),
    input: 0.75, output: 4.50, cacheRead: 0.075, cacheWrite30m: 0.75, cacheWrite12h: 0.75,
  },
  {
    key: 'gpt-5.4',
    label: 'GPT-5.4',
    provider: 'openai',
    test: (s) => /^gpt-5\.4(?:-|$)/.test(s),
    input: 2.50, output: 15.00, cacheRead: 0.25, cacheWrite30m: 2.50, cacheWrite12h: 2.50,
    longAt: 272_000,
    long: { input: 5.00, output: 22.50, cacheRead: 0.50, cacheWrite30m: 5.00, cacheWrite12h: 5.00 },
  },
  {
    key: 'gpt-5-mini',
    label: 'GPT-5 Mini',
    provider: 'openai',
    test: (s) => /^gpt-5-mini(?:-|$)/.test(s),
    input: 0.25, output: 2.00, cacheRead: 0.025, cacheWrite30m: 0.25, cacheWrite12h: 0.25,
  },
  {
    key: 'gpt-5',
    label: 'GPT-5',
    provider: 'openai',
    test: (s) => /^gpt-5(?:-|$)/.test(s),
    input: 1.25, output: 10.00, cacheRead: 0.125, cacheWrite30m: 1.25, cacheWrite12h: 1.25,
  },
  {
    key: 'gpt-4.1',
    label: 'GPT-4.1',
    provider: 'openai',
    test: (s) => /^gpt-4\.1(?:-|$)/.test(s),
    input: 2.00, output: 8.00, cacheRead: 0.50, cacheWrite30m: 2.00, cacheWrite12h: 2.00,
  },
  {
    key: 'gpt-4o',
    label: 'GPT-4o',
    provider: 'openai',
    test: (s) => /^gpt-4o(?:-|$)/.test(s),
    input: 2.50, output: 10.00, cacheRead: 1.25, cacheWrite30m: 2.50, cacheWrite12h: 2.50,
  },
  {
    key: 'o3-pro',
    label: 'o3-pro',
    provider: 'openai',
    test: (s) => /^o3-pro(?:-|$)/.test(s),
    input: 20.00, output: 80.00, cacheRead: 5.00, cacheWrite30m: 20.00, cacheWrite12h: 20.00,
  },
  {
    key: 'o3',
    label: 'o3',
    provider: 'openai',
    test: (s) => /^o3(?:-|$)/.test(s),
    input: 2.00, output: 8.00, cacheRead: 0.50, cacheWrite30m: 2.00, cacheWrite12h: 2.00,
  },
  {
    key: 'o4-mini',
    label: 'o4-mini',
    provider: 'openai',
    test: (s) => /^o4-mini(?:-|$)/.test(s),
    input: 1.10, output: 4.40, cacheRead: 0.275, cacheWrite30m: 1.10, cacheWrite12h: 1.10,
  },
]);

function toRateTuple(rateObj) {
  return [
    roundRate(rateObj.input),
    roundRate(rateObj.output),
    roundRate(rateObj.cacheRead ?? 0),
    roundRate(rateObj.cacheWrite30m ?? rateObj.cacheWrite ?? 0),
    roundRate(rateObj.cacheWrite12h ?? rateObj.cacheWrite ?? 0),
  ];
}

function scaleTuple(tuple, mult) {
  return tuple.map((v) => (v === null || v === undefined ? null : roundRate(v * mult)));
}

function applyScheduledCutover(rule, day) {
  if (rule.scheduledFrom && rule.scheduled && day >= rule.scheduledFrom) {
    return { ...rule, ...rule.scheduled };
  }
  return rule;
}

export function ruleToModelEntry(rule, day) {
  const active = applyScheduledCutover(rule, day);
  const shortTuple = toRateTuple(active);
  const longTuple = active.long ? toRateTuple(active.long) : null;
  const tiers = {};
  for (const tier of PRICING_TIERS) {
    const mult = TIER_MULTIPLIERS[tier] ?? 1.0;
    tiers[tier] = {
      short: scaleTuple(shortTuple, mult),
      ...(longTuple ? { long: scaleTuple(longTuple, mult) } : {}),
    };
  }
  return {
    key: active.key,
    label: active.label || active.key,
    provider: active.provider || 'google',
    longAt: active.longAt ?? null,
    tiers,
  };
}

/**
 * Enforce strict HTTPS allowlist for official Gemini pricing fetches.
 */
export function assertSafePricingUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    throw Object.assign(new Error('Invalid pricing URL'), { code: 'INVALID_URL' });
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Pricing URL must use HTTPS'), { code: 'UNSAFE_PROTOCOL' });
  }
  const host = parsed.hostname.toLowerCase();
  const allowedPathPrefix = ALLOWED_PRICING_PATHS.get(host);
  if (!allowedPathPrefix || parsed.port !== '' || parsed.username !== '' || parsed.password !== '') {
    throw Object.assign(new Error('Pricing URL host is not allowlisted'), { code: 'UNSAFE_HOST' });
  }
  if (!parsed.pathname.startsWith(allowedPathPrefix)) {
    throw Object.assign(new Error('Pricing URL path is not allowlisted'), { code: 'UNSAFE_PATH' });
  }
  return parsed.toString();
}

const validRate = (value, max) => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max;
const validCacheRate = (value, maxInput) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maxInput;

function sanitizeRateTier(tier) {
  if (!tier || typeof tier !== 'object' || Array.isArray(tier)) return null;
  if (!validRate(tier.input, MAX_INPUT_RATE_USD) || !validRate(tier.output, MAX_OUTPUT_RATE_USD)) return null;
  const cacheRead = tier.cacheRead === undefined || tier.cacheRead === null ? 0 : tier.cacheRead;
  if (!validCacheRate(cacheRead, tier.input)) return null;
  return { input: tier.input, output: tier.output, cacheRead, cacheWrite30m: 0, cacheWrite12h: 0 };
}

/**
 * Validate and sanitize a single dynamic Gemini pricing entry from cache or
 * official documentation. Rejects malformed, non-Gemini, or out-of-bounds data.
 */
export function sanitizeDynamicPricingRule(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const key = normalizePricingLookupKey(entry.key || '');
  if (!/^gemini-[a-z0-9][a-z0-9._-]{1,63}$/.test(key) || EXCLUDED_DYNAMIC_MEDIA_RE.test(key)) return null;

  const base = sanitizeRateTier(entry);
  if (!base) return null;

  const rawMatchKeys = Array.isArray(entry.matchKeys) ? entry.matchKeys : [key];
  const matchKeys = [];
  const seen = new Set();
  const addKey = (candidate) => {
    const norm = normalizePricingLookupKey(candidate);
    if (!/^gemini-[a-z0-9][a-z0-9._-]{1,63}$/.test(norm) || EXCLUDED_DYNAMIC_MEDIA_RE.test(norm) || seen.has(norm)) return;
    if (matchKeys.length >= 16) return;
    seen.add(norm);
    matchKeys.push(norm);
  };
  addKey(key);
  for (const item of rawMatchKeys) addKey(item);
  if (!matchKeys.length) return null;

  const out = {
    key,
    label: cleanText(entry.label || key, 64) || key,
    provider: 'google',
    matchKeys,
    ...base,
  };
  if (entry.longAt !== undefined && entry.long !== undefined) {
    const longAt = countOrNull(entry.longAt);
    const longTier = sanitizeRateTier(entry.long);
    if (longAt !== null && longAt >= 10_000 && longAt <= 10_000_000 && longTier) {
      out.longAt = longAt;
      out.long = longTier;
    }
  }
  if (typeof entry.scheduledFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.scheduledFrom) && entry.scheduled !== undefined) {
    const scheduledTier = sanitizeRateTier(entry.scheduled);
    if (scheduledTier) {
      out.scheduledFrom = entry.scheduledFrom;
      out.scheduled = scheduledTier;
    }
  }
  return out;
}

function decodeHtmlText(raw) {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[a-z][a-z0-9]*(?:\s[^>]*)?>/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\\+/g, '\n');
}

function parseMonthDayYear(text) {
  const m = String(text || '').match(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),\s*(20\d{2})\b/i);
  if (!m) return null;
  const month = MONTHS.get(m[1].toLowerCase());
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (!month || !Number.isInteger(day) || day < 1 || day > 31) return null;
  const iso = `${year}-${month}-${String(day).padStart(2, '0')}`;
  const check = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(check.getTime()) || check.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

function parseTokenThreshold(text) {
  const m = String(text || '').match(/>\s*(\d+(?:\.\d+)?)\s*([km])\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  const mult = m[2].toLowerCase() === 'm' ? 1_000_000 : 1_000;
  const tokens = Math.round(n * mult);
  return Number.isSafeInteger(tokens) && tokens >= 10_000 && tokens <= 10_000_000 ? tokens : null;
}

function parseUsdTokenRate(clause) {
  const m = String(clause || '').match(/\$(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const value = Number(m[1]);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function parseRateCell(rawCell, { isCache = false } = {}) {
  const decoded = decodeHtmlText(rawCell);
  const trimmed = decoded.replace(/\s+/g, ' ').trim();
  if (!trimmed || /^not (?:available|applicable)\b/i.test(trimmed)) {
    return isCache ? { base: 0 } : null;
  }

  const clauses = decoded
    .split(/\r?\n|(?<=\.)\s+(?=\$)/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  let base = null;
  let longAt = null;
  let longRate = null;
  let scheduledFrom = null;
  let scheduledRate = null;

  for (const clause of clauses) {
    if (STORAGE_OR_NON_TOKEN_RE.test(clause)) continue;
    if (/\(audio\)/i.test(clause) && !/\btext\b/i.test(clause)) continue;
    const rate = parseUsdTokenRate(clause);
    if (rate === null) continue;

    if (/\bstarting\b/i.test(clause)) {
      const iso = parseMonthDayYear(clause);
      if (iso && scheduledRate === null) {
        scheduledFrom = iso;
        scheduledRate = rate;
        continue;
      }
    }
    if (/prompts?\s*>/i.test(clause)) {
      const threshold = parseTokenThreshold(clause);
      if (threshold !== null && longRate === null) {
        longAt = threshold;
        longRate = rate;
        continue;
      }
    }
    if (base === null) {
      base = rate;
    }
  }

  if (base === null) return isCache ? { base: 0 } : null;
  return {
    base,
    ...(longAt !== null && longRate !== null ? { longAt, longRate } : {}),
    ...(scheduledFrom !== null && scheduledRate !== null ? { scheduledFrom, scheduledRate } : {}),
  };
}

function extractFirstStandardTable(section) {
  const tableMatch = section.match(/<table>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return null;
  const beforeTable = section.slice(0, tableMatch.index);
  const lastLines = beforeTable.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join(' ');
  if (/\b(?:batch|flex|priority)\b/i.test(lastLines) && !/\bstandard\b/i.test(lastLines)) return null;

  const tableHtml = tableMatch[1];
  const rows = [];
  for (const trMatch of tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [];
    for (const cellMatch of trMatch[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)) {
      cells.push(cellMatch[1]);
    }
    if (cells.length >= 2) rows.push(cells);
  }
  return rows.length ? rows : null;
}

/**
 * Parse official Google Gemini API pricing markdown into validated dynamic pricing entries.
 */
export function parseOfficialGeminiPricingMarkdown(markdown) {
  if (typeof markdown !== 'string' || !markdown || markdown.length > MAX_PRICING_DOC_BYTES) return [];

  const sections = markdown.split(/\r?\n(?=##\s)/);
  const entries = [];
  const seenKeys = new Set();

  for (const section of sections) {
    const firstNewline = section.indexOf('\n');
    const heading = (firstNewline === -1 ? section : section.slice(0, firstNewline)).trim();
    const headMatch = heading.match(/^##\s+(.+?)(?:\s*\{#([^}]+)\})?\s*$/);
    if (!headMatch) continue;

    const rawTitle = headMatch[1].replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
    const anchor = (headMatch[2] || '').trim().toLowerCase();
    if (!/^gemini\b/i.test(rawTitle) && !/^gemini-/i.test(anchor)) continue;
    if (EXCLUDED_SECTION_RE.test(rawTitle) || EXCLUDED_SECTION_RE.test(anchor)) continue;

    const rows = extractFirstStandardTable(section);
    if (!rows) continue;

    const headerCells = rows[0].map((cell) => decodeHtmlText(cell).replace(/\s+/g, ' ').trim());
    let paidCol = headerCells.findIndex((h) => /paid tier/i.test(h));
    if (paidCol < 0) paidCol = headerCells.length >= 3 ? 2 : 1;

    const findRow = (labelRe) => rows.find((cells) => labelRe.test(decodeHtmlText(cells[0]).replace(/\s+/g, ' ').trim()));
    const inputRow = findRow(/^input price\b/i);
    const outputRow = findRow(/^output price\b/i);
    const cacheRow = findRow(/^context caching price\b/i);
    if (!inputRow || !outputRow) continue;

    const inputParsed = parseRateCell(inputRow[paidCol] ?? inputRow[inputRow.length - 1]);
    const outputParsed = parseRateCell(outputRow[paidCol] ?? outputRow[outputRow.length - 1]);
    if (!inputParsed || !outputParsed) continue;
    const cacheParsed = cacheRow
      ? parseRateCell(cacheRow[paidCol] ?? cacheRow[cacheRow.length - 1], { isCache: true })
      : { base: 0 };

    const tablePos = section.search(/<table\b/i);
    const intro = section.slice(0, tablePos > 0 ? Math.min(tablePos, 900) : 900);
    const slugs = [];
    for (const slugMatch of intro.matchAll(/`([a-z0-9][a-z0-9._-]+)`/gi)) {
      const slug = slugMatch[1].toLowerCase();
      if (/^gemini-/i.test(slug) && !EXCLUDED_SECTION_RE.test(slug)) slugs.push(slug);
    }

    const canonicalKey = normalizePricingLookupKey(slugs[0] || anchor || rawTitle);
    if (!canonicalKey || seenKeys.has(canonicalKey)) continue;

    const matchKeys = [];
    for (const candidate of [...slugs, anchor, rawTitle]) {
      const norm = normalizePricingLookupKey(candidate);
      if (!norm) continue;
      matchKeys.push(norm);
      if (norm.endsWith('-preview') && norm.length > 15) {
        matchKeys.push(norm.slice(0, -'-preview'.length));
      }
    }

    const candidateRule = {
      key: canonicalKey,
      label: rawTitle,
      matchKeys,
      input: inputParsed.base,
      output: outputParsed.base,
      cacheRead: cacheParsed?.base ?? 0,
      cacheWrite30m: 0,
      cacheWrite12h: 0,
    };

    const longAt = inputParsed.longAt ?? outputParsed.longAt ?? cacheParsed?.longAt ?? null;
    if (longAt !== null && (inputParsed.longRate !== undefined || outputParsed.longRate !== undefined)) {
      candidateRule.longAt = longAt;
      candidateRule.long = {
        input: inputParsed.longRate ?? inputParsed.base,
        output: outputParsed.longRate ?? outputParsed.base,
        cacheRead: cacheParsed?.longRate ?? cacheParsed?.base ?? 0,
        cacheWrite30m: 0,
        cacheWrite12h: 0,
      };
    }

    const scheduledFrom = inputParsed.scheduledFrom || outputParsed.scheduledFrom || cacheParsed?.scheduledFrom || null;
    if (scheduledFrom && (inputParsed.scheduledRate !== undefined || outputParsed.scheduledRate !== undefined)) {
      candidateRule.scheduledFrom = scheduledFrom;
      candidateRule.scheduled = {
        input: inputParsed.scheduledRate ?? inputParsed.base,
        output: outputParsed.scheduledRate ?? outputParsed.base,
        cacheRead: cacheParsed?.scheduledRate ?? cacheParsed?.base ?? 0,
        cacheWrite30m: 0,
        cacheWrite12h: 0,
      };
    }

    const sanitized = sanitizeDynamicPricingRule(candidateRule);
    if (!sanitized) continue;
    seenKeys.add(sanitized.key);
    entries.push(sanitized);
    if (entries.length >= MAX_DYNAMIC_PRICE_RULES) break;
  }

  return entries;
}

async function readBoundedResponseText(response, maxBytes = MAX_PRICING_DOC_BYTES) {
  const contentLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw Object.assign(new Error('Pricing document exceeds byte budget'), { code: 'RESPONSE_TOO_LARGE' });
  }
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          throw Object.assign(new Error('Pricing document exceeds byte budget'), { code: 'RESPONSE_TOO_LARGE' });
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    return Buffer.concat(chunks, total).toString('utf8');
  }
  if (typeof response.arrayBuffer === 'function') {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw Object.assign(new Error('Pricing document exceeds byte budget'), { code: 'RESPONSE_TOO_LARGE' });
    }
    return buf.toString('utf8');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw Object.assign(new Error('Pricing document exceeds byte budget'), { code: 'RESPONSE_TOO_LARGE' });
  }
  return text;
}

/**
 * Fetch and parse official Gemini pricing markdown with strict allowlist,
 * redirect validation, timeout, and response byte bounds.
 */
export async function fetchOfficialGeminiPricing({
  url = OFFICIAL_GEMINI_PRICING_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
  maxBytes = MAX_PRICING_DOC_BYTES,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw Object.assign(new Error('Fetch API unavailable'), { code: 'FETCH_UNAVAILABLE' });
  }
  let currentUrl = assertSafePricingUrl(url);
  let response = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
    response = await fetchImpl(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: {
        Accept: 'text/markdown, text/plain;q=0.9',
      },
      ...(signal ? { signal } : {}),
    });

    const status = Number(response?.status || 0);
    if (status >= 300 && status < 400) {
      const location = response.headers?.get?.('location');
      if (!location || hop === MAX_REDIRECTS) {
        throw Object.assign(new Error('Too many or empty redirects'), { code: 'UNSAFE_REDIRECT' });
      }
      currentUrl = assertSafePricingUrl(new URL(location, currentUrl).toString());
      continue;
    }
    if (status !== 200) {
      throw Object.assign(new Error(`Unexpected HTTP status ${status}`), { code: 'HTTP_ERROR', status });
    }
    break;
  }

  const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
  if (contentType && !/^text\/(?:markdown|plain)\b/.test(contentType)) {
    throw Object.assign(new Error('Unexpected pricing content type'), { code: 'UNEXPECTED_CONTENT_TYPE' });
  }

  const markdown = await readBoundedResponseText(response, maxBytes);
  const models = parseOfficialGeminiPricingMarkdown(markdown);
  if (models.length < MIN_VALID_CATALOG_MODELS) {
    throw Object.assign(new Error('Parsed pricing catalog failed minimum model count check'), { code: 'INSUFFICIENT_MODELS' });
  }
  return { source: currentUrl, models };
}

async function readBoundedFile(file, maxBytes = MAX_CACHE_BYTES) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (info.size > maxBytes) {
      throw Object.assign(new Error('Pricing cache exceeds read budget'), { code: 'CACHE_TOO_LARGE' });
    }
    const buf = Buffer.allocUnsafe(info.size);
    let offset = 0;
    while (offset < info.size) {
      const { bytesRead } = await handle.read(buf, offset, info.size - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return buf.subarray(0, offset).toString('utf8');
  } finally {
    await handle.close();
  }
}

export async function atomicWriteJson(file, payload) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await rename(temp, file);
  } catch (err) {
    try { await unlink(temp); } catch {}
    throw err;
  }
}

/**
 * Manages built-in baseline rates + synced official Gemini pricing with atomic disk cache.
 */
export class PricingCatalog {
  constructor({
    cacheFile = null,
    url = OFFICIAL_GEMINI_PRICING_URL,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    ttlMs = DEFAULT_TTL_MS,
    retryMs = BASE_RETRY_MS,
  } = {}) {
    this.cacheFile = cacheFile;
    this.url = url;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.ttlMs = ttlMs;
    this.retryMs = retryMs;

    this.dynamicRules = [];
    this.dynamicIndex = new Map();
    this.pending = null;
    this.fetchedAt = 0;
    this.lastFailureAt = 0;
    this.failures = 0;
    this.lastError = null;
    this.source = url;
  }

  _setDynamicRules(entries) {
    const nextRules = [];
    const nextIndex = new Map();
    if (Array.isArray(entries)) {
      for (const rawEntry of entries) {
        if (nextRules.length >= MAX_DYNAMIC_PRICE_RULES) break;
        const rule = sanitizeDynamicPricingRule(rawEntry);
        if (!rule) continue;
        nextRules.push(rule);
        for (const mk of rule.matchKeys) {
          if (!nextIndex.has(mk)) nextIndex.set(mk, rule);
        }
      }
    }
    this.dynamicRules = nextRules;
    this.dynamicIndex = nextIndex;
    return nextRules.length;
  }

  isStale() {
    if (!this.fetchedAt) return true;
    return (this.now() - this.fetchedAt) >= this.ttlMs;
  }

  async load() {
    if (!this.cacheFile) return 0;
    try {
      const raw = await readBoundedFile(this.cacheFile, MAX_CACHE_BYTES);
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.models)) return 0;
      const valid = parsed.models.map(sanitizeDynamicPricingRule).filter(Boolean);
      if (valid.length < MIN_VALID_CATALOG_MODELS) return 0;
      const count = this._setDynamicRules(valid);
      const savedMs = typeof parsed.fetchedAt === 'string' ? Date.parse(parsed.fetchedAt) : Number(parsed.fetchedAt);
      if (Number.isFinite(savedMs) && savedMs > 0) this.fetchedAt = savedMs;
      if (typeof parsed.source === 'string' && parsed.source) this.source = parsed.source;
      return count;
    } catch {
      return 0;
    }
  }

  async sync({ force = false } = {}) {
    if (this.pending) return this.pending;
    const now = this.now();
    if (!force) {
      if (this.fetchedAt > 0 && now - this.fetchedAt < this.ttlMs) {
        return { synced: false, skipped: 'fresh', loadedCount: this.dynamicRules.length };
      }
      if (this.failures > 0 && this.lastFailureAt > 0) {
        const backoff = Math.min(MAX_RETRY_MS, this.retryMs * (2 ** Math.min(this.failures - 1, 4)));
        if (now - this.lastFailureAt < backoff) {
          return { synced: false, skipped: 'backoff', loadedCount: this.dynamicRules.length };
        }
      }
    }

    this.pending = (async () => {
      try {
        const { source, models } = await fetchOfficialGeminiPricing({
          url: this.url,
          fetchImpl: this.fetchImpl,
        });
        const count = this._setDynamicRules(models);
        const ts = this.now();
        this.source = source;
        this.fetchedAt = ts;
        this.failures = 0;
        this.lastFailureAt = 0;
        this.lastError = null;
        if (this.cacheFile) {
          await atomicWriteJson(this.cacheFile, {
            version: 1,
            source,
            fetchedAt: new Date(ts).toISOString(),
            models,
          }).catch(() => {});
        }
        return { synced: true, loadedCount: count };
      } catch (err) {
        this.failures++;
        this.lastFailureAt = this.now();
        this.lastError = typeof err?.code === 'string' ? err.code : 'FETCH_ERROR';
        return { synced: false, error: this.lastError, loadedCount: this.dynamicRules.length };
      } finally {
        this.pending = null;
      }
    })();

    return this.pending;
  }

  /**
   * Resolve a model name/placeholder/slug to its canonical pricing entry.
   */
  resolveModel(modelName, { date } = {}) {
    const raw = cleanText(modelName, 128).toLowerCase();
    if (!raw || /byom|unknown|gpt-oss|sol|astra|perplexity|\b(?:tts|image|live|transcribe|omni)\b/.test(raw)) {
      return null;
    }
    const day = normalizePricingDay(date ?? this.now());
    const lookup = normalizePricingLookupKey(raw);

    // Prefer synced official Gemini rule when an exact normalized lookup matches.
    if (lookup && this.dynamicIndex.size > 0) {
      const dynamicRule = this.dynamicIndex.get(lookup);
      if (dynamicRule) {
        return ruleToModelEntry(dynamicRule, day);
      }
    }

    // Fall back to verified built-in baseline rules (supports placeholder IDs and 3p models).
    for (const rule of BUILTIN_PRICE_RULES) {
      if (rule.key === lookup || rule.test(raw)) {
        // If synced dynamic catalog has an updated official rate for this canonical Gemini key, prefer it.
        const dynamicOverride = this.dynamicIndex.get(rule.key);
        return ruleToModelEntry(dynamicOverride || rule, day);
      }
    }

    return null;
  }

  /**
   * Build the complete official catalog map for API payloads and calculator lookups.
   */
  buildOfficialCatalog({ date } = {}) {
    const day = normalizePricingDay(date ?? this.now());
    const models = {};

    for (const rule of BUILTIN_PRICE_RULES) {
      const dynamicOverride = this.dynamicIndex.get(rule.key);
      models[rule.key] = ruleToModelEntry(dynamicOverride || rule, day);
    }

    for (const dyn of this.dynamicRules) {
      if (!Object.hasOwn(models, dyn.key)) {
        models[dyn.key] = ruleToModelEntry(dyn, day);
      }
    }

    return {
      models,
      source: this.source,
      syncedCount: this.dynamicRules.length,
      lastError: this.lastError,
    };
  }
}
