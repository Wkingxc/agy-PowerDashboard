// Pure, deterministic Measured-Free-Gap Layout Engine for AGY PowerDashboard.
// Classic-script browser compatible (CDP injection) and Node.js ESM importable
// via globalThis.__apdLayoutEngine. Zero third-party dependencies.
(function initApdLayoutEngine(globalScope) {
  'use strict';

  const INLINE_LAYOUT_TIERS = Object.freeze([
    'full',
    'compact',
    'dense',
    'icons-only',
    'minimal-icon',
  ]);

  const INLINE_LAYOUT_MIN_GAP_PX = 16;
  const INLINE_LAYOUT_HYSTERESIS_PX = 16;
  const FORK_DEFAULT_BAR_ORDER = Object.freeze(['speed', 'context', 'cache', 'quota']);

  const CONTENT_TAGS = new Set([
    'SVG',
    'IMG',
    'CANVAS',
    'VIDEO',
    'INPUT',
    'TEXTAREA',
    'SELECT',
    'BUTTON',
  ]);

  const INTERACTIVE_SELECTOR = 'svg,img,canvas,video,input,textarea,select,button,[role="button"],[role="combobox"]';

  function readRect(item) {
    if (!item || typeof item !== 'object') return null;
    const r = typeof item.getBoundingClientRect === 'function'
      ? item.getBoundingClientRect()
      : item.rect;
    if (!r || typeof r.left !== 'number' || typeof r.right !== 'number') return null;
    const width = typeof r.width === 'number' ? r.width : (r.right - r.left);
    const height = typeof r.height === 'number'
      ? r.height
      : (typeof r.top === 'number' && typeof r.bottom === 'number' ? r.bottom - r.top : 0);
    return {
      left: r.left,
      right: r.right,
      top: typeof r.top === 'number' ? r.top : 0,
      bottom: typeof r.bottom === 'number' ? r.bottom : height,
      width,
      height,
    };
  }

  function readComputedStyle(item, customGetter) {
    if (!item || typeof item !== 'object') return null;
    if (typeof customGetter === 'function') {
      try {
        return customGetter(item) || null;
      } catch {
        return null;
      }
    }
    if (item.computedStyle && typeof item.computedStyle === 'object') {
      return item.computedStyle;
    }
    if (typeof globalScope.getComputedStyle === 'function' && item.nodeType === 1) {
      try {
        return globalScope.getComputedStyle(item);
      } catch {
        return null;
      }
    }
    return item.style && typeof item.style === 'object' ? item.style : null;
  }

  function isOwnBarElement(el) {
    if (!el || typeof el !== 'object') return false;
    if (el.dataset?.apdBar === 'true' || el.dataset?.apdQuotaLeft === 'true') return true;
    if (typeof el.getAttribute === 'function') {
      if (el.getAttribute('data-apd-bar') === 'true' || el.getAttribute('data-apd-quota-left') === 'true') {
        return true;
      }
    }
    return false;
  }

  /**
   * Determines whether an element in the composer row is a real, visible,
   * in-flow, content-bearing native control.
   * Explicitly filters out empty zero-text/zero-SVG flex-grow spacer divs
   * whose bounding boxes span the empty middle of the toolbar.
   */
  function isContentBearingElement(el, opts = {}) {
    if (!el || typeof el !== 'object') return false;
    if (isOwnBarElement(el)) return false;
    if (el.hidden === true || el.inert === true) return false;
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true' && !el.querySelector?.(INTERACTIVE_SELECTOR)) {
      return false;
    }
    if (typeof el.closest === 'function' && el.closest('[hidden],[inert]')) return false;

    const cs = readComputedStyle(el, opts.getComputedStyle);
    if (cs) {
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cs.opacity === '0' || cs.opacity === 0) return false;
      if (cs.position === 'absolute' || cs.position === 'fixed') return false;
    }

    const rect = readRect(el);
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;

    const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    if (CONTENT_TAGS.has(tag)) return true;

    const rawText = typeof el.innerText === 'string'
      ? el.innerText
      : (typeof el.textContent === 'string' ? el.textContent : '');
    if (rawText.trim().length > 0) return true;

    if (el.hasSvg === true || el.hasMedia === true || el.hasControls === true) return true;

    if (typeof el.querySelector === 'function') {
      if (el.querySelector(INTERACTIVE_SELECTOR)) return true;
    }

    // Otherwise this is an empty structural wrapper or flex-grow spacer div.
    return false;
  }

  /**
   * Measures true painted horizontal free gap between visible, content-bearing
   * left controls and right controls in the composer toolbar row.
   */
  function computeFreeGap({
    containerRect,
    leftSiblings = [],
    rightControls = [],
    minGapPx = INLINE_LAYOUT_MIN_GAP_PX,
    padLeft = 0,
    padRight = 0,
    getComputedStyle: customGetComputedStyle = null,
  } = {}) {
    const cRect = readRect({ rect: containerRect });
    if (!cRect || cRect.width <= 0) {
      return {
        leftEdge: 0,
        rightEdge: 0,
        rawGapPx: 0,
        freeGapPx: 0,
        leftCount: 0,
        rightCount: 0,
      };
    }

    const opts = { getComputedStyle: customGetComputedStyle };
    const safePadLeft = Number.isFinite(padLeft) ? Math.max(0, padLeft) : 0;
    const safePadRight = Number.isFinite(padRight) ? Math.max(0, padRight) : 0;
    const safeMinGap = Number.isFinite(minGapPx) ? Math.max(0, minGapPx) : INLINE_LAYOUT_MIN_GAP_PX;

    let leftEdge = cRect.left + safePadLeft;
    let rightEdge = cRect.right - safePadRight;
    let leftCount = 0;
    let rightCount = 0;

    if (Array.isArray(leftSiblings)) {
      for (const item of leftSiblings) {
        if (!isContentBearingElement(item, opts)) continue;
        const r = readRect(item);
        if (!r) continue;
        leftCount += 1;
        if (r.right > leftEdge) leftEdge = r.right;
      }
    }

    if (Array.isArray(rightControls)) {
      for (const item of rightControls) {
        if (!isContentBearingElement(item, opts)) continue;
        const r = readRect(item);
        if (!r) continue;
        rightCount += 1;
        if (r.left < rightEdge) rightEdge = r.left;
      }
    }

    const rawGapPx = Math.max(0, Math.floor(rightEdge - leftEdge));
    const freeGapPx = Math.max(0, Math.floor(rightEdge - leftEdge - safeMinGap));

    return {
      leftEdge,
      rightEdge,
      rawGapPx,
      freeGapPx,
      leftCount,
      rightCount,
    };
  }

  /**
   * Selects the widest safe layout tier with hysteresis and ZERO sticky lock-in.
   * - Downgrades immediately when freeGapPx < width(currentTier).
   * - Upgrades immediately on ANY layout pass to the widest tier W where
   *   freeGapPx >= width(W) + hysteresisPx, regardless of whether rowWidth changed.
   * - Remains stable inside the hysteresis deadband to prevent flicker.
   */
  function chooseLayoutTier({
    freeGapPx = 0,
    tierWidths = {},
    currentTier = 'full',
    hysteresisPx = INLINE_LAYOUT_HYSTERESIS_PX,
    stripMode = 'full',
    emptyCompact = false,
  } = {}) {
    const gap = Number.isFinite(freeGapPx) ? Math.max(0, freeGapPx) : 0;
    const hyst = Number.isFinite(hysteresisPx) ? Math.max(0, hysteresisPx) : INLINE_LAYOUT_HYSTERESIS_PX;

    if (stripMode === 'minimal') {
      return 'minimal-icon';
    }

    const activeLadder = INLINE_LAYOUT_TIERS.filter(
      (tier) => typeof tierWidths?.[tier] === 'number' && Number.isFinite(tierWidths[tier]),
    );
    if (!activeLadder.length) {
      return emptyCompact ? 'icons-only' : 'full';
    }

    if (emptyCompact) {
      const iconsWidth = tierWidths['icons-only'];
      if (typeof iconsWidth === 'number' && gap < iconsWidth && activeLadder.includes('minimal-icon')) {
        return 'minimal-icon';
      }
      return activeLadder.includes('icons-only') ? 'icons-only' : activeLadder[activeLadder.length - 1];
    }

    let curIdx = activeLadder.indexOf(currentTier);
    if (curIdx === -1) curIdx = 0;

    // 1. Immediate upgrade check: find the widest tier strictly wider than current
    //    that satisfies freeGapPx >= width(T) + hysteresisPx.
    for (let i = 0; i < curIdx; i += 1) {
      const candidate = activeLadder[i];
      if (gap >= tierWidths[candidate] + hyst) {
        return candidate;
      }
    }

    // 2. Stay on current tier if it still fits (deadband stability).
    const curTier = activeLadder[curIdx];
    if (gap >= tierWidths[curTier]) {
      return curTier;
    }

    // 3. Downgrade immediately to the widest narrower tier that fits.
    for (let i = curIdx + 1; i < activeLadder.length; i += 1) {
      const candidate = activeLadder[i];
      if (gap >= tierWidths[candidate]) {
        return candidate;
      }
    }

    return activeLadder[activeLadder.length - 1];
  }

  /**
   * Streaming & Hydration Guard:
   * Once hydrated === true OR isRunning === true (stop button visible / conversation
   * running), transient empty/partial telemetry polls MUST NEVER flip emptyCompact = true
   * or force icons-only. Resets only on conversation switch.
   */
  function resolveEffectiveEmptyCompact({
    hasTelemetry = false,
    hydrated = false,
    isRunning = false,
    conversationChanged = false,
  } = {}) {
    if (conversationChanged) {
      return !hasTelemetry;
    }
    if (hasTelemetry) {
      return false;
    }
    if (hydrated || isRunning) {
      return false;
    }
    return true;
  }

  /**
   * Weekly single-ring invariant:
   * When quotaDisplay === 'weekly', ALWAYS render a single ring ('single'),
   * never dual concentric rings even when 5h quota is present.
   */
  function resolveQuotaRingMode({
    quotaDisplay = 'weekly',
    hasFiveHour = false,
    hasWeekly = false,
  } = {}) {
    if (quotaDisplay === 'weekly') {
      return 'single';
    }
    return (hasFiveHour && hasWeekly) ? 'dual' : 'single';
  }

  /**
   * Direct overlap check replacing fragile 0.5px icon-width / +1px branch-height checks.
   */
  function checkBarOverlap({ barRect, rightEdge, marginPx = 4 } = {}) {
    const b = readRect({ rect: barRect });
    if (!b || !Number.isFinite(rightEdge)) return false;
    const margin = Number.isFinite(marginPx) ? marginPx : 4;
    return b.right > (rightEdge - margin);
  }

  /**
   * Builds a deterministic cache key for intrinsic tier width measurements.
   */
  function buildTierCacheKey({
    contentText = '',
    font = '',
    visualStyle = 'pill',
    barOrder = FORK_DEFAULT_BAR_ORDER,
    barHidden = [],
  } = {}) {
    const order = Array.isArray(barOrder) ? barOrder.join(',') : FORK_DEFAULT_BAR_ORDER.join(',');
    const hidden = Array.isArray(barHidden) ? [...barHidden].sort().join(',') : '';
    return `${visualStyle}|${font}|${order}|${hidden}|${contentText}`;
  }

  /**
   * Detects whether an active stop/cancel control is visible in the composer row.
   */
  function isStopButtonPresent(rowEl) {
    if (!rowEl || typeof rowEl.querySelectorAll !== 'function') return false;
    const candidates = rowEl.querySelectorAll(
      '[data-testid="stop-button"],[data-testid="cancel-button"],button[aria-label]',
    );
    for (const btn of candidates) {
      if (!isContentBearingElement(btn)) continue;
      const testId = btn.getAttribute?.('data-testid') || '';
      if (testId === 'stop-button' || testId === 'cancel-button') return true;
      const aria = btn.getAttribute?.('aria-label') || '';
      if (/^(?:stop|cancel|停止|取消)(?:\b|\s|生成|任务|响应|$)/i.test(aria.trim())) return true;
    }
    return false;
  }

  const api = Object.freeze({
    INLINE_LAYOUT_TIERS,
    INLINE_LAYOUT_MIN_GAP_PX,
    INLINE_LAYOUT_HYSTERESIS_PX,
    FORK_DEFAULT_BAR_ORDER,
    isContentBearingElement,
    computeFreeGap,
    chooseLayoutTier,
    resolveEffectiveEmptyCompact,
    resolveQuotaRingMode,
    checkBarOverlap,
    buildTierCacheKey,
    isStopButtonPresent,
  });

  if (globalScope && typeof globalScope === 'object') {
    globalScope.__apdLayoutEngine = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {}));
