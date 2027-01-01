// Zero-dependency trilingual i18n loader for AGY PowerDashboard (zh-CN, en, zh-TW).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES } from './constants.mjs';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'locales');
const CACHE = new Map();

export function isLanguage(value) {
  return typeof value === 'string' && SUPPORTED_LANGUAGES.includes(value);
}

export function resolveLanguage(preferred, fallback = DEFAULT_LANGUAGE) {
  if (isLanguage(preferred)) return preferred;
  if (typeof preferred === 'string') {
    const lower = preferred.toLowerCase();
    if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) return 'zh-TW';
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en';
  }
  return isLanguage(fallback) ? fallback : DEFAULT_LANGUAGE;
}

export function loadLocale(language = DEFAULT_LANGUAGE) {
  const lang = resolveLanguage(language);
  if (CACHE.has(lang)) return CACHE.get(lang);
  const file = join(LOCALES_DIR, `${lang}.json`);
  const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const frozen = Object.freeze(parsed);
  CACHE.set(lang, frozen);
  return frozen;
}

export function interpolate(template, params = null) {
  if (typeof template !== 'string' || !params || typeof params !== 'object') return template;
  return template.replace(/\{([a-zA-Z0-9_.-]+)\}/g, (match, key) => (
    Object.hasOwn(params, key) && params[key] !== undefined && params[key] !== null
      ? String(params[key])
      : match
  ));
}

export function createTranslator(language = DEFAULT_LANGUAGE) {
  const lang = resolveLanguage(language);
  const primary = loadLocale(lang);
  const fallbackZh = lang === 'zh-CN' ? primary : loadLocale('zh-CN');
  const fallbackEn = lang === 'en' ? primary : loadLocale('en');

  function t(key, params = null) {
    const raw = primary[key] ?? fallbackZh[key] ?? fallbackEn[key] ?? key;
    return interpolate(raw, params);
  }

  return Object.freeze({
    language: lang,
    t,
    messages: primary,
  });
}

export function getLocaleBundle(language = DEFAULT_LANGUAGE) {
  const lang = resolveLanguage(language);
  return {
    language: lang,
    supported: [...SUPPORTED_LANGUAGES],
    messages: { ...loadLocale(lang) },
  };
}

export { SUPPORTED_LANGUAGES, DEFAULT_LANGUAGE };
