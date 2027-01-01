// Overview tab view: range selector, quota strip, 3 KPI sparkline cards,
// collapsible integrity card, 7x48 heatmap, donuts, project strips, model table & top activity.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});
  APD.views = APD.views || {};

  const RANGES = [
    { id: '24h', zh: '近 24 小时', en: 'Last 24h' },
    { id: '7d', zh: '近 7 天', en: 'Last 7d' },
    { id: '30d', zh: '近 1 个月', en: 'Last 1m' },
    { id: 'all', zh: '全部', en: 'All' },
  ];

  function normalizeUiRange(rangeId) {
    if (rangeId === '24h' || rangeId === 'today') return '24h';
    if (rangeId === '7d' || rangeId === 'week' || rangeId === 'cycle') return '7d';
    if (rangeId === '30d' || rangeId === 'month' || rangeId === '90d') return '30d';
    if (rangeId === 'all') return 'all';
    return '7d';
  }

  const DONUT_COLORS = [
    'var(--pt-accent)',
    'var(--pt-green)',
    'var(--pt-warn)',
    'var(--apd-seg-subagents)',
    'var(--apd-seg-mcp)',
    'var(--apd-seg-tool)',
    'var(--pt-sub)',
  ];

  function sparkSvg(series) {
    const vals = Array.isArray(series) && series.length > 1 ? series : [0, 0, 0, 0, 0, 0];
    const max = Math.max.apply(null, vals.concat([1]));
    const w = 220;
    const h = 38;
    const step = w / Math.max(1, vals.length - 1);
    const pts = vals.map(function (v, idx) {
      const x = (idx * step).toFixed(1);
      const y = (h - 4 - (Math.max(0, Number(v) || 0) / max) * (h - 10)).toFixed(1);
      return x + ',' + y;
    });
    const area = '0,' + h + ' ' + pts.join(' ') + ' ' + w + ',' + h;
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<polygon points="' + area + '" fill="currentColor" fill-opacity="0.11"/>' +
      '<polyline points="' + pts.join(' ') + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' +
      '</svg>';
  }

  function donutSvg(items, totalLabel, subLabel) {
    const r = 46;
    const c = 2 * Math.PI * r;
    const total = items.reduce(function (s, x) { return s + (Number(x.value) || 0); }, 0);
    let offset = 0;
    const arcs = items.map(function (item, idx) {
      const v = Number(item.value) || 0;
      const len = total > 0 ? (v / total) * c : 0;
      const dash = len.toFixed(2) + ' ' + c.toFixed(2);
      const seg = '<circle cx="62" cy="62" r="' + r + '" fill="none" stroke="' + item.color + '" stroke-width="12" stroke-dasharray="' + dash + '" stroke-dashoffset="' + (-offset).toFixed(2) + '"/>';
      offset += len;
      return seg;
    }).join('');
    return '<div class="donut">' +
      '<svg viewBox="0 0 124 124" aria-hidden="true">' +
      '<circle cx="62" cy="62" r="' + r + '" fill="none" stroke="var(--pt-cell)" stroke-width="12"/>' +
      arcs +
      '</svg>' +
      '<b>' + APD.icons.esc(totalLabel) + '</b>' +
      '<small>' + APD.icons.esc(subLabel) + '</small>' +
      '</div>';
  }

  function maskName(name, masked, idx) {
    if (!masked) return name || '—';
    return 'Project #' + (idx + 1);
  }

  function toPercent(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
    const n = Number(v);
    return Math.max(0, Math.min(100, n <= 1 && n >= 0 ? n * 100 : n));
  }

  const PACE_ZH = {
    relaxed: '充裕',
    comfortable: '充裕',
    moderate: '适中',
    normal: '适中',
    fast: '偏快',
    high: '偏快',
    critical: '告急',
    exhausted: '已耗尽',
    idle: '空闲',
  };

  function localizePace(text, isEn) {
    const s = String(text || '');
    if (isEn) return s;
    const low = s.trim().toLowerCase();
    if (PACE_ZH[low]) return PACE_ZH[low];
    return s.replace(/\b(relaxed|comfortable|moderate|normal|fast|high|critical|exhausted|idle)\b/gi, function (m) {
      return PACE_ZH[m.toLowerCase()] || m;
    });
  }

  function formatForecast(f, isEn) {
    if (!f) return isEn ? '5-hour rolling window' : '5 小时滚动窗口';
    if (typeof f === 'string') return localizePace(f, isEn);
    if (typeof f === 'object') {
      if (f.label || f.summary || f.text) return localizePace(f.label || f.summary || f.text, isEn);
      if (f.depleteAt || f.eta) return (isEn ? 'Est. deplete ' : '预计耗尽 ') + APD.i18n.fmtShortDate(f.depleteAt || f.eta);
      if (Number.isFinite(Number(f.hoursLeft))) return (isEn ? '~' + Number(f.hoursLeft).toFixed(1) + 'h left' : '预计剩余 ' + Number(f.hoursLeft).toFixed(1) + ' 小时');
      if (f.status) return localizePace(f.status, isEn);
    }
    return isEn ? '5-hour rolling window' : '5 小时滚动窗口';
  }

  function renderHeatmap(st, ov, isEn) {
    const metric = st.heatmapMetric || 'tokens';
    const esc = APD.icons.esc;
    const prefs = st.preferences;
    const raw = Array.isArray(ov.heatmap) && ov.heatmap.length ? ov.heatmap : [];

    const valOf = function (entry) {
      if (!entry || typeof entry !== 'object') return Number(entry || 0);
      if (metric === 'requests') return Number(entry.requests || 0);
      if (metric === 'cost') return Number(entry.costUsd || entry.cost || 0);
      return Number(entry.tokens || entry.value || 0);
    };
    const fmtVal = function (v) {
      if (metric === 'cost') return APD.i18n.fmtCost(v, prefs);
      if (metric === 'requests') return Number(v || 0).toLocaleString() + (isEn ? ' reqs' : ' 次请求');
      return APD.i18n.fmtTokens(v);
    };
    const lvlOf = function (v, maxVal) {
      if (!(v > 0)) return 0;
      const ratio = v / Math.max(1e-9, maxVal);
      return ratio > 0.75 ? 4 : ratio > 0.45 ? 3 : ratio > 0.18 ? 2 : 1;
    };

    const kind = raw[0] && typeof raw[0] === 'object' ? raw[0].kind : '';
    const maxVal = Math.max.apply(null, raw.map(valOf).concat([0]));
    const activeCount = raw.filter(function (x) { return valOf(x) > 0; }).length;
    let subtitle = '';
    let bodyHtml = '';

    if (kind === 'hour') {
      subtitle = isEn
        ? 'Past 24 hours · 1 block = 1 hour · ' + activeCount + ' active hours'
        : '近 24 小时 · 每格 1 小时 · 活跃 ' + activeCount + ' 小时';
      const cellsHtml = raw.map(function (c) {
        const v = valOf(c);
        const lvl = lvlOf(v, maxVal);
        const tip = (c.date || c.label || '') + ' · ' + fmtVal(v);
        return '<div class="heat-hour-cell" title="' + esc(tip) + '">' +
          '<i data-lvl="' + lvl + '"></i>' +
          '<span>' + esc(c.label && (c.label.endsWith('00') && Number(c.label.slice(0, 2)) % 4 === 0) ? c.label.slice(0, 2) : '') + '</span>' +
          '</div>';
      }).join('');
      bodyHtml = '<div class="heat-hours">' + cellsHtml + '</div>';
    } else if (kind === 'day-bar') {
      const wdNames = isEn ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      subtitle = isEn
        ? 'Past 7 days · 1 bar = 1 day · ' + activeCount + ' active days'
        : '近 7 天 · 每日活跃量 · 活跃 ' + activeCount + ' 天';
      const barsHtml = raw.map(function (c) {
        const v = valOf(c);
        const pct = maxVal > 0 && v > 0 ? Math.max(8, Math.round((v / maxVal) * 100)) : 0;
        const wd = wdNames[Number(c.dow) || 0] || '';
        const tip = (c.date || '') + ' (' + wd + ') · ' + fmtVal(v);
        return '<div class="heat-day-col" title="' + esc(tip) + '">' +
          '<span class="heat-day-val">' + esc(v > 0 ? (metric === 'cost' ? APD.i18n.fmtCost(v, prefs) : metric === 'requests' ? String(v) : APD.i18n.fmtTokens(v)) : '') + '</span>' +
          '<div class="heat-day-track"><i style="height:' + pct + '%"></i></div>' +
          '<span class="heat-day-lbl">' + esc(c.label || '') + '</span>' +
          '<small>' + esc(wd) + '</small>' +
          '</div>';
      }).join('');
      bodyHtml = '<div class="heat-days">' + barsHtml + '</div>';
    } else {
      // GitHub-style calendar grid: 7 rows (Mon..Sun), 1 cell = 1 calendar day
      const weeks = Math.max(1, Math.ceil(raw.length / 7));
      subtitle = isEn
        ? '1 cell = 1 day · ' + weeks + ' weeks · ' + activeCount + ' active days'
        : '每格代表 1 天 · 近 ' + weeks + ' 周 · 活跃 ' + activeCount + ' 天';
      const cellsHtml = raw.map(function (c) {
        const v = valOf(c);
        const lvl = lvlOf(v, maxVal);
        const tip = (c.date || c.label || '') + ' · ' + fmtVal(v);
        return '<i data-lvl="' + lvl + '" title="' + esc(tip) + '"></i>';
      }).join('');
      const firstDate = raw[0] && raw[0].date ? raw[0].date : '';
      const lastDate = raw.length && raw[raw.length - 1].date ? raw[raw.length - 1].date : '';
      const wdCol = isEn
        ? '<span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span>Sun</span>'
        : '<span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span>';
      bodyHtml = '<div class="heat-cal-wrap">' +
        '<div class="heat-weekdays">' + wdCol + '</div>' +
        '<div class="heat-cal" style="--weeks:' + weeks + '">' + cellsHtml + '</div>' +
        '</div>' +
        '<div class="axis">' +
        '<span>' + esc(firstDate || (isEn ? 'Earlier' : '较早')) + '</span>' +
        '<span class="heat-legend">' + (isEn ? 'Less' : '少') +
        '<i data-lvl="0"></i><i data-lvl="1"></i><i data-lvl="2"></i><i data-lvl="3"></i><i data-lvl="4"></i>' +
        (isEn ? 'More' : '多') + '</span>' +
        '<span>' + esc(lastDate || (isEn ? 'Today' : '今天')) + '</span>' +
        '</div>';
    }

    return '<section class="sheet box">' +
      '<div class="line">' +
      '<div><b>' + esc(APD.i18n.t('overview.dailyHeatmap')) + '</b><small style="display:block">' + esc(subtitle) + '</small></div>' +
      '<div class="segments" role="group">' +
      '<button type="button" data-ov-heat="tokens" aria-pressed="' + (metric === 'tokens') + '">Token</button>' +
      '<button type="button" data-ov-heat="requests" aria-pressed="' + (metric === 'requests') + '">' + (isEn ? 'Requests' : '请求') + '</button>' +
      '<button type="button" data-ov-heat="cost" aria-pressed="' + (metric === 'cost') + '">' + (isEn ? 'Cost' : '费用') + '</button>' +
      '</div></div>' +
      bodyHtml +
      '</section>';
  }

  function render() {
    const st = APD.state.get();
    const prefs = st.preferences;
    const isEn = APD.i18n.getLang() === 'en';
    const esc = APD.icons.esc;
    const ico = APD.icons.icon;
    const ov = st.overview || {};
    const totals = ov.totals || {};
    const daily = Array.isArray(ov.daily) ? ov.daily : [];
    const byModel = Array.isArray(ov.byModel) ? ov.byModel : [];
    const byProject = Array.isArray(ov.byProject) ? ov.byProject : [];
    const integrity = ov.integrity || {};
    const topAct = ov.topActivity || { skills: [], tools: [], commands: [] };
    const quotaStrip = ov.quotaStrip || (st.metrics && st.metrics.quota) || null;

    const reqCount = Number(totals.requests || 0);
    const inputTok = Number(totals.inputTokens || 0);
    const outputTok = Number(totals.outputTokens || 0);
    const cachedTok = Number(totals.cachedTokens || 0);
    const totalTok = inputTok + outputTok;
    const cacheHit = totals.cacheHitRate != null
      ? Number(totals.cacheHitRate)
      : (inputTok > 0 ? cachedTok / inputTok : null);
    const estCost = Number(totals.estimatedCostUsd || 0);
    const savedCost = Number(totals.savedCostUsd || 0);

    const reqSeries = daily.map(function (d) { return d.requests || 0; });
    const tokSeries = daily.map(function (d) { return (d.inputTokens || 0) + (d.outputTokens || 0); });
    const costSeries = daily.map(function (d) { return d.estimatedCostUsd || d.costUsd || 0; });

    // Range bar (4 clean ranges: 24h / 7d / 1m / all)
    const activeRange = normalizeUiRange(st.range);
    const rangeOpts = RANGES.map(function (r) {
      return '<option value="' + r.id + '"' + (activeRange === r.id ? ' selected' : '') + '>' + esc(isEn ? r.en : r.zh) + '</option>';
    }).join('');
    const scopeText = isEn
      ? (prefs.usageScope === 'account' ? 'Account scope' : 'Local scope') + ' · ' + byProject.length + ' sessions'
      : (prefs.usageScope === 'account' ? '账号范围' : '本机范围') + ' · ' + byProject.length + ' 个会话';

    let html = '<div class="line filters">' +
      '<div class="period">' +
      '<select data-ov-range aria-label="Time Range">' + rangeOpts + '</select>' +
      '</div>' +
      '<small data-scope>' + esc(scopeText) + '</small>' +
      '</div>';

    // Optional compact Quota strip
    if (prefs.overviewQuotaStrip && quotaStrip) {
      const primary = Array.isArray(quotaStrip) ? (quotaStrip[0] || null) : quotaStrip;
      if (primary) {
        const wRaw = primary.weeklyPercent != null ? primary.weeklyPercent : (primary.weekly && primary.weekly.remaining);
        const sRaw = primary.sessionPercent != null ? primary.sessionPercent : (primary.session5h && primary.session5h.remaining);
        const wPct = toPercent(wRaw);
        const sPct = toPercent(sRaw);
        const wReset = primary.resetAt || (primary.weekly && primary.weekly.resetAt);
        const forecastText = formatForecast(primary.forecastWeekly || primary.forecast, isEn);
        html += '<section class="sheet quota-summary">' +
          '<div><b>' + esc(APD.i18n.t('overview.quotaStrip')) + '</b><small>' + esc(primary.name || (isEn ? 'Live Antigravity telemetry' : '实时额度快照')) + '</small></div>' +
          '<div><div class="line"><span>' + esc(APD.i18n.t('quota.weekly')) + '</span><b>' + (wPct != null ? wPct.toFixed(1) + '%' : '—') + '</b></div>' +
          '<div class="bar"><i style="width:' + (wPct != null ? wPct : 0) + '%"></i></div>' +
          '<small>' + (wReset ? APD.i18n.fmtShortDate(wReset) + (isEn ? ' reset' : ' 重置') : '—') + '</small></div>' +
          '<div><div class="line"><span>' + esc(APD.i18n.t('quota.session')) + '</span><b>' + (sPct != null ? sPct.toFixed(1) + '%' : '—') + '</b></div>' +
          '<div class="bar good"><i style="width:' + (sPct != null ? sPct : 0) + '%"></i></div>' +
          '<small>' + esc(forecastText) + '</small></div>' +
          '</section>';
      }
    }

    // 3 Airy KPI Cards
    html += '<section class="tiles">' +
      '<div class="sheet tile">' +
      '<div class="line"><span>' + esc(APD.i18n.t('overview.requests')) + '</span><i class="tile-icon">' + ico('requests', 16) + '</i></div>' +
      '<strong>' + reqCount.toLocaleString() + '</strong>' +
      '<div class="sub"><span class="good">' + reqCount + (isEn ? ' usage rows' : ' 条用量') + '</span>' +
      (integrity.requestErrors ? ' · <span class="bad">' + integrity.requestErrors + (isEn ? ' errors' : ' 次错误') + '</span>' : '') + '</div>' +
      sparkSvg(reqSeries) +
      '</div>' +

      '<div class="sheet tile">' +
      '<div class="line"><span>' + esc(APD.i18n.t('overview.totalTokens')) + '</span><i class="tile-icon">' + ico('tokens', 16) + '</i></div>' +
      '<strong>' + APD.i18n.fmtTokens(totalTok) + '</strong>' +
      '<div class="sub">' + APD.i18n.fmtTokens(inputTok) + (isEn ? ' in / ' : ' 输入 / ') + APD.i18n.fmtTokens(outputTok) + (isEn ? ' out' : ' 输出') +
      '<br>' + esc(APD.i18n.t('overview.cacheHitRate')) + ' <span class="good">' + APD.i18n.fmtPct(cacheHit) + '</span> · ' + APD.i18n.fmtTokens(cachedTok) + '</div>' +
      sparkSvg(tokSeries) +
      '</div>' +

      '<div class="sheet tile">' +
      '<div class="line"><span>' + esc(APD.i18n.t('overview.estimatedCost')) + '</span><i class="tile-icon">' + ico('cost', 16) + '</i></div>' +
      '<strong>' + (prefs.estimatedCost ? APD.i18n.fmtCost(estCost, prefs) : '—') + '</strong>' +
      '<div class="sub">' + (prefs.estimatedCost
        ? '<span class="saving">' + esc(APD.i18n.t('overview.cacheSaved')) + ' ' + APD.i18n.fmtCost(savedCost, prefs) + '</span><br>' +
          (isEn ? 'Pricing: ' + prefs.pricingBasis : '计价口径：' + (prefs.pricingBasis === 'official' ? '官方价' : '自定义优先'))
        : (isEn ? 'Cost display disabled in Settings' : '已在设置中隐藏费用估算')) + '</div>' +
      sparkSvg(costSeries) +
      '</div>' +
      '</section>';

    // Collapsible Integrity Card
    const reqRate = integrity.requestSuccessRate != null ? APD.i18n.fmtPct(integrity.requestSuccessRate, integrity.requestSuccessRate > 1) : '—';
    const turnRate = integrity.turnSuccessRate != null ? APD.i18n.fmtPct(integrity.turnSuccessRate, integrity.turnSuccessRate > 1) : '—';
    const toolRate = integrity.toolSuccessRate != null ? APD.i18n.fmtPct(integrity.toolSuccessRate, integrity.toolSuccessRate > 1) : '—';
    html += '<details class="sheet">' +
      '<summary>' +
      '<div><b>' + (isEn ? 'Data Integrity' : '统计完整性') + '</b><small style="display:block">' + (isEn ? 'Index & coverage' : '索引已更新 · 覆盖率检查') + '</small></div>' +
      '<div class="integrity-summary-metrics">' +
      '<div class="integrity-stat"><small>' + (isEn ? 'Request Success' : '请求成功率') + '</small><b>' + reqRate + '</b></div>' +
      '<div class="integrity-stat"><small>' + (isEn ? 'Turn Success' : '回合成功率') + '</small><b>' + turnRate + '</b></div>' +
      '<div class="integrity-stat"><small>' + (isEn ? 'Tool Success' : '工具成功率') + '</small><b>' + toolRate + '</b></div>' +
      '</div>' +
      ico('chevron', 16) +
      '</summary>' +
      '<div class="integrity-body">' +
      '<div class="kv-list">' +
      '<div class="kv-row"><span>' + (isEn ? 'Priced requests' : '已定价请求') + '</span><b>' + (integrity.pricedRequests != null ? integrity.pricedRequests : reqCount) + ' / ' + reqCount + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Cache read coverage' : '缓存读取记录') + '</span><b>' + (integrity.cacheCoverage != null ? integrity.cacheCoverage : reqCount) + ' / ' + reqCount + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Throughput timed' : '吞吐量计时') + '</span><b>' + (integrity.timedRequests != null ? integrity.timedRequests : reqCount) + ' / ' + reqCount + '</b></div>' +
      '</div>' +
      '<div class="kv-list">' +
      '<div class="kv-row"><span>' + (isEn ? 'Indexed log files' : '日志文件数') + '</span><b>' + (integrity.logFiles != null ? integrity.logFiles : (integrity.filesRead != null ? integrity.filesRead : 0)) + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Skipped records' : '跳过记录') + '</span><b>' + (integrity.skippedRecords != null ? integrity.skippedRecords : (integrity.filesSkipped != null ? integrity.filesSkipped : 0)) + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Deduplicated' : '已去重') + '</span><b>' + (integrity.deduplicated != null ? integrity.deduplicated : 0) + '</b></div>' +
      '</div>' +
      '</div></details>';

    // 7x48 Heatmap
    html += renderHeatmap(st, ov, isEn);

    // Token & Cost Donuts
    const tokSlices = byModel.slice(0, 6).map(function (m, i) {
      return {
        name: m.model || 'unknown',
        value: (m.inputTokens || 0) + (m.outputTokens || 0),
        color: DONUT_COLORS[i % DONUT_COLORS.length],
      };
    });
    const costSlices = byModel.slice(0, 6).map(function (m, i) {
      return {
        name: m.model || 'unknown',
        value: m.estimatedCostUsd || m.costUsd || 0,
        color: DONUT_COLORS[i % DONUT_COLORS.length],
      };
    });
    const renderParts = function (slices, fmtFn) {
      if (!slices.length) return '<small>' + esc(APD.i18n.t('common.empty')) + '</small>';
      return slices.map(function (s) {
        return '<div><i style="background:' + s.color + '"></i><span>' + esc(s.name) + '</span><b>' + fmtFn(s.value) + '</b></div>';
      }).join('');
    };

    html += '<section class="pair">' +
      '<div class="sheet box"><div class="line"><b>' + (isEn ? 'Token Distribution' : 'Token 分布') + '</b><small>' + esc(APD.i18n.t('overview.modelBreakdown')) + '</small></div>' +
      '<div class="distribution">' + donutSvg(tokSlices, APD.i18n.fmtTokens(totalTok), 'Tokens') +
      '<div class="parts">' + renderParts(tokSlices, function (v) { return APD.i18n.fmtTokens(v); }) + '</div></div></div>' +
      '<div class="sheet box"><div class="line"><b>' + (isEn ? 'Cost Distribution' : '费用分布') + '</b><small>' + esc(prefs.currency) + '</small></div>' +
      '<div class="distribution">' + donutSvg(costSlices, APD.i18n.fmtCost(estCost, prefs), prefs.currency) +
      '<div class="parts">' + renderParts(costSlices, function (v) { return APD.i18n.fmtCost(v, prefs); }) + '</div></div></div>' +
      '</section>';

    // Session Usage Strips (shows real session title; hover reveals exact ID)
    const maxProjTok = Math.max.apply(null, byProject.map(function (p) { return (p.inputTokens || 0) + (p.outputTokens || 0) + (p.tokens || 0); }).concat([1]));
    html += '<section class="sheet box"><div class="line"><b>' + (isEn ? 'Session Usage' : '会话用量') + '</b><small>' + byProject.length + (isEn ? ' sessions' : ' 个会话') + '</small></div>';
    if (!byProject.length) {
      html += '<div class="blank"><small>' + esc(APD.i18n.t('common.empty')) + '</small></div>';
    } else {
      html += '<div class="tracks">' + byProject.slice(0, 8).map(function (p, idx) {
        const tok = p.tokens != null ? p.tokens : (p.inputTokens || 0) + (p.outputTokens || 0);
        const w = Math.max(3, Math.round((tok / maxProjTok) * 100));
        const displayName = maskName(p.title || p.project || p.name, prefs.maskProjectNames, idx);
        const idText = p.conversationId || p.conversationHash || p.project || '';
        const hoverTip = idText ? displayName + '\nID: ' + idText : displayName;
        return '<div class="track" title="' + esc(hoverTip) + '"><span>' + esc(displayName) + '</span>' +
          '<div class="track-bar"><i style="width:' + w + '%"></i></div>' +
          '<b>' + APD.i18n.fmtTokens(tok) + '</b></div>';
      }).join('') + '</div>';
    }
    html += '</section>';

    // Model Breakdown Table
    html += '<section class="sheet box"><div class="line"><b>' + esc(APD.i18n.t('overview.modelBreakdown')) + '</b><small>' + byModel.length + (isEn ? ' models' : ' 个模型') + '</small></div>';
    if (!byModel.length) {
      html += '<div class="blank"><small>' + esc(APD.i18n.t('common.empty')) + '</small></div>';
    } else {
      html += '<div class="scroll-x"><table><thead><tr>' +
        '<th>' + esc(APD.i18n.t('requests.model')) + '</th>' +
        '<th>' + esc(APD.i18n.t('overview.requests')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.input')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.cached')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.output')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.cost')) + '</th>' +
        '</tr></thead><tbody>' +
        byModel.map(function (m) {
          return '<tr><td><b>' + esc(m.model || 'unknown') + '</b></td>' +
            '<td>' + Number(m.requests || 0).toLocaleString() + '</td>' +
            '<td>' + APD.i18n.fmtTokens(m.inputTokens || 0) + '</td>' +
            '<td>' + APD.i18n.fmtTokens(m.cachedTokens || 0) + '</td>' +
            '<td>' + APD.i18n.fmtTokens(m.outputTokens || 0) + '</td>' +
            '<td>' + APD.i18n.fmtCost(m.estimatedCostUsd || m.costUsd || 0, prefs) + '</td></tr>';
        }).join('') +
        '</tbody></table></div>';
    }
    html += '</section>';

    // Collapsible Top Activity (Skills / Tools / Commands)
    const renderTopList = function (title, items) {
      return '<div><small style="display:block;margin-bottom:8px;font-weight:600">' + esc(title) + '</small>' +
        (items.length
          ? '<div class="kv-list">' + items.slice(0, 6).map(function (x) {
              return '<div class="kv-row"><span>' + esc(x.name || x.id) + '</span><b>' + Number(x.count || 0) + '</b></div>';
            }).join('') + '</div>'
          : '<small>' + esc(APD.i18n.t('common.empty')) + '</small>') +
        '</div>';
    };
    html += '<details class="sheet">' +
      '<summary><div><b>' + (isEn ? 'Top Activity (Skills / Tools / Commands)' : '高频活动（Skills / 工具 / 命令）') + '</b>' +
      '<small style="display:block">' + (topAct.skills.length + topAct.tools.length + topAct.commands.length) + (isEn ? ' tracked items' : ' 项记录') + '</small></div>' +
      ico('chevron', 16) + '</summary>' +
      '<div class="detail-drawer"><div class="detail-grid">' +
      renderTopList('Skills', topAct.skills) +
      renderTopList(isEn ? 'Tools' : '工具调用', topAct.tools) +
      renderTopList(isEn ? 'Commands' : '终端命令', topAct.commands) +
      '</div></div></details>';

    return html;
  }

  APD.views.overview = { render: render };
})();
