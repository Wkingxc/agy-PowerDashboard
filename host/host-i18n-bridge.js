// Lightweight optional host bridge for AGY PowerDashboard:
// 1) autoExpandBlocks (respecting autoExpandKinds: hooks, work, tools, commands, thinking)
// 2) Optional DOM localization toggle (off by default, clean revert on disable).
(function initApdHostBridge(globalScope) {
  'use strict';

  if (globalScope.__apdHostBridge) return;
  if (typeof document === 'undefined') return;

  const AUTO_EXPAND_SELECTOR =
    '[data-testid="agent-response"] button[aria-expanded="false"],' +
    '[data-testid="agent-response"] [role="button"][aria-expanded="false"]';

  const EXCLUDED_TESTIDS = new Set([
    'step-plan-chip',
    'markdown-table-menu',
    'model-selector-trigger',
    'permissions-selector-trigger',
  ]);

  const DEFAULT_KINDS = ['hooks', 'work', 'tools', 'commands'];
  const I18N_SKIP_SELECTOR = '[data-apd-bar],[data-apd-quota-left],[data-apd-i18n-ignore],[translate="no"],code,pre,textarea,input,script,style';

  let disposed = false;

  // --- Auto-Expand Blocks state ---
  let autoExpandEnabled = false;
  let autoExpandKinds = new Set(DEFAULT_KINDS);
  let expandObserver = null;
  let expandTimer = 0;
  let expandClickListener = null;
  const attemptedBlocks = new WeakSet();
  const userCollapsedBlocks = new WeakSet();

  // --- Optional DOM Localization state ---
  let i18nEnabled = false;
  let i18nDict = Object.create(null);
  let i18nObserver = null;
  let i18nTimer = 0;
  const originalTextMap = new WeakMap();
  const localizedNodes = new Set();

  function normalizeText(el) {
    return String(el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function isHookLabel(text) {
    return /^hook\s+json(?:\s|$)/i.test(text) || text.replace(/\s+/g, '').toLowerCase().startsWith('hookjson');
  }

  function classifyExpandKind(el) {
    if (!el || typeof el.matches !== 'function') return null;
    if (!el.matches('[aria-expanded]') || !el.closest?.('[data-testid="agent-response"]')) return null;
    if (el.matches('button[data-testid="worked-for-collapsible"]')) return 'work';
    if (el.matches('button[data-testid="tool-group-collapsible"],button[data-testid="progress-updates-collapsible"],button[data-testid="subagent-group-collapsible"]')) {
      return 'tools';
    }
    if (el.matches('button[data-testid="thinking-collapsible-trigger"]')) return 'thinking';
    if (EXCLUDED_TESTIDS.has(el.getAttribute('data-testid'))) return null;
    if (el.matches('button') && el.closest('[data-testid="system-message-row"]')) {
      return isHookLabel(normalizeText(el)) ? 'hooks' : 'commands';
    }
    if (el.getAttribute('role') === 'button' && (el.closest('[data-step-index]') || el.parentElement?.matches?.('[data-testid="run-command-step"]'))) {
      return 'commands';
    }
    return null;
  }

  function isVisibleControl(el) {
    if (!el?.isConnected || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    const rect = el.getBoundingClientRect?.();
    return Boolean(rect && rect.width > 0 && rect.height > 0);
  }

  function isModalOpen() {
    const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"],[role="alertdialog"],[aria-modal="true"]');
    for (const el of modals) {
      if (isVisibleControl(el)) return true;
    }
    return false;
  }

  function scanAutoExpand() {
    if (disposed || !autoExpandEnabled || !autoExpandKinds.size || isModalOpen()) return;
    const buttons = document.querySelectorAll(AUTO_EXPAND_SELECTOR);
    for (const btn of buttons) {
      const kind = classifyExpandKind(btn);
      if (!kind || !autoExpandKinds.has(kind)) continue;
      if (attemptedBlocks.has(btn) || userCollapsedBlocks.has(btn)) continue;
      if (!isVisibleControl(btn)) continue;
      attemptedBlocks.add(btn);
      btn.click();
    }
  }

  function scheduleAutoExpand() {
    if (disposed || !autoExpandEnabled || expandTimer) return;
    expandTimer = setTimeout(() => {
      expandTimer = 0;
      scanAutoExpand();
    }, 80);
  }

  function stopAutoExpand() {
    expandObserver?.disconnect();
    expandObserver = null;
    if (expandClickListener) {
      document.removeEventListener('click', expandClickListener, true);
      expandClickListener = null;
    }
    clearTimeout(expandTimer);
    expandTimer = 0;
  }

  function startAutoExpand() {
    if (disposed || !autoExpandEnabled) {
      stopAutoExpand();
      return;
    }
    if (!expandObserver && typeof MutationObserver === 'function' && document.documentElement) {
      expandClickListener = (event) => {
        const target = event.target instanceof Element
          ? event.target.closest('button[aria-expanded],[role="button"][aria-expanded]')
          : null;
        if (target && classifyExpandKind(target) && target.getAttribute('aria-expanded') === 'true') {
          userCollapsedBlocks.add(target);
        }
      };
      document.addEventListener('click', expandClickListener, true);
      expandObserver = new MutationObserver(() => scheduleAutoExpand());
      expandObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-expanded', 'aria-modal'],
      });
    }
    scheduleAutoExpand();
  }

  // --- Optional DOM Localization (off by default, clean revert) ---
  function applyLocalizationToRoot(root) {
    if (!i18nEnabled || !root || typeof document.createTreeWalker !== 'function') return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || parent.closest?.(I18N_SKIP_SELECTOR)) continue;
      const raw = node.nodeValue;
      if (!raw) continue;
      const trimmed = raw.trim();
      if (!trimmed || !Object.prototype.hasOwnProperty.call(i18nDict, trimmed)) continue;
      if (!originalTextMap.has(node)) {
        originalTextMap.set(node, raw);
      }
      const replacement = raw.replace(trimmed, i18nDict[trimmed]);
      if (node.nodeValue !== replacement) {
        node.nodeValue = replacement;
        localizedNodes.add(node);
      }
    }
  }

  function revertLocalization() {
    i18nObserver?.disconnect();
    i18nObserver = null;
    clearTimeout(i18nTimer);
    i18nTimer = 0;
    for (const node of localizedNodes) {
      const orig = originalTextMap.get(node);
      if (typeof orig === 'string' && node.nodeValue !== orig) {
        node.nodeValue = orig;
      }
    }
    localizedNodes.clear();
  }

  function startLocalization() {
    if (disposed || !i18nEnabled) {
      revertLocalization();
      return;
    }
    applyLocalizationToRoot(document.body || document.documentElement);
    if (!i18nObserver && typeof MutationObserver === 'function' && (document.body || document.documentElement)) {
      i18nObserver = new MutationObserver(() => {
        if (i18nTimer) return;
        i18nTimer = setTimeout(() => {
          i18nTimer = 0;
          if (i18nEnabled) applyLocalizationToRoot(document.body || document.documentElement);
        }, 120);
      });
      i18nObserver.observe(document.body || document.documentElement, { childList: true, subtree: true });
    }
  }

  const api = Object.freeze({
    setAutoExpand({ enabled, kinds } = {}) {
      if (typeof enabled === 'boolean') autoExpandEnabled = enabled;
      if (Array.isArray(kinds)) autoExpandKinds = new Set(kinds);
      startAutoExpand();
    },
    setLocalization({ enabled, dictionary } = {}) {
      if (dictionary && typeof dictionary === 'object' && !Array.isArray(dictionary)) {
        i18nDict = Object.assign(Object.create(null), dictionary);
      }
      if (typeof enabled === 'boolean') i18nEnabled = enabled;
      startLocalization();
    },
    syncPreferences(prefs) {
      if (!prefs || typeof prefs !== 'object') return;
      if (typeof prefs.autoExpandBlocks === 'boolean' || Array.isArray(prefs.autoExpandKinds)) {
        api.setAutoExpand({
          enabled: typeof prefs.autoExpandBlocks === 'boolean' ? prefs.autoExpandBlocks : autoExpandEnabled,
          kinds: Array.isArray(prefs.autoExpandKinds) ? prefs.autoExpandKinds : Array.from(autoExpandKinds),
        });
      }
      if (typeof prefs.hostUiLocalization === 'boolean') {
        api.setLocalization({ enabled: prefs.hostUiLocalization });
      }
    },
    dispose() {
      disposed = true;
      stopAutoExpand();
      revertLocalization();
      delete globalScope.__apdHostBridge;
    },
  });

  globalScope.__apdHostBridge = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {}));
