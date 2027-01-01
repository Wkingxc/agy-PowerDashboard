// Overview tab view: range selector (24h/7d/1m/all), quota strip, 3 KPI sparkline cards,
// collapsible integrity card, cohesive 4-range activity heatmap, token donuts,
// session usage strips (titles + hover IDs), model breakdown table & top activity.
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
    const arcs = items.map(function (item) {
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
    return 'Session #' + (idx + 1);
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
    steady: '适中',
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
    return s.replace(/\b(relaxed|comfortable|moderate|normal|steady|fast|high|critical|exhausted|idle)\b/gi, function (m) {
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
    const metric = st.heatmapMetric === 'requests' ? 'requests' : 'tokens';
    const esc = APD.icons.esc;
    const raw = Array.isArray(ov.heatmap) && ov.heatmap.length ? ov.heatmap : [];

    const valOf = function (entry) {
      if (!entry || typeof entry !== 'object') return Number(entry || 0);
      return metric === 'requests' ? Number(entry.requests || 0) : Number(entry.tokens || entry.value || 0);
    };
    const fmtVal = function (v) {
      if (metric === 'requests') return Number(v || 0).toLocaleString() + (isEn ? ' reqs' : ' 次请求');
      return APD.i18n.fmtTokens(v);
    };
    const fmtShortVal = function (v) {
      if (!(v > 0)) return '—';
      if (metric === 'requests') return Number(v).toLocaleString();
      return APD.i18n.fmtTokens(v);
    };
    const lvlOf = function (v, maxVal) {
      if (!(v > 0)) return 0;
      const ratio = v / Math.max(1e-9, maxVal);
      return ratio > 0.72 ? 4 : ratio > 0.42 ? 3 : ratio > 0.16 ? 2 : 1;
    };

    const kind = raw[0] && typeof raw[0] === 'object' ? raw[0].kind : '';
    const maxVal = Math.max.apply(null, raw.map(valOf).concat([0]));
    const activeCount = raw.filter(function (x) { return valOf(x) > 0; }).length;
    const peakText = maxVal > 0 ? (isEn ? 'Peak ' : '峰值 ') + fmtVal(maxVal) : (isEn ? 'No activity' : '暂无活跃');
    const tipSubOf = function (c) {
      const tok = Number(c && c.tokens || 0);
      const req = Number(c && c.requests || 0);
      if (tok <= 0 && req <= 0) return isEn ? 'No activity' : '暂无用量';
      return APD.i18n.fmtTokens(tok) + ' tok · ' + req.toLocaleString() + (isEn ? ' reqs' : ' 次请求');
    };

    let subtitle = '';
    let bodyHtml = '';
    let leftAxis = '';
    let rightAxis = '';

    if (kind === 'hour') {
      subtitle = isEn
        ? 'Past 24h · 1 tile = 1 hour · ' + activeCount + '/24 active · ' + peakText
        : '近 24 小时 · 每格 1 小时 · 活跃 ' + activeCount + '/24 小时 · ' + peakText;
      const cellsHtml = raw.map(function (c, idx) {
        const v = valOf(c);
        const lvl = lvlOf(v, maxVal);
        const showTick = idx === 0 || idx === raw.length - 1 || (c.label && c.label.endsWith('00') && Number(c.label.slice(0, 2)) % 4 === 0);
        const tickLbl = idx === raw.length - 1 ? (isEn ? 'Now' : '现在') : (showTick ? c.label.slice(0, 2) : '');
        return '<div class="heat-strip-cell" data-heat-tip="' + esc(c.date || c.label || '') + '" data-heat-sub="' + esc(tipSubOf(c)) + '">' +
          '<i data-lvl="' + lvl + '"></i>' +
          '<span>' + esc(tickLbl) + '</span>' +
          '</div>';
      }).join('');
      bodyHtml = '<div class="heat-strip heat-strip-24">' + cellsHtml + '</div>';
      leftAxis = (raw[0] && raw[0].label) || '24h ago';
      rightAxis = isEn ? 'Now' : '现在';
    } else if (kind === 'day-tile' || kind === 'day-bar') {
      const wdNames = isEn ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      subtitle = isEn
        ? 'Past 7 days · 1 tile = 1 day · ' + activeCount + '/7 active · ' + peakText
        : '近 7 天 · 每日活跃卡片 · 活跃 ' + activeCount + '/7 天 · ' + peakText;
      const tilesHtml = raw.map(function (c, idx) {
        const v = valOf(c);
        const lvl = lvlOf(v, maxVal);
        const pct = maxVal > 0 && v > 0 ? Math.max(8, Math.round((v / maxVal) * 100)) : 0;
        const wdFull = wdNames[Number(c.dow) || 0] || '';
        const wd = idx === raw.length - 1 ? (isEn ? 'Today' : '今天') : wdFull;
        return '<div class="heat-day-tile" data-lvl="' + lvl + '" data-heat-tip="' + esc((c.date || '') + ' · ' + wdFull) + '" data-heat-sub="' + esc(tipSubOf(c)) + '">' +
          '<div class="heat-day-top"><span>' + esc(wd) + '</span><small>' + esc(c.label || '') + '</small></div>' +
          '<strong class="heat-day-num">' + esc(fmtShortVal(v)) + '</strong>' +
          '<div class="heat-day-meter"><i style="width:' + pct + '%"></i></div>' +
          '</div>';
      }).join('');
      bodyHtml = '<div class="heat-day-tiles">' + tilesHtml + '</div>';
      leftAxis = (raw[0] && raw[0].date) || '';
      rightAxis = (raw.length && raw[raw.length - 1].date) || (isEn ? 'Today' : '今天');
    } else if (kind === 'day-strip') {
      subtitle = isEn
        ? 'Past 30 days · 1 tile = 1 day · ' + activeCount + '/30 active · ' + peakText
        : '近 1 个月 · 每格 1 天 · 活跃 ' + activeCount + '/30 天 · ' + peakText;
      const cellsHtml = raw.map(function (c, idx) {
        const v = valOf(c);
        const lvl = lvlOf(v, maxVal);
        const showTick = idx === 0 || idx === raw.length - 1 || idx % 5 === 0;
        const tickLbl = idx === raw.length - 1 ? (isEn ? 'Today' : '今天') : (showTick ? (c.label || '').replace('-', '/') : '');
        return '<div class="heat-strip-cell" data-heat-tip="' + esc(c.date || c.label || '') + '" data-heat-sub="' + esc(tipSubOf(c)) + '">' +
          '<i data-lvl="' + lvl + '"></i>' +
          '<span>' + esc(tickLbl) + '</span>' +
          '</div>';
      }).join('');
      bodyHtml = '<div class="heat-strip heat-strip-30">' + cellsHtml + '</div>';
      leftAxis = (raw[0] && raw[0].date) || '';
      rightAxis = (raw.length && raw[raw.length - 1].date) || (isEn ? 'Today' : '今天');
    } else {
      // Compact fixed-square GitHub-style calendar heatmap (never stretched!) with month header
      const weeks = Math.max(1, Math.ceil(raw.length / 7));
      subtitle = isEn
        ? 'All history · 1 square = 1 day · ' + weeks + ' weeks · ' + activeCount + ' active days · ' + peakText
        : '全部历史 · 每格 1 天 · 近 ' + weeks + ' 周 · 活跃 ' + activeCount + ' 天 · ' + peakText;
      const monthNamesEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthCols = [];
      let prevMonth = -1;
      for (let w = 0; w < weeks; w++) {
        const firstInWeek = raw[w * 7];
        const m = firstInWeek && firstInWeek.month ? Number(firstInWeek.month) : 0;
        if (m && m !== prevMonth) {
          prevMonth = m;
          monthCols.push(isEn ? (monthNamesEn[m - 1] || '') : (m + '月'));
        } else {
          monthCols.push('');
        }
      }
      const monthsHtml = '<div class="heat-cal-months" style="--weeks:' + weeks + '">' +
        monthCols.map(function (ml) { return '<span>' + esc(ml) + '</span>'; }).join('') +
        '</div>';
      const cellsHtml = raw.map(function (c) {
        const v = valOf(c);
        const lvl = lvlOf(v, maxVal);
        return '<i data-lvl="' + lvl + '" data-heat-tip="' + esc(c.date || c.label || '') + '" data-heat-sub="' + esc(tipSubOf(c)) + '"></i>';
      }).join('');
      const wdCol = isEn
        ? '<span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span>Sun</span>'
        : '<span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span>';
      bodyHtml = '<div class="heat-cal-tray">' +
        '<div class="heat-cal-inner">' +
        '<div class="heat-cal-top-row"><span class="heat-wd-spacer"></span>' + monthsHtml + '</div>' +
        '<div class="heat-cal-wrap">' +
        '<div class="heat-weekdays">' + wdCol + '</div>' +
        '<div class="heat-cal" style="--weeks:' + weeks + '">' + cellsHtml + '</div>' +
        '</div></div></div>';
      leftAxis = (raw[0] && raw[0].date) || (isEn ? 'Earlier' : '较早');
      rightAxis = (raw.length && raw[raw.length - 1].date) || (isEn ? 'Today' : '今天');
    }

    return '<section class="sheet box">' +
      '<div class="line">' +
      '<div><b>' + esc(APD.i18n.t('overview.dailyHeatmap')) + '</b><small style="display:block">' + esc(subtitle) + '</small></div>' +
      '<div class="segments" role="group">' +
      '<button type="button" data-ov-heat="tokens" aria-pressed="' + (metric === 'tokens') + '">Token</button>' +
      '<button type="button" data-ov-heat="requests" aria-pressed="' + (metric === 'requests') + '">' + (isEn ? 'Requests' : '请求') + '</button>' +
      '</div></div>' +
      bodyHtml +
      '<div class="axis">' +
      '<span>' + esc(leftAxis) + '</span>' +
      '<span>' + esc(rightAxis) + '</span>' +
      '</div>' +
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
    const uncachedTok = totals.uncachedTokens != null
      ? Number(totals.uncachedTokens)
      : Math.max(0, inputTok - cachedTok);
    const totalTok = inputTok + outputTok;
    const cacheHit = totals.cacheHitRate != null
      ? Number(totals.cacheHitRate)
      : (inputTok > 0 ? cachedTok / inputTok : null);

    const reqSeries = daily.map(function (d) { return d.requests || 0; });
    const tokSeries = daily.map(function (d) { return (d.inputTokens || 0) + (d.outputTokens || 0); });
    const hitSeries = daily.map(function (d) {
      const inp = Number(d.inputTokens || 0);
      return inp > 0 ? Math.round((Number(d.cachedTokens || 0) / inp) * 1000) / 10 : 0;
    });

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

    // 3 Airy KPI Cards (Requests / Total Tokens / Cache Hit Rate)
    html += '<section class="tiles">' +
      '<div class="sheet tile">' +
      '<div class="line"><span>' + esc(APD.i18n.t('overview.requests')) + '</span><i class="tile-icon">' + ico('requests', 16) + '</i></div>' +
      '<strong>' + reqCount.toLocaleString() + '</strong>' +
      '<div class="sub"><span class="good">' + reqCount.toLocaleString() + (isEn ? ' usage rows' : ' 条用量记录') + '</span>' +
      '<br>' + byModel.length + (isEn ? ' models · ' : ' 个模型 · ') + byProject.length + (isEn ? ' sessions' : ' 个会话') + '</div>' +
      sparkSvg(reqSeries) +
      '</div>' +

      '<div class="sheet tile">' +
      '<div class="line"><span>' + esc(APD.i18n.t('overview.totalTokens')) + '</span><i class="tile-icon">' + ico('tokens', 16) + '</i></div>' +
      '<strong>' + APD.i18n.fmtTokens(totalTok) + '</strong>' +
      '<div class="sub">' + APD.i18n.fmtTokens(inputTok) + (isEn ? ' in / ' : ' 输入 / ') + APD.i18n.fmtTokens(outputTok) + (isEn ? ' out' : ' 输出') +
      '<br>' + (isEn ? 'Uncached ' : '新增输入 ') + APD.i18n.fmtTokens(uncachedTok) + '</div>' +
      sparkSvg(tokSeries) +
      '</div>' +

      '<div class="sheet tile">' +
      '<div class="line"><span>' + esc(APD.i18n.t('overview.cacheHitRate')) + '</span><i class="tile-icon">' + ico('pulse', 16) + '</i></div>' +
      '<strong>' + APD.i18n.fmtPct(cacheHit) + '</strong>' +
      '<div class="sub"><span class="good">' + (isEn ? 'Cached ' : '缓存命中 ') + APD.i18n.fmtTokens(cachedTok) + '</span>' +
      '<br>' + (isEn ? 'Uncached ' : '未命中 ') + APD.i18n.fmtTokens(uncachedTok) + '</div>' +
      sparkSvg(hitSeries) +
      '</div>' +
      '</section>';

    // Collapsible Integrity Card
    const coveragePct = integrity.coverage != null ? APD.i18n.fmtPct(integrity.coverage) : '—';
    html += '<details class="sheet">' +
      '<summary>' +
      '<div><b>' + (isEn ? 'Data Integrity' : '统计完整性') + '</b><small style="display:block">' + (isEn ? 'Index & coverage' : '索引已更新 · 覆盖率检查') + '</small></div>' +
      '<div class="integrity-summary-metrics">' +
      '<div class="integrity-stat"><small>' + (isEn ? 'Timestamp Coverage' : '时间覆盖率') + '</small><b>' + coveragePct + '</b></div>' +
      '<div class="integrity-stat"><small>' + (isEn ? 'Indexed Files' : '日志文件数') + '</small><b>' + (integrity.filesRead != null ? integrity.filesRead : 0) + '</b></div>' +
      '<div class="integrity-stat"><small>' + (isEn ? 'Active Models' : '活跃模型数') + '</small><b>' + byModel.length + '</b></div>' +
      '</div>' +
      ico('chevron', 16) +
      '</summary>' +
      '<div class="integrity-body">' +
      '<div class="kv-list">' +
      '<div class="kv-row"><span>' + (isEn ? 'Total indexed records' : '总索引记录数') + '</span><b>' + Number(integrity.totalRecords || reqCount).toLocaleString() + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Filtered in range' : '当前范围记录') + '</span><b>' + reqCount.toLocaleString() + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Account buckets' : '账号数据桶') + '</span><b>' + (integrity.buckets != null ? integrity.buckets : 0) + '</b></div>' +
      '</div>' +
      '<div class="kv-list">' +
      '<div class="kv-row"><span>' + (isEn ? 'Indexed log files' : '日志文件数') + '</span><b>' + (integrity.filesRead != null ? integrity.filesRead : 0) + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Skipped files' : '跳过文件') + '</span><b>' + (integrity.filesSkipped != null ? integrity.filesSkipped : 0) + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Active days in range' : '范围内活跃天数') + '</span><b>' + daily.length + '</b></div>' +
      '</div>' +
      '</div></details>';

    // Cohesive 4-Range Activity Heatmap
    html += renderHeatmap(st, ov, isEn);

    // Model Token Distribution & Token Composition Donuts
    const tokSlices = byModel.slice(0, 6).map(function (m, i) {
      return {
        name: m.model || 'unknown',
        value: (m.inputTokens || 0) + (m.outputTokens || 0),
        color: DONUT_COLORS[i % DONUT_COLORS.length],
      };
    });
    const compSlices = [
      { name: isEn ? 'Cache Read' : '缓存命中', value: cachedTok, color: 'var(--pt-green)' },
      { name: isEn ? 'Uncached Input' : '新增输入', value: uncachedTok, color: 'var(--pt-accent)' },
      { name: isEn ? 'Output' : '模型输出', value: outputTok, color: 'var(--pt-warn)' },
    ].filter(function (s) { return s.value > 0; });

    const renderParts = function (slices, totalForPct) {
      if (!slices.length) return '<small>' + esc(APD.i18n.t('common.empty')) + '</small>';
      return slices.map(function (s) {
        const pctStr = totalForPct > 0 ? ' · ' + ((s.value / totalForPct) * 100).toFixed(1) + '%' : '';
        return '<div><i style="background:' + s.color + '"></i><span>' + esc(s.name) + '</span><b>' + APD.i18n.fmtTokens(s.value) + '<small>' + pctStr + '</small></b></div>';
      }).join('');
    };

    html += '<section class="pair">' +
      '<div class="sheet box"><div class="line"><b>' + (isEn ? 'Token Distribution by Model' : '模型 Token 分布') + '</b><small>' + byModel.length + (isEn ? ' models' : ' 个模型') + '</small></div>' +
      '<div class="distribution">' + donutSvg(tokSlices, APD.i18n.fmtTokens(totalTok), 'Tokens') +
      '<div class="parts">' + renderParts(tokSlices, totalTok) + '</div></div></div>' +
      '<div class="sheet box"><div class="line"><b>' + (isEn ? 'Token Composition' : 'Token 构成分布') + '</b><small>' + (isEn ? 'Cache vs Input vs Output' : '缓存 / 输入 / 输出') + '</small></div>' +
      '<div class="distribution">' + donutSvg(compSlices, APD.i18n.fmtPct(cacheHit), isEn ? 'Cache Hit' : '缓存命中') +
      '<div class="parts">' + renderParts(compSlices, totalTok) + '</div></div></div>' +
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

    // Model Breakdown Table (no cost column — shows Hit % instead)
    html += '<section class="sheet box"><div class="line"><b>' + esc(APD.i18n.t('overview.modelBreakdown')) + '</b><small>' + byModel.length + (isEn ? ' models' : ' 个模型') + '</small></div>';
    if (!byModel.length) {
      html += '<div class="blank"><small>' + esc(APD.i18n.t('common.empty')) + '</small></div>';
    } else {
      html += '<div class="scroll-x"><table><thead><tr>' +
        '<th>' + esc(APD.i18n.t('requests.model')) + '</th>' +
        '<th>' + esc(APD.i18n.t('overview.requests')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.input')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.cached')) + '</th>' +
        '<th>' + (isEn ? 'Hit %' : '命中率') + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.output')) + '</th>' +
        '</tr></thead><tbody>' +
        byModel.map(function (m) {
          const hit = m.cacheHitRate != null ? m.cacheHitRate : (Number(m.inputTokens) > 0 ? Number(m.cachedTokens || 0) / Number(m.inputTokens) : null);
          return '<tr><td><b>' + esc(m.model || 'unknown') + '</b></td>' +
            '<td>' + Number(m.requests || 0).toLocaleString() + '</td>' +
            '<td>' + APD.i18n.fmtTokens(m.inputTokens || 0) + '</td>' +
            '<td>' + APD.i18n.fmtTokens(m.cachedTokens || 0) + '</td>' +
            '<td><span class="good">' + APD.i18n.fmtPct(hit) + '</span></td>' +
            '<td>' + APD.i18n.fmtTokens(m.outputTokens || 0) + '</td></tr>';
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
