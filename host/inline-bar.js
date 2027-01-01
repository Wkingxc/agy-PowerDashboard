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
    dubiasContextShortcut: false,
    sidebarDashboard: true,
  });

  const CONTEXT_CATEGORIES = [
    { key: 'chat', label: 'Chat messages', colorVar: '--apd-seg-chat' },
    { key: 'tool', label: 'Tools', colorVar: '--apd-seg-tool' },
    { key: 'skills', label: 'Skills', colorVar: '--apd-seg-skills' },
    { key: 'system', label: 'System prompt', colorVar: '--apd-seg-system' },
    { key: 'subagents', label: 'Subagents', colorVar: '--apd-seg-subagents' },
    { key: 'plugins', label: 'Plugins', colorVar: '--apd-seg-plugins' },
    { key: 'rules', label: 'Rules', colorVar: '--apd-seg-rules' },
    { key: 'mcp', label: 'MCP tools', colorVar: '--apd-seg-mcp' },
    { key: 'thinking', label: 'Thinking', colorVar: '--apd-seg-thinking' },
    { key: 'reply', label: 'Replies', colorVar: '--apd-seg-reply' },
    { key: 'other', label: 'Other', colorVar: '--apd-seg-other' },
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

  // Card hover / pin state + interactive card toggles (persisted in localStorage)
  const localGet = (k) => { try { return window.localStorage?.getItem(k); } catch { return null; } };
  const localSet = (k, v) => { try { window.localStorage?.setItem(k, v); } catch {} };
  let compositionView = ['pie', 'bar', 'list'].includes(localGet('apd-comp-view')) ? localGet('apd-comp-view') : 'pie';
  let compositionValueMode = ['pct', 'tokens', 'both'].includes(localGet('apd-comp-val')) ? localGet('apd-comp-val') : 'both';
  let quotaBarMode = localGet('apd-quota-bar-mode') === 'used' ? 'used' : 'remaining';
  let quotaResetMode = ['countdown', 'exact', 'exact-tz'].includes(localGet('apd-quota-reset-mode')) ? localGet('apd-quota-reset-mode') : 'countdown';
  let quotaResetTz = localGet('apd-quota-reset-tz') === 'china' ? 'china' : 'auto';
  let activeCard = null;
  let pinnedCard = null;
  let hoverOpenTimer = 0;
  let hoverCloseTimer = 0;
  let cardEl = null;
  let cardAnchorBtn = null;
  let speedHistory = [];
  let updateState = null;
  let updateChecking = false;
  let updateApplying = false;
  let updateFlashText = '';
  let updateFlashKind = ''; // 'up-to-date' | 'error' | ''
  let updateFlashNote = '';
  let updateFlashTimer = 0;
  let localAckVersion = null;

  function hasUnseenUpdate() {
    if (!updateState || !updateState.hasUpdate || !updateState.showBadge) return false;
    if (localAckVersion && updateState.latestVersion && localAckVersion === updateState.latestVersion) return false;
    return true;
  }

  function acknowledgeUpdateBadge() {
    if (!updateState || !updateState.latestVersion) return;
    const ver = updateState.latestVersion;
    if (localAckVersion === ver && !updateState.showBadge) return;
    localAckVersion = ver;
    updateState = { ...updateState, showBadge: false, seenVersion: ver };
    // Immediately clear status-bar red dot without waiting for next poll
    if (barEl) {
      barEl.querySelectorAll('[data-update-dot]').forEach((n) => n.removeAttribute('data-update-dot'));
    }
    if (leftQuotaShadow) {
      leftQuotaShadow.querySelectorAll('[data-update-dot]').forEach((n) => n.removeAttribute('data-update-dot'));
    }
    const base = resolveSidecarUrl();
    if (base && typeof fetch === 'function') {
      fetch(`${base}/api/integration`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'acknowledgeUpdate', version: ver }),
      }).catch(() => {});
    }
  }

  async function triggerApplyUpdate() {
    if (updateApplying || updateChecking) return;
    const base = resolveSidecarUrl();
    if (!base || typeof fetch !== 'function') return;
    updateApplying = true;
    updateFlashText = '';
    updateFlashKind = '';
    updateFlashNote = '';
    clearTimeout(updateFlashTimer);
    rerenderActiveCard();
    try {
      const res = await fetch(`${base}/api/integration`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'applyUpdate' }),
      });
      const json = res.ok ? await res.json().catch(() => null) : null;
      if (json?.update) {
        updateState = json.update;
        if (updateState.needsRestart) {
          updateFlashText = '';
          updateFlashKind = '';
          updateFlashNote = '';
        } else if (updateState.error) {
          updateFlashText = '更新失败，点击重试';
          updateFlashKind = 'error';
          updateFlashNote = `下载覆盖失败（${updateState.error}），请检查网络后重试`;
          updateFlashTimer = setTimeout(() => {
            updateFlashText = '';
            updateFlashKind = '';
            updateFlashNote = '';
            rerenderActiveCard();
          }, 5000);
        }
      }
    } catch {
      updateFlashText = '更新失败，点击重试';
      updateFlashKind = 'error';
      updateFlashNote = '无法连接本地服务，请稍后重试或重启插件';
      updateFlashTimer = setTimeout(() => {
        updateFlashText = '';
        updateFlashKind = '';
        updateFlashNote = '';
        rerenderActiveCard();
      }, 5000);
    } finally {
      updateApplying = false;
      renderChips();
      rerenderActiveCard();
    }
  }

  async function triggerManualUpdateCheck() {
    if (updateChecking || updateApplying) return;
    const base = resolveSidecarUrl();
    if (!base || typeof fetch !== 'function') return;
    updateChecking = true;
    updateFlashText = '';
    updateFlashKind = '';
    updateFlashNote = '';
    clearTimeout(updateFlashTimer);
    rerenderActiveCard();
    try {
      const res = await fetch(`${base}/api/integration`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'checkUpdates' }),
      });
      const json = res.ok ? await res.json().catch(() => null) : null;
      if (json?.update) {
        updateState = json.update;
        // User actively focused/clicked Update: dismiss badge immediately regardless of update choice
        if (updateState.hasUpdate && updateState.latestVersion) {
          acknowledgeUpdateBadge();
        } else if (updateState.status === 'up-to-date') {
          updateFlashText = `已是最新 v${updateState.currentVersion}`;
          updateFlashKind = 'up-to-date';
          updateFlashNote = `当前已是最新版本（v${updateState.currentVersion}），每 24 小时自动检查一次`;
          updateFlashTimer = setTimeout(() => {
            updateFlashText = '';
            updateFlashKind = '';
            updateFlashNote = '';
            rerenderActiveCard();
          }, 4200);
        } else if (updateState.error) {
          updateFlashText = '检查失败，点击重试';
          updateFlashKind = 'error';
          updateFlashNote = `检查更新失败（${updateState.error}），请检查网络后重试`;
          updateFlashTimer = setTimeout(() => {
            updateFlashText = '';
            updateFlashKind = '';
            updateFlashNote = '';
            rerenderActiveCard();
          }, 4500);
        }
      }
    } catch {
      updateFlashText = '检查失败，点击重试';
      updateFlashKind = 'error';
      updateFlashNote = '检查更新失败，请确认网络畅通后重试';
      updateFlashTimer = setTimeout(() => {
        updateFlashText = '';
        updateFlashKind = '';
        updateFlashNote = '';
        rerenderActiveCard();
      }, 4500);
    } finally {
      updateChecking = false;
      renderChips();
      rerenderActiveCard();
    }
  }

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
    target.setAttribute('lang', 'en');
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
    const fromComposer = composer?.box?.closest?.('[data-testid="conversation-view"][data-cascade-id]');
    const composerAttr = fromComposer?.getAttribute?.('data-cascade-id');
    if (composerAttr && GUID_RE.test(composerAttr)) return composerAttr.toLowerCase();

    const match = String(window.location?.pathname || '').match(/\/c\/([0-9a-f-]{36})/i);
    if (match && GUID_RE.test(match[1])) return match[1].toLowerCase();

    const views = Array.from(document.querySelectorAll('[data-testid="conversation-view"][data-cascade-id]'));
    for (const view of views) {
      if (view.closest?.('[hidden],[inert]')) continue;
      const r = view.getBoundingClientRect?.();
      if (!r || r.width <= 0 || r.height <= 0) continue;
      const attr = view.getAttribute('data-cascade-id');
      if (attr && GUID_RE.test(attr)) return attr.toLowerCase();
    }
    return null;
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

  // Inline status bar always stays concise English regardless of panel language.
  function contextShortLabel() {
    return 'Ctx';
  }

  function weekShortLabel() {
    return 'Wk';
  }

  function roundsChipLabel(rounds) {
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
      if (hasUnseenUpdate()) {
        btn.setAttribute('data-update-dot', 'true');
      }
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

  function isEmptyNewConversation(m) {
    if (!m || typeof m !== 'object') return false;
    if (m.newChat === true) return true;
    const hasSpeed = typeof m.speed?.tokensPerSec === 'number' && Number.isFinite(m.speed.tokensPerSec);
    const hasCtx = (Number(m.context?.usedTokens) || 0) > 0;
    const hasCache = (Number(m.cache?.totalTokens) || 0) > 0 || (Number(m.cache?.readTokens) || 0) > 0;
    return !hasSpeed && !hasCtx && !hasCache && !m.conversationId;
  }

  function renderChips() {
    if (!barEl) return;
    barEl.replaceChildren();
    const order = Array.isArray(prefs.barOrder) && prefs.barOrder.length ? prefs.barOrder : FORK_DEFAULTS.barOrder;
    const hiddenSet = new Set(Array.isArray(prefs.barHidden) ? prefs.barHidden : []);
    const emptyChat = isEmptyNewConversation(metrics);
    for (const key of order) {
      if (hiddenSet.has(key)) continue;
      // On a brand-new conversation (before first response), hide speed & cache so stale old-chat numbers never show
      if (emptyChat && (key === 'speed' || key === 'cache')) continue;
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

  function formatRate(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
    return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function formatCount(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
    return Math.round(n).toLocaleString('en-US');
  }

  function formatCompactDetail(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    for (const [base, suffix, nextBase, nextSuffix] of [
      [1e12, 'T', 0, ''],
      [1e9, 'B', 1e12, 'T'],
      [1e6, 'M', 1e9, 'B'],
      [1e3, 'K', 1e6, 'M'],
    ]) {
      if (abs >= base) {
        const scaled = abs / base;
        const rounded = Number(scaled.toFixed(scaled < 10 ? 2 : 1));
        return nextBase && rounded * base >= nextBase ? `1${nextSuffix}` : `${rounded}${suffix}`;
      }
    }
    return String(Math.round(n));
  }

  function formatTtft(sec) {
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return null;
    if (sec >= 60) {
      const m = Math.floor(sec / 60);
      const s = Math.round(sec % 60);
      return s > 0 ? `${m}m ${s}s` : `${m}m`;
    }
    return sec >= 10 ? `${sec.toFixed(1)}s` : `${sec.toFixed(2)}s`;
  }

  function formatPctOne(ratio) {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '—';
    const val = ratio <= 1 ? ratio * 100 : ratio;
    return `${Math.max(0, Math.min(100, val)).toFixed(1)}%`;
  }

  function formatResetCountdown(isoOrMs) {
    if (!isoOrMs) return '—';
    const target = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
    if (!Number.isFinite(target)) return '—';
    const diff = target - Date.now();
    if (diff <= 0) return 'waiting';
    const totalMins = Math.max(1, Math.floor(diff / 60000));
    const days = Math.floor(totalMins / 1440);
    const hrs = Math.floor((totalMins % 1440) / 60);
    const mins = totalMins % 60;
    if (days > 0) return `${days}d ${hrs}h ${mins}m`;
    if (hrs > 0) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
    return `${mins}m`;
  }

  function formatResetExact(isoOrMs, { useChina = false, withZone = false } = {}) {
    if (!isoOrMs) return '';
    const target = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
    if (!Number.isFinite(target)) return '';
    try {
      const opts = { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false };
      if (useChina) opts.timeZone = 'Asia/Shanghai';
      const formatted = new Intl.DateTimeFormat('en-GB', opts).format(new Date(target));
      if (withZone) return `${formatted} ${useChina ? 'UTC+8' : (Intl.DateTimeFormat().resolvedOptions().timeZone || '')}`.trim();
      return formatted;
    } catch {
      const d = new Date(target);
      const pad = (v) => String(v).padStart(2, '0');
      return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
  }

  function buildSpeedTrailSvg(samples, styleMode) {
    const W = 120;
    const H = 46;
    const list = (Array.isArray(samples) ? samples : []).filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const children = [svgEl('line', { class: 'speed-min-base', x1: 0, x2: W, y1: H - 0.5, y2: H - 0.5 })];
    if (list.length > 0) {
      const slots = Math.max(list.length, 12);
      const last = list.length - 1;
      const right = styleMode === 'bolt' ? 9 : 4;
      const top = styleMode === 'bolt' ? 8 : 6;
      const bottom = 2;
      const endX = W - right;
      const span = H - top - bottom;
      const hi = Math.max(...list);
      const lo = Math.min(...list);
      const flat = hi === lo;
      const max = hi * 1.08;
      const min = lo * 0.7;
      const r = (v) => Math.round(v * 10) / 10;
      const xOf = (i) => r(endX - ((last - i) * endX) / (slots - 1));
      const yOf = (v) => r(flat ? top + span * 0.45 : top + span * (1 - (v - min) / ((max - min) || 1)));
      const points = list.map((v, i) => [xOf(i), yOf(v)]);
      if (points.length === 1) points.unshift([r(Math.max(0, endX - endX / (slots - 1))), points[0][1]]);
      const lineD = 'M' + points.map((p) => p.join(' ')).join('L');
      const areaD = `${lineD}V${H}H${points[0][0]}Z`;
      const endPt = points[points.length - 1];
      if (styleMode === 'bolt') {
        children.push(
          svgEl('path', { class: 'speed-bolt-area', d: areaD }),
          svgEl('path', { class: 'speed-bolt-line', d: lineD }),
          svgEl('g', { transform: `translate(${endPt[0]} ${endPt[1]})` }, [
            svgEl('path', { class: 'speed-bolt-tip', d: 'M1.4 -5.2 -3.1 0.3h2.8L-1.4 5.2 3.1 -0.3H0.3Z' }),
          ]),
        );
      } else {
        children.push(
          svgEl('path', { class: 'speed-min-area', d: areaD }),
          svgEl('path', { class: 'speed-min-line', d: lineD }),
          svgEl('circle', { class: 'speed-min-dot', cx: endPt[0], cy: endPt[1], r: 2.6 }),
        );
      }
    }
    return svgEl('svg', { class: 'dashboard-speed-trail', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' }, children);
  }

  function buildContextIconSvg() {
    return svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
      svgEl('circle', { cx: 8, cy: 8, r: 5.6 }),
      svgEl('path', { d: 'M8 2.4V8l4.8 2.8' }),
    ]);
  }

  function buildFiveIconSvg() {
    return svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
      svgEl('circle', { cx: 8, cy: 8, r: 5.6 }),
      svgEl('path', { d: 'M8 4.7v3.6l2.3 1.4' }),
    ]);
  }

  function buildWeekIconSvg() {
    return svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
      svgEl('rect', { x: 2.5, y: 3.5, width: 11, height: 10, rx: 2 }),
      svgEl('path', { d: 'M5 2v3m6-3v3M3 7h10' }),
    ]);
  }

  function buildPieSlices(items, { cx = 70, cy = 70, outerRadius = 60, innerRadius = 42, gapDeg = 2.2, minAngle = 5 } = {}) {
    const nonEmpty = items.filter((s) => s.fraction > 0 && s.tokens > 0).sort((a, b) => b.fraction - a.fraction);
    if (!nonEmpty.length) return [];
    const usedSum = nonEmpty.reduce((acc, s) => acc + s.fraction, 0);
    if (!(usedSum > 0)) return [];
    const usedBudgetDeg = Math.min(1, usedSum) * 360;
    const angles = nonEmpty.map((s) => (s.fraction / usedSum) * usedBudgetDeg);
    const floor = Math.max(0, Math.min(minAngle, 360 / nonEmpty.length));
    for (let i = 0; i < angles.length; i++) {
      if (angles[i] > 0 && angles[i] < floor) angles[i] = floor;
    }
    const drawnTotal = angles.reduce((acc, a) => acc + a, 0);
    if (drawnTotal > 360) {
      const scale = 360 / drawnTotal;
      for (let i = 0; i < angles.length; i++) angles[i] *= scale;
    }
    const polar = (r, deg) => {
      const rad = (deg * Math.PI) / 180;
      return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
    };
    let cursor = -90;
    const useGap = nonEmpty.length > 1 || drawnTotal >= 358;
    return nonEmpty.map((item, i) => {
      const span = angles[i];
      const startAngle = cursor;
      const endAngle = cursor + span;
      cursor = endAngle;
      let path = '';
      if (nonEmpty.length === 1 && span >= 359.5) {
        path = `M ${cx} ${(cy - outerRadius).toFixed(2)} A ${outerRadius} ${outerRadius} 0 1 1 ${cx} ${(cy + outerRadius).toFixed(2)} A ${outerRadius} ${outerRadius} 0 1 1 ${cx} ${(cy - outerRadius).toFixed(2)} Z M ${cx} ${(cy - innerRadius).toFixed(2)} A ${innerRadius} ${innerRadius} 0 1 0 ${cx} ${(cy + innerRadius).toFixed(2)} A ${innerRadius} ${innerRadius} 0 1 0 ${cx} ${(cy - innerRadius).toFixed(2)} Z`;
      } else if (span > 0.4) {
        const halfGap = useGap ? Math.min(gapDeg / 2, span * 0.25) : 0;
        const a0 = startAngle + halfGap;
        const a1 = endAngle - halfGap;
        const arcSpan = a1 - a0;
        if (arcSpan > 0.2) {
          const largeArc = arcSpan > 180 ? 1 : 0;
          const [ox1, oy1] = polar(outerRadius, a0);
          const [ox2, oy2] = polar(outerRadius, a1);
          const [ix2, iy2] = polar(innerRadius, a1);
          const [ix1, iy1] = polar(innerRadius, a0);
          path = `M ${ox1.toFixed(2)} ${oy1.toFixed(2)} A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${ox2.toFixed(2)} ${oy2.toFixed(2)} L ${ix2.toFixed(2)} ${iy2.toFixed(2)} A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${ix1.toFixed(2)} ${iy1.toFixed(2)} Z`;
        }
      }
      return { ...item, path };
    });
  }

  function buildContextTrendSvg(points) {
    const W = 280;
    const H = 36;
    const vals = points.map((p) => (typeof p === 'number' ? p : Number(p?.tokens) || 0));
    const max = Math.max(1, ...vals);
    const min = Math.min(...vals);
    const span = Math.max(1, max - min * 0.5);
    const xOf = (i) => Number(((i / Math.max(1, points.length - 1)) * (W - 4) + 2).toFixed(1));
    const yOf = (v) => Number((H - 3 - ((v - min * 0.5) / span) * (H - 8)).toFixed(1));
    const d = vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(i)} ${yOf(v)}`).join(' ');
    const children = [];
    for (let i = 0; i < points.length; i++) {
      if (points[i] && typeof points[i] === 'object' && points[i].compaction) {
        const x = xOf(i);
        children.push(svgEl('line', { class: 'trend-marker', x1: x, x2: x, y1: 1, y2: H - 1 }));
      }
    }
    children.push(svgEl('path', { class: 'trend-line', d }));
    return svgEl('svg', { class: 'context-trend-svg', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, children);
  }

  function patchPreferenceFromCard(patch) {
    updatePreferences(patch);
    if (typeof window.__APD_SEND__ === 'function') {
      window.__APD_SEND__('patchPreferences', patch);
    }
    const base = resolveSidecarUrl();
    if (base && typeof fetch === 'function') {
      fetch(`${base}/api/preferences`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }).catch(() => {});
    }
  }

  function rerenderActiveCard() {
    if (activeCard && cardEl && !cardEl.hidden) {
      cardEl.replaceChildren(buildCardContent(activeCard));
      if (cardAnchorBtn) positionCard(cardAnchorBtn);
    }
  }

  function buildCardContent(name) {
    const m = metrics || {};
    const frag = document.createDocumentFragment();

    if (name === 'speed') {
      // 1. Speed hover card — clean upper half matching original agy-context-dashboard
      const styleMode = prefs.speedStyle === 'bolt' ? 'bolt' : 'minimal';
      const hero = el('div', 'heading speed-hero');

      const labelWrap = el('div', 'speed-hero-label');
      labelWrap.appendChild(buildSpeedIcon());
      labelWrap.appendChild(el('span', '', 'Latest decode'));
      hero.appendChild(labelWrap);

      const toggle = el('div', 'style-toggle speed-hero-toggle');
      toggle.setAttribute('role', 'group');
      for (const choice of ['minimal', 'bolt']) {
        const b = el('button', 'style-toggle-button');
        b.type = 'button';
        b.setAttribute('data-speed-style-choice', choice);
        b.setAttribute('aria-pressed', String(styleMode === choice));
        b.appendChild(svgEl('svg', { viewBox: '0 0 16 10', 'aria-hidden': 'true' }, [
          choice === 'bolt'
            ? svgEl('path', { class: 'speed-bolt-icon', d: 'M9.5 0.3 4.2 5.4h3.5L6.5 9.7 11.8 4.6H8.3Z' })
            : svgEl('path', { class: 'speed-pulse-icon', d: 'M1 5h3l2-4 3 8 2-4h4' }),
        ]));
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          patchPreferenceFromCard({ speedStyle: choice });
          rerenderActiveCard();
        });
        toggle.appendChild(b);
      }
      hero.appendChild(toggle);

      const rateWrap = el('div', 'speed-hero-rate');
      const latestVal = typeof m.speed?.tokensPerSec === 'number' ? m.speed.tokensPerSec : null;
      rateWrap.appendChild(el('strong', 'speed-hero-val', formatRate(latestVal)));
      rateWrap.appendChild(el('span', 'speed-hero-unit', 'tok/s'));
      hero.appendChild(rateWrap);

      const serverRecent = Array.isArray(m.speed?.recentTps) && m.speed.recentTps.length ? m.speed.recentTps : [];
      const samples = serverRecent.length ? serverRecent : speedHistory;
      hero.appendChild(buildSpeedTrailSvg(samples, styleMode));
      frag.appendChild(hero);

      const dl = el('dl', 'stats-grid speed-stats');
      const addStat = (label, primary, suffix = '', mutedExtra = '') => {
        const cell = el('div');
        cell.appendChild(el('dt', '', label));
        const dd = el('dd');
        dd.appendChild(el('strong', '', primary));
        if (suffix) dd.appendChild(el('span', 'speed-unit-sub', suffix));
        if (mutedExtra) dd.appendChild(el('span', 'ttft-latest', mutedExtra));
        cell.appendChild(dd);
        dl.appendChild(cell);
      };
      const sessTps = typeof m.speed?.sessionTokensPerSec === 'number' ? m.speed.sessionTokensPerSec : latestVal;
      const e2eTps = typeof m.speed?.e2eTokensPerSec === 'number' ? m.speed.e2eTokensPerSec : null;
      const p50Ttft = formatTtft(m.speed?.ttftSeconds);
      const lastTtft = formatTtft(m.speed?.latestTtftSeconds);
      const peakCandidate = typeof m.speed?.peakTokensPerSec === 'number'
        ? m.speed.peakTokensPerSec
        : (samples.length ? Math.max(...samples) : latestVal);

      addStat('Session decode', formatRate(sessTps), sessTps !== null ? ' tok/s' : '');
      addStat('E2E speed', formatRate(e2eTps), e2eTps !== null ? ' tok/s' : '');
      addStat('TTFT (P50 / Last)', p50Ttft || '—', '', lastTtft && lastTtft !== p50Ttft ? ` / ${lastTtft}` : '');
      addStat('Peak decode', formatRate(peakCandidate), peakCandidate !== null ? ' tok/s' : '');
      frag.appendChild(dl);
      return frag;
    }

    if (name === 'context') {
      // 2. Context Window hover card — matching original agy-context-dashboard (no footer clutter)
      const head = el('div', 'heading context-hero');
      const hLabel = el('span', 'hero-label');
      hLabel.appendChild(buildContextIconSvg());
      hLabel.appendChild(el('span', '', 'Context window'));
      head.appendChild(hLabel);
      head.appendChild(el('span', 'tag', m.model || '—'));
      frag.appendChild(head);

      const resolvedPct = resolveContextPercent(m.context);
      const hasCap = resolvedPct !== null;
      const used = Number(m.context?.usedTokens) || 0;
      const max = Number(m.context?.maxTokens) || 0;
      const rem = max > 0 ? Math.max(0, max - used) : null;

      const heroRow = el('div', 'context-hero-row');
      heroRow.appendChild(el('strong', 'context-summary-val', hasCap ? `${Math.round(resolvedPct)}% used` : '—'));
      const meta = el('span', 'context-hero-meta');
      meta.textContent = max > 0
        ? `${formatCompact(used)} / ${formatCompact(max)} toks${rem !== null ? ` · ${formatCompact(rem)} left` : ''}`
        : '—';
      heroRow.appendChild(meta);
      frag.appendChild(heroRow);

      // Submeta pills: turns · steps, Compact button, compactions, bloat
      const rounds = Number(m.context?.rounds) || 0;
      const steps = Number(m.context?.steps) || 0;
      const compactions = Number(m.context?.compactions) || 0;
      const bloatCount = Number(m.context?.bloatCount) || 0;
      if (rounds > 0 || compactions > 0 || bloatCount > 0) {
        const pills = el('div', 'context-submeta-row');
        if (rounds > 0) {
          const turnText = steps > 0 ? `${rounds} turns · ${steps} steps` : `${rounds} turns`;
          pills.appendChild(el('span', 'context-pill context-pill-rounds', turnText));
          const compactBtn = el('button', 'context-pill context-compact-btn');
          compactBtn.type = 'button';
          compactBtn.textContent = '× Compact';
          compactBtn.title = 'Copy /compact command to compress context';
          compactBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            try { navigator.clipboard?.writeText('/compact'); } catch {}
            compactBtn.textContent = 'Copied /compact';
            setTimeout(() => { if (compactBtn.isConnected) compactBtn.textContent = '× Compact'; }, 1400);
          });
          pills.appendChild(compactBtn);
        }
        if (compactions > 0) {
          pills.appendChild(el('span', 'context-pill', `${compactions}× compacted`));
        }
        if (bloatCount > 0) {
          pills.appendChild(el('span', 'context-pill context-bloat-pill', `⚠ ${bloatCount} bloat`));
        }
        frag.appendChild(pills);
      }

      // Linear context track
      const track = el('div', 'track');
      const fill = el('i');
      fill.style.width = `${hasCap ? Math.min(100, resolvedPct) : 0}%`;
      if (hasCap && resolvedPct >= 90) fill.style.background = 'var(--apd-danger)';
      else if (hasCap && resolvedPct >= 75) fill.style.background = 'var(--apd-warning)';
      track.appendChild(fill);
      frag.appendChild(track);

      // Context composition (Pie / Bar / List + Percent / Tokens / Both)
      const rawSegs = Array.isArray(m.context?.segments) ? m.context.segments : [];
      const segMap = new Map();
      for (const s of rawSegs) {
        const k = String(s.key || s.id || '').replace(/^seg-/, '');
        if (!k) continue;
        segMap.set(k, (segMap.get(k) || 0) + (Number(s.tokens) || 0));
      }
      const denom = Math.max(1, max || used || 1);
      const compItems = CONTEXT_CATEGORIES
        .map((cat) => {
          const toks = segMap.get(cat.key) || 0;
          return {
            ...cat,
            tokens: toks,
            fraction: toks / denom,
            pct: (toks / denom) * 100,
          };
        })
        .filter((it) => it.tokens > 0)
        .sort((a, b) => b.tokens - a.tokens);

      if (compItems.length > 0) {
        const compSec = el('section', 'context-composition');
        const cHead = el('div', 'composition-head');
        cHead.appendChild(el('span', '', 'Context composition'));

        const viewToggle = el('div', 'composition-toggle');
        for (const [id, lbl] of [['pie', 'Pie'], ['bar', 'Bar'], ['list', 'List']]) {
          const b = el('button', 'composition-toggle-btn', lbl);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(compositionView === id));
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            compositionView = id;
            localSet('apd-comp-view', id);
            rerenderActiveCard();
          });
          viewToggle.appendChild(b);
        }
        cHead.appendChild(viewToggle);
        compSec.appendChild(cHead);

        const subRow = el('div', 'composition-sub-row');
        subRow.appendChild(el('span', 'composition-source', 'per-step usage buckets'));
        const valToggle = el('div', 'composition-toggle');
        for (const [id, lbl] of [['pct', 'Percent'], ['tokens', 'Tokens'], ['both', 'Both']]) {
          const b = el('button', 'composition-toggle-btn', lbl);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(compositionValueMode === id));
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            compositionValueMode = id;
            localSet('apd-comp-val', id);
            rerenderActiveCard();
          });
          valToggle.appendChild(b);
        }
        subRow.appendChild(valToggle);
        compSec.appendChild(subRow);

        const fmtCompVal = (it) => {
          const pctStr = it.pct > 0 && it.pct < 1 ? '<1%' : `${Math.round(it.pct)}%`;
          const tokStr = formatCompact(it.tokens);
          if (compositionValueMode === 'pct') return pctStr;
          if (compositionValueMode === 'tokens') return tokStr;
          return `${tokStr} · ${pctStr}`;
        };

        if (compositionView === 'pie') {
          const stage = el('div', 'composition-pie-stage');
          const box = el('div', 'composition-pie-box');
          const slices = buildPieSlices(compItems);
          const pieSvg = svgEl('svg', { class: 'composition-pie-svg', viewBox: '0 0 140 140', 'aria-hidden': 'true' }, [
            svgEl('circle', { class: 'composition-pie-track', cx: 70, cy: 70, r: 51, 'stroke-width': 18 }),
            ...slices.map((s) => svgEl('path', {
              class: 'composition-pie-slice',
              d: s.path,
              fill: `var(${s.colorVar})`,
            })),
          ]);
          const readout = el('div', 'composition-pie-readout');
          readout.appendChild(el('span', 'pie-readout-pct', hasCap ? `${resolvedPct.toFixed(1)}%` : '—'));
          if (rem !== null) readout.appendChild(el('span', 'pie-readout-meta', `${formatCompact(rem)} left`));
          box.appendChild(pieSvg);
          box.appendChild(readout);
          stage.appendChild(box);
          compSec.appendChild(stage);
        } else if (compositionView === 'bar') {
          const meter = el('div', 'composition-meter');
          for (const it of compItems) {
            const barSeg = el('i');
            barSeg.style.width = `${Math.max(1, it.pct)}%`;
            barSeg.style.background = `var(${it.colorVar})`;
            meter.appendChild(barSeg);
          }
          compSec.appendChild(meter);
        }

        if (compositionView === 'list') {
          const list = el('div', 'composition-list');
          for (const it of compItems) {
            const row = el('div', 'composition-row');
            const left = el('span', 'composition-row-label');
            const dot = el('span', 'composition-legend-dot');
            dot.style.background = `var(${it.colorVar})`;
            left.appendChild(dot);
            left.appendChild(el('span', '', it.label));
            row.appendChild(left);
            row.appendChild(el('span', 'composition-row-val', fmtCompVal(it)));
            list.appendChild(row);
          }
          compSec.appendChild(list);
        } else {
          const legend = el('div', 'composition-legend');
          for (const it of compItems.slice(0, 8)) {
            const item = el('div', 'composition-legend-item');
            const left = el('span', 'composition-legend-left');
            const dot = el('span', 'composition-legend-dot');
            dot.style.background = `var(${it.colorVar})`;
            left.appendChild(dot);
            left.appendChild(el('span', 'composition-legend-name', it.label));
            item.appendChild(left);
            item.appendChild(el('span', 'composition-legend-val', fmtCompVal(it)));
            legend.appendChild(item);
          }
          compSec.appendChild(legend);
        }
        frag.appendChild(compSec);
      }

      if (typeof m.cache?.hitRate === 'number' && Number.isFinite(m.cache.hitRate)) {
        const cacheRow = el('div', 'context-cache-row');
        cacheRow.appendChild(el('span', '', 'Avg cache hit rate'));
        cacheRow.appendChild(el('strong', '', formatPctOne(m.cache.hitRate)));
        frag.appendChild(cacheRow);
      }

      const trendPts = Array.isArray(m.context?.trend) ? m.context.trend : [];
      if (trendPts.length >= 2) {
        const tSec = el('section', 'context-trend-section');
        const tHead = el('div', 'composition-head');
        tHead.appendChild(el('span', '', 'Context trend'));
        const reqN = Number(m.context?.requests) || trendPts.length;
        tHead.appendChild(el('span', 'tag', `${reqN} requests`));
        tSec.appendChild(tHead);
        tSec.appendChild(buildContextTrendSvg(trendPts));
        frag.appendChild(tSec);
      }

      if (prefs.dubiasContextShortcut) {
        const fpRow = el('div', 'context-cache-row');
        fpRow.appendChild(el('span', '', 'Model fingerprint'));
        const fpBtn = el('button', 'context-pill context-compact-btn', 'Open Dubias →');
        fpBtn.type = 'button';
        fpBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeCard();
          globalScope.__apdSidebarShell?.openPanel?.('fingerprint');
        });
        fpRow.appendChild(fpBtn);
        frag.appendChild(fpRow);
      }

      return frag;
    }

    if (name === 'cache') {
      // 3. Cache / Session Token hover card — clean upper half matching original agy-context-dashboard
      const readVal = Number(m.cache?.readTokens) || 0;
      const uncachedVal = typeof m.cache?.uncachedTokens === 'number'
        ? m.cache.uncachedTokens
        : (Number(m.cache?.writeTokens) || 0);
      const outVal = typeof m.cache?.outputTokens === 'number'
        ? m.cache.outputTokens
        : (Number(m.speed?.outputTokens) || 0);
      const totalVal = typeof m.cache?.totalTokens === 'number' && m.cache.totalTokens > 0
        ? m.cache.totalTokens
        : (readVal + uncachedVal + outVal);

      const hero = el('div', 'heading cache-hero');
      const main = el('div', 'cache-hero-main');
      const hLabel = el('div', 'hero-label');
      hLabel.appendChild(buildCacheIcon());
      hLabel.appendChild(el('span', '', 'Session Token · Cache'));
      main.appendChild(hLabel);

      const valRow = el('div', 'cache-hero-value');
      const totalWrap = el('span', 'cache-hero-total');
      totalWrap.appendChild(el('strong', 'cache-hero-num', totalVal > 0 ? formatCount(totalVal) : '—'));
      totalWrap.appendChild(el('span', 'cache-hero-unit', totalVal === 1 ? 'tok' : 'toks'));
      valRow.appendChild(totalWrap);

      const hitPill = el('span', 'rate-pill');
      hitPill.appendChild(el('span', 'rate-pill-label', 'Cache hit rate:'));
      hitPill.appendChild(el('span', '', typeof m.cache?.hitRate === 'number' ? formatPctOne(m.cache.hitRate) : '—'));
      valRow.appendChild(hitPill);
      main.appendChild(valRow);
      hero.appendChild(main);

      const meter = el('div', 'cache-meter');
      const meterSum = readVal + uncachedVal + outVal;
      const sRead = el('i', 'cache-seg-read');
      const sMiss = el('i', 'cache-seg-miss');
      const sOut = el('i', 'cache-seg-out');
      if (meterSum > 0) {
        sRead.style.width = `${(readVal / meterSum) * 100}%`;
        sMiss.style.width = `${(uncachedVal / meterSum) * 100}%`;
        sOut.style.width = `${(outVal / meterSum) * 100}%`;
      }
      meter.appendChild(sRead);
      meter.appendChild(sMiss);
      meter.appendChild(sOut);
      hero.appendChild(meter);
      frag.appendChild(hero);

      const dl = el('dl', 'stats-grid cache-stats');
      for (const [lbl, val] of [
        ['Cache read', readVal],
        ['Uncached input', uncachedVal],
        ['Output', outVal],
      ]) {
        const cell = el('div');
        cell.appendChild(el('dt', '', lbl));
        const dd = el('dd');
        dd.appendChild(el('strong', '', val > 0 || totalVal > 0 ? formatCompactDetail(val) : '—'));
        if (val > 0 || totalVal > 0) dd.appendChild(el('span', 'speed-unit-sub', val === 1 ? ' tok' : ' toks'));
        cell.appendChild(dd);
        dl.appendChild(cell);
      }
      frag.appendChild(dl);
      return frag;
    }

    if (name === 'quota') {
      // 4. Quota hover card — GEMINI ONLY (no Claude / 3p siblings!)
      const head = el('div', 'heading quota-hero');
      const spot = el('div', 'quota-spotlight-head');
      spot.appendChild(el('i', 'spot-dot'));
      spot.appendChild(el('strong', 'spot-name', 'Gemini'));
      head.appendChild(spot);

      const modeToggle = el('div', 'composition-toggle');
      for (const [val, lbl] of [['remaining', 'Left'], ['used', 'Used']]) {
        const b = el('button', 'composition-toggle-btn', lbl);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(quotaBarMode === val));
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          quotaBarMode = val;
          localSet('apd-quota-bar-mode', val);
          rerenderActiveCard();
        });
        modeToggle.appendChild(b);
      }
      head.appendChild(modeToggle);
      frag.appendChild(head);

      // Resolve Gemini-only 5h and Weekly windows
      const groups = Array.isArray(m.quota?.groups) ? m.quota.groups : [];
      const geminiGroup = groups.find((g) => /gemini/i.test(String(g.id || g.name || '')) && !/argon/i.test(String(g.id || g.name || '')))
        || groups.find((g) => /gemini/i.test(String(g.id || g.name || '')))
        || null;

      const fiveWin = m.quota?.fiveHour || geminiGroup?.windows?.['5h'] || (
        typeof m.quota?.sessionPercent === 'number'
          ? { available: true, remaining: m.quota.sessionPercent / 100, resetAt: null }
          : null
      );
      const weekWin = m.quota?.weekly || geminiGroup?.windows?.weekly || (
        typeof m.quota?.weeklyPercent === 'number'
          ? { available: true, remaining: m.quota.weeklyPercent / 100, resetAt: m.quota.resetAt || null }
          : null
      );

      const details = el('div', 'quota-details');
      const useChina = quotaResetTz === 'china';
      const renderGeminiWindow = (titleText, iconSvg, winObj, durationMs) => {
        const sec = el('section', 'quota-section');
        const rem = typeof winObj?.remaining === 'number' && Number.isFinite(winObj.remaining)
          ? Math.max(0, Math.min(1, winObj.remaining))
          : null;
        const displayRatio = rem === null ? null : (quotaBarMode === 'used' ? 1 - rem : rem);
        const resetAt = winObj?.resetAt || winObj?.resetTime || null;
        const cd = formatResetCountdown(resetAt);
        const exact = formatResetExact(resetAt, { useChina, withZone: quotaResetMode === 'exact-tz' });
        const inlineRight = quotaResetMode === 'countdown' ? cd : (exact || cd);

        const rowTop = el('div', 'quota-row-top');
        const nameWrap = el('span', 'quota-name');
        nameWrap.appendChild(iconSvg);
        nameWrap.appendChild(el('span', '', titleText));
        rowTop.appendChild(nameWrap);
        rowTop.appendChild(el('span', 'quota-reset-inline', inlineRight));
        rowTop.appendChild(el('strong', '', displayRatio !== null ? `${(displayRatio * 100).toFixed(1)}%` : '—'));
        sec.appendChild(rowTop);

        const track = el('div', 'quota-track');
        const fill = el('i', 'track-actual');
        fill.style.width = `${displayRatio !== null ? displayRatio * 100 : 0}%`;
        if (rem !== null && rem < 0.05) fill.style.background = 'var(--apd-danger)';
        track.appendChild(fill);

        let cycleLeft = typeof winObj?.cycleRemaining === 'number' ? winObj.cycleRemaining : null;
        if (cycleLeft === null && resetAt) {
          const rMs = Date.parse(resetAt);
          if (Number.isFinite(rMs) && rMs > Date.now()) {
            cycleLeft = Math.max(0, Math.min(1, (rMs - Date.now()) / durationMs));
          }
        }
        if (cycleLeft !== null) {
          const pace = el('span', 'track-pace');
          pace.style.left = `${(quotaBarMode === 'used' ? 1 - cycleLeft : cycleLeft) * 100}%`;
          track.appendChild(pace);
        }
        sec.appendChild(track);

        if (resetAt && cd !== '—') {
          const sub = el('div', 'quota-sub-row');
          const exactShort = formatResetExact(resetAt, { useChina, withZone: false });
          sub.appendChild(el('span', '', exactShort ? `Resets in ${cd} · ${exactShort}` : `Resets in ${cd}`));
          sec.appendChild(sub);
        }
        details.appendChild(sec);
      };

      renderGeminiWindow('Five-hour quota', buildFiveIconSvg(), fiveWin, 5 * 3600 * 1000);
      renderGeminiWindow('Weekly quota', buildWeekIconSvg(), weekWin, 7 * 86400 * 1000);
      frag.appendChild(details);

      // Bottom Reset Time, Timezone & Update Check controls
      const resetRow = el('div', 'quota-reset-row');
      const modeGrp = el('div', 'composition-toggle');
      for (const [val, lbl] of [['countdown', 'Countdown'], ['exact', 'Exact time'], ['exact-tz', 'Exact + zone']]) {
        const b = el('button', 'composition-toggle-btn', lbl);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(quotaResetMode === val));
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          quotaResetMode = val;
          localSet('apd-quota-reset-mode', val);
          rerenderActiveCard();
        });
        modeGrp.appendChild(b);
      }
      const bottomRow = el('div', 'quota-bottom-row');
      const tzGrp = el('div', 'composition-toggle');
      for (const [val, lbl] of [['auto', 'Auto'], ['china', 'UTC+8']]) {
        const b = el('button', 'composition-toggle-btn', lbl);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(quotaResetTz === val));
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          quotaResetTz = val;
          localSet('apd-quota-reset-tz', val);
          rerenderActiveCard();
        });
        tzGrp.appendChild(b);
      }

      // Check / Apply Update button in the bottom-right corner of the Quota hover card (Chinese UI + crisp SVG icons)
      const upd = updateState;
      const hasUpd = Boolean(upd && upd.hasUpdate);
      const needsRestart = Boolean(upd && upd.needsRestart && !hasUpd);
      const unseenUpd = hasUnseenUpdate();
      const busyUpd = updateChecking || updateApplying;
      const isUpToDateFlash = updateFlashKind === 'up-to-date';
      const updBtn = el(
        'button',
        `quota-update-btn${hasUpd || needsRestart ? ' has-update' : ''}${isUpToDateFlash ? ' is-up-to-date' : ''}${busyUpd ? ' is-checking' : ''}`,
      );
      updBtn.type = 'button';
      updBtn.disabled = busyUpd;
      if (unseenUpd) updBtn.appendChild(el('i', 'quota-update-dot'));

      // Clean geometric 16x16 SVG icons (zero overlap / clipping)
      let updIcon;
      if (isUpToDateFlash || needsRestart) {
        updIcon = svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
          svgEl('path', { d: 'M3.4 8.3L6.6 11.4L12.6 4.8' }),
        ]);
      } else if (hasUpd && !busyUpd) {
        updIcon = svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
          svgEl('path', { d: 'M8 2.6V10.2' }),
          svgEl('path', { d: 'M5.2 7.5L8 10.3L10.8 7.5' }),
          svgEl('path', { d: 'M3 12.8H13' }),
        ]);
      } else {
        updIcon = svgEl('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
          svgEl('path', { d: 'M12.8 8A4.8 4.8 0 1 1 11.4 4.6' }),
          svgEl('path', { d: 'M11.4 2.3V4.6H9.1' }),
        ]);
      }
      updBtn.appendChild(updIcon);

      const updLabel = updateApplying
        ? '正在更新…'
        : updateChecking
          ? '检查中…'
          : updateFlashText
            ? updateFlashText
            : needsRestart
              ? '已更新，点击去重启'
              : hasUpd
                ? `立即更新 v${upd.latestVersion}`
                : '检查更新';
      updBtn.appendChild(el('span', '', updLabel));
      updBtn.title = needsRestart
        ? `已覆盖更新至 v${upd.installedVersion}，请重启 Antigravity 生效`
        : hasUpd
          ? `发现新版本 v${upd.latestVersion}（当前 v${upd.currentVersion}），点击自动下载覆盖更新`
          : `检查 AGY PowerDashboard 更新（当前版本 v${upd?.currentVersion || '1.0.0'}）`;

      // Focusing or hovering the update control clears the red dot regardless of whether user updates
      const clearBadgeOnFocus = () => {
        if (hasUnseenUpdate()) {
          acknowledgeUpdateBadge();
          updBtn.querySelector('.quota-update-dot')?.remove();
        }
      };
      updBtn.addEventListener('pointerenter', clearBadgeOnFocus);
      updBtn.addEventListener('focus', clearBadgeOnFocus);
      updBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        clearBadgeOnFocus();
        if (needsRestart) {
          globalScope.__apdSidebarShell?.openPanel?.('settings', 'system');
          return;
        }
        if (hasUpd) {
          void triggerApplyUpdate();
          return;
        }
        void triggerManualUpdateCheck();
      });

      bottomRow.appendChild(tzGrp);
      bottomRow.appendChild(updBtn);
      resetRow.appendChild(modeGrp);
      resetRow.appendChild(bottomRow);

      // Contextual Chinese update guidance banner (only visible when actionable or right after checking)
      let noteText = '';
      let noteCls = 'quota-update-note';
      if (updateApplying) {
        noteText = `正在下载并覆盖更新至 v${upd?.latestVersion || ''}，完成后保留全部历史数据…`;
        noteCls += ' is-update';
      } else if (needsRestart) {
        noteText = `已覆盖更新至 v${upd.installedVersion}，请完全退出并重启 Antigravity 生效`;
        noteCls += ' is-success';
      } else if (hasUpd) {
        noteText = `发现新版本 v${upd.latestVersion}（当前 v${upd.currentVersion}），点击「立即更新」自动下载覆盖`;
        noteCls += ' is-update';
      } else if (updateFlashNote) {
        noteText = updateFlashNote;
        if (updateFlashKind === 'up-to-date') noteCls += ' is-success';
        else if (updateFlashKind === 'error') noteCls += ' is-error';
      }
      if (noteText) {
        resetRow.appendChild(el('div', noteCls, noteText));
      }

      frag.appendChild(resetRow);
      return frag;
    }

    if (name === 'live') {
      const head = el('div', 'heading');
      head.appendChild(el('span', 'hero-label', 'Running Sessions'));
      const list = Array.isArray(m.liveSessions) ? m.liveSessions : [];
      head.appendChild(el('span', 'tag', `${list.length} active`));
      frag.appendChild(head);
      for (const s of list.slice(0, 6)) {
        const row = el('div', 'apd-live-row');
        row.appendChild(el('span', '', s.title || s.id || 'Session'));
        row.appendChild(el('span', 'dim', s.model || 'running'));
        frag.appendChild(row);
      }
      return frag;
    }

    return frag;
  }

  function positionCard(anchorBtn) {
    if (!cardEl || !anchorBtn?.isConnected) return;
    const rect = anchorBtn.getBoundingClientRect();
    const width = activeCard === 'context' ? 384 : 320;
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
    cardAnchorBtn = anchorBtn;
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
    cardAnchorBtn = null;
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
    }, 45);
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

  // --- Per-turn Reply Footer & Turn Detail Popover (verbatim port of agy-context-dashboard) ---
  const TURN_FOOTER_STYLE_ID = 'apd-turn-footer-style';
  let turnPopEl = null;
  let turnPopAnchor = null;
  let turnPopPinned = false;
  let turnPopOpenTimer = null;
  let turnPopCloseTimer = null;

  function formatTurnDuration(sec) {
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '';
    if (sec === 0) return '0s';
    if (sec < 1) return `${Math.max(0.1, Math.round(sec * 10) / 10).toFixed(1)}s`;
    const whole = Math.round(sec);
    if (whole < 60) return `${whole}s`;
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const s = whole % 60;
    if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }

  function formatTurnCompletedAt(iso) {
    if (typeof iso !== 'string' || !iso) return '';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    const sameYear = d.getFullYear() === new Date().getFullYear();
    const datePart = sameYear
      ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return `${datePart} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function ensureTurnPopover() {
    if (turnPopEl || !shadowRoot) return turnPopEl;
    turnPopEl = el('section', 'turn-popover');
    turnPopEl.hidden = true;
    turnPopEl.setAttribute('role', 'region');
    turnPopEl.setAttribute('aria-label', 'Turn details');
    turnPopEl.addEventListener('pointerenter', () => {
      clearTimeout(turnPopCloseTimer);
      turnPopCloseTimer = null;
    });
    turnPopEl.addEventListener('pointerleave', () => scheduleCloseTurnPopover());
    shadowRoot.appendChild(turnPopEl);
    return turnPopEl;
  }

  function hideTurnPopover() {
    clearTimeout(turnPopOpenTimer);
    turnPopOpenTimer = null;
    clearTimeout(turnPopCloseTimer);
    turnPopCloseTimer = null;
    turnPopAnchor = null;
    turnPopPinned = false;
    if (turnPopEl) turnPopEl.hidden = true;
  }

  function scheduleCloseTurnPopover() {
    clearTimeout(turnPopOpenTimer);
    turnPopOpenTimer = null;
    if (turnPopPinned) return;
    clearTimeout(turnPopCloseTimer);
    turnPopCloseTimer = setTimeout(() => {
      turnPopCloseTimer = null;
      if (turnPopPinned || turnPopEl?.matches?.(':hover') || turnPopAnchor?.matches?.(':hover')) return;
      hideTurnPopover();
    }, 140);
  }

  function positionTurnPopover() {
    const pop = turnPopEl;
    if (!pop || pop.hidden || !turnPopAnchor) return;
    if (!turnPopAnchor.isConnected || !turnPopAnchor.getClientRects().length) {
      hideTurnPopover();
      return;
    }
    const rect = turnPopAnchor.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      hideTurnPopover();
      return;
    }
    const vw = window.innerWidth || 960;
    const width = Math.min(252, Math.max(200, vw - 24));
    pop.style.width = `${width}px`;
    const left = Math.max(12, Math.min(vw - width - 12, rect.left));
    pop.style.left = `${Math.round(left)}px`;
    const height = pop.offsetHeight || 168;
    const roomAbove = rect.top - 18;
    const roomBelow = window.innerHeight - rect.bottom - 18;
    const useAbove = height <= roomAbove || roomAbove >= roomBelow;
    pop.style.maxHeight = `${Math.max(96, useAbove ? roomAbove : roomBelow)}px`;
    pop.style.overflowY = 'auto';
    pop.style.top = `${Math.max(12, Math.round(useAbove ? rect.top - Math.min(height, roomAbove) - 8 : rect.bottom + 8))}px`;
  }

  function renderTurnPopover(turn) {
    const pop = ensureTurnPopover();
    if (!pop || !turn || typeof turn !== 'object') return false;
    const makeRow = (label, value, regular = false) => {
      const row = el('div', 'turn-pop-row');
      row.appendChild(el('span', 'turn-pop-label', label));
      row.appendChild(el('span', regular ? 'turn-pop-val is-regular' : 'turn-pop-val', value));
      return row;
    };
    const makeGroup = (label, value, subs) => {
      if (!subs.length) return makeRow(label, value);
      const group = el('div', 'turn-pop-group');
      group.appendChild(makeRow(label, value));
      const box = el('div', 'turn-pop-subrows');
      for (const [sl, sv] of subs) {
        const r = el('div', 'turn-pop-subrow');
        r.appendChild(el('span', '', sl));
        r.appendChild(el('span', 'turn-pop-subval', sv));
        box.appendChild(r);
      }
      group.appendChild(box);
      return group;
    };

    const execItems = [];
    const durText = formatTurnDuration(turn.durationSeconds);
    const durSubs = [];
    if (typeof turn.modelSeconds === 'number' && Number.isFinite(turn.modelSeconds) && turn.modelSeconds > 0) {
      durSubs.push(['Model', formatTurnDuration(turn.modelSeconds)]);
    }
    if (typeof turn.toolSeconds === 'number' && Number.isFinite(turn.toolSeconds) && turn.toolSeconds >= 0.05) {
      durSubs.push(['Tools', formatTurnDuration(turn.toolSeconds)]);
    }
    if (typeof turn.otherSeconds === 'number' && Number.isFinite(turn.otherSeconds)
      && typeof turn.durationSeconds === 'number' && turn.durationSeconds > 0
      && turn.otherSeconds >= 10 && turn.otherSeconds >= turn.durationSeconds * 0.15) {
      durSubs.push(['Other', formatTurnDuration(turn.otherSeconds)]);
    }
    if (durText || durSubs.length) execItems.push(makeGroup('Duration', durText || '—', durSubs));
    if (Number.isSafeInteger(turn.requests) && turn.requests > 0) execItems.push(makeRow('Model calls', String(turn.requests), true));
    if (Number.isSafeInteger(turn.toolCalls) && turn.toolCalls > 0) execItems.push(makeRow('Tool calls', String(turn.toolCalls), true));

    const tokenItems = [];
    if (Number.isSafeInteger(turn.inputTokens)) {
      const inSubs = [];
      if (turn.inputTokens > 0 && Number.isSafeInteger(turn.uncachedTokens) && Number.isSafeInteger(turn.cachedTokens)) {
        inSubs.push(['New', formatCompact(turn.uncachedTokens)]);
        if (Number.isSafeInteger(turn.cacheWriteTokens) && turn.cacheWriteTokens > 0) {
          inSubs.push(['Cache write', formatCompact(turn.cacheWriteTokens)]);
        }
        inSubs.push(['Cached', `${formatCompact(turn.cachedTokens)} (${formatPctOne(turn.hitRate)})`]);
      }
      tokenItems.push(makeGroup('Input', formatCompact(turn.inputTokens), inSubs));
    }
    if (Number.isSafeInteger(turn.outputTokens)) {
      const outSubs = [];
      if (Number.isSafeInteger(turn.thinkingTokens) && turn.thinkingTokens > 0
        && Number.isSafeInteger(turn.responseTokens) && turn.responseTokens + turn.thinkingTokens === turn.outputTokens) {
        outSubs.push(['Reply', formatCompact(turn.responseTokens)], ['Thinking', formatCompact(turn.thinkingTokens)]);
      }
      tokenItems.push(makeGroup('Output', formatCompact(turn.outputTokens), outSubs));
    }
    if (!execItems.length && !tokenItems.length) return false;

    pop.replaceChildren();
    const titleText = Number.isSafeInteger(turn.turnIndex) && turn.turnIndex > 0 ? `Turn ${turn.turnIndex}` : '';
    const completedText = formatTurnCompletedAt(turn.completedAt);
    const normStatus = typeof turn.status === 'string' ? turn.status.toUpperCase() : '';
    const statusLabel = /ERROR|FAILED/.test(normStatus) ? 'Error' : (/CANCELLED|CANCELED/.test(normStatus) ? 'Interrupted' : '');
    if (titleText || completedText || statusLabel) {
      const head = el('div', 'turn-pop-head');
      head.appendChild(el('span', 'turn-pop-title', titleText || completedText));
      const right = el('span', 'turn-pop-head-right');
      if (titleText && completedText) right.appendChild(el('span', 'turn-pop-time', completedText));
      if (statusLabel) right.appendChild(el('span', 'turn-pop-status', statusLabel));
      if (right.childNodes.length) head.appendChild(right);
      pop.appendChild(head);
    }
    const sections = el('div', 'turn-pop-sections');
    for (const items of [execItems, tokenItems]) {
      if (!items.length) continue;
      const sec = el('div', 'turn-pop-section');
      for (const item of items) sec.appendChild(item);
      sections.appendChild(sec);
    }
    pop.appendChild(sections);
    return true;
  }

  function openTurnPopover(footerEl, pin = false) {
    if (disposed || !shadowRoot || !footerEl?.isConnected) return;
    const turn = footerEl._apdTurn;
    if (!turn) return;
    clearTimeout(turnPopCloseTimer);
    turnPopCloseTimer = null;
    clearTimeout(turnPopOpenTimer);
    turnPopOpenTimer = null;
    const pop = ensureTurnPopover();
    if (!pop) return;
    const reveal = () => {
      if (disposed || !footerEl.isConnected) return;
      if (!renderTurnPopover(footerEl._apdTurn)) return;
      turnPopAnchor = footerEl;
      if (pin) turnPopPinned = true;
      pop.hidden = false;
      positionTurnPopover();
    };
    if (pin || !pop.hidden) reveal();
    else {
      turnPopOpenTimer = setTimeout(() => {
        turnPopOpenTimer = null;
        if (footerEl.matches(':hover')) reveal();
      }, 45);
    }
  }

  function toggleTurnPopoverPin(footerEl) {
    if (turnPopPinned && turnPopAnchor === footerEl && turnPopEl && !turnPopEl.hidden) {
      hideTurnPopover();
      return;
    }
    turnPopPinned = true;
    openTurnPopover(footerEl, true);
  }

  function clearTurnFooters() {
    hideTurnPopover();
    for (const node of document.querySelectorAll(`[${FOOTER_ATTR}]`)) node.remove();
  }

  function formatTurnFooter(turn) {
    if (!turn || typeof turn !== 'object') return '';
    const parts = [];
    if (turn.model) parts.push(turn.multiModel ? `${turn.model} +` : turn.model);
    if (Number.isSafeInteger(turn.inputTokens)) parts.push(`In ${formatCompact(turn.inputTokens)}`);
    if (Number.isSafeInteger(turn.outputTokens)) parts.push(`Out ${formatCompact(turn.outputTokens)}`);
    if (typeof turn.hitRate === 'number' && Number.isFinite(turn.hitRate)) parts.push(`Cache ${formatPctOne(turn.hitRate)}`);
    if (typeof turn.tps === 'number' && Number.isFinite(turn.tps)) parts.push(`Avg ${Math.round(turn.tps)} tok/s`);
    const dur = formatTurnDuration(turn.durationSeconds);
    if (dur) parts.push(`Took ${dur}`);
    return parts.join(' · ');
  }

  function upsertTurnFooter(toolbar, textValue, turn) {
    if (!toolbar || !textValue) return;
    let footerEl = toolbar.querySelector(`:scope > [${FOOTER_ATTR}]`);
    let textEl;
    let btn;
    if (!footerEl) {
      footerEl = document.createElement('div');
      footerEl.className = 'apd-turn-footer';
      footerEl.setAttribute(FOOTER_ATTR, 'true');
      footerEl.setAttribute('data-ag-i18n-ignore', 'true');
      footerEl.setAttribute('translate', 'no');
      textEl = document.createElement('span');
      textEl.className = 'apd-turn-footer-text';
      textEl.addEventListener('pointerenter', () => openTurnPopover(footerEl, false));
      textEl.addEventListener('pointerleave', () => scheduleCloseTurnPopover());
      textEl.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTurnPopoverPin(footerEl);
      });
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'apd-turn-footer-settings';
      btn.setAttribute('aria-label', 'Per-turn reply footer settings');
      btn.setAttribute('title', 'Per-turn reply footer settings');
      btn.appendChild(svgEl('svg', { viewBox: '0 0 16 16', width: 11, height: 11, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
        svgEl('circle', { cx: 8, cy: 8, r: 2.3 }),
        svgEl('path', { d: 'M13.3 8a5.3 5.3 0 0 0-.1-.9l1.4-1.1-1.3-2.2-1.7.6a5.4 5.4 0 0 0-1.5-.9L9.7 2H6.3l-.4 1.5a5.4 5.4 0 0 0-1.5.9l-1.7-.6L1.4 6l1.4 1.1a5.3 5.3 0 0 0 0 1.8L1.4 10l1.3 2.2 1.7-.6c.5.4 1 .7 1.5.9l.4 1.5h3.4l.4-1.5c.5-.2 1-.5 1.5-.9l1.7.6 1.3-2.2-1.4-1.1c.1-.3.1-.6.1-.9Z' }),
      ]));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        hideTurnPopover();
        globalScope.__apdSidebarShell?.openPanel?.('settings', 'bar');
      });
      footerEl.append(textEl, btn);
      toolbar.prepend(footerEl);
    } else {
      textEl = footerEl.querySelector(':scope > .apd-turn-footer-text');
    }
    footerEl._apdTurn = turn || null;
    if (textEl && textEl.textContent !== textValue) textEl.textContent = textValue;
    if (turnPopAnchor === footerEl && turnPopEl && !turnPopEl.hidden) {
      renderTurnPopover(footerEl._apdTurn);
      positionTurnPopover();
    }
  }

  function syncTurnFooters() {
    const turns = metrics?.speed?.turns;
    if (disposed || prefs.turnFooter === false || !metrics || !Array.isArray(turns) || !turns.length) {
      clearTurnFooters();
      return;
    }
    if (!document.getElementById(TURN_FOOTER_STYLE_ID)) {
      const st = document.createElement('style');
      st.id = TURN_FOOTER_STYLE_ID;
      st.textContent = '.apd-turn-footer{display:flex;align-items:center;gap:4px;font-size:11px;line-height:16px;color:var(--apd-muted,#6b7280);font-variant-numeric:tabular-nums;padding:6px 0 8px;opacity:.85;user-select:none;min-width:0}.apd-turn-footer:hover{opacity:1}.apd-turn-footer-text{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}.apd-turn-footer-settings{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;cursor:pointer;opacity:0;pointer-events:none;transition:opacity 120ms ease,background-color 120ms ease}.apd-turn-footer:hover .apd-turn-footer-settings,.apd-turn-footer:focus-within .apd-turn-footer-settings{opacity:.72;pointer-events:auto}.apd-turn-footer-settings:hover,.apd-turn-footer-settings:focus-visible{opacity:1;background:rgba(128,128,128,.14)}';
      (document.head || document.documentElement).append(st);
    }
    const toolbars = Array.from(document.querySelectorAll('[data-testid="cascade-system-message-toolbar"]'));
    if (!toolbars.length) {
      hideTurnPopover();
      return;
    }
    const total = Number.isSafeInteger(metrics.speed?.totalCompletedTurns) ? metrics.speed.totalCompletedTurns : turns.length;
    if (toolbars.length === total && turns.length <= total) {
      const offset = total - turns.length;
      for (let i = 0; i < toolbars.length; i++) {
        const turn = i >= offset ? turns[i - offset] : null;
        const labelText = turn ? formatTurnFooter(turn) : '';
        if (labelText) upsertTurnFooter(toolbars[i], labelText, turn);
        else toolbars[i].querySelector(`:scope > [${FOOTER_ATTR}]`)?.remove();
      }
      if (turnPopAnchor && !turnPopAnchor.isConnected) hideTurnPopover();
      return;
    }
    const running = /RUNNING|STREAMING|GENERATING|IN_PROGRESS/i.test(String(metrics.speed?.status || ''));
    const latestTurn = turns[turns.length - 1];
    for (const tb of toolbars) {
      if (!running && latestTurn && tb.closest('[data-turn-content="latest"]')) {
        const labelText = formatTurnFooter(latestTurn);
        if (labelText) upsertTurnFooter(tb, labelText, latestTurn);
      } else {
        tb.querySelector(`:scope > [${FOOTER_ATTR}]`)?.remove();
      }
    }
    if (turnPopAnchor && !turnPopAnchor.isConnected) hideTurnPopover();
  }

  let observedCid = undefined;

  function resetForConversationSwitch(nextCid) {
    observedCid = nextCid;
    speedHistory = [];
    hideTurnPopover();
    if (!nextCid) {
      // Immediately clear stale per-conversation values while keeping account-wide quota & update badge
      metrics = metrics
        ? {
            ...metrics,
            conversationId: null,
            newChat: true,
            model: null,
            speed: { tokensPerSec: null, sessionTokensPerSec: null, e2eTokensPerSec: null, peakTokensPerSec: null, recentTps: [], ttftSeconds: null, latestTtftSeconds: null, turns: [], totalCompletedTurns: 0, status: null, outputTokens: 0, durationMs: 0 },
            context: { usedTokens: 0, maxTokens: 0, remainingTokens: 0, percent: null, rounds: 0, steps: 0, compactions: 0, bloatCount: 0, requests: 0, trend: [], segments: [] },
            cache: { totalTokens: 0, readTokens: 0, writeTokens: 0, uncachedTokens: 0, outputTokens: 0, hitRate: null },
          }
        : null;
      tierWidthCache = null;
      renderChips();
      if (activeCard && cardEl && !cardEl.hidden) {
        cardEl.replaceChildren(buildCardContent(activeCard));
      }
      scheduleLayout();
      syncTurnFooters();
    }
    void pollSidecar();
  }

  function scanAndMount() {
    if (disposed) return;
    const found = findComposer();
    if (found && (!composer || composer.row !== found.row || !hostNode?.isConnected)) {
      mountToComposer(found);
    }
    const curCid = getCurrentConversationId();
    if (observedCid !== undefined && curCid !== observedCid) {
      resetForConversationSwitch(curCid);
    } else if (observedCid === undefined) {
      observedCid = curCid;
    }
    syncTurnFooters();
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
    const curCid = getCurrentConversationId();
    // Ignore stale out-of-order payloads belonging to a different conversation
    if (curCid === null && nextMetrics.conversationId && !nextMetrics.newChat) {
      return;
    }
    if (curCid && nextMetrics.conversationId && String(nextMetrics.conversationId).toLowerCase() !== curCid) {
      return;
    }
    metrics = nextMetrics;
    if (nextMetrics.update && typeof nextMetrics.update === 'object') {
      const nextUpd = nextMetrics.update;
      if (localAckVersion && nextUpd.latestVersion === localAckVersion) {
        updateState = { ...nextUpd, showBadge: false, seenVersion: localAckVersion };
      } else {
        updateState = nextUpd;
      }
    }
    if (nextMetrics.newChat) {
      speedHistory = [];
    } else if (typeof nextMetrics.speed?.tokensPerSec === 'number' && Number.isFinite(nextMetrics.speed.tokensPerSec)) {
      speedHistory.push(nextMetrics.speed.tokensPerSec);
      if (speedHistory.length > 24) speedHistory = speedHistory.slice(-24);
    }
    tierWidthCache = null;
    renderChips();
    if (activeCard && cardEl && !cardEl.hidden) {
      cardEl.replaceChildren(buildCardContent(activeCard));
    }
    scheduleLayout();
    syncTurnFooters();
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
    syncTurnFooters();
  }

  function resolveSidecarUrl() {
    const raw = typeof window.__apdSidecarUrl === 'string' && window.__apdSidecarUrl
      ? window.__apdSidecarUrl
      : (typeof window.__APD_BOOTSTRAP__?.sidecarUrl === 'string' ? window.__APD_BOOTSTRAP__.sidecarUrl : '');
    return raw.replace(/\/$/, '');
  }

  async function pollSidecar() {
    const cid = getCurrentConversationId();
    if (observedCid !== undefined && cid !== observedCid) {
      observedCid = cid;
      speedHistory = [];
      hideTurnPopover();
    }
    if (typeof window.__APD_SEND__ === 'function') {
      window.__APD_SEND__('requestMetrics', { conversationId: cid });
    }
    const base = resolveSidecarUrl();
    if (!base || typeof fetch !== 'function') return;
    try {
      const mUrl = cid
        ? `${base}/api/metrics?strict=1&conversationId=${encodeURIComponent(cid)}`
        : `${base}/api/metrics?strict=1`;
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
    const target = event.target;
    if (turnPopPinned) {
      const inTurnAnchor = turnPopAnchor && target instanceof Node && turnPopAnchor.contains(target);
      const inHost = hostNode && target instanceof Node && hostNode.contains(target);
      if (!inTurnAnchor && !inHost) hideTurnPopover();
    }
    if (!pinnedCard) return;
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
      clearTimeout(updateFlashTimer);
      clearTurnFooters();
      document.getElementById(TURN_FOOTER_STYLE_ID)?.remove();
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
