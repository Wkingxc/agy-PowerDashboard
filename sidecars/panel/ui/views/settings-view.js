// Settings tab view: 2-column sticky rail with Ctrl+F search, 6 icon-labeled groups,
// Modified [N] filter, grouped Apple/macOS sheets, live inline status bar preview,
// drag-and-drop chip reorder, Dubias model fingerprinting + Manual Fallback,
// opt-in local accounts, debug relaunch, legacy migration & portable JSON backup.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});
  APD.views = APD.views || {};

  const GROUPS = [
    { id: 'general', icon: 'sliders' },
    { id: 'bar', icon: 'gauge' },
    { id: 'usage', icon: 'chart' },
    { id: 'model', icon: 'pulse' },
    { id: 'accounts', icon: 'users' },
    { id: 'system', icon: 'wrench' },
  ];

  const BAR_COLOR_META = [
    { key: 'speed', zh: '速度', en: 'Speed', def: '#85a8ff' },
    { key: 'token', zh: 'Token', en: 'Tokens', def: '#8bb19b' },
    { key: 'quota', zh: '额度', en: 'Quota', def: '#7ea5ff' },
    { key: 'context', zh: '上下文', en: 'Context', def: '#7688b2' },
    { key: 'cacheHit', zh: '缓存命中', en: 'Cache Hit', def: '#85a8ff' },
    { key: 'cacheHitHigh', zh: '缓存·高', en: 'Cache High', def: '#75b47b' },
    { key: 'cacheHitMid', zh: '缓存·中', en: 'Cache Mid', def: '#85a8ff' },
    { key: 'cacheHitLow', zh: '缓存·低', en: 'Cache Low', def: '#eebc62' },
    { key: 'cacheHitCold', zh: '缓存·冷', en: 'Cache Cold', def: '#f68279' },
  ];

  // Declarative catalog for search, modified filtering & grouped rendering.
  const PREF_ITEMS = [
    // 1. general
    { key: 'language', group: 'general', section: 'appearance', kind: 'select', kw: 'language 语言 中文 english 繁体', options: [
      { v: 'zh-CN', zh: '简体中文', en: 'Simplified Chinese (简体中文)' },
      { v: 'en', zh: 'English', en: 'English' },
      { v: 'zh-TW', zh: '繁體中文', en: 'Traditional Chinese (繁體中文)' },
    ] },
    { key: 'themeMode', group: 'general', section: 'appearance', kind: 'select', kw: 'theme dark light auto 主题 深色 浅色', options: [
      { v: 'auto', zh: '跟随宿主', en: 'Follow Host' },
      { v: 'dark', zh: '深色', en: 'Dark' },
      { v: 'light', zh: '浅色', en: 'Light' },
    ] },
    { key: 'panelTheme', group: 'general', section: 'appearance', kind: 'select', kw: 'preset tokyo nord catppuccin paper matcha 预设 配色', options: [
      { v: 'host', zh: '宿主默认', en: 'Host Default' },
      { v: 'tokyo-night', zh: 'Tokyo Night', en: 'Tokyo Night' },
      { v: 'catppuccin', zh: 'Catppuccin', en: 'Catppuccin' },
      { v: 'nord', zh: 'Nord', en: 'Nord' },
      { v: 'warm-paper', zh: 'Warm Paper', en: 'Warm Paper' },
      { v: 'matcha', zh: 'Matcha', en: 'Matcha' },
    ] },
    { key: 'panelWallpaper', group: 'general', section: 'appearance', kind: 'wallpaper', kw: 'wallpaper background scrim blur opacity 壁纸 背景' },
    { key: 'sidebarDashboard', group: 'general', section: 'appearance', kind: 'switch', kw: 'sidebar 左侧栏 快捷入口' },
    { key: 'hostNativeChinese', group: 'general', section: 'localization', kind: 'switch', kw: 'native chinese 原生中文 汉化' },
    { key: 'hostUiLocalization', group: 'general', section: 'localization', kind: 'switch', kw: 'ui localization 宿主界面汉化' },
    { key: 'hostSwarmLocalization', group: 'general', section: 'localization', kind: 'switch', kw: 'swarm localization 协作汉化' },
    { key: 'hostMenuPatchDesired', group: 'general', section: 'localization', kind: 'switch', kw: 'menu patch asar 原生菜单补丁' },
    { key: 'autoExpandBlocks', group: 'general', section: 'behavior', kind: 'switch', kw: 'auto expand blocks 自动展开 折叠块' },
    { key: 'autoExpandKinds', group: 'general', section: 'behavior', kind: 'multichip', req: 'autoExpandBlocks', kw: 'hooks work tools commands thinking 展开类型', options: [
      { v: 'hooks', zh: 'Hooks', en: 'Hooks' },
      { v: 'work', zh: '工作流', en: 'Work' },
      { v: 'tools', zh: '工具', en: 'Tools' },
      { v: 'commands', zh: '命令', en: 'Commands' },
      { v: 'thinking', zh: '思考', en: 'Thinking' },
    ] },

    // 2. bar
    { key: 'stripMode', group: 'bar', section: 'layout', kind: 'select', kw: 'strip mode compact minimal 紧凑模式 极简', options: [
      { v: 'full', zh: '完整指标', en: 'Full Chips' },
      { v: 'minimal', zh: '极简图标', en: 'Minimal Icon' },
    ] },
    { key: 'barPlacement', group: 'bar', section: 'layout', kind: 'select', kw: 'placement inline footer topbar 挂载位置', options: [
      { v: 'inline', zh: '内嵌输入框（Inline）', en: 'Inline Composer' },
      { v: 'footer', zh: '底部栏（Footer）', en: 'Footer' },
      { v: 'topbar', zh: '顶部栏（Topbar）', en: 'Topbar' },
    ] },
    { key: 'barVisualStyle', group: 'bar', section: 'layout', kind: 'select', kw: 'visual style pill classic 胶囊 经典', options: [
      { v: 'pill', zh: '胶囊圆角（Pill）', en: 'Pill' },
      { v: 'classic', zh: '经典平直（Classic）', en: 'Classic' },
    ] },
    { key: 'quotaMount', group: 'bar', section: 'layout', kind: 'select', kw: 'quota mount bar left 额度位置', options: [
      { v: 'bar', zh: '状态栏内', en: 'Inside Bar' },
      { v: 'left', zh: '左侧独立挂载', en: 'Left Mount' },
    ] },
    { key: 'barOrder', group: 'bar', section: 'chips', kind: 'barChips', kw: 'order hidden speed context cache quota 排序 隐藏 拖拽' },
    { key: 'contextChipMode', group: 'bar', section: 'chips', kind: 'select', kw: 'context chip label rounds compact 上下文显示', options: [
      { v: 'label', zh: '标签（Label）', en: 'Label' },
      { v: 'rounds', zh: '轮次（Rounds）', en: 'Rounds' },
      { v: 'compact', zh: '紧凑百分比', en: 'Compact %' },
    ] },
    { key: 'cacheChipMode', group: 'bar', section: 'chips', kind: 'select', kw: 'cache chip tokens hit both 缓存显示', options: [
      { v: 'tokens', zh: '仅 Token 数', en: 'Tokens Only' },
      { v: 'hit', zh: '仅命中率', en: 'Hit Rate Only' },
      { v: 'both', zh: 'Token + 命中率', en: 'Both' },
    ] },
    { key: 'quotaDisplay', group: 'bar', section: 'chips', kind: 'select', kw: 'quota ring weekly both auto compact 单环 双环 额度环', options: [
      { v: 'weekly', zh: '周额度单环（默认）', en: 'Weekly Single Ring (Default)' },
      { v: 'both', zh: '双环（5h + 周）', en: 'Dual Ring (5h + Weekly)' },
      { v: 'auto', zh: '自动切换', en: 'Auto' },
      { v: 'compact', zh: '紧凑单值', en: 'Compact' },
    ] },
    { key: 'speedStyle', group: 'bar', section: 'chips', kind: 'select', kw: 'speed icon minimal bolt 速度 闪电', options: [
      { v: 'minimal', zh: '极简数字', en: 'Minimal' },
      { v: 'bolt', zh: '闪电图标', en: 'Bolt Icon' },
    ] },
    { key: 'inlineCacheHit', group: 'bar', section: 'colors', kind: 'switch', kw: 'inline cache hit tint 缓存着色' },
    { key: 'cacheHitTone', group: 'bar', section: 'colors', kind: 'select', req: 'inlineCacheHit', kw: 'cache hit tone accent semantic 色调', options: [
      { v: 'accent', zh: '跟随强调色', en: 'Accent' },
      { v: 'semantic', zh: '语义色', en: 'Semantic' },
    ] },
    { key: 'cacheHitTiers', group: 'bar', section: 'colors', kind: 'switch', kw: 'cache hit tiers 四档 分层色' },
    { key: 'barColors', group: 'bar', section: 'colors', kind: 'barColors', kw: 'colors swatch custom 配色 颜色' },
    { key: 'turnFooter', group: 'bar', section: 'extras', kind: 'switch', kw: 'turn footer 遥测脚注' },
    { key: 'liveSessions', group: 'bar', section: 'extras', kind: 'switch', kw: 'live sessions 活跃会话气泡' },
    { key: 'barGithub', group: 'bar', section: 'extras', kind: 'switch', kw: 'github link 仓库链接' },

    // 3. usage
    { key: 'defaultRange', group: 'usage', section: 'stats', kind: 'select', kw: 'default range cycle week month 时间范围', options: [
      { v: 'cycle', zh: '本轮周限额周期', en: 'Weekly Cycle' },
      { v: 'today', zh: '今天', en: 'Today' },
      { v: '24h', zh: '最近 24 小时', en: 'Last 24h' },
      { v: '7d', zh: '近 7 天', en: 'Last 7 Days' },
      { v: '30d', zh: '近 30 天', en: 'Last 30 Days' },
      { v: 'all', zh: '全部', en: 'All Time' },
    ] },
    { key: 'usageScope', group: 'usage', section: 'stats', kind: 'select', kw: 'usage scope local account 统计范围', options: [
      { v: 'local', zh: '仅本机记录', en: 'Local Only' },
      { v: 'account', zh: '合并账号级用量', en: 'Account-wide' },
    ] },
    { key: 'tokenUnit', group: 'usage', section: 'stats', kind: 'select', kw: 'token unit short zh exact 单位 万 亿', options: [
      { v: 'short', zh: '英文简写（K / M）', en: 'Short (K / M)' },
      { v: 'zh', zh: '中文单位（万 / 亿）', en: 'Chinese (万 / 亿)' },
      { v: 'exact', zh: '精确整数', en: 'Exact Integer' },
    ] },
    { key: 'maskProjectNames', group: 'usage', section: 'stats', kind: 'switch', kw: 'mask project names 隐藏项目名称 脱敏' },
    { key: 'estimatedCost', group: 'usage', section: 'cost', kind: 'switch', kw: 'estimated cost 估算费用' },
    { key: 'currency', group: 'usage', section: 'cost', kind: 'select', req: 'estimatedCost', kw: 'currency usd cny 货币 美元 人民币', options: [
      { v: 'USD', zh: '美元 (USD $)', en: 'USD ($)' },
      { v: 'CNY', zh: '人民币 (CNY ¥)', en: 'CNY (¥)' },
    ] },
    { key: 'fxRate', group: 'usage', section: 'cost', kind: 'number', req: 'estimatedCost', kw: 'fx rate exchange 汇率' },
    { key: 'pricingBasis', group: 'usage', section: 'cost', kind: 'select', req: 'estimatedCost', kw: 'pricing basis custom official 计价口径', options: [
      { v: 'custom', zh: '自定义优先', en: 'Custom First' },
      { v: 'official', zh: '严格官方价', en: 'Official Only' },
    ] },
    { key: 'quotaFetch', group: 'usage', section: 'quota', kind: 'switch', kw: 'quota fetch 后台拉取额度' },
    { key: 'quotaForecast', group: 'usage', section: 'quota', kind: 'switch', kw: 'quota forecast 耗尽预测' },
    { key: 'overviewQuotaStrip', group: 'usage', section: 'quota', kind: 'switch', kw: 'overview quota strip 概览额度条' },

    // 4. model
    { key: 'dubiasEnabled', group: 'model', section: 'detection', kind: 'switch', kw: 'dubias model fingerprint 模型指纹检测' },
    { key: 'dubiasContextShortcut', group: 'model', section: 'detection', kind: 'switch', req: 'dubiasEnabled', kw: 'dubias context shortcut 上下文浮窗快捷入口' },

    // 5. accounts
    { key: 'accountSwitcher', group: 'accounts', section: 'localAccounts', kind: 'switch', kw: 'account switcher 账号切换 本机手动' },

    // 6. system
    { key: 'autoRelaunchDebug', group: 'system', section: 'debug', kind: 'switch', kw: 'debug port relaunch 调试端口 重启' },
    { key: 'autoCheckUpdates', group: 'system', section: 'updates', kind: 'switch', kw: 'updates check 自动检查更新 版本' },
  ];

  let confirmResetGroup = false;

  function setConfirmReset(val) {
    confirmResetGroup = Boolean(val);
  }

  function renderLiveBarPreview(prefs, isEn) {
    const esc = APD.icons.esc;
    const order = Array.isArray(prefs.barOrder) ? prefs.barOrder : ['speed', 'context', 'cache', 'quota'];
    const hidden = new Set(Array.isArray(prefs.barHidden) ? prefs.barHidden : []);
    const colors = prefs.barColors || {};
    const visible = order.filter(function (k) { return !hidden.has(k); });
    const isMinimal = prefs.stripMode === 'minimal';
    const isClassic = prefs.barVisualStyle === 'classic';
    const lang = String(prefs.language || '').toLowerCase();
    const ctxShort = lang === 'zh-cn' || lang === 'zh-tw' ? '上下文' : 'Ctx';
    const wkShort = lang === 'zh-cn' ? '周' : lang === 'zh-tw' ? '週' : 'Wk';

    const quotaRingSvg = function (pct, stroke, isDual) {
      if (isDual) {
        return '<svg class="live-quota-ring" viewBox="0 0 20 20" aria-hidden="true">' +
          '<path class="ring-track" d="M 2.81 7.53 A 7.6 7.6 0 0 1 17.19 7.53" pathLength="100"/>' +
          '<path class="ring-track" d="M 2.81 12.47 A 7.6 7.6 0 0 0 17.19 12.47" pathLength="100"/>' +
          '<path class="ring-arc" style="stroke:' + esc(stroke) + '" d="M 2.81 7.53 A 7.6 7.6 0 0 1 17.19 7.53" pathLength="100" stroke-dasharray="86 100"/>' +
          '<path class="ring-arc" style="stroke:' + esc(stroke) + '" d="M 2.81 12.47 A 7.6 7.6 0 0 0 17.19 12.47" pathLength="100" stroke-dasharray="' + pct + ' 100"/>' +
          '</svg>';
      }
      return '<svg class="live-quota-ring" viewBox="0 0 20 20" aria-hidden="true">' +
        '<circle class="ring-track" cx="10" cy="10" r="7.6" pathLength="100"/>' +
        '<circle class="ring-arc" style="stroke:' + esc(stroke) + '" cx="10" cy="10" r="7.6" transform="rotate(-90 10 10)" pathLength="100" stroke-dasharray="' + pct + ' 100"/>' +
        '</svg>';
    };

    const chips = visible.map(function (key) {
      if (key === 'speed') {
        const c = colors.speed || 'inherit';
        const ic = prefs.speedStyle === 'bolt'
          ? '<svg class="live-cat-badge" viewBox="0 0 16 10" aria-hidden="true"><path class="speed-bolt-icon" d="M9.5 0.3 4.2 5.4h3.5L6.5 9.7 11.8 4.6H8.3Z"/></svg>'
          : '<svg class="live-cat-badge" viewBox="0 0 16 10" aria-hidden="true"><path class="speed-pulse-icon" d="M1 5h3l2-4 3 8 2-4h4"/></svg>';
        return '<span class="live-bar-chip" style="color:' + esc(c) + '">' + ic + (isMinimal ? '' : '<strong>118.4</strong><span>tok/s</span>') + '</span>';
      }
      if (key === 'context') {
        const ringColor = colors.context || 'var(--pt-accent)';
        const textStyle = colors.context ? ' style="color:' + esc(colors.context) + '"' : '';
        const ringSpan = '<span class="live-context-ring" style="--used-angle:151deg;--ring-color:' + esc(ringColor) + '"></span>';
        const inner = isMinimal
          ? ''
          : (prefs.contextChipMode === 'label' ? '<span>' + esc(ctxShort) + '</span>' : '') +
            '<strong>42%</strong>' +
            (prefs.contextChipMode === 'rounds' ? '<span class="dim">· ' + (isEn ? '14T' : '14轮') + '</span>' : '');
        return '<span class="live-bar-chip"' + textStyle + '>' + ringSpan + inner + '</span>';
      }
      if (key === 'cache') {
        const textStyle = colors.token ? ' style="color:' + esc(colors.token) + '"' : '';
        const hitColor = (prefs.cacheHitTiers && colors.cacheHitHigh) || colors.cacheHit || 'var(--pt-accent)';
        const icon = '<svg class="live-cache-icon" viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 2 10 2 10 0V4M3 8c0 2 10 2 10 0"/></svg>';
        const body = isMinimal
          ? ''
          : prefs.cacheChipMode === 'hit'
            ? '<span style="color:' + esc(hitColor) + ';font-weight:600">93.2%</span>'
            : prefs.cacheChipMode === 'both'
              ? '<span>64.2K tok</span><span class="dim">·</span><span style="color:' + esc(hitColor) + ';font-weight:600">93.2%</span>'
              : '<span>64.2K tok</span>';
        return '<span class="live-bar-chip"' + textStyle + '>' + icon + body + '</span>';
      }
      // quota
      const stroke = colors.quota || 'var(--pt-accent)';
      const textStyle = colors.quota ? ' style="color:' + esc(colors.quota) + '"' : '';
      const isDual = prefs.quotaDisplay !== 'weekly';
      const ringHtml = quotaRingSvg(72, stroke, isDual);
      const qHtml = isMinimal
        ? ''
        : prefs.quotaDisplay === 'compact'
          ? '<strong>72%</strong>'
          : prefs.quotaDisplay === 'both'
            ? '<strong><span class="dim">5h </span>86%</strong><span class="dim">·</span><span><span class="dim">' + esc(wkShort) + ' </span>72%</span>'
            : '<span class="dim">' + esc(wkShort) + '</span><strong>72%</strong>';
      return '<span class="live-bar-chip"' + textStyle + '>' + ringHtml + qHtml + '</span>';
    });

    return '<div class="preview-band">' +
      '<div><small style="font-weight:500">' + esc(APD.i18n.t('bar.preview')) + '</small>' +
      '<small style="display:block">' + (isEn ? 'Live miniature of your status bar' : '随上方选项实时更新') + '</small></div>' +
      '<div class="live-bar-preview' + (isClassic ? ' classic' : '') + '">' +
      chips.join('<span class="live-bar-sep"></span>') +
      '</div></div>';
  }

  function renderOptionRow(item, prefs, isModifiedView, isEn) {
    const esc = APD.icons.esc;
    const ico = APD.icons.icon;
    const label = APD.i18n.t('pref.' + item.key + '.label', null, item.key);
    const hint = APD.i18n.t('pref.' + item.key + '.hint', null, '');
    const disabled = item.req ? !prefs[item.req] : false;
    const resetBtn = isModifiedView
      ? '<button type="button" class="single-reset" data-pref-reset="' + esc(item.key) + '" title="' + esc(APD.i18n.t('common.reset')) + '">' + ico('reset', 14) + '</button>'
      : '';

    if (item.kind === 'switch') {
      const checked = Boolean(prefs[item.key]);
      return '<div class="option' + (disabled ? ' dimmed' : '') + '">' +
        '<div><label for="pref-' + esc(item.key) + '">' + esc(label) + '</label><small>' + esc(hint) + '</small></div>' +
        '<div class="actions">' + resetBtn +
        '<input type="checkbox" role="switch" id="pref-' + esc(item.key) + '" class="apd-switch" data-pref-key="' + esc(item.key) + '"' +
        (checked ? ' checked' : '') + (disabled ? ' disabled' : '') + '></div></div>';
    }

    if (item.kind === 'select') {
      const cur = prefs[item.key];
      return '<div class="option' + (disabled ? ' dimmed' : '') + '">' +
        '<div><label for="pref-' + esc(item.key) + '">' + esc(label) + '</label><small>' + esc(hint) + '</small></div>' +
        '<div class="actions">' + resetBtn +
        '<select id="pref-' + esc(item.key) + '" data-pref-key="' + esc(item.key) + '"' + (disabled ? ' disabled' : '') + '>' +
        item.options.map(function (o) {
          return '<option value="' + esc(o.v) + '"' + (cur === o.v ? ' selected' : '') + '>' + esc(isEn ? o.en : o.zh) + '</option>';
        }).join('') +
        '</select></div></div>';
    }

    if (item.kind === 'number') {
      return '<div class="option' + (disabled ? ' dimmed' : '') + '">' +
        '<div><label for="pref-' + esc(item.key) + '">' + esc(label) + '</label><small>' + esc(hint) + '</small></div>' +
        '<div class="actions">' + resetBtn +
        '<input type="number" step="0.01" min="0.01" max="10000" id="pref-' + esc(item.key) + '" data-pref-num="' + esc(item.key) + '" value="' + esc(prefs[item.key]) + '"' + (disabled ? ' disabled' : '') + '>' +
        '</div></div>';
    }

    if (item.kind === 'multichip') {
      const activeSet = new Set(Array.isArray(prefs[item.key]) ? prefs[item.key] : []);
      return '<div class="option' + (disabled ? ' dimmed' : '') + '">' +
        '<div><b>' + esc(label) + '</b><small>' + esc(hint) + '</small></div>' +
        '<div class="actions">' + resetBtn + '<div class="chip-toggles">' +
        item.options.map(function (o) {
          return '<button type="button" class="chip-toggle" data-pref-chip="' + esc(item.key) + '" data-chip-val="' + esc(o.v) + '" aria-pressed="' + activeSet.has(o.v) + '"' + (disabled ? ' disabled' : '') + '>' +
            esc(isEn ? o.en : o.zh) + '</button>';
        }).join('') +
        '</div></div></div>';
    }

    if (item.kind === 'wallpaper') {
      const wp = prefs.panelWallpaper || { type: 'none', scrim: 68, blur: 4, cardOpacity: 82 };
      const selVal = wp.type === 'preset' ? 'preset:' + wp.id : wp.type;
      return '<div class="option">' +
        '<div><b>' + esc(label) + '</b><small>' + esc(hint) + '</small></div>' +
        '<div class="actions">' + resetBtn +
        '<select data-wp-mode aria-label="Wallpaper">' +
        '<option value="none"' + (selVal === 'none' ? ' selected' : '') + '>' + (isEn ? 'None' : '无壁纸') + '</option>' +
        '<option value="preset:aurora"' + (selVal === 'preset:aurora' ? ' selected' : '') + '>Aurora</option>' +
        '<option value="preset:dawn"' + (selVal === 'preset:dawn' ? ' selected' : '') + '>Dawn</option>' +
        '<option value="preset:nebula"' + (selVal === 'preset:nebula' ? ' selected' : '') + '>Nebula</option>' +
        '<option value="preset:paper-grain"' + (selVal === 'preset:paper-grain' ? ' selected' : '') + '>Paper Grain</option>' +
        '<option value="custom"' + (selVal === 'custom' ? ' selected' : '') + '>' + (isEn ? 'Custom Image' : '自定义图片') + '</option>' +
        '</select>' +
        '<label class="pill" style="cursor:pointer">' + (isEn ? 'Upload' : '上传图片') +
        '<input type="file" data-wp-upload accept="image/png,image/jpeg,image/webp" hidden></label>' +
        (wp.type === 'custom' ? '<button type="button" class="pill" data-wp-clear>' + (isEn ? 'Remove' : '移除') + '</button>' : '') +
        '</div></div>' +
        (wp.type !== 'none'
          ? '<div class="option"><div><b>' + (isEn ? 'Backdrop Scrim' : '遮罩浓度') + '</b><small>' + (isEn ? 'Controls readability over wallpaper' : '提高文字对比度') + '</small></div>' +
            '<div class="actions"><input type="range" min="20" max="92" data-wp-range="scrim" value="' + esc(wp.scrim) + '"><output>' + esc(wp.scrim) + '%</output></div></div>' +
            '<div class="option"><div><b>' + (isEn ? 'Backdrop Blur' : '背景模糊') + '</b></div>' +
            '<div class="actions"><input type="range" min="0" max="18" data-wp-range="blur" value="' + esc(wp.blur) + '"><output>' + esc(wp.blur) + 'px</output></div></div>' +
            '<div class="option"><div><b>' + (isEn ? 'Card Opacity' : '卡片不透明度') + '</b></div>' +
            '<div class="actions"><input type="range" min="60" max="95" data-wp-range="cardOpacity" value="' + esc(wp.cardOpacity) + '"><output>' + esc(wp.cardOpacity) + '%</output></div></div>'
          : '');
    }

    if (item.kind === 'barChips') {
      const order = Array.isArray(prefs.barOrder) ? prefs.barOrder : ['speed', 'context', 'cache', 'quota'];
      const hidden = new Set(Array.isArray(prefs.barHidden) ? prefs.barHidden : []);
      const visibleCount = order.length - hidden.size;
      return '<div class="option"><div><b>' + esc(label) + '</b><small>' + esc(hint) + '</small></div>' + resetBtn + '</div>' +
        '<div class="chip-order-list" data-chip-list>' +
        order.map(function (chipKey, idx) {
          const isVisible = !hidden.has(chipKey);
          const lockToggle = isVisible && visibleCount <= 1;
          return '<div class="chip-order-item" draggable="true" data-chip-drag="' + esc(chipKey) + '">' +
            '<span class="chip-order-handle">' + ico('grip', 15) + '</span>' +
            '<span class="chip-order-name">' + esc(APD.i18n.t('bar.' + chipKey)) + '</span>' +
            '<div class="chip-order-btns">' +
            '<button type="button" class="mini-icon-btn" data-chip-move="' + esc(chipKey) + '" data-dir="-1"' + (idx === 0 ? ' disabled' : '') + ' title="Up">' + ico('up', 14) + '</button>' +
            '<button type="button" class="mini-icon-btn" data-chip-move="' + esc(chipKey) + '" data-dir="1"' + (idx === order.length - 1 ? ' disabled' : '') + ' title="Down">' + ico('down', 14) + '</button>' +
            '<input type="checkbox" role="switch" class="apd-switch" data-chip-vis="' + esc(chipKey) + '"' + (isVisible ? ' checked' : '') + (lockToggle ? ' disabled' : '') + ' aria-label="Show ' + esc(chipKey) + '">' +
            '</div></div>';
        }).join('') +
        '</div>';
    }

    if (item.kind === 'barColors') {
      const cur = prefs.barColors || {};
      return '<div class="option"><div><b>' + esc(label) + '</b><small>' + esc(hint) + '</small></div>' +
        '<div class="actions">' + resetBtn +
        (Object.keys(cur).length ? '<button type="button" class="text-btn" data-pref-reset="barColors">' + esc(APD.i18n.t('common.reset')) + '</button>' : '') +
        '</div></div>' +
        '<div class="color-grid">' +
        BAR_COLOR_META.map(function (c) {
          const val = cur[c.key] || c.def;
          return '<div class="color-cell"><span>' + esc(isEn ? c.en : c.zh) + '</span>' +
            '<div class="swatch-wrap"><small class="mono">' + esc(cur[c.key] || 'auto') + '</small>' +
            '<input type="color" data-bar-color="' + esc(c.key) + '" value="' + esc(val) + '"></div></div>';
        }).join('') +
        '</div>';
    }

    return '';
  }

  function renderDubiasCard(st, isEn) {
    const esc = APD.icons.esc;
    const prefs = st.preferences;
    const d = st.dubias || {};
    const job = d.job || null;
    const busy = Boolean(job && job.busy);
    const result = job && job.result;
    const step = (job && Number(job.step)) || 0;
    const targetLabel = d.target
      ? [d.target.model, d.target.tier].filter(Boolean).join(' · ')
      : (st.metrics && st.metrics.model) || (isEn ? 'Active Antigravity Model' : '当前活跃模型');
    const manual = st.dubiasManual || { challenges: null, answers: ['', '', ''], result: null, error: null };

    const progressText = busy
      ? (step ? APD.i18n.t('dubias.sampling', { step: step }) : APD.i18n.t('dubias.loadingBank'))
      : job && job.error
        ? String(job.error)
        : result && result.decision
          ? APD.i18n.t('dubias.decision.' + result.decision, null, result.decision)
          : '';

    const activeResult = result || manual.result;

    let html = '<section class="pref-section"><div class="section-label">' + (isEn ? 'Run Detection' : '运行检测') + '</div>' +
      '<div class="sheet">' +
      '<div class="option"><div><b>' + esc(targetLabel) + '</b>' +
      '<small>' + (isEn ? 'Uses 3 lightweight isolated numeric probes. Consumes a small amount of quota.' : '发送 3 次独立数字采样请求，会消耗少量额度。') + '</small></div>' +
      '<button type="button" class="' + (busy ? 'pill' : 'primary') + '" data-dubias-action="' + (busy ? 'stop' : 'start') + '"' + (!prefs.dubiasEnabled ? ' disabled' : '') + '>' +
      esc(busy ? APD.i18n.t('dubias.stop') : APD.i18n.t('dubias.start')) + '</button></div>';

    if (progressText) {
      html += '<div class="option"><div aria-live="polite"><b>' + esc(progressText) + '</b>' +
        '<small>' + (d.bank && d.bank.date ? (isEn ? 'Reference bank: ' : '参考库日期：') + esc(d.bank.date) : '') +
        (result ? ' · ' + (isEn ? 'Valid samples: ' : '有效样本：') + esc(String(result.used || 0)) + ' / 3' : '') + '</small></div>' +
        (busy ? '<div class="detect-steps">' + [1, 2, 3].map(function (n) { return '<i class="' + (n <= step ? 'done' : '') + '"></i>'; }).join('') + '</div>' : '') +
        '</div>';
    }

    if (activeResult && Array.isArray(activeResult.rows) && activeResult.rows.length) {
      html += '<div class="detect-results"><div><small>' + esc(APD.i18n.t('dubias.candidate')) + '</small><small>' + esc(APD.i18n.t('dubias.score')) + '</small><small>' + esc(APD.i18n.t('dubias.weight')) + '</small></div>' +
        activeResult.rows.slice(0, 5).map(function (r) {
          const prob = Number.isFinite(Number(r.probability)) ? (Number(r.probability) * 100).toFixed(1) + '%' : '—';
          return '<div><b>' + esc(r.name || r.model) + '</b><span>' + (Number.isFinite(Number(r.score)) ? Number(r.score).toFixed(3) : '—') + '</span><span>' + prob + '</span></div>';
        }).join('') + '</div>';
    }

    html += '<div class="option"><small>' + esc(APD.i18n.t('dubias.privacyNote')) + '</small></div>';

    // Expandable Manual Fallback
    html += '<details class="manual-fallback"' + (manual.challenges ? ' open' : '') + '>' +
      '<summary><span>' + (isEn ? 'Manual Fallback (Offline / Custom Scoring)' : '手动回退模式（离线 / 粘贴回答本机评分）') + '</span>' + APD.icons.icon('chevron', 15) + '</summary>' +
      '<div class="manual-fallback-body">' +
      '<div class="actions"><button type="button" class="pill" data-dubias-manual-gen>' + (isEn ? 'Generate 3 Numeric Prompts' : '生成 3 道数字题') + '</button></div>';

    if (Array.isArray(manual.challenges) && manual.challenges.length) {
      manual.challenges.forEach(function (ch, idx) {
        const promptText = typeof ch === 'string' ? ch : (ch.prompt || '');
        html += '<div class="challenge-box">' +
          '<div class="line"><b>#' + (idx + 1) + '</b><button type="button" class="pill" data-copy-text="' + esc(promptText) + '">' + esc(APD.i18n.t('common.copy')) + '</button></div>' +
          '<small class="mono">' + esc(promptText) + '</small>' +
          '<textarea data-dubias-ans="' + idx + '" placeholder="' + (isEn ? 'Paste model reply here…' : '将模型回复粘贴到此处…') + '">' + esc(manual.answers[idx] || '') + '</textarea>' +
          '</div>';
      });
      html += '<div class="actions"><button type="button" class="primary" data-dubias-manual-score>' + (isEn ? 'Score Locally' : '本机评分') + '</button>' +
        (manual.error ? '<small class="bad">' + esc(manual.error) + '</small>' : '') + '</div>';
    }
    html += '</div></details></div></section>';
    return html;
  }

  function renderAccountsCard(st, isEn) {
    const esc = APD.icons.esc;
    const prefs = st.preferences;
    const acc = st.accounts || { enabled: false, accounts: [] };
    let html = '<div class="notice-banner">' + esc(APD.i18n.t('accounts.compliance')) + '</div>';
    if (prefs.accountSwitcher) {
      const list = Array.isArray(acc.accounts) ? acc.accounts : [];
      html += '<section class="pref-section"><div class="section-label">' + (isEn ? 'Saved Local Profiles' : '本机已保存账号配置') + '</div>' +
        '<div class="sheet">' +
        (list.length
          ? list.map(function (a) {
              const isActive = acc.activeAccount && acc.activeAccount === (a.id || a.name);
              return '<div class="option"><div><b>' + esc(a.label || a.name || a.id) + '</b><small>' + esc(a.email || a.id || '') + '</small></div>' +
                '<div class="actions">' + (isActive ? '<span class="tag">' + (isEn ? 'Active' : '当前使用') + '</span>' : '<button type="button" class="pill" data-account-switch="' + esc(a.id || a.name) + '">' + (isEn ? 'Switch' : '切换') + '</button>') + '</div></div>';
            }).join('')
          : '<div class="option"><small>' + (isEn ? 'No local profiles configured yet.' : '尚未添加本机账号配置。') + '</small></div>') +
        '</div></section>';
    }
    return html;
  }

  function renderSystemExtras(st, isEn) {
    const esc = APD.icons.esc;
    const dbg = st.relaunchDebug || { debugPort: 9222, reachable: false, relaunchSupported: true };
    const mig = st.migrate || { legacyFound: false, migrated: false };
    const integ = st.integration || { version: '1.0.0', pluginId: 'agy-powerdashboard' };

    let html = '<section class="pref-section"><div class="section-label">' + esc(APD.i18n.t('settings.section.debug')) + '</div>' +
      '<div class="sheet">' +
      '<div class="option"><div><b>' + esc(APD.i18n.t('debug.portStatus', { port: dbg.debugPort || 9222 })) + '</b>' +
      '<small>' + (dbg.reachable ? (isEn ? 'Debug port is reachable' : '调试端口可达') : (isEn ? 'Debug port not detected' : '未检测到调试端口')) + '</small></div>' +
      '<div class="actions"><span class="tag ' + (dbg.reachable ? '' : 'warn') + '">' + (dbg.reachable ? esc(APD.i18n.t('common.connected')) : esc(APD.i18n.t('common.disconnected'))) + '</span>' +
      '<button type="button" class="pill" data-debug-relaunch>' + esc(APD.i18n.t('debug.relaunch')) + '</button></div></div>' +
      '</div></section>';

    // Migration Card
    const art = mig.artifacts || {};
    html += '<section class="pref-section"><div class="section-label">' + esc(APD.i18n.t('settings.section.migration')) + '</div>' +
      '<div class="sheet">' +
      '<div class="option"><div><b>' + esc(APD.i18n.t('migrate.title')) + '</b>' +
      '<small>' + esc(mig.migrated
        ? APD.i18n.t('migrate.done', { count: (mig.importedKeys || []).length })
        : mig.legacyFound
          ? APD.i18n.t('migrate.detected')
          : APD.i18n.t('migrate.notFound')) + '</small>' +
      (mig.legacyFound && art ? '<small>' + (isEn ? 'Detected files: ' : '检测到数据：') +
        (art.usageFiles || 0) + ' usage · ' + (art.historyFiles || 0) + ' history' + '</small>' : '') +
      '</div>' +
      '<button type="button" class="' + (mig.legacyFound && !mig.migrated ? 'primary' : 'pill') + '" data-run-migrate' + (!mig.legacyFound ? ' disabled' : '') + '>' +
      esc(APD.i18n.t('migrate.action')) + '</button></div>' +

      // Portable Settings JSON
      '<div class="option"><div><b>' + esc(APD.i18n.t('portable.title')) + '</b><small>' + esc(APD.i18n.t('portable.hint')) + '</small></div>' +
      '<button type="button" class="pill" data-portable-copy>' + esc(APD.i18n.t('portable.copyJson')) + '</button></div>' +
      '<div class="import-block">' +
      '<textarea id="apd-portable-input" placeholder="' + (isEn ? 'Paste agy-powerdashboard.preferences.v1 JSON here…' : '在此粘贴便携配置 JSON…') + '"></textarea>' +
      '<div class="actions"><button type="button" class="pill" data-portable-import>' + esc(APD.i18n.t('portable.importJson')) + '</button></div>' +
      '</div></div></section>';

    // About
    html += '<section class="pref-section"><div class="section-label">' + (isEn ? 'About' : '关于') + '</div>' +
      '<div class="sheet"><div class="option"><div><b>AGY PowerDashboard</b>' +
      '<small>v' + esc(integ.version || '1.0.0') + ' · ' + esc(integ.pluginId || 'agy-powerdashboard') + ' · ' + (isEn ? 'Loopback-only sidecar, zero third-party deps' : '仅监听本机回环 · 零第三方运行时依赖') + '</small></div>' +
      '<span class="tag neutral">schema v2</span></div></div></section>';

    return html;
  }

  function render() {
    const st = APD.state.get();
    const prefs = st.preferences;
    const isEn = APD.i18n.getLang() === 'en';
    const esc = APD.icons.esc;
    const ico = APD.icons.icon;
    const modSet = new Set(st.modifiedKeys || []);
    const q = (st.settingsQuery || '').trim().toLowerCase();
    const mode = q ? 'search' : st.settingsFilter;

    // Left sticky rail
    let rail = '<aside class="settings-rail">' +
      '<div class="settings-search">' +
      '<label class="find">' + ico('search', 14) +
      '<input type="search" id="apd-settings-search" data-settings-search value="' + esc(st.settingsQuery) + '" placeholder="' + esc(APD.i18n.t('settings.searchPlaceholder')) + '">' +
      '</label>' +
      '<kbd>Ctrl F</kbd>' +
      (st.settingsQuery ? '<button type="button" data-clear-settings aria-label="Clear">' + ico('close', 13) + '</button>' : '') +
      '</div>' +
      '<div class="settings-links">' +
      GROUPS.map(function (g) {
        const active = mode === 'group' && st.settingsGroup === g.id;
        return '<button type="button" data-settings-group="' + g.id + '" aria-pressed="' + active + '">' +
          ico(g.icon, 16) + '<span>' + esc(APD.i18n.t('settings.group.' + g.id)) + '</span></button>';
      }).join('') +
      '</div>' +
      '<div class="rail-sep"></div>' +
      '<button type="button" class="modified-btn" data-settings-modified aria-pressed="' + (mode === 'modified') + '">' +
      ico('modified', 16) + '<span>' + esc(APD.i18n.t('settings.modified')) + '</span><span class="mod-count">' + modSet.size + '</span>' +
      '</button></aside>';

    // Filter items
    let items = [];
    let heading = '';
    if (mode === 'search') {
      heading = (isEn ? 'Search: ' : '搜索结果：') + '“' + st.settingsQuery + '”';
      items = PREF_ITEMS.filter(function (it) {
        const lbl = APD.i18n.t('pref.' + it.key + '.label', null, it.key).toLowerCase();
        const hnt = APD.i18n.t('pref.' + it.key + '.hint', null, '').toLowerCase();
        return lbl.indexOf(q) !== -1 || hnt.indexOf(q) !== -1 || it.key.toLowerCase().indexOf(q) !== -1 || (it.kw || '').toLowerCase().indexOf(q) !== -1;
      });
    } else if (mode === 'modified') {
      heading = APD.i18n.t('settings.modified') + ' (' + modSet.size + ')';
      items = PREF_ITEMS.filter(function (it) {
        if (it.key === 'barOrder') return modSet.has('barOrder') || modSet.has('barHidden');
        return modSet.has(it.key);
      });
    } else {
      heading = APD.i18n.t('settings.group.' + st.settingsGroup);
      items = PREF_ITEMS.filter(function (it) { return it.group === st.settingsGroup; });
    }

    const groupHasMod = mode === 'group' && items.some(function (it) {
      return modSet.has(it.key) || (it.key === 'barOrder' && modSet.has('barHidden'));
    });

    // Right pane header
    let pane = '<div class="settings-pane" data-settings>' +
      '<div class="line settings-title">' +
      '<div class="actions"><h2>' + esc(heading) + '</h2>' +
      (st.saveStatus ? '<span class="save-indicator' + (st.saveError ? ' bad' : '') + '">' + esc(st.saveStatus) + '</span>' : '') +
      '</div>' +
      (mode === 'group' && groupHasMod
        ? '<button type="button" class="text-btn" data-reset-group-ask>' + esc(APD.i18n.t('settings.resetGroup')) + '</button>'
        : '') +
      '</div>';

    if (confirmResetGroup && mode === 'group') {
      pane += '<div class="line reset-check">' +
        '<span>' + esc(APD.i18n.t('settings.resetConfirm')) + '</span>' +
        '<div class="actions">' +
        '<button type="button" class="pill" data-reset-group-cancel>' + esc(APD.i18n.t('common.cancel')) + '</button>' +
        '<button type="button" class="primary" data-reset-group-confirm="' + esc(st.settingsGroup) + '">' + esc(APD.i18n.t('common.confirm')) + '</button>' +
        '</div></div>';
    }

    // Group items by section
    if (!items.length) {
      pane += '<div class="sheet blank"><small>' + esc(mode === 'modified' ? APD.i18n.t('settings.allDefault') : APD.i18n.t('settings.noMatch')) + '</small></div>';
    } else {
      const sections = [];
      const secMap = {};
      items.forEach(function (it) {
        if (!secMap[it.section]) {
          secMap[it.section] = [];
          sections.push(it.section);
        }
        secMap[it.section].push(it);
      });

      sections.forEach(function (secId) {
        const secItems = secMap[secId];
        const showPreview = mode === 'group' && st.settingsGroup === 'bar' && secId === 'colors';
        pane += '<section class="pref-section">' +
          '<div class="section-label">' + esc(APD.i18n.t('settings.section.' + secId, null, secId)) + '</div>' +
          '<div class="sheet">' +
          secItems.map(function (it) { return renderOptionRow(it, prefs, mode === 'modified', isEn); }).join('') +
          (showPreview ? renderLiveBarPreview(prefs, isEn) : '') +
          '</div></section>';
      });
    }

    // Group-specific interactive panels
    if (mode === 'group' && st.settingsGroup === 'model') {
      pane += renderDubiasCard(st, isEn);
    }
    if (mode === 'group' && st.settingsGroup === 'accounts') {
      pane += renderAccountsCard(st, isEn);
    }
    if (mode === 'group' && st.settingsGroup === 'system') {
      pane += renderSystemExtras(st, isEn);
    }

    pane += '</div>';
    return '<div class="settings-layout">' + rail + pane + '</div>';
  }

  APD.views.settings = {
    render: render,
    setConfirmReset: setConfirmReset,
  };
})();
