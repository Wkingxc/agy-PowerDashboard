// AGY PowerDashboard — Shadow DOM Inline Status Bar
// Classic-script browser compatible (CDP injection). Isolated [data-apd-bar="true"]
// namespace, Measured-Free-Gap Layout Engine, weekly single-ring invariant,
// rich hover/pinned detail cards, live sessions bubble, and optional turn footer.
(function initApdInlineBar(globalScope) {
  'use strict';

  if (globalScope.__apdInlineBar) return;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const BAR_ATTR = 'data-apd-bar';
  const LEFT_ATTR = 'data-apd-quota-left';
  const FOOTER_ATTR = 'data-apd-turn-footer';
  const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  const FORK_DEFAULTS = Object.freeze({
    language: 'zh-CN',
    themeMode: 'auto',
    stripMode: 'full',
    barPlacement: 'inline',
    barVisualStyle: 'pill',
    quotaMount: 'bar',
    barOrder: ['speed', 'context', 'cache', 'quota'],
    barHidden: [],
    contextChipMode: 'label',
    cacheChipMode: 'tokens',
    quotaDisplay: 'weekly',
    speedStyle: 'minimal',
    inlineCacheHit: false,
    cacheHitTone: 'accent',
    cacheHitTiers: true,
    barColors: {},
    turnFooter: true,
    liveSessions: true,
    estimatedCost: true,
    dubiasContextShortcut: false,
    sidebarDashboard: true,
  });

  const CONTEXT_CATEGORIES = [
    { key: 'chat', label: 'Chat', colorVar: '--apd-seg-chat' },
    { key: 'tool', label: 'Tools', colorVar: '--apd-seg-tool' },
    { key: 'system', label: 'System', colorVar: '--apd-seg-system' },
    { key: 'rules', label: 'Rules', colorVar: '--apd-seg-rules' },
    { key: 'skills', label: 'Skills', colorVar: '--apd-seg-skills' },
    { key: 'subagents', label: 'Subagents', colorVar: '--apd-seg-subagents' },
    { key: 'plugins', label: 'Plugins', colorVar: '--apd-seg-plugins' },
    { key: 'mcp', label: 'MCP', colorVar: '--apd-seg-mcp' },
  ];

  const FALLBACK_CSS = [
    ':host{display:inline-flex;align-items:center;flex:0 1 auto;min-width:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;font-size:11px;color:var(--apd-foreground,#e1e3e7);position:relative}',
    '*{box-sizing:border-box}[hidden]{display:none!important}button{font:inherit;cursor:pointer}',
    'svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round;flex:none}',
    '.bar{display:inline-flex;align-items:center;gap:4px;height:26px;min-height:26px;background:transparent;overflow:clip;min-width:0;max-width:100%}',
    ':host([data-visual-style="pill"]) .bar{height:26px;padding:0 7px;gap:0;border-radius:999px;background:transparent}',
    ':host([data-visual-style="pill"]) .bar:hover{background:color-mix(in srgb,var(--apd-foreground,#e1e3e7) 6.5%,transparent)}',
    ':host([data-visual-style="pill"]) .chip{padding:1px 6px;gap:3.5px;border-radius:999px}',
    ':host([data-visual-style="pill"]:not([data-tier="icons-only"]):not([data-tier="minimal-icon"])) .chip:not([hidden]) ~ .chip:not([hidden]){position:relative;margin-left:4px}',
    ':host([data-visual-style="pill"]:not([data-tier="icons-only"]):not([data-tier="minimal-icon"])) .chip:not([hidden]) ~ .chip:not([hidden])::before{content:"";position:absolute;left:-2.5px;top:50%;width:1px;height:10px;transform:translateY(-50%);background:color-mix(in srgb,var(--apd-foreground,#e1e3e7) 16%,transparent)}',
    '.chip{display:inline-flex;flex:0 0 auto;align-items:center;gap:3.5px;color:var(--apd-chip,#aaaeb6);background:transparent;border:0;border-radius:6px;padding:2px 4px;white-space:nowrap;line-height:16px}',
    '.quota-ring[data-ring-mode="single"] .ring-dual{display:none}.quota-ring:not([data-ring-mode="single"]) .ring-single{display:none}',
    ':host([data-tier="icons-only"]) .chip>:not(svg):not(.context-ring){display:none!important}',
    ':host([data-tier="minimal-icon"]) .chip:not([data-card="context"]){display:none!important}',
    '.apd-card{position:fixed;z-index:2147483000;width:316px;padding:12px 14px;border-radius:12px;background:var(--apd-card,#2a2c2f);border:1px solid var(--apd-border,#41454d);color:var(--apd-foreground,#e1e3e7);box-shadow:0 8px 24px rgba(0,0,0,.35)}',
  ].join('');

  let disposed = false;
  let prefs = { ...FORK_DEFAULTS, ...(window.__APD_BOOTSTRAP__?.preferences && typeof window.__APD_BOOTSTRAP__.preferences === 'object' ? window.__APD_BOOTSTRAP__.preferences : {}) };
  let metrics = null;
  let cssText = typeof window.__apdInlineBarCss === 'string'
    ? window.__apdInlineBarCss
    : (typeof window.__APD_BOOTSTRAP__?.barCss === 'string' ? window.__APD_BOOTSTRAP__.barCss : FALLBACK_CSS);
  let pollTimer = 0;
  let domObserver = null;
  let scanRaf = null;

  // Layout & hydration state
  let currentTier = 'full';
  let hydrated = false;
  let lastConversationId = null;
  let tierWidthCacheKey = '';
  let tierWidthCache = null;

  // Active mounted DOM references
  let composer = null;
  let hostNode = null;
  let shadowRoot = null;
  let barEl = null;
  let leftQuotaNode = null;
  let leftQuotaShadow = null;
  let turnFooterNode = null;
  let rowResizeObserver = null;
  let rowMutationObserver = null;
  let layoutRaf = null;

  // Card hover / pin state
  let activeCard = null;
  let pinnedCard = null;
  let hoverOpenTimer = 0;
  let hoverCloseTimer = 0;
  let cardEl = null;
  let speedHistory = [];

  function getEngine() {
    return globalScope.__apdLayoutEngine || null;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs = {}, children = []) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
    for (const child of children) {
      if (child) node.appendChild(child);
    }
    return node;
  }

  function formatCompact(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    if (abs >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
    if (abs >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(Math.round(n));
  }

  function formatPercent(ratio) {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '—';
    const val = ratio <= 1 ? ratio * 100 : ratio;
    return `${Math.round(Math.max(0, Math.min(100, val)))}%`;
  }

  function formatDuration(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
    if (ms < 1000) return `${Math.round(ms)}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function formatCountdown(isoOrMs) {
    if (!isoOrMs) return '—';
    const target = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
    if (!Number.isFinite(target)) return '—';
    const diff = target - Date.now();
    if (diff <= 0) return 'now';
    const mins = Math.floor(diff / 60000);
    const hrs = Math.floor(mins / 60);
    const days = Math.floor(hrs / 24);
    if (days > 0) return `${days}d ${hrs % 24}h`;
    if (hrs > 0) return `${hrs}h ${mins % 60}m`;
    return `${mins}m`;
  }

  function openPanel(nav) {
    closeCard();
    if (globalScope.__apdSidebarShell?.open) {
      globalScope.__apdSidebarShell.open(nav || { tab: 'overview' });
    }
  }

  function resolveTheme() {
    if (prefs.themeMode === 'light' || prefs.themeMode === 'dark') return prefs.themeMode;
    const root = document.documentElement;
    const attr = (document.body?.getAttribute('data-theme') || root?.getAttribute('data-theme') || '').toLowerCase();
    if (attr.includes('light')) return 'light';
    if (attr.includes('dark')) return 'dark';
    try {
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/\d+/g);
      if (m && m.length >= 3) {
        const lum = 0.2126 * Number(m[0]) + 0.7152 * Number(m[1]) + 0.0722 * Number(m[2]);
        return lum >= 145 ? 'light' : 'dark';
      }
    } catch {}
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    return 'dark';
  }

  function syncHostVisualTokens(target) {
    if (!target || typeof window.getComputedStyle !== 'function') return;
    try {
      // Match Antigravity's native UI font cleanly.
      let hostFont = '';
      for (const src of [target.parentElement, document.body, document.documentElement]) {
        if (!src) continue;
        const cs = getComputedStyle(src);
        for (const v of ['--ui-font-family', '--font-sans', '--font-family']) {
          const val = cs.getPropertyValue(v).trim();
          if (val && !/[;{}<>]/.test(val)) { hostFont = val; break; }
        }
        if (hostFont) break;
        const ff = cs.fontFamily && cs.fontFamily.trim();
        if (ff && !/[;{}<>]/.test(ff)) { hostFont = ff; break; }
      }
      if (hostFont) target.style.setProperty('--apd-font', hostFont);

      // Sync Antigravity's primary accent & chip foreground tones when in auto theme mode.
      const theme = resolveTheme();
      const bodyCs = document.body ? getComputedStyle(document.body) : null;
      const rootCs = document.documentElement ? getComputedStyle(document.documentElement) : null;
      const primaryRaw = (bodyCs?.getPropertyValue('--primary') || rootCs?.getPropertyValue('--primary') || '').trim();
      if (primaryRaw && !/^#?(?:0{3,6}|1[0-9a-f]{5}|2[0-9a-f]{5})$/i.test(primaryRaw)) {
        const probe = document.createElement('span');
        probe.style.color = primaryRaw;
        if (!probe.style.color && /^\d/.test(primaryRaw)) probe.style.color = `hsl(${primaryRaw})`;
        if (probe.style.color) {
          target.style.setProperty('--apd-accent', probe.style.color);
          target.style.setProperty('--apd-quota-accent', probe.style.color);
          target.style.setProperty('--apd-ring', probe.style.color);
        }
      }
      // Subtle chip color matching host muted foreground when dark/light.
      target.style.setProperty('--apd-chip', theme === 'light' ? '#485261' : '#aaaeb6');
    } catch {}
  }

  function applyThemeAndPrefsToHost(target) {
    if (!target) return;
    target.setAttribute('data-apd-theme', resolveTheme());
    target.setAttribute('data-visual-style', prefs.barVisualStyle || 'pill');
    target.setAttribute('data-placement', prefs.barPlacement || 'inline');
    target.setAttribute('data-cache-chip-mode', prefs.cacheChipMode || 'tokens');
    target.setAttribute('data-cache-hit-tone', prefs.cacheHitTone || 'accent');
    target.setAttribute('data-cache-hit-tiers', String(prefs.cacheHitTiers !== false));
    target.setAttribute('data-quota-left', prefs.quotaMount === 'left' && prefs.barPlacement === 'inline' ? 'true' : 'false');
    syncHostVisualTokens(target);

    const colors = prefs.barColors && typeof prefs.barColors === 'object' ? prefs.barColors : {};
    const keys = ['speed', 'token', 'quota', 'context', 'cacheHit', 'cacheHitHigh', 'cacheHitMid', 'cacheHitLow', 'cacheHitCold'];
    for (const key of keys) {
      const prop = `--apd-bar-${key}`;
      if (typeof colors[key] === 'string' && /^#[0-9a-f]{6}$/i.test(colors[key])) {
        target.style.setProperty(prop, colors[key]);
      } else {
        target.style.removeProperty(prop);
      }
    }
  }

  function getCurrentConversationId() {
    const match = String(window.location?.pathname || '').match(/\/c\/([0-9a-f-]{36})/i);
    if (match && GUID_RE.test(match[1])) return match[1].toLowerCase();
    const convView = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
    const attr = convView?.getAttribute('data-cascade-id');
    return attr && GUID_RE.test(attr) ? attr.toLowerCase() : null;
  }

  function findComposer() {
    const visible = (node) => {
      if (!node?.isConnected || node.closest?.('[hidden],[inert]')) return false;
      const r = node.getBoundingClientRect?.();
      return Boolean(r && r.width > 0 && r.height > 0);
    };
    const editors = Array.from(
      document.querySelectorAll('[role="combobox"][contenteditable="true"],[role="textbox"][contenteditable="true"]'),
    ).filter(visible);
    const models = Array.from(
      document.querySelectorAll('[data-testid="model-selector-trigger"],button[role="combobox"][aria-haspopup]'),
    ).filter(visible);

    for (const model of models) {
      const box = model.closest('[data-testid="agent-input-box"]');
      const editor = editors.find((e) => !box || e.closest('[data-testid="agent-input-box"]') === box);
      if (!editor) continue;
      let row = model.parentElement;
      while (row?.parentElement && !row.parentElement.contains(editor) && row.parentElement !== document.body) {
        row = row.parentElement;
      }
      if (!row || row === document.body || row.contains(editor)) continue;
      let branch = model;
      while (branch.parentElement && branch.parentElement !== row) {
        branch = branch.parentElement;
      }
      return { box: box || row.parentElement, editor, model, row, branch };
    }
    return null;
  }

  function buildSpeedIcon() {
    if (prefs.speedStyle === 'bolt') {
      return svgEl('svg', { viewBox: '0 0 16 12', 'aria-hidden': 'true' }, [
        svgEl('path', { d: 'M9.5 0.5 4.2 6h3.5L6.5 11.5 11.8 6H8.3Z' }),
      ]);
    }
    return svgEl('svg', { viewBox: '0 0 16 10', 'aria-hidden': 'true' }, [
      svgEl('path', { d: 'M1 5h3l2-4 3 8 2-4h4' }),
    ]);
  }

  function buildCacheIcon() {
    return svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
      svgEl('ellipse', { cx: 8, cy: 4, rx: 5, ry: 2 }),
      svgEl('path', { d: 'M3 4v8c0 2 10 2 10 0V4M3 8c0 2 10 2 10 0' }),
    ]);
  }

  function buildQuotaRingSvg(ringMode, fivePct, weekPct) {
    const svg = svgEl('svg', {
      class: 'quota-ring',
      viewBox: '0 0 20 20',
      'data-ring-mode': ringMode,
      'aria-hidden': 'true',
    }, [
      svgEl('path', { class: 'ring-track ring-dual', d: 'M 2.81 7.53 A 7.6 7.6 0 0 1 17.19 7.53', pathLength: 100 }),
      svgEl('path', { class: 'ring-track ring-dual', d: 'M 2.81 12.47 A 7.6 7.6 0 0 0 17.19 12.47', pathLength: 100 }),
      svgEl('path', {
        class: 'ring-arc ring-dual',
        'data-ring-arc': '5h',
        d: 'M 2.81 7.53 A 7.6 7.6 0 0 1 17.19 7.53',
        pathLength: 100,
        'stroke-dasharray': `${Math.max(0, Math.min(100, fivePct ?? 0))} 100`,
      }),
      svgEl('path', {
        class: 'ring-arc ring-dual',
        'data-ring-arc': 'weekly',
        d: 'M 2.81 12.47 A 7.6 7.6 0 0 0 17.19 12.47',
        pathLength: 100,
        'stroke-dasharray': `${Math.max(0, Math.min(100, weekPct ?? 0))} 100`,
      }),
      svgEl('circle', { class: 'ring-track ring-single', cx: 10, cy: 10, r: 7.6, pathLength: 100 }),
      svgEl('circle', {
        class: 'ring-arc ring-single',
        'data-ring-arc': 'single',
        cx: 10,
        cy: 10,
        r: 7.6,
        transform: 'rotate(-90 10 10)',
        pathLength: 100,
        'stroke-dasharray': `${Math.max(0, Math.min(100, weekPct ?? fivePct ?? 0))} 100`,
      }),
    ]);
    return svg;
  }

  function hasTelemetryData(m) {
    if (!m || typeof m !== 'object') return false;
    return Boolean(
      m.connected ||
      (m.speed && typeof m.speed.tokensPerSec === 'number') ||
      (m.context && m.context.usedTokens > 0) ||
      (m.cache && (m.cache.readTokens > 0 || m.cache.writeTokens > 0)) ||
      (m.quota && (typeof m.quota.weeklyPercent === 'number' || typeof m.quota.sessionPercent === 'number')),
    );
  }

  function buildContextRingSvg(pctNum) {
    const clamped = Number.isFinite(pctNum) ? Math.max(0, Math.min(100, pctNum)) : 0;
    return svgEl('svg', {
      class: 'context-ring',
      viewBox: '0 0 20 20',
      'aria-hidden': 'true',
    }, [
      svgEl('circle', { class: 'ring-track', cx: 10, cy: 10, r: 7.4, pathLength: 100 }),
      svgEl('circle', {
        class: 'ring-arc',
        cx: 10,
        cy: 10,
        r: 7.4,
        transform: 'rotate(-90 10 10)',
        pathLength: 100,
        'stroke-dasharray': `${clamped} 100`,
        'data-empty': clamped <= 0 ? 'true' : null,
      }),
    ]);
  }

  function resolveContextPercent(ctx) {
    if (!ctx || typeof ctx !== 'object') return null;
    const used = typeof ctx.usedTokens === 'number' && Number.isFinite(ctx.usedTokens) ? ctx.usedTokens : 0;
    const max = typeof ctx.maxTokens === 'number' && Number.isFinite(ctx.maxTokens) && ctx.maxTokens > 0 ? ctx.maxTokens : 0;
    if (typeof ctx.percent === 'number' && Number.isFinite(ctx.percent) && (ctx.percent > 0 || used === 0)) {
      return Math.max(0, Math.min(100, ctx.percent));
    }
    if (typeof ctx.usedFraction === 'number' && Number.isFinite(ctx.usedFraction)) {
      return Math.max(0, Math.min(100, ctx.usedFraction * 100));
    }
    if (used > 0 && max > 0) {
      return Math.max(0, Math.min(100, (used / max) * 100));
    }
    return max > 0 ? 0 : null;
  }

  function contextShortLabel() {
    const lang = String(prefs.language || '').toLowerCase();
    if (lang === 'zh-cn') return '上下文';
    if (lang === 'zh-tw') return '上下文';
    return 'Ctx';
  }

  function buildChipElement(cardKey) {
    const btn = el('button', 'chip');
    btn.type = 'button';
    btn.setAttribute('data-card', cardKey);
    btn.setAttribute('aria-expanded', activeCard === cardKey ? 'true' : 'false');

    const m = metrics || {};
    if (cardKey === 'speed') {
      btn.appendChild(buildSpeedIcon());
      const tps = typeof m.speed?.tokensPerSec === 'number' ? m.speed.tokensPerSec.toFixed(1) : '—';
      const val = el('strong', 'speed-val', tps);
      const unit = el('span', 'speed-unit', 'tok/s');
      btn.appendChild(val);
      btn.appendChild(unit);
    } else if (cardKey === 'context') {
      const resolvedPct = resolveContextPercent(m.context);
      const pctNum = resolvedPct !== null ? resolvedPct : 0;
      if (pctNum >= 90) btn.setAttribute('data-alert', 'danger');
      else if (pctNum >= 75) btn.setAttribute('data-alert', 'warning');
      btn.appendChild(buildContextRingSvg(pctNum));
      if (prefs.contextChipMode === 'label') {
        btn.appendChild(el('span', 'context-label', contextShortLabel()));
      }
      const pctText = resolvedPct !== null ? `${Math.round(pctNum)}%` : '—';
      btn.appendChild(el('strong', 'context-percent', pctText));
      if (prefs.contextChipMode === 'rounds' && m.context?.rounds > 0) {
        btn.appendChild(el('span', 'context-rounds dim', `${m.context.rounds}R`));
      }
    } else if (cardKey === 'cache') {
      btn.appendChild(buildCacheIcon());
      const total = typeof m.cache?.totalTokens === 'number' && m.cache.totalTokens > 0
        ? m.cache.totalTokens
        : (m.cache?.readTokens || 0) + (m.cache?.writeTokens || 0) + (m.speed?.outputTokens || 0);
      const totalWrap = el('span', 'cache-total');
      totalWrap.appendChild(el('span', 'cache-total-num', total > 0 ? formatCompact(total) : '—'));
      if (total > 0) totalWrap.appendChild(el('span', 'cache-unit', ' tok'));
      btn.appendChild(totalWrap);
      const hitRate = typeof m.cache?.hitRate === 'number' ? m.cache.hitRate : null;
      const hitSpan = el('span', 'cache-hit', hitRate !== null ? formatPercent(hitRate) : '');
      if (hitRate !== null) {
        const pctVal = hitRate <= 1 ? hitRate * 100 : hitRate;
        hitSpan.setAttribute('data-tone', pctVal >= 90 ? 'high' : pctVal >= 80 ? 'mid' : pctVal >= 70 ? 'low' : 'cold');
      }
      btn.appendChild(hitSpan);
    } else if (cardKey === 'quota') {
      const engine = getEngine();
      const hasFive = typeof m.quota?.sessionPercent === 'number';
      const hasWeek = typeof m.quota?.weeklyPercent === 'number';
      const ringMode = engine
        ? engine.resolveQuotaRingMode({ quotaDisplay: prefs.quotaDisplay, hasFiveHour: hasFive, hasWeekly: hasWeek })
        : (prefs.quotaDisplay === 'weekly' ? 'single' : (hasFive && hasWeek ? 'dual' : 'single'));
      const fivePct = hasFive ? m.quota.sessionPercent : null;
      const weekPct = hasWeek ? m.quota.weeklyPercent : null;
      const primaryPct = prefs.quotaDisplay === 'weekly' ? (weekPct ?? fivePct) : (fivePct ?? weekPct);
      if (typeof primaryPct === 'number') {
        if (primaryPct <= 10) btn.setAttribute('data-quota-level', 'danger');
        else if (primaryPct <= 25) btn.setAttribute('data-quota-level', 'warn');
      } else {
        btn.setAttribute('data-quota-level', 'unknown');
      }
      btn.appendChild(buildQuotaRingSvg(ringMode, fivePct, weekPct));
      const textWrap = el('span', 'quota-text');
      textWrap.appendChild(el('span', '', typeof primaryPct === 'number' ? `${Math.round(primaryPct)}%` : '—'));
      if (prefs.quotaDisplay === 'both' && hasFive && hasWeek) {
        textWrap.appendChild(el('span', 'quota-secondary dim', ` / ${Math.round(weekPct)}%`));
      }
      btn.appendChild(textWrap);
    }

    btn.addEventListener('pointerenter', () => scheduleOpenCard(cardKey, btn));
    btn.addEventListener('pointerleave', () => scheduleCloseCard());
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (pinnedCard === cardKey) {
        closeCard();
      } else {
        pinnedCard = cardKey;
        openCard(cardKey, btn);
      }
    });
    return btn;
  }

  function renderChips() {
    if (!barEl) return;
    barEl.replaceChildren();
    const order = Array.isArray(prefs.barOrder) && prefs.barOrder.length ? prefs.barOrder : FORK_DEFAULTS.barOrder;
    const hiddenSet = new Set(Array.isArray(prefs.barHidden) ? prefs.barHidden : []);
    for (const key of order) {
      if (hiddenSet.has(key)) continue;
      barEl.appendChild(buildChipElement(key));
    }

    // Live sessions bubble
    const liveList = Array.isArray(metrics?.liveSessions) ? metrics.liveSessions : [];
    if (prefs.liveSessions && liveList.length > 0) {
      const liveBtn = el('button', 'live-chip');
      liveBtn.type = 'button';
      liveBtn.id = 'apd-live-chip';
      liveBtn.setAttribute('aria-expanded', activeCard === 'live' ? 'true' : 'false');
      liveBtn.appendChild(el('span', 'live-dot'));
      liveBtn.appendChild(el('span', '', `${liveList.length} live`));
      liveBtn.addEventListener('pointerenter', () => scheduleOpenCard('live', liveBtn));
      liveBtn.addEventListener('pointerleave', () => scheduleCloseCard());
      liveBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        pinnedCard = pinnedCard === 'live' ? null : 'live';
        if (pinnedCard) openCard('live', liveBtn);
        else closeCard();
      });
      barEl.appendChild(liveBtn);
    }

    renderLeftQuotaMount();
    renderTurnFooter();
  }

  function renderLeftQuotaMount() {
    const wantLeft = prefs.quotaMount === 'left' && prefs.barPlacement === 'inline' && composer?.row;
    if (!wantLeft) {
      leftQuotaNode?.remove();
      leftQuotaNode = null;
      leftQuotaShadow = null;
      return;
    }
    if (!leftQuotaNode) {
      leftQuotaNode = document.createElement('div');
      leftQuotaNode.setAttribute(LEFT_ATTR, 'true');
      leftQuotaNode.setAttribute('translate', 'no');
      leftQuotaShadow = leftQuotaNode.attachShadow({ mode: 'open' });
      const styleEl = document.createElement('style');
      styleEl.textContent = cssText;
      leftQuotaShadow.appendChild(styleEl);
      leftQuotaShadow.appendChild(el('div', 'bar'));
    }
    applyThemeAndPrefsToHost(leftQuotaNode);
    const leftBar = leftQuotaShadow.querySelector('.bar');
    leftBar.replaceChildren(buildChipElement('quota'));
    if (leftQuotaNode.parentElement !== composer.row || leftQuotaNode !== composer.row.firstElementChild) {
      composer.row.insertBefore(leftQuotaNode, composer.row.firstElementChild);
    }
  }

  function renderTurnFooter() {
    // Never inject a stray text strip underneath the composer input box.
    // Clean up any legacy footer node from older builds.
    if (turnFooterNode) {
      turnFooterNode.remove();
      turnFooterNode = null;
    }
    for (const stale of document.querySelectorAll(`[${FOOTER_ATTR}]`)) {
      stale.remove();
    }
  }

  function buildSparklineSvg(samples) {
    const W = 280;
    const H = 42;
    const pts = samples.length >= 2 ? samples : [0, ...samples];
    const max = Math.max(1, ...pts);
    const coords = pts.map((v, i) => {
      const x = (i / Math.max(1, pts.length - 1)) * W;
      const y = H - 4 - (v / max) * (H - 10);
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });
    const lineD = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
    const areaD = `${lineD} L${W} ${H} L0 ${H} Z`;
    return svgEl('svg', { class: 'apd-sparkline', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' }, [
      svgEl('path', { class: 'apd-sparkline-area', d: areaD }),
      svgEl('path', { class: 'apd-sparkline-line', d: lineD }),
    ]);
  }

  function addKv(grid, label, value) {
    const cell = el('div', 'apd-kv');
    cell.appendChild(el('span', 'apd-kv-label', label));
    cell.appendChild(el('span', 'apd-kv-val', value));
    grid.appendChild(cell);
  }

  function buildCardContent(name) {
    const m = metrics || {};
    const frag = document.createDocumentFragment();
    const head = el('div', 'apd-card-head');
    const title = el('span', 'apd-card-title');
    const sub = el('span', 'apd-card-sub');
    head.appendChild(title);
    head.appendChild(sub);
    frag.appendChild(head);

    const actions = el('div', 'apd-card-actions');

    if (name === 'speed') {
      title.textContent = 'Output Speed';
      sub.textContent = m.model || '';
      const grid = el('div', 'apd-kv-grid');
      const peak = speedHistory.length ? Math.max(...speedHistory) : m.speed?.tokensPerSec;
      addKv(grid, 'Speed', typeof m.speed?.tokensPerSec === 'number' ? `${m.speed.tokensPerSec.toFixed(1)} tok/s` : '—');
      addKv(grid, 'Peak', typeof peak === 'number' ? `${peak.toFixed(1)} tok/s` : '—');
      addKv(grid, 'TTFT', formatDuration(m.speed?.ttftMs));
      addKv(grid, 'E2E', formatDuration(m.speed?.durationMs));
      addKv(grid, 'Output', formatCompact(m.speed?.outputTokens));
      frag.appendChild(grid);
      if (speedHistory.length > 0) frag.appendChild(buildSparklineSvg(speedHistory));

      const cfgBtn = el('button', 'apd-btn', 'Bar Settings');
      cfgBtn.type = 'button';
      cfgBtn.addEventListener('click', () => openPanel({ tab: 'settings', settingsGroup: 'bar' }));
      actions.appendChild(cfgBtn);
    } else if (name === 'context') {
      title.textContent = 'Context Window';
      sub.textContent = m.context?.maxTokens
        ? `${formatCompact(m.context.usedTokens)} / ${formatCompact(m.context.maxTokens)}`
        : '';
      const grid = el('div', 'apd-kv-grid');
      addKv(grid, 'Used', formatPercent(m.context?.percent));
      addKv(grid, 'Rounds', typeof m.context?.rounds === 'number' ? String(m.context.rounds) : '—');
      frag.appendChild(grid);

      // 8-category breakdown (strip leading 'seg-' prefix from ledger keys)
      const segs = Array.isArray(m.context?.segments) ? m.context.segments : [];
      const segMap = new Map(segs.map((s) => [String(s.key || '').replace(/^seg-/, ''), s.tokens || 0]));
      const totalSeg = Array.from(segMap.values()).reduce((a, b) => a + b, 0);
      const segBar = el('div', 'apd-seg-bar');
      const legend = el('div', 'apd-seg-legend');
      for (const cat of CONTEXT_CATEGORIES) {
        const val = segMap.get(cat.key) || 0;
        if (totalSeg > 0 && val > 0) {
          const slice = el('div', 'apd-seg-slice');
          slice.style.width = `${(val / totalSeg) * 100}%`;
          slice.style.background = `var(${cat.colorVar})`;
          segBar.appendChild(slice);
        }
        const item = el('div', 'apd-seg-item');
        const nameSpan = el('span', 'apd-seg-name');
        const dot = el('span', 'apd-seg-dot');
        dot.style.background = `var(${cat.colorVar})`;
        nameSpan.appendChild(dot);
        nameSpan.appendChild(document.createTextNode(cat.label));
        item.appendChild(nameSpan);
        item.appendChild(el('span', '', val > 0 ? formatCompact(val) : '0'));
        legend.appendChild(item);
      }
      frag.appendChild(segBar);
      frag.appendChild(legend);

      if (prefs.dubiasContextShortcut) {
        const dubiasBtn = el('button', 'apd-btn apd-btn-accent', 'Dubias Model Check');
        dubiasBtn.type = 'button';
        dubiasBtn.addEventListener('click', () => openPanel({ tab: 'settings', settingsGroup: 'model' }));
        actions.appendChild(dubiasBtn);
      }
      const auditBtn = el('button', 'apd-btn', 'Session Audit');
      auditBtn.type = 'button';
      auditBtn.addEventListener('click', () => openPanel({ tab: 'session' }));
      actions.appendChild(auditBtn);
    } else if (name === 'cache') {
      title.textContent = 'Cache & Tokens';
      sub.textContent = typeof m.cache?.hitRate === 'number' ? `Hit ${formatPercent(m.cache.hitRate)}` : '';
      const grid = el('div', 'apd-kv-grid');
      addKv(grid, 'Cache Read', formatCompact(m.cache?.readTokens));
      addKv(grid, 'Uncached / Write', formatCompact(m.cache?.writeTokens));
      addKv(grid, 'Output', formatCompact(m.speed?.outputTokens));
      if (prefs.estimatedCost && typeof m.cache?.estimatedCostUsd === 'number') {
        addKv(grid, 'Est. Cost', `$${m.cache.estimatedCostUsd.toFixed(4)}`);
      }
      frag.appendChild(grid);

      const ovBtn = el('button', 'apd-btn', 'Usage Overview');
      ovBtn.type = 'button';
      ovBtn.addEventListener('click', () => openPanel({ tab: 'overview' }));
      actions.appendChild(ovBtn);
    } else if (name === 'quota') {
      title.textContent = 'Quota';
      sub.textContent = m.quota?.resetAt ? `Reset ${formatCountdown(m.quota.resetAt)}` : '';
      const renderQuotaBar = (label, percent, pacePct) => {
        const row = el('div', 'apd-quota-row');
        const rHead = el('div', 'apd-quota-row-head');
        rHead.appendChild(el('span', '', label));
        rHead.appendChild(el('strong', '', typeof percent === 'number' ? `${Math.round(percent)}%` : '—'));
        row.appendChild(rHead);
        const track = el('div', 'apd-track');
        const fill = el('div', 'apd-track-fill');
        fill.style.width = `${Math.max(0, Math.min(100, percent ?? 0))}%`;
        track.appendChild(fill);
        if (typeof pacePct === 'number' && Number.isFinite(pacePct)) {
          const pace = el('div', 'apd-track-pace');
          pace.style.left = `${Math.max(0, Math.min(100, pacePct))}%`;
          track.appendChild(pace);
        }
        row.appendChild(track);
        frag.appendChild(row);
      };
      renderQuotaBar('5h Window', m.quota?.sessionPercent, m.quota?.sessionPacePercent);
      renderQuotaBar('Weekly Window', m.quota?.weeklyPercent, m.quota?.weeklyPacePercent);

      const groups = Array.isArray(m.quota?.groups) ? m.quota.groups : [];
      for (const g of groups.slice(0, 4)) {
        renderQuotaBar(g.name || g.id || 'Group', g.weeklyPercent ?? g.sessionPercent, null);
      }

      const qBtn = el('button', 'apd-btn', 'Quota Tab');
      qBtn.type = 'button';
      qBtn.addEventListener('click', () => openPanel({ tab: 'quota' }));
      const sBtn = el('button', 'apd-btn', 'Settings');
      sBtn.type = 'button';
      sBtn.addEventListener('click', () => openPanel({ tab: 'settings', settingsGroup: 'bar' }));
      actions.appendChild(qBtn);
      actions.appendChild(sBtn);
    } else if (name === 'live') {
      title.textContent = 'Running Sessions';
      const list = Array.isArray(m.liveSessions) ? m.liveSessions : [];
      sub.textContent = `${list.length} active`;
      for (const s of list.slice(0, 6)) {
        const row = el('div', 'apd-quota-row-head');
        row.appendChild(el('span', '', s.title || s.id || 'Session'));
        row.appendChild(el('span', 'dim', s.model || 'running'));
        frag.appendChild(row);
      }
      const sessBtn = el('button', 'apd-btn', 'Sessions');
      sessBtn.type = 'button';
      sessBtn.addEventListener('click', () => openPanel({ tab: 'session' }));
      actions.appendChild(sessBtn);
    }

    frag.appendChild(actions);
    return frag;
  }

  function positionCard(anchorBtn) {
    if (!cardEl || !anchorBtn?.isConnected) return;
    const rect = anchorBtn.getBoundingClientRect();
    const width = activeCard === 'context' ? 384 : 316;
    const clampedLeft = Math.max(12, Math.min((window.innerWidth || 1280) - width - 12, rect.left + rect.width / 2 - width / 2));
    cardEl.style.left = `${Math.round(clampedLeft)}px`;
    const cardH = cardEl.offsetHeight || 220;
    const roomAbove = rect.top - 16;
    const top = roomAbove >= cardH ? rect.top - cardH - 8 : rect.bottom + 8;
    cardEl.style.top = `${Math.max(12, Math.round(top))}px`;
  }

  function openCard(name, anchorBtn) {
    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);
    activeCard = name;
    if (!cardEl) {
      cardEl = el('div', 'apd-card');
      cardEl.addEventListener('pointerenter', () => clearTimeout(hoverCloseTimer));
      cardEl.addEventListener('pointerleave', () => scheduleCloseCard());
      shadowRoot.appendChild(cardEl);
    }
    cardEl.className = name === 'context' ? 'apd-card apd-card-context' : 'apd-card';
    cardEl.replaceChildren(buildCardContent(name));
    cardEl.hidden = false;
    for (const chip of shadowRoot.querySelectorAll('.chip,.live-chip')) {
      chip.setAttribute('aria-expanded', String((chip.getAttribute('data-card') || 'live') === name));
    }
    positionCard(anchorBtn);
  }

  function closeCard() {
    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);
    activeCard = null;
    pinnedCard = null;
    if (cardEl) cardEl.hidden = true;
    if (shadowRoot) {
      for (const chip of shadowRoot.querySelectorAll('.chip,.live-chip')) {
        chip.setAttribute('aria-expanded', 'false');
      }
    }
  }

  function scheduleOpenCard(name, anchorBtn) {
    clearTimeout(hoverCloseTimer);
    clearTimeout(hoverOpenTimer);
    hoverOpenTimer = setTimeout(() => {
      if (!disposed && anchorBtn?.isConnected) openCard(name, anchorBtn);
    }, 180);
  }

  function scheduleCloseCard() {
    if (pinnedCard) return;
    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(() => {
      if (!disposed && !pinnedCard) closeCard();
    }, 140);
  }

  function measureTierWidths() {
    const engine = getEngine();
    if (!barEl || !hostNode || !engine) {
      return { full: 240, compact: 180, dense: 140, 'icons-only': 104, 'minimal-icon': 28 };
    }
    const cs = window.getComputedStyle(hostNode);
    const cacheKey = engine.buildTierCacheKey({
      contentText: barEl.textContent || '',
      font: `${cs.fontSize}|${cs.fontFamily}`,
      visualStyle: prefs.barVisualStyle || 'pill',
      barOrder: prefs.barOrder,
      barHidden: prefs.barHidden,
    });
    if (tierWidthCache && tierWidthCacheKey === cacheKey) {
      return tierWidthCache;
    }

    const prevTier = hostNode.getAttribute('data-tier');
    const measured = {};
    for (const tier of engine.INLINE_LAYOUT_TIERS) {
      hostNode.setAttribute('data-tier', tier);
      measured[tier] = Math.ceil(barEl.scrollWidth || barEl.getBoundingClientRect().width || 0);
    }
    if (prevTier) hostNode.setAttribute('data-tier', prevTier);
    else hostNode.removeAttribute('data-tier');

    tierWidthCacheKey = cacheKey;
    tierWidthCache = measured;
    return measured;
  }

  function runLayout() {
    if (disposed || !hostNode?.isConnected || !composer?.row?.isConnected) return;
    const engine = getEngine();
    if (!engine) return;

    const convId = getCurrentConversationId();
    const conversationChanged = convId !== lastConversationId;
    if (conversationChanged) {
      lastConversationId = convId;
      hydrated = false;
      currentTier = 'full';
    }

    const hasTelemetry = hasTelemetryData(metrics);
    if (hasTelemetry) hydrated = true;
    const isRunning = Boolean(
      engine.isStopButtonPresent(composer.row) ||
      (Array.isArray(metrics?.liveSessions) && metrics.liveSessions.length > 0),
    );
    const emptyCompact = engine.resolveEffectiveEmptyCompact({
      hasTelemetry,
      hydrated,
      isRunning,
      conversationChanged,
    });

    if (prefs.barPlacement !== 'inline') {
      currentTier = prefs.stripMode === 'minimal' ? 'minimal-icon' : 'full';
      hostNode.setAttribute('data-tier', currentTier);
      return;
    }

    // Collect real left/right siblings in composer.row (computeFreeGap filters out empty flex-grow spacers!)
    const children = Array.from(composer.row.children);
    const barIdx = children.indexOf(hostNode);
    const leftSiblings = barIdx >= 0 ? children.slice(0, barIdx) : [composer.branch];
    const rightControls = barIdx >= 0 ? children.slice(barIdx + 1) : [];

    // Also include direct children inside composer.branch so an inner flex-grow spacer
    // inside composer.branch doesn't inflate leftEdge!
    const expandedLeft = [];
    for (const sib of leftSiblings) {
      if (sib === composer.branch && sib.children.length > 0) {
        expandedLeft.push(...Array.from(sib.children));
      } else {
        expandedLeft.push(sib);
      }
    }

    const rowStyle = window.getComputedStyle(composer.row);
    const gapInfo = engine.computeFreeGap({
      containerRect: composer.row.getBoundingClientRect(),
      leftSiblings: expandedLeft,
      rightControls,
      padLeft: parseFloat(rowStyle.paddingLeft) || 0,
      padRight: parseFloat(rowStyle.paddingRight) || 0,
    });

    const tierWidths = measureTierWidths();
    let nextTier = engine.chooseLayoutTier({
      freeGapPx: gapInfo.freeGapPx,
      tierWidths,
      currentTier,
      hysteresisPx: engine.INLINE_LAYOUT_HYSTERESIS_PX,
      stripMode: prefs.stripMode || 'full',
      emptyCompact,
    });

    hostNode.setAttribute('data-tier', nextTier);

    // Direct right-edge overlap safety check (replaces fragile 0.5px icon / +1px height baselines)
    if (nextTier !== 'minimal-icon' && engine.checkBarOverlap({ barRect: hostNode.getBoundingClientRect(), rightEdge: gapInfo.rightEdge, marginPx: 4 })) {
      const idx = engine.INLINE_LAYOUT_TIERS.indexOf(nextTier);
      if (idx >= 0 && idx + 1 < engine.INLINE_LAYOUT_TIERS.length) {
        nextTier = engine.INLINE_LAYOUT_TIERS[idx + 1];
        hostNode.setAttribute('data-tier', nextTier);
      }
    }

    currentTier = nextTier;
  }

  function scheduleLayout() {
    if (disposed || layoutRaf !== null) return;
    if (typeof window.requestAnimationFrame !== 'function') {
      runLayout();
      return;
    }
    layoutRaf = window.requestAnimationFrame(() => {
      layoutRaf = null;
      runLayout();
    });
  }

  function attachObservers(row) {
    rowResizeObserver?.disconnect();
    rowMutationObserver?.disconnect();
    if (!row) return;
    if (typeof ResizeObserver === 'function') {
      rowResizeObserver = new ResizeObserver(() => scheduleLayout());
      rowResizeObserver.observe(row);
    }
    if (typeof MutationObserver === 'function') {
      rowMutationObserver = new MutationObserver(() => scheduleLayout());
      rowMutationObserver.observe(row, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'data-testid'] });
    }
  }

  function mountToComposer(found) {
    composer = found;
    if (!hostNode) {
      hostNode = document.createElement('div');
      hostNode.setAttribute(BAR_ATTR, 'true');
      hostNode.setAttribute('translate', 'no');
      shadowRoot = hostNode.attachShadow({ mode: 'open' });
      const styleEl = document.createElement('style');
      styleEl.textContent = cssText;
      shadowRoot.appendChild(styleEl);
      barEl = el('div', 'bar');
      shadowRoot.appendChild(barEl);
    }
    applyThemeAndPrefsToHost(hostNode);

    const placement = prefs.barPlacement || 'inline';
    if (placement === 'footer' && found.row.parentElement) {
      hostNode.style.cssText = 'display:flex;align-items:center;justify-content:center;width:100%;height:26px;margin:4px 0 0;position:relative;';
      if (hostNode.parentElement !== found.row.parentElement || hostNode.previousElementSibling !== found.row) {
        found.row.parentElement.insertBefore(hostNode, found.row.nextSibling);
      }
    } else if (placement === 'topbar') {
      hostNode.style.cssText = 'position:fixed;top:6px;right:120px;z-index:2147482000;display:flex;align-items:center;height:26px;';
      if (hostNode.parentElement !== document.body) {
        document.body.appendChild(hostNode);
      }
    } else {
      // Inline: do NOT pre-constrain --apd-native-room with fragile naturalFlexItemWidth!
      hostNode.style.cssText = 'display:inline-flex;align-items:center;min-width:0;height:26px;margin:0 4px;position:relative;';
      if (hostNode.parentElement !== found.row || hostNode.previousElementSibling !== found.branch) {
        found.row.insertBefore(hostNode, found.branch.nextSibling);
      }
    }

    renderChips();
    attachObservers(found.row);
    scheduleLayout();
  }

  function scanAndMount() {
    if (disposed) return;
    const found = findComposer();
    if (!found) return;
    if (!composer || composer.row !== found.row || !hostNode?.isConnected) {
      mountToComposer(found);
    }
  }

  function scheduleScan() {
    if (disposed || scanRaf !== null) return;
    if (typeof window.requestAnimationFrame !== 'function') {
      scanAndMount();
      return;
    }
    scanRaf = window.requestAnimationFrame(() => {
      scanRaf = null;
      scanAndMount();
    });
  }

  function updateMetrics(nextMetrics) {
    if (disposed || !nextMetrics || typeof nextMetrics !== 'object') return;
    metrics = nextMetrics;
    if (typeof nextMetrics.speed?.tokensPerSec === 'number' && Number.isFinite(nextMetrics.speed.tokensPerSec)) {
      speedHistory.push(nextMetrics.speed.tokensPerSec);
      if (speedHistory.length > 24) speedHistory = speedHistory.slice(-24);
    }
    tierWidthCache = null;
    renderChips();
    if (activeCard && cardEl && !cardEl.hidden) {
      cardEl.replaceChildren(buildCardContent(activeCard));
    }
    scheduleLayout();
  }

  function updatePreferences(nextPrefs) {
    if (disposed || !nextPrefs || typeof nextPrefs !== 'object') return;
    const prevPlacement = prefs.barPlacement;
    prefs = { ...FORK_DEFAULTS, ...prefs, ...nextPrefs };
    tierWidthCache = null;
    globalScope.__apdHostBridge?.syncPreferences?.(prefs);
    globalScope.__apdSidebarShell?.setEnabled?.(prefs.sidebarDashboard !== false);
    if (hostNode) applyThemeAndPrefsToHost(hostNode);
    if (composer && prevPlacement !== prefs.barPlacement) {
      mountToComposer(composer);
    } else {
      renderChips();
      scheduleLayout();
    }
  }

  function resolveSidecarUrl() {
    const raw = typeof window.__apdSidecarUrl === 'string' && window.__apdSidecarUrl
      ? window.__apdSidecarUrl
      : (typeof window.__APD_BOOTSTRAP__?.sidecarUrl === 'string' ? window.__APD_BOOTSTRAP__.sidecarUrl : '');
    return raw.replace(/\/$/, '');
  }

  async function pollSidecar() {
    const cid = getCurrentConversationId();
    if (typeof window.__APD_SEND__ === 'function') {
      window.__APD_SEND__('requestMetrics', { conversationId: cid });
    }
    const base = resolveSidecarUrl();
    if (!base || typeof fetch !== 'function') return;
    try {
      const mUrl = cid ? `${base}/api/metrics?conversationId=${encodeURIComponent(cid)}` : `${base}/api/metrics`;
      const [mRes, pRes] = await Promise.all([
        fetch(mUrl, { cache: 'no-store' }),
        fetch(`${base}/api/preferences`, { cache: 'no-store' }),
      ]);
      if (disposed) return;
      if (mRes.ok) {
        const mJson = await mRes.json();
        if (mJson?.ok) updateMetrics(mJson);
      }
      if (pRes.ok) {
        const pJson = await pRes.json();
        if (pJson?.ok && pJson.preferences) updatePreferences(pJson.preferences);
      }
    } catch {
      // Transient sidecar disconnect: never collapse to icons-only while hydrated/running.
    }
  }

  function onDocClick(event) {
    if (!pinnedCard) return;
    const target = event.target;
    if (hostNode && target instanceof Node && hostNode.contains(target)) return;
    if (leftQuotaNode && target instanceof Node && leftQuotaNode.contains(target)) return;
    closeCard();
  }

  function onMetricsEvent(event) {
    if (event?.detail && typeof event.detail === 'object') updateMetrics(event.detail);
  }

  function onPreferencesEvent(event) {
    if (event?.detail && typeof event.detail === 'object') updatePreferences(event.detail);
  }

  document.addEventListener('click', onDocClick);
  window.addEventListener('apd:metrics', onMetricsEvent);
  window.addEventListener('apd:preferences', onPreferencesEvent);
  if (typeof MutationObserver === 'function' && (document.documentElement || document.body)) {
    domObserver = new MutationObserver(scheduleScan);
    domObserver.observe(document.documentElement || document.body, { childList: true, subtree: true });
  }
  scanAndMount();

  if (resolveSidecarUrl()) {
    void pollSidecar();
    pollTimer = setInterval(pollSidecar, 2000);
  }

  globalScope.__apdInlineBar = Object.freeze({
    FORK_DEFAULTS,
    updateMetrics,
    updatePreferences,
    relayout: scheduleLayout,
    dispose() {
      disposed = true;
      clearInterval(pollTimer);
      clearTimeout(hoverOpenTimer);
      clearTimeout(hoverCloseTimer);
      if (scanRaf !== null && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(scanRaf);
      if (layoutRaf !== null && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(layoutRaf);
      domObserver?.disconnect();
      rowResizeObserver?.disconnect();
      rowMutationObserver?.disconnect();
      document.removeEventListener('click', onDocClick);
      window.removeEventListener('apd:metrics', onMetricsEvent);
      window.removeEventListener('apd:preferences', onPreferencesEvent);
      hostNode?.remove();
      leftQuotaNode?.remove();
      turnFooterNode?.remove();
      delete globalScope.__apdInlineBar;
    },
  });
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {}));
