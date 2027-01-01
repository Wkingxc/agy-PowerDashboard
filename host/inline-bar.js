// AGY PowerDashboard — Shadow DOM Inline Status Bar
// Classic-script browser compatible (CDP injection).
// Directly reuses agy-context-dashboard's exact theme/color/font engine (compat/theme.cjs),
// verbatim 12px conic-gradient .context-ring, 14px/15px 2.35-stroke .quota-ring,
// 16x10 pulse/bolt speed badge, cache cylinder, pill/classic styles, and quota family tinting,
// paired with the Measured-Free-Gap Layout Engine that permanently fixes runtime icons-only collapse.
(function initApdInlineBar(globalScope) {
  'use strict';

  if (globalScope.__apdInlineBar) {
    try { globalScope.__apdInlineBar.dispose?.(); } catch {}
  }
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

  // --- Verbatim agy-context-dashboard Theme Engine (compat/theme.cjs) ---
  const BAR_COLOR_KEYS = ['speed', 'token', 'quota', 'context', 'cacheHit', 'cacheHitHigh', 'cacheHitMid', 'cacheHitLow', 'cacheHitCold'];
  const SEG_COLOR_KEYS = ['seg-chat', 'seg-tool', 'seg-system', 'seg-rules', 'seg-skills', 'seg-subagents', 'seg-plugins', 'seg-mcp', 'seg-thinking', 'seg-reply', 'seg-assistant', 'seg-other'];
  const THEME_PALETTES = {
    dark: {
      scheme: 'dark', page: '#121315', background: '#1c1d1f', card: '#2a2c2f', 'card-end': '#303235',
      foreground: '#e1e3e7', chip: '#aaaeb6', muted: '#adb2ba', subtle: '#a3aab5', label: '#b8bdc5',
      hover: '#292b2e', 'hover-text': '#d9dce2', accent: '#85a8ff', 'context-accent': '#7688b2',
      'quota-accent': '#7ea5ff', 'claude-accent': '#e07a5f', emphasis: '#dbe5ff', border: '#41454d',
      separator: '#ffffff15', track: '#ffffff15', control: '#383b3f', 'control-text': '#c2c7d1',
      menu: '#303338', selected: '#444950', ring: '#9fadc7', 'ring-track': '#565c67', dot: '#777c84',
      success: '#8bb19b', warning: '#f59e0b', danger: '#e99b9b', shadow: '#0005',
      'seg-chat': '#2ee6a6', 'seg-tool': '#f28c38', 'seg-system': '#94a3b8', 'seg-rules': '#f05a67',
      'seg-skills': '#38d97c', 'seg-subagents': '#cf79f2', 'seg-plugins': '#f5b82e', 'seg-mcp': '#ec5a96',
      'seg-thinking': '#a78bfa', 'seg-reply': '#60a5fa', 'seg-assistant': '#7494b8', 'seg-other': '#64748b',
    },
    light: {
      scheme: 'light', page: '#f5f6f8', background: '#ffffff', card: '#ffffff', 'card-end': '#f5f7fa',
      foreground: '#202631', chip: '#485261', muted: '#596575', subtle: '#626d7c', label: '#515c6b',
      hover: '#e9edf3', 'hover-text': '#172333', accent: '#315fc4', 'context-accent': '#4e6799',
      'quota-accent': '#4678e6', 'claude-accent': '#c65d3b', emphasis: '#284e9b', border: '#ccd3df',
      separator: '#18253b20', track: '#dce2ec', control: '#e8edf4', 'control-text': '#354255',
      menu: '#ffffff', selected: '#e4ebf6', ring: '#4667a0', 'ring-track': '#c5cedd', dot: '#707b8a',
      success: '#347451', warning: '#d97706', danger: '#b13c3c', shadow: '#14234026',
      'seg-chat': '#0f9f74', 'seg-tool': '#d97706', 'seg-system': '#64748b', 'seg-rules': '#dc3545',
      'seg-skills': '#16a34a', 'seg-subagents': '#a855f7', 'seg-plugins': '#ca8a04', 'seg-mcp': '#db2777',
      'seg-thinking': '#7c3aed', 'seg-reply': '#2563eb', 'seg-assistant': '#476f95', 'seg-other': '#475569',
    },
  };
  const GENERIC_FONTS = new Set(['sans-serif', 'serif', 'monospace', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'cursive', 'fantasy', 'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont']);
  const UNSAFE_FONT = /[;{}<>\\/\n\r\0]|url\s*\(|var\s*\(|expression\s*\(|javascript:|@import/i;
  const FONT_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer', 'default', 'none', 'normal']);

  function normalizeHexColor(value) {
    if (typeof value !== 'string') return null;
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
    if (!m) return null;
    const h = m[1].length === 3 ? Array.from(m[1], (c) => c + c).join('') : m[1];
    return `#${h.toLowerCase()}`;
  }

  function normalizeBarColors(value) {
    const out = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    for (const key of BAR_COLOR_KEYS) {
      const clean = normalizeHexColor(value[key]);
      if (clean) out[key] = clean;
    }
    return out;
  }

  function sanitizeFontFamily(value) {
    if (typeof value !== 'string') return null;
    const raw = value.replace(/[\r\n\t]+/g, ' ').trim();
    if (!raw || raw.length > 240 || UNSAFE_FONT.test(raw)) return null;
    const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
    if (!parts.length || parts.length > 12) return null;
    const cleaned = [];
    for (const part of parts) {
      const quoted = /^(['"]).*\1$/.test(part);
      const name = (quoted ? part.slice(1, -1) : part).trim();
      if (!name || name.length > 80 || FONT_KEYWORDS.has(name.toLowerCase())) return null;
      if (quoted && !/^[\p{L}\p{N} _.+()-]+$/u.test(name)) return null;
      if (!quoted && !/^[\p{L}\p{N} _.-]+$/u.test(name)) return null;
      const lower = name.toLowerCase();
      if (GENERIC_FONTS.has(lower)) {
        cleaned.push(lower === 'blinkmacsystemfont' ? 'BlinkMacSystemFont' : lower);
        continue;
      }
      if (name.startsWith('-')) return null;
      cleaned.push(quoted || /[^A-Za-z0-9_-]/.test(name) ? `'${name}'` : name);
    }
    return cleaned.join(', ');
  }

  function withFontFallback(family, mono = false) {
    const clean = sanitizeFontFamily(family);
    if (!clean) return null;
    const tail = clean.split(',').at(-1)?.trim().replace(/^['"]|['"]$/g, '').toLowerCase();
    if (GENERIC_FONTS.has(tail)) return clean;
    return mono
      ? `${clean}, ui-monospace, 'Cascadia Mono', 'Consolas', monospace`
      : `${clean}, 'Microsoft YaHei', sans-serif`;
  }

  const luminance = (rgbVal) => rgbVal
    .map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    })
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  const mix = (a, b, amount) => a.map((v, i) => Math.round(v + (b[i] - v) * amount));
  const mutedContext = (color, dark) => {
    const l = Math.round(0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]);
    const desat = mix(color, [l, l, l], dark ? 0.35 : 0.42);
    return dark ? mix(desat, [38, 42, 48], 0.22) : desat;
  };
  const colorCss = (color) => `rgb(${color.join(' ')})`;

  function attachThemeController(target, { onChange = null } = {}) {
    const media = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : { matches: true, addEventListener() {}, removeEventListener() {} };
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext ? canvas.getContext('2d', { willReadFrequently: true }) : null;
    let stopped = false;
    let themeMode = 'auto';
    let barColors = {};
    let lastSig = null;

    function rgb(color) {
      if (!color || !context || (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('color', color))) {
        return null;
      }
      try {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = 'transparent';
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        if (a < 250) return null;
        return [r, g, b];
      } catch {
        return null;
      }
    }

    function fromColor(color) {
      const values = rgb(color);
      return values ? (0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2] >= 145 ? 'light' : 'dark') : null;
    }

    function explicit(element) {
      if (!element) return null;
      for (const key of ['data-theme', 'data-color-mode', 'data-theme-mode', 'data-vscode-theme-kind']) {
        const value = element.getAttribute?.(key)?.toLowerCase();
        if (/^(light|light-theme|vs|vscode-light|hc-light)$/.test(value || '')) return 'light';
        if (/^(dark|dark-theme|vs-dark|vscode-dark|hc-black|hc-dark)$/.test(value || '')) return 'dark';
      }
      const classes = element.classList;
      if (!classes) return null;
      const light = ['light', 'light-theme', 'theme-light', 'vscode-light', 'vs'].some((v) => classes.contains(v));
      const dark = ['dark', 'dark-theme', 'theme-dark', 'vscode-dark', 'vs-dark', 'hc-black'].some((v) => classes.contains(v));
      return light === dark ? null : light ? 'light' : 'dark';
    }

    function resolveHostScheme() {
      const root = document.documentElement;
      const declared = explicit(document.body) || explicit(root);
      if (declared) return declared;
      const sdk = fromColor(getComputedStyle(root).getPropertyValue('--background').trim());
      if (sdk) return sdk;
      for (let element = target.parentElement; element; element = element.parentElement) {
        const theme = explicit(element) || fromColor(getComputedStyle(element).backgroundColor);
        if (theme) return theme;
      }
      const scheme = getComputedStyle(root).colorScheme;
      if (scheme === 'light' || scheme === 'dark') return scheme;
      return media.matches ? 'dark' : 'light';
    }

    function resolve() {
      if (themeMode === 'light' || themeMode === 'dark') return themeMode;
      return resolveHostScheme();
    }

    function hostColor(tokens) {
      const elements = [target.parentElement, document.body, document.documentElement];
      for (const element of elements.filter(Boolean)) {
        const st = getComputedStyle(element);
        for (const token of tokens) {
          const value = st.getPropertyValue(token).trim();
          if (!value) continue;
          const color = rgb(value) || rgb(`hsl(${value})`);
          if (color) return color;
        }
      }
      return null;
    }

    function readableColor(color, surfaces) {
      if (!color) return null;
      const readable = (values) => surfaces.every((surface) => contrast(values, surface) >= 4.5);
      if (readable(color)) return colorCss(color);
      const ends = [[255, 255, 255], [0, 0, 0]];
      const score = (values) => Math.min(...surfaces.map((surface) => contrast(values, surface)));
      const end = score(ends[0]) >= score(ends[1]) ? ends[0] : ends[1];
      for (let step = 1; step <= 100; step++) {
        const mixed = mix(color, end, step / 100);
        if (readable(mixed)) return colorCss(mixed);
      }
      return colorCss(end);
    }

    function deriveSurfaceValues(background, card, foreground, dark) {
      const end = dark ? [255, 255, 255] : [0, 0, 0];
      const hover = mix(card, end, 0.06);
      const control = mix(card, end, 0.08);
      const selected = mix(card, end, 0.12);
      const surfaces = [background, card, hover, control, selected];
      const text = rgb(readableColor(foreground, surfaces)) || foreground;
      const values = {
        page: background,
        background,
        card,
        'card-end': card,
        menu: card,
        hover,
        control,
        selected,
        foreground: text,
        chip: mix(card, text, 0.8),
        muted: mix(card, text, 0.75),
        subtle: mix(card, text, 0.7),
        label: mix(card, text, 0.8),
        'hover-text': text,
        'control-text': mix(card, text, 0.85),
        border: mix(card, text, 0.24),
        separator: mix(card, text, 0.14),
        track: mix(card, text, 0.14),
        'ring-track': mix(card, text, 0.24),
        dot: mix(card, text, 0.6),
      };
      for (const key of ['chip', 'muted', 'subtle', 'label', 'control-text']) {
        values[key] = rgb(readableColor(values[key], surfaces)) || values[key];
      }
      return {
        values: {
          ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, colorCss(v)])),
          shadow: dark ? 'rgba(0,0,0,.38)' : 'rgba(20,35,64,.14)',
        },
        surfaces,
      };
    }

    function surfaceColors(theme) {
      const followHost = themeMode === 'auto';
      const explicitBg = hostColor(['--background', '--color-background']);
      const explicitMatches = Boolean(explicitBg && ((luminance(explicitBg) < 0.35) === (theme === 'dark')));
      let background = explicitBg && (followHost || explicitMatches) ? explicitBg : null;
      if (!background) {
        for (let element = target.parentElement; element; element = element.parentElement) {
          const candidate = rgb(getComputedStyle(element).backgroundColor);
          if (candidate && (followHost || (luminance(candidate) < 0.35) === (theme === 'dark'))) {
            background = candidate;
            break;
          }
        }
      }
      if (!background) return {};
      const hostMatchesTheme = followHost || explicitMatches || (!explicitBg && resolveHostScheme() === theme);
      const dark = luminance(background) < 0.35;
      const end = dark ? [255, 255, 255] : [0, 0, 0];
      let card = (hostMatchesTheme ? hostColor(['--popover', '--card', '--color-card']) : null) || mix(background, end, dark ? 0.05 : 0.015);
      const commonContrast = (bg) => Math.max(...[[255, 255, 255], [0, 0, 0]].map((fg) => Math.min(contrast(fg, background), contrast(fg, bg))));
      if (commonContrast(card) < 4.5) card = mix(background, end, dark ? 0.05 : 0.015);
      const foreground = (hostMatchesTheme ? hostColor(['--foreground', '--color-foreground']) : null) || rgb(THEME_PALETTES[dark ? 'dark' : 'light'].foreground);
      return deriveSurfaceValues(background, card, foreground, dark).values;
    }

    function hostCssVar(keys) {
      for (const source of [target.parentElement, document.body, document.documentElement]) {
        if (!source) continue;
        const computed = getComputedStyle(source);
        for (const key of keys) {
          const clean = sanitizeFontFamily(source.style?.getPropertyValue?.(key)) || sanitizeFontFamily(computed.getPropertyValue(key));
          if (clean) return clean;
        }
      }
      return null;
    }

    function resolvedFonts() {
      let ui = null;
      for (const source of [target.parentElement, document.body, document.documentElement]) {
        if (!source?.style?.fontFamily) continue;
        const clean = sanitizeFontFamily(source.style.fontFamily);
        if (clean) { ui = clean; break; }
      }
      ui ||= hostCssVar(['--ui-font-family', '--font-sans', '--font-family', '--vscode-font-family', '--antigravity-font-family']);
      if (!ui) {
        for (const source of [target.parentElement, document.body, document.documentElement]) {
          if (!source) continue;
          const clean = sanitizeFontFamily(getComputedStyle(source).fontFamily);
          if (clean) { ui = clean; break; }
        }
      }
      const mono = hostCssVar(['--vscode-editor-font-family', '--font-mono']);
      return { font: withFontFallback(ui, false), fontMono: withFontFallback(mono, true) };
    }

    function update() {
      if (stopped) return 'dark';
      const theme = resolve();
      const hostMatchesTheme = themeMode === 'auto' || resolveHostScheme() === theme;
      if (target.getAttribute('data-apd-theme') !== theme) {
        target.setAttribute('data-apd-theme', theme);
      }
      const values = surfaceColors(theme);
      for (const key of SEG_COLOR_KEYS) values[key] = THEME_PALETTES[theme][key];
      const surfaces = [values.card || THEME_PALETTES[theme].card, values.background || THEME_PALETTES[theme].background, values.control || THEME_PALETTES[theme].control].map(rgb).filter(Boolean);
      const primarySurfaces = [values.background || THEME_PALETTES[theme].background, values.card || THEME_PALETTES[theme].card].map(rgb).filter(Boolean);
      const domPrimary = hostMatchesTheme ? hostColor(['--primary', '--color-primary']) : null;
      // Ignore host --primary tokens that are dark/low-contrast button surfaces
      const usableDomPrimary = domPrimary && primarySurfaces.length && primarySurfaces.every((surface) => contrast(domPrimary, surface) >= 2.2)
        ? domPrimary
        : null;
      if (usableDomPrimary) {
        values.accent = colorCss(usableDomPrimary);
        values.ring = colorCss(usableDomPrimary);
        values['quota-accent'] = colorCss(usableDomPrimary);
        values['context-accent'] = colorCss(mutedContext(usableDomPrimary, theme === 'dark'));
      }
      if ((usableDomPrimary || values.card) && surfaces.length) {
        const emp = readableColor(usableDomPrimary || rgb(THEME_PALETTES[theme].emphasis), surfaces);
        if (emp) values.emphasis = emp;
      }
      if (values.card && surfaces.length) {
        for (const key of ['success', 'warning', 'danger']) {
          const r = readableColor(rgb(THEME_PALETTES[theme][key]), surfaces);
          if (r) values[key] = r;
        }
      }
      for (const key of BAR_COLOR_KEYS) {
        if (barColors[key]) {
          const parsed = rgb(barColors[key]);
          values[`bar-${key}`] = parsed && surfaces.length ? readableColor(parsed, surfaces) : barColors[key];
        }
      }
      const fonts = resolvedFonts();
      for (const key of [...Object.keys(THEME_PALETTES[theme]), ...BAR_COLOR_KEYS.map((k) => `bar-${k}`)]) {
        const property = `--apd-${key}`;
        const value = values[key];
        if (value) {
          if (target.style.getPropertyValue(property) !== value) target.style.setProperty(property, value);
        } else if (target.style.getPropertyValue(property)) {
          target.style.removeProperty(property);
        }
      }
      const accentValues = rgb(values.accent || THEME_PALETTES[theme].accent);
      if (accentValues) {
        const onAccent = contrast([255, 255, 255], accentValues) >= contrast([16, 18, 20], accentValues) ? '#ffffff' : '#101214';
        if (target.style.getPropertyValue('--apd-on-accent') !== onAccent) target.style.setProperty('--apd-on-accent', onAccent);
        const softSurface = rgb(values.card || THEME_PALETTES[theme].card) || (theme === 'dark' ? [42, 44, 47] : [255, 255, 255]);
        const soft = mix(accentValues, softSurface, theme === 'dark' ? 0.84 : 0.92);
        const softCss = colorCss(soft);
        const softText = readableColor(accentValues, [soft]) || colorCss(accentValues);
        if (target.style.getPropertyValue('--apd-accent-soft') !== softCss) target.style.setProperty('--apd-accent-soft', softCss);
        if (target.style.getPropertyValue('--apd-accent-soft-text') !== softText) target.style.setProperty('--apd-accent-soft-text', softText);
      }
      for (const [property, value] of [['--apd-font', fonts.font], ['--apd-font-mono', fonts.fontMono]]) {
        if (value) {
          if (target.style.getPropertyValue(property) !== value) target.style.setProperty(property, value);
        } else if (target.style.getPropertyValue(property)) {
          target.style.removeProperty(property);
        }
      }
      const nextSig = JSON.stringify([theme, themeMode, barColors, values.background, values.card, values.accent, fonts.font, fonts.fontMono]);
      if (lastSig !== null && lastSig !== nextSig) {
        lastSig = nextSig;
        onChange?.(theme);
      } else {
        lastSig = nextSig;
      }
      return theme;
    }

    const observer = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
    const attributes = ['class', 'style', 'data-theme', 'data-color-mode', 'data-theme-mode', 'data-vscode-theme-kind', 'data-font', 'data-font-family'];
    if (observer) {
      const elements = new Set([document.documentElement, document.body]);
      for (let element = target.parentElement; element; element = element.parentElement) elements.add(element);
      for (const element of elements) {
        if (element) observer.observe(element, { attributes: true, attributeFilter: attributes });
      }
      if (document.head) {
        observer.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'media', 'disabled'] });
      }
    }
    media.addEventListener?.('change', update);
    const timer = setInterval(update, 1500);
    update();

    return {
      update,
      setThemeMode(value) {
        const next = value === 'light' || value === 'dark' ? value : 'auto';
        if (next === themeMode) return resolve();
        themeMode = next;
        return update();
      },
      setBarColors(value) {
        const next = normalizeBarColors(value);
        if (JSON.stringify(next) === JSON.stringify(barColors)) return resolve();
        barColors = next;
        return update();
      },
      dispose() {
        stopped = true;
        observer?.disconnect();
        media.removeEventListener?.('change', update);
        clearInterval(timer);
      },
    };
  }

  const FALLBACK_CSS = [
    ':host{display:inline-flex;align-items:center;flex:0 1 auto;min-width:0;font-family:var(--apd-font,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif);font-size:11px;color:var(--apd-foreground,#e1e3e7);position:relative}',
    '*{box-sizing:border-box}[hidden]{display:none!important}button{font:inherit;cursor:pointer}',
    'svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round;flex:none}',
    'svg.cat-badge{width:16px;height:10px;fill:none;stroke:none;stroke-width:0;overflow:visible}',
    'svg.cat-badge .speed-pulse-icon{fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}',
    'svg.cat-badge .speed-bolt-icon{fill:var(--apd-bar-speed,var(--apd-bolt,#fbbf24));stroke:none}',
    '.bar{display:flex;align-items:center;gap:4px;min-height:28px;background:transparent;overflow:clip;min-width:0;max-width:100%}',
    ':host([data-visual-style="pill"]) .bar{height:26px;min-height:26px;padding:0 7px;gap:0;border-radius:999px;background:transparent}',
    ':host([data-visual-style="pill"]) .bar:hover{background:color-mix(in srgb,var(--apd-foreground,#e1e3e7) 6.5%,transparent)}',
    ':host([data-visual-style="pill"]) .chip{padding:1px 6px;gap:3.5px;border-radius:999px;line-height:16px}',
    ':host([data-visual-style="pill"]:not([data-tier="icons-only"]):not([data-tier="minimal-icon"])) .chip:not([hidden]) ~ .chip:not([hidden]){position:relative;margin-left:4px}',
    ':host([data-visual-style="pill"]:not([data-tier="icons-only"]):not([data-tier="minimal-icon"])) .chip:not([hidden]) ~ .chip:not([hidden])::before{content:"";position:absolute;left:-2.5px;top:50%;width:1px;height:10px;transform:translateY(-50%);background:color-mix(in srgb,var(--apd-foreground,#e1e3e7) 16%,transparent)}',
    '.chip{display:flex;flex:0 0 auto;align-items:center;gap:3.5px;color:var(--apd-chip,#aaaeb6);background:transparent;border:0;border-radius:6px;padding:2px 4px;white-space:nowrap;line-height:18px}',
    '.chip strong{font-weight:550;font-variant-numeric:tabular-nums}.dim{color:var(--apd-muted,#adb2ba)}',
    '.context-ring{display:inline-block;flex:none;width:12px;height:12px;border-radius:50%;background:conic-gradient(var(--ring-color,var(--apd-ring,#9fadc7)) var(--used-angle,0deg),var(--apd-ring-track,#565c67) 0);mask:radial-gradient(circle,transparent 43%,#000 47%);-webkit-mask:radial-gradient(circle,transparent 43%,#000 47%)}',
    '.quota-ring{width:14px;height:14px;stroke-width:2.35}.quota-ring .ring-track{stroke:color-mix(in srgb,var(--apd-ring-track,#565c67) 78%,transparent)}.quota-ring .ring-arc{stroke:var(--apd-bar-quota,var(--apd-quota-accent,var(--apd-accent,#85a8ff)))}',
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
  let themeController = null;
  let leftQuotaNode = null;
  let leftQuotaShadow = null;
  let leftThemeController = null;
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
    const sign = n < 0 ? '-' : '';
    const abs = Math.abs(n);
    for (const [base, suffix, nextBase, nextSuffix] of [
      [1e12, 'T', 0, ''],
      [1e9, 'B', 1e12, 'T'],
      [1e6, 'M', 1e9, 'B'],
      [1e3, 'K', 1e6, 'M'],
    ]) {
      if (abs >= base) {
        const scaled = abs / base;
        const rounded = Number(scaled.toFixed(1));
        return nextBase && rounded * base >= nextBase
          ? `${sign}1${nextSuffix}`
          : `${sign}${rounded}${suffix}`;
      }
    }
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

  function applyLayoutStyleWithoutWipingVars(target, placement) {
    if (!target) return;
    // Set ONLY layout properties — NEVER overwrite cssText (which wipes --apd-* theme vars!)
    target.style.boxSizing = 'border-box';
    if (placement === 'footer') {
      target.style.position = 'relative';
      target.style.top = '';
      target.style.right = '';
      target.style.zIndex = '';
      target.style.display = 'flex';
      target.style.alignItems = 'center';
      target.style.justifyContent = 'center';
      target.style.width = '100%';
      target.style.minWidth = '0';
      target.style.maxWidth = '100%';
      target.style.height = '26px';
      target.style.margin = '4px 0 0';
    } else if (placement === 'topbar') {
      target.style.position = 'fixed';
      target.style.top = '6px';
      target.style.right = '120px';
      target.style.zIndex = '2147482000';
      target.style.display = 'flex';
      target.style.alignItems = 'center';
      target.style.justifyContent = '';
      target.style.width = 'auto';
      target.style.minWidth = '0';
      target.style.maxWidth = 'calc(100vw - 260px)';
      target.style.height = '28px';
      target.style.margin = '0';
    } else {
      target.style.position = 'relative';
      target.style.top = '';
      target.style.right = '';
      target.style.zIndex = '';
      target.style.display = 'inline-flex';
      target.style.alignItems = 'center';
      target.style.justifyContent = '';
      target.style.width = '';
      target.style.minWidth = '0';
      target.style.maxWidth = '100%';
      target.style.height = '28px';
      target.style.margin = '0 3px';
    }
  }

  function applyPrefsAttributes(target, { isLeft = false } = {}) {
    if (!target) return;
    target.setAttribute('lang', prefs.language || 'zh-CN');
    target.setAttribute('data-visual-style', prefs.barVisualStyle || 'pill');
    target.setAttribute('data-placement', prefs.barPlacement || 'inline');
    target.setAttribute('data-cache-chip-mode', prefs.cacheChipMode || 'tokens');
    target.setAttribute('data-cache-hit-tone', prefs.cacheHitTone || 'accent');
    target.setAttribute('data-cache-hit-tiers', String(prefs.cacheHitTiers !== false));
    target.setAttribute('data-speed-style', prefs.speedStyle || 'minimal');
    if (isLeft) {
      target.setAttribute('data-quota-left-mount', 'true');
    } else {
      target.setAttribute('data-quota-left', prefs.quotaMount === 'left' && prefs.barPlacement === 'inline' ? 'true' : 'false');
    }
  }

  function syncThemeControllers() {
    for (const ctrl of [themeController, leftThemeController]) {
      if (!ctrl) continue;
      ctrl.setThemeMode(prefs.themeMode || 'auto');
      ctrl.setBarColors(prefs.barColors || {});
      ctrl.update();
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

  // Exact original speed icons (16x10 cat-badge pulse / bolt)
  function buildSpeedIcon() {
    if (prefs.speedStyle === 'bolt') {
      return svgEl('svg', { class: 'cat-badge', viewBox: '0 0 16 10', 'aria-hidden': 'true' }, [
        svgEl('path', { class: 'speed-bolt-icon', d: 'M9.5 0.3 4.2 5.4h3.5L6.5 9.7 11.8 4.6H8.3Z' }),
      ]);
    }
    return svgEl('svg', { class: 'cat-badge', viewBox: '0 0 16 10', 'aria-hidden': 'true' }, [
      svgEl('path', { class: 'speed-pulse-icon', d: 'M1 5h3l2-4 3 8 2-4h4' }),
    ]);
  }

  // Exact original cache cylinder icon (16x16, rendered 13x13 stroke-width 1.2)
  function buildCacheIcon() {
    return svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
      svgEl('ellipse', { cx: 8, cy: 4, rx: 5, ry: 2 }),
      svgEl('path', { d: 'M3 4v8c0 2 10 2 10 0V4M3 8c0 2 10 2 10 0' }),
    ]);
  }

  function quotaLevelOf(pct) {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return 'unknown';
    if (pct <= 10) return 'danger';
    if (pct <= 25) return 'warn';
    return 'ok';
  }

  function arcAttrs(pct) {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) {
      return { 'stroke-dasharray': '16 18', 'data-arc-level': 'unknown', 'data-empty': null };
    }
    const clamped = Math.max(0, Math.min(100, pct));
    return {
      'stroke-dasharray': `${clamped.toFixed(2)} 100`,
      'data-arc-level': quotaLevelOf(clamped),
      'data-empty': clamped <= 0.1 ? 'true' : null,
    };
  }

  // Exact original quota ring SVG (viewBox 0 0 20 20, r=7.6, stroke-width 2.35)
  function buildQuotaRingSvg(ringMode, fivePct, weekPct, singlePct) {
    return svgEl('svg', {
      class: 'quota-ring',
      viewBox: '0 0 20 20',
      'data-ring-mode': ringMode,
      'aria-hidden': 'true',
    }, [
      svgEl('path', { class: 'ring-track ring-dual ring-track-5h', d: 'M 2.81 7.53 A 7.6 7.6 0 0 1 17.19 7.53', pathLength: 100 }),
      svgEl('path', { class: 'ring-track ring-dual ring-track-wk', d: 'M 2.81 12.47 A 7.6 7.6 0 0 0 17.19 12.47', pathLength: 100 }),
      svgEl('path', {
        class: 'ring-arc ring-dual ring-arc-5h',
        'data-ring-arc': '5h',
        d: 'M 2.81 7.53 A 7.6 7.6 0 0 1 17.19 7.53',
        pathLength: 100,
        ...arcAttrs(fivePct),
      }),
      svgEl('path', {
        class: 'ring-arc ring-dual ring-arc-wk',
        'data-ring-arc': 'weekly',
        d: 'M 2.81 12.47 A 7.6 7.6 0 0 0 17.19 12.47',
        pathLength: 100,
        ...arcAttrs(weekPct),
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
        ...arcAttrs(singlePct),
      }),
    ]);
  }

  function hasTelemetryData(m) {
    if (!m || typeof m !== 'object') return false;
    return Boolean(
      m.connected ||
      (m.speed && typeof m.speed.tokensPerSec === 'number') ||
      (m.context && m.context.usedTokens > 0) ||
      (m.cache && (m.cache.totalTokens > 0 || m.cache.readTokens > 0 || m.cache.writeTokens > 0)) ||
      (m.quota && (typeof m.quota.weeklyPercent === 'number' || typeof m.quota.sessionPercent === 'number')),
    );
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

  function resolveQuotaFamily(m) {
    const explicit = m?.quota?.activeFamily;
    if (explicit) return explicit;
    const raw = `${m?.model || ''} ${composer?.model?.textContent || ''}`;
    if (/(?:^|[^a-z])argon(?:$|[^a-z])/i.test(raw)) return 'gemini-argon';
    if (/claude|sonnet|opus|haiku|anthropic|gpt|openai|perplexity|fable/i.test(raw) || /(?:^|[^a-z0-9])o[134](?:$|[^a-z0-9])/i.test(raw)) {
      return '3p';
    }
    return null;
  }

  function contextShortLabel() {
    const lang = String(prefs.language || '').toLowerCase();
    if (lang === 'zh-cn' || lang === 'zh-tw') return '上下文';
    return 'Ctx';
  }

  function weekShortLabel() {
    const lang = String(prefs.language || '').toLowerCase();
    if (lang === 'zh-cn') return '周';
    if (lang === 'zh-tw') return '週';
    return 'Wk';
  }

  function roundsChipLabel(rounds) {
    const lang = String(prefs.language || '').toLowerCase();
    if (lang === 'zh-cn') return `· ${rounds}轮`;
    if (lang === 'zh-tw') return `· ${rounds}輪`;
    return `· ${rounds}T`;
  }

  // Exact original conic-gradient 12px context ring span
  function buildContextRingSpan(resolvedPct) {
    const ring = el('span', 'context-ring');
    ring.setAttribute('aria-hidden', 'true');
    const hasCapacity = typeof resolvedPct === 'number' && Number.isFinite(resolvedPct);
    const frac = hasCapacity ? Math.max(0, Math.min(1, resolvedPct / 100)) : 0;
    const ringColor = !hasCapacity
      ? 'var(--apd-bar-context, var(--apd-ring))'
      : frac >= 0.9
        ? 'var(--apd-danger)'
        : frac >= 0.75
          ? 'var(--apd-warning)'
          : 'var(--apd-bar-context, var(--apd-ring))';
    ring.style.setProperty('--used-angle', `${frac * 360}deg`);
    ring.style.setProperty('--ring-color', ringColor);
    return ring;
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
      btn.appendChild(el('strong', 'speed-val', tps));
      btn.appendChild(el('span', 'speed-unit', 'tok/s'));
    } else if (cardKey === 'context') {
      const resolvedPct = resolveContextPercent(m.context);
      const hasCapacity = resolvedPct !== null;
      const pctNum = hasCapacity ? resolvedPct : 0;
      const ctxMode = prefs.contextChipMode || 'label';
      const rounds = Number.isSafeInteger(m.context?.rounds) && m.context.rounds > 0 ? m.context.rounds : 0;
      const showRounds = hasCapacity && rounds > 0 && ctxMode === 'rounds';
      btn.setAttribute('data-ctx-mode', ctxMode);
      if (showRounds) btn.setAttribute('data-has-rounds', 'true');
      if (hasCapacity && pctNum >= 90) btn.setAttribute('data-alert', 'danger');
      else if (hasCapacity && pctNum >= 75) btn.setAttribute('data-alert', 'warning');

      btn.appendChild(buildContextRingSpan(resolvedPct));
      btn.appendChild(el('span', 'context-label', contextShortLabel()));
      const hasUsedOnly = !hasCapacity && Number.isSafeInteger(m.context?.usedTokens) && m.context.usedTokens > 0;
      const pctText = hasCapacity ? `${Math.round(pctNum)}%` : (hasUsedOnly ? formatCompact(m.context.usedTokens) : '—');
      btn.appendChild(el('strong', 'context-percent', pctText));
      const roundsEl = el('span', 'context-rounds dim', showRounds ? roundsChipLabel(rounds) : '');
      roundsEl.hidden = !showRounds;
      btn.appendChild(roundsEl);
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
      hitSpan.hidden = prefs.cacheChipMode === 'tokens' || (prefs.cacheChipMode !== 'hit' && hitRate === null);
      btn.appendChild(hitSpan);
    } else if (cardKey === 'quota') {
      const engine = getEngine();
      const mode = prefs.quotaDisplay || 'weekly';
      const hasFive = typeof m.quota?.sessionPercent === 'number' && Number.isFinite(m.quota.sessionPercent);
      const hasWeek = typeof m.quota?.weeklyPercent === 'number' && Number.isFinite(m.quota.weeklyPercent);
      const fivePct = hasFive ? m.quota.sessionPercent : null;
      const weekPct = hasWeek ? m.quota.weeklyPercent : null;
      const ringMode = engine
        ? engine.resolveQuotaRingMode({ quotaDisplay: mode, hasFiveHour: hasFive, hasWeekly: hasWeek })
        : (mode === 'weekly' ? 'single' : (hasFive && hasWeek ? 'dual' : 'single'));

      // Exact original quotaRingView primary window selection
      const nums = [fivePct, weekPct].filter((v) => v !== null);
      const minPct = nums.length ? Math.min(...nums) : null;
      let show = null;
      if (mode === 'compact') show = hasFive ? '5h' : (hasWeek ? 'weekly' : null);
      else if (mode === 'weekly') show = hasWeek ? 'weekly' : (hasFive ? '5h' : null);
      else if (mode === 'auto') show = minPct !== null && minPct <= 25 ? (fivePct === minPct ? '5h' : 'weekly') : (hasFive ? '5h' : (hasWeek ? 'weekly' : null));
      else show = hasFive && (!hasWeek || fivePct <= weekPct) ? '5h' : (hasWeek ? 'weekly' : null);

      const singlePct = show === '5h' ? fivePct : (show === 'weekly' ? weekPct : null);
      const level = quotaLevelOf(singlePct);
      if (level !== 'ok') btn.setAttribute('data-quota-level', level);

      if (mode === 'compact' && show) {
        const other = show === '5h' ? weekPct : fivePct;
        if (other !== null && other <= 25) {
          btn.setAttribute('data-quota-dot', other <= 10 ? 'danger' : 'warn');
        }
      }

      const family = resolveQuotaFamily(m);
      if (family) btn.setAttribute('data-quota-family', family);

      btn.appendChild(buildQuotaRingSvg(ringMode, fivePct, weekPct, singlePct));

      // Exact original .quota-text markup: Wk 96% / 周 96% / 5h 98% · Wk 96% / compact 96%
      const textWrap = el('span', 'quota-text');
      const wkTag = weekShortLabel();
      const tagOf = (w) => (w === '5h' ? '5h' : wkTag);
      const fmtPct = (v) => `${Math.round(Math.max(0, Math.min(100, v)))}%`;

      if (mode === 'both' && (hasFive || hasWeek)) {
        const appendSeg = (w, val, isPrimary, isSecondary) => {
          const holder = el(isPrimary && val !== null ? 'strong' : 'span', isSecondary ? (val === null ? 'dim quota-secondary' : 'quota-secondary') : (val === null ? 'dim' : ''));
          holder.appendChild(el('span', 'quota-tag', `${tagOf(w)} `));
          holder.appendChild(document.createTextNode(val !== null ? fmtPct(val) : '—'));
          textWrap.appendChild(holder);
        };
        const primary = show || '5h';
        if (hasFive) appendSeg('5h', fivePct, primary === '5h', primary !== '5h');
        if (hasWeek) {
          if (hasFive) textWrap.appendChild(el('span', 'dim quota-secondary', '·'));
          appendSeg('weekly', weekPct, primary === 'weekly', primary !== 'weekly');
        }
      } else if (show) {
        const val = show === '5h' ? fivePct : weekPct;
        if (mode !== 'compact') {
          textWrap.appendChild(el('span', 'dim quota-tag', tagOf(show)));
        }
        textWrap.appendChild(val !== null ? el('strong', '', fmtPct(val)) : el('span', 'dim', '—'));
      } else {
        textWrap.appendChild(el('span', 'dim', '—'));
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
      liveBtn.appendChild(el('span', '', `${liveList.length}`));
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
      leftThemeController?.dispose();
      leftThemeController = null;
      leftQuotaNode?.remove();
      leftQuotaNode = null;
      leftQuotaShadow = null;
      return;
    }
    const created = !leftQuotaNode;
    if (created) {
      leftQuotaNode = document.createElement('div');
      leftQuotaNode.setAttribute(LEFT_ATTR, 'true');
      leftQuotaNode.setAttribute('translate', 'no');
      leftQuotaShadow = leftQuotaNode.attachShadow({ mode: 'open' });
      const styleEl = document.createElement('style');
      styleEl.textContent = cssText;
      leftQuotaShadow.appendChild(styleEl);
      leftQuotaShadow.appendChild(el('div', 'bar'));
    }
    applyPrefsAttributes(leftQuotaNode, { isLeft: true });
    const leftBar = leftQuotaShadow.querySelector('.bar');
    leftBar.replaceChildren(buildChipElement('quota'));
    const parentChanged = leftQuotaNode.parentElement !== composer.row || leftQuotaNode !== composer.row.firstElementChild;
    if (parentChanged) {
      composer.row.insertBefore(leftQuotaNode, composer.row.firstElementChild);
    }
    if (created || parentChanged || !leftThemeController) {
      leftThemeController?.dispose();
      leftThemeController = attachThemeController(leftQuotaNode);
    }
    leftThemeController.setThemeMode(prefs.themeMode || 'auto');
    leftThemeController.setBarColors(prefs.barColors || {});
    leftThemeController.update();
  }

  function renderTurnFooter() {
    // Never inject a stray text strip underneath the composer input box.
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
      addKv(grid, 'TTFT', typeof m.speed?.ttftSeconds === 'number' ? `${m.speed.ttftSeconds.toFixed(2)}s` : formatDuration(m.speed?.ttftMs));
      addKv(grid, 'Session', typeof m.speed?.sessionTokensPerSec === 'number' ? `${m.speed.sessionTokensPerSec.toFixed(1)} tok/s` : '—');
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
      const resolvedPct = resolveContextPercent(m.context);
      addKv(grid, 'Used', resolvedPct !== null ? `${Math.round(resolvedPct)}%` : '—');
      addKv(grid, 'Rounds', typeof m.context?.rounds === 'number' ? String(m.context.rounds) : '—');
      frag.appendChild(grid);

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
      addKv(grid, 'Total', formatCompact(m.cache?.totalTokens));
      addKv(grid, 'Cache Read', formatCompact(m.cache?.readTokens));
      addKv(grid, 'Cache Write', formatCompact(m.cache?.writeTokens));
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
        const wk = typeof g.windows?.weekly?.remaining === 'number' ? g.windows.weekly.remaining * 100 : g.weeklyPercent;
        const h5 = typeof g.windows?.['5h']?.remaining === 'number' ? g.windows['5h'].remaining * 100 : g.sessionPercent;
        renderQuotaBar(g.name || g.id || 'Group', wk ?? h5, null);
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

    const children = Array.from(composer.row.children);
    const barIdx = children.indexOf(hostNode);
    const leftSiblings = barIdx >= 0 ? children.slice(0, barIdx) : [composer.branch];
    const rightControls = barIdx >= 0 ? children.slice(barIdx + 1) : [];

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

    const placement = prefs.barPlacement || 'inline';
    applyPrefsAttributes(hostNode);
    applyLayoutStyleWithoutWipingVars(hostNode, placement);

    // Mount into the live DOM FIRST so hostNode.parentElement is connected before theme sync!
    if (placement === 'footer' && found.row.parentElement) {
      if (hostNode.parentElement !== found.row.parentElement || hostNode.previousElementSibling !== found.row) {
        found.row.parentElement.insertBefore(hostNode, found.row.nextSibling);
      }
    } else if (placement === 'topbar') {
      if (hostNode.parentElement !== document.body) {
        document.body.appendChild(hostNode);
      }
    } else {
      if (hostNode.parentElement !== found.row || hostNode.previousElementSibling !== found.branch) {
        found.row.insertBefore(hostNode, found.branch.nextSibling);
      }
    }

    // Attach verbatim theme controller AFTER hostNode is mounted in the live tree
    themeController?.dispose();
    themeController = attachThemeController(hostNode, { onChange: () => { tierWidthCache = null; scheduleLayout(); } });
    syncThemeControllers();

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
    if (hostNode) {
      applyPrefsAttributes(hostNode);
      syncThemeControllers();
    }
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
      themeController?.dispose();
      leftThemeController?.dispose();
      themeController = null;
      leftThemeController = null;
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
