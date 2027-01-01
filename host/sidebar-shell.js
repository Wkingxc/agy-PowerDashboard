// Ultra-thin host left-sidebar mount shell for AGY PowerDashboard.
// Discovers Antigravity's left navigation list and content pane, renders ONE
// clean nav button, and mounts ONE full-height <iframe> to the unified panel UI.
(function initApdSidebarShell(globalScope) {
  'use strict';

  if (globalScope.__apdSidebarShell) return;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window !== window.top && !window.__apdAllowNested) return;

  const STYLE_ID = 'apd-sidebar-shell-style';
  const NAV_TEST_ID = 'sidebar-nav-item-agy-powerdashboard';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  let disposed = false, enabled = true, active = false, iframeLoaded = false;
  let activePathname = '', panelBaseUrl = typeof window.__apdPanelUrl === 'string' && window.__apdPanelUrl
    ? window.__apdPanelUrl
    : (typeof window.__APD_BOOTSTRAP__?.panelUrl === 'string' && window.__APD_BOOTSTRAP__.panelUrl
        ? window.__APD_BOOTSTRAP__.panelUrl
        : (typeof window.__APD_BOOTSTRAP__?.sidecarUrl === 'string' ? window.__APD_BOOTSTRAP__.sidecarUrl : ''));
  let mountedSidebar = null, mountedNavList = null, mountedContentPane = null;
  let navBtn = null, panelHost = null, iframeEl = null, pendingNav = null;
  let observer = null, scanRaf = null;

  function ensureStyle() {
    if (!document.head || document.getElementById(STYLE_ID)) return;
    const styleEl = document.createElement('style');
    styleEl.id = STYLE_ID;
    styleEl.textContent = [
      '.apd-sidebar-nav-btn{display:flex;align-items:center;gap:6px;width:100%;height:32px;padding:6px 8px;border:0;border-radius:8px;background:transparent;color:var(--secondary-foreground,inherit);font:inherit;font-size:14px;font-weight:400;line-height:20px;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease;}',
      '.apd-sidebar-nav-btn:hover{background:var(--sidebar-muted,rgba(128,128,128,.12));color:var(--foreground,inherit);}',
      '.apd-sidebar-nav-btn[data-active="true"]{background:var(--sidebar-muted,rgba(128,128,128,.18));color:var(--foreground,inherit);font-weight:500;}',
      '.apd-sidebar-nav-btn:focus-visible{outline:2px solid currentColor;outline-offset:-2px;}',
      '.apd-sidebar-nav-icon{width:16px;height:16px;flex:none;opacity:.88;}',
      '.apd-sidebar-nav-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      `[data-apd-nav-active="true"] [data-testid="sidebar-navigation-items"] > :not([data-testid="${NAV_TEST_ID}"]){background:transparent !important;}`,
      '[data-apd-pane-active="true"] > :not([data-apd-panel-host="true"]){display:none !important;}',
      '[data-apd-panel-host="true"]{display:flex;flex-direction:column;flex:1 1 0%;min-height:0;width:100%;height:100%;overflow:hidden;background:var(--background,#101012);}',
      '[data-apd-panel-host="true"][hidden]{display:none !important;}',
      '.apd-panel-iframe{width:100%;height:100%;border:0;display:block;flex:1 1 auto;background:var(--background,#101012);color-scheme:dark light;}',
    ].join('');
    document.head.appendChild(styleEl);
  }

  function buildIcon() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of [['viewBox', '0 0 16 16'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.45'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) {
      svg.setAttribute(k, v);
    }
    svg.classList.add('apd-sidebar-nav-icon');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M2 9h3l2-5 2.5 8 2-3H14');
    svg.appendChild(path);
    return svg;
  }

  function findDirectChild(container, node) {
    for (let cur = node, d = 0; container && cur && d < 8; d += 1, cur = cur.parentElement) {
      if (cur.parentElement === container) return cur;
    }
    return null;
  }

  function findNavContainer() {
    const anchorLink = document.querySelector('a[href="/customizations"]') || document.querySelector('a[href="/plugins"]');
    const explicitList = document.querySelector('[data-testid="sidebar-navigation-items"]');
    const navList = (explicitList && (!anchorLink || findDirectChild(explicitList, anchorLink)))
      ? explicitList
      : (anchorLink?.parentElement || explicitList);
    return { navList, anchorChild: findDirectChild(navList, anchorLink) };
  }

  function findSidebarRoot(navList) {
    for (let cur = navList, d = 0; cur && d < 8; d += 1, cur = cur.parentElement) {
      if (cur.getAttribute?.('role') === 'navigation') return cur;
    }
    return navList;
  }

  function isResizerEl(el) {
    const cls = typeof el?.className === 'string' ? el.className : '';
    if (/\b(?:split-)?resizer\b|\bw-\[1px\]|\bw-0\b/.test(cls)) return true;
    const rect = el?.getBoundingClientRect?.();
    return Boolean(rect && rect.width <= 24);
  }

  function findContentPane(sidebar) {
    for (let cur = sidebar, d = 0; cur && d < 10; d += 1, cur = cur.parentElement) {
      const parent = cur.parentElement;
      if (!parent || parent === document.documentElement) break;
      const siblings = Array.from(parent.children).filter(
        (el) => el && el.nodeType === 1 && el !== cur && el.tagName !== 'STYLE' && !isResizerEl(el),
      );
      if ((parent.getAttribute?.('data-testid') === 'sidebar-split' || parent === document.body) && siblings.length) {
        return siblings.sort((a, b) => (b.getBoundingClientRect?.().width || 0) - (a.getBoundingClientRect?.().width || 0))[0];
      }
      if (parent === document.body) break;
    }
    return null;
  }

  function detectHostTheme() {
    const attr = (document.body?.getAttribute('data-theme') || document.documentElement?.getAttribute('data-theme') || '').toLowerCase();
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
    return 'dark';
  }

  function buildTargetUrl(nav) {
    const base = panelBaseUrl || window.__apdPanelUrl || window.__APD_BOOTSTRAP__?.panelUrl || window.__APD_BOOTSTRAP__?.sidecarUrl || '';
    if (!base) return '';
    try {
      const url = new URL(base, window.location.href);
      const grp = nav?.settingsGroup || nav?.group;
      url.searchParams.set('hostTheme', detectHostTheme());
      if (nav?.tab) url.searchParams.set('tab', String(nav.tab));
      if (grp) url.searchParams.set('group', String(grp));
      if (nav?.sessionId) url.searchParams.set('sessionId', String(nav.sessionId));
      return url.toString();
    } catch {
      return base;
    }
  }

  function flushNavigation() {
    if (!pendingNav || !iframeEl?.contentWindow || !iframeLoaded) return;
    const grp = pendingNav.settingsGroup || pendingNav.group;
    try {
      iframeEl.contentWindow.postMessage({
        type: 'apd:navigate',
        tab: pendingNav.tab,
        group: grp,
        settingsGroup: grp,
        sessionId: pendingNav.sessionId,
      }, '*');
    } catch {}
    pendingNav = null;
  }

  function ensurePanelHost() {
    if (!mountedContentPane) return;
    if (!panelHost) {
      panelHost = document.createElement('div');
      panelHost.setAttribute('data-apd-panel-host', 'true');
      panelHost.hidden = true;
      iframeEl = document.createElement('iframe');
      iframeEl.className = 'apd-panel-iframe';
      iframeEl.setAttribute('title', 'AGY PowerDashboard');
      iframeEl.setAttribute('sandbox', 'allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-storage-access-by-user-activation');
      iframeEl.setAttribute('referrerpolicy', 'no-referrer');
      iframeEl.addEventListener('load', () => { iframeLoaded = true; flushNavigation(); });
      panelHost.appendChild(iframeEl);
    }
    if (panelHost.parentElement !== mountedContentPane) mountedContentPane.appendChild(panelHost);
  }

  function activate(nav = null) {
    if (disposed || !enabled) return;
    scan();
    if (!mountedContentPane && mountedSidebar) mountedContentPane = findContentPane(mountedSidebar);
    if (!mountedContentPane) return;
    ensurePanelHost();
    active = true;
    activePathname = window.location?.pathname || '';
    mountedSidebar?.setAttribute('data-apd-nav-active', 'true');
    mountedContentPane.setAttribute('data-apd-pane-active', 'true');
    navBtn?.setAttribute('data-active', 'true');
    panelHost.hidden = false;

    const targetUrl = buildTargetUrl(nav);
    if (nav) pendingNav = nav;
    if (targetUrl && (!iframeEl.src || !iframeLoaded)) {
      iframeLoaded = false;
      iframeEl.src = targetUrl;
    } else if (iframeLoaded && pendingNav) {
      flushNavigation();
    }
  }

  function deactivate() {
    if (!active) return;
    active = false;
    mountedSidebar?.removeAttribute('data-apd-nav-active');
    mountedContentPane?.removeAttribute('data-apd-pane-active');
    navBtn?.setAttribute('data-active', 'false');
    if (panelHost) panelHost.hidden = true;
  }

  function onSidebarClick(event) {
    if (!active || !navBtn) return;
    const t = event.target;
    if (t instanceof Node && (t === navBtn || navBtn.contains(t))) return;
    if (t instanceof Element && t.closest('a[href],button,[role="button"]')) deactivate();
  }

  const onPopstate = () => { if (active) deactivate(); };
  const onKeydown = (e) => { if (active && e.key === 'Escape') deactivate(); };

  function teardown() {
    deactivate();
    mountedSidebar?.removeEventListener('click', onSidebarClick, true);
    navBtn?.remove();
    panelHost?.remove();
    mountedSidebar = mountedNavList = mountedContentPane = navBtn = null;
  }

  function scan() {
    if (disposed) return;
    if (!enabled) { teardown(); return; }
    ensureStyle();
    if (active && activePathname && window.location?.pathname && window.location.pathname !== activePathname) deactivate();
    if (mountedSidebar && !mountedSidebar.isConnected) teardown();

    const { navList, anchorChild } = findNavContainer();
    const sidebar = navList ? findSidebarRoot(navList) : null;
    if (!sidebar || !navList) return;
    if (mountedSidebar === sidebar && mountedNavList === navList && navBtn?.parentElement === navList) return;
    if (mountedSidebar && (mountedSidebar !== sidebar || mountedNavList !== navList)) teardown();
    if (navList.querySelector(`[data-testid="${NAV_TEST_ID}"]`)) return;

    mountedSidebar = sidebar;
    mountedNavList = navList;
    mountedContentPane = findContentPane(sidebar);

    navBtn = document.createElement('button');
    navBtn.type = 'button';
    navBtn.className = 'apd-sidebar-nav-btn';
    navBtn.setAttribute('data-testid', NAV_TEST_ID);
    navBtn.setAttribute('data-apd-i18n-ignore', 'true');
    navBtn.setAttribute('translate', 'no');
    navBtn.setAttribute('data-active', active ? 'true' : 'false');
    navBtn.appendChild(buildIcon());
    const labelSpan = document.createElement('span');
    labelSpan.className = 'apd-sidebar-nav-label';
    labelSpan.textContent = 'AGY PowerDashboard';
    navBtn.appendChild(labelSpan);
    navBtn.addEventListener('click', (e) => { e.stopPropagation(); activate({ tab: 'overview' }); });

    if (anchorChild && anchorChild.parentElement === navList) navList.insertBefore(navBtn, anchorChild.nextSibling);
    else navList.appendChild(navBtn);
    sidebar.addEventListener('click', onSidebarClick, true);
  }

  function scheduleScan() {
    if (disposed || scanRaf !== null) return;
    if (typeof window.requestAnimationFrame !== 'function') { scan(); return; }
    scanRaf = window.requestAnimationFrame(() => { scanRaf = null; scan(); });
  }

  window.addEventListener('popstate', onPopstate);
  window.addEventListener('keydown', onKeydown);
  if (typeof MutationObserver === 'function' && (document.documentElement || document.body)) {
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement || document.body, { childList: true, subtree: true });
  }
  scan();

  globalScope.__apdSidebarShell = Object.freeze({
    open(nav = {}) { activate(nav); },
    close() { deactivate(); },
    isOpen() { return active; },
    setPanelUrl(url) {
      if (typeof url === 'string' && url !== panelBaseUrl) {
        panelBaseUrl = url;
        if (active && iframeEl) { iframeLoaded = false; iframeEl.src = buildTargetUrl(pendingNav); }
      }
    },
    setEnabled(next) { enabled = Boolean(next); scan(); },
    dispose() {
      disposed = true;
      if (scanRaf !== null && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(scanRaf);
      observer?.disconnect();
      window.removeEventListener('popstate', onPopstate);
      window.removeEventListener('keydown', onKeydown);
      teardown();
      delete globalScope.__apdSidebarShell;
    },
  });
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {}));
