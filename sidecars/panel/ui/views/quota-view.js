// Quota tab view: multi-group Antigravity quotas (Gemini, Argon, Claude 3p),
// 5h & Weekly tracks with pace reference vertical marker, Credits badge,
// remaining/used & countdown/exact toggles, period local usage & full-quota projection.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});
  APD.views = APD.views || {};

  function computePacePct(resetAt, windowHours) {
    if (!resetAt) return null;
    const endMs = new Date(resetAt).getTime();
    if (!Number.isFinite(endMs)) return null;
    const totalMs = windowHours * 3600 * 1000;
    const remainMs = Math.max(0, Math.min(totalMs, endMs - Date.now()));
    const elapsedPct = ((totalMs - remainMs) / totalMs) * 100;
    return Math.max(2, Math.min(98, elapsedPct));
  }

  function toPercent(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
    const n = Number(v);
    return Math.max(0, Math.min(100, n <= 1 && n >= 0 ? n * 100 : n));
  }

  function formatCredits(c) {
    if (c === null || c === undefined) return null;
    if (typeof c === 'number' || typeof c === 'string') return String(c);
    if (typeof c === 'object') {
      if (c.available != null) return String(c.available) + (c.total != null ? ' / ' + c.total : '');
      if (c.remaining != null) return String(c.remaining);
      if (c.balance != null) return String(c.balance);
    }
    return null;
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
    if (!f) return '—';
    if (typeof f === 'string') return localizePace(f, isEn);
    if (typeof f === 'object') {
      if (f.label || f.summary || f.text) return localizePace(f.label || f.summary || f.text, isEn);
      if (f.depleteAt || f.eta) return APD.i18n.fmtShortDate(f.depleteAt || f.eta);
      if (Number.isFinite(Number(f.hoursLeft))) return Number(f.hoursLeft).toFixed(1) + (isEn ? 'h left' : ' 小时');
      if (f.status) return localizePace(f.status, isEn);
    }
    return '—';
  }

  function normalizeGroups(metrics) {
    const q = (metrics && metrics.quota) || {};
    if (Array.isArray(q.groups) && q.groups.length) {
      return q.groups.map(function (g) {
        const win = g.windows || {};
        const wk = win.weekly || g.weekly || {};
        const s5 = win['5h'] || g.session5h || {};
        const wRaw = g.weeklyRemaining != null ? g.weeklyRemaining : wk.remaining;
        const sRaw = g.sessionRemaining != null ? g.sessionRemaining : s5.remaining;
        return {
          id: g.id || g.key || g.name || 'group',
          name: g.name || g.label || g.id || 'Group',
          weeklyRemaining: toPercent(wRaw),
          sessionRemaining: toPercent(sRaw),
          resetAt: g.resetAt || wk.resetAt || q.resetAt || null,
          sessionResetAt: g.sessionResetAt || s5.resetAt || null,
          credits: formatCredits(g.credits),
        };
      });
    }
    const w = toPercent(q.weeklyPercent);
    const s = toPercent(q.sessionPercent);
    return [
      { id: 'gemini', name: 'Gemini', weeklyRemaining: w, sessionRemaining: s, resetAt: q.resetAt, sessionResetAt: q.sessionResetAt, credits: formatCredits(q.credits) },
      { id: 'argon', name: 'Argon', weeklyRemaining: toPercent(q.argonWeeklyPercent), sessionRemaining: toPercent(q.argonSessionPercent), resetAt: q.resetAt },
      { id: 'claude-3p', name: 'Claude 3p', weeklyRemaining: toPercent(q.claudeWeeklyPercent), sessionRemaining: toPercent(q.claudeSessionPercent), resetAt: q.resetAt },
    ];
  }

  function renderTrack(label, remainingPct, resetAt, windowHours, st, isEn) {
    const esc = APD.icons.esc;
    const hasVal = remainingPct != null && Number.isFinite(Number(remainingPct));
    const rem = hasVal ? Math.max(0, Math.min(100, Number(remainingPct))) : null;
    const used = hasVal ? Math.max(0, Math.min(100, 100 - rem)) : null;
    const showUsed = st.quotaDisplayAs === 'used';
    const val = showUsed ? used : rem;
    const paceElapsed = computePacePct(resetAt, windowHours);
    const paceMarker = paceElapsed != null ? (showUsed ? paceElapsed : 100 - paceElapsed) : null;
    const barTone = rem != null ? (rem < 15 ? 'bad' : rem < 35 ? 'warn' : '') : '';
    const resetLabel = resetAt
      ? (st.quotaTimeMode === 'exact' ? APD.i18n.fmtShortDate(resetAt) : APD.i18n.fmtCountdown(resetAt))
      : '—';

    return '<div class="budget">' +
      '<div class="line"><span>' + esc(label) + '</span><b>' + (val != null ? val.toFixed(1) + '%' : '—') + '</b></div>' +
      '<div class="bar ' + barTone + '">' +
      '<i style="width:' + (val != null ? val.toFixed(1) : 0) + '%"></i>' +
      (paceMarker != null ? '<span class="pace-marker" style="left:' + paceMarker.toFixed(1) + '%" title="' + (isEn ? 'Pace reference' : '时间进度参考线') + '"></span>' : '') +
      '</div>' +
      '<div class="line"><small>' + (showUsed ? (isEn ? 'Used' : '已用比例') : (isEn ? 'Remaining' : '剩余比例')) + '</small>' +
      '<small>' + esc(APD.i18n.t('quota.resetAt')) + ': ' + esc(resetLabel) + '</small></div>' +
      '</div>';
  }

  function render() {
    const st = APD.state.get();
    const prefs = st.preferences;
    const isEn = APD.i18n.getLang() === 'en';
    const esc = APD.icons.esc;
    const metrics = st.metrics || {};
    const q = metrics.quota || {};
    const ov = st.overview || {};
    const totals = ov.totals || {};
    const groups = normalizeGroups(metrics);

    let html = '<div class="line filters">' +
      '<div><b style="font-size:17px">' + esc(APD.i18n.t('quota.title')) + '</b>' +
      '<small style="display:block">' + (isEn ? 'Pace marker indicates elapsed cycle progress' : '进度条竖线表示当前周期时间参考进度') + '</small></div>' +
      '<div class="actions">' +
      (formatCredits(q.credits) ? '<span class="tag">' + (isEn ? 'Credits: ' : '可用点数：') + esc(formatCredits(q.credits)) + '</span>' : '') +
      '<div class="segments" role="group">' +
      '<button type="button" data-quota-as="remaining" aria-pressed="' + (st.quotaDisplayAs === 'remaining') + '">' + (isEn ? 'Remaining' : '剩余') + '</button>' +
      '<button type="button" data-quota-as="used" aria-pressed="' + (st.quotaDisplayAs === 'used') + '">' + (isEn ? 'Used' : '已用') + '</button>' +
      '</div>' +
      '<div class="segments" role="group">' +
      '<button type="button" data-quota-time="countdown" aria-pressed="' + (st.quotaTimeMode === 'countdown') + '">' + (isEn ? 'Countdown' : '倒计时') + '</button>' +
      '<button type="button" data-quota-time="exact" aria-pressed="' + (st.quotaTimeMode === 'exact') + '">' + (isEn ? 'Exact' : '精确时间') + '</button>' +
      '</div>' +
      '<button type="button" class="pill" data-quota-refresh>' + esc(APD.i18n.t('quota.refreshNow')) + '</button>' +
      '</div></div>';

    // Multi-group cards
    html += '<section class="tiles">';
    groups.forEach(function (g) {
      html += '<div class="sheet box" style="display:grid;gap:14px">' +
        '<div class="line"><b>' + esc(g.name || g.id) + '</b>' +
        (g.credits != null ? '<span class="tag neutral">' + esc(String(g.credits)) + ' cr</span>' : '<span class="tag neutral">' + esc(g.id || '') + '</span>') +
        '</div>' +
        renderTrack(APD.i18n.t('quota.weekly'), g.weeklyRemaining, g.resetAt, 168, st, isEn) +
        renderTrack(APD.i18n.t('quota.session'), g.sessionRemaining, g.sessionResetAt || g.resetAt, 5, st, isEn) +
        '</div>';
    });
    html += '</section>';

    // Period local usage + Full-quota projection
    const usedTokens = Number(totals.inputTokens || 0) + Number(totals.outputTokens || 0);
    const cachedTok = Number(totals.cachedTokens || 0);
    const hitRate = totals.cacheHitRate != null
      ? Number(totals.cacheHitRate)
      : (Number(totals.inputTokens || 0) > 0 ? cachedTok / Number(totals.inputTokens) : null);
    const reqCount = Number(totals.requests || 0);
    const wRem = q.weeklyPercent != null ? Number(q.weeklyPercent) : null;
    const wUsed = wRem != null ? Math.max(0, 100 - wRem) : null;
    const projectedTokens = wUsed && wUsed > 1 && usedTokens > 0 ? (usedTokens / (wUsed / 100)) : null;
    const projectedReqs = wUsed && wUsed > 1 && reqCount > 0 ? Math.round(reqCount / (wUsed / 100)) : null;

    html += '<section class="pair">' +
      '<div class="sheet box">' +
      '<div class="line"><b>' + (isEn ? 'Current Cycle Local Usage' : '本周期本机累计用量') + '</b><small>' + esc(st.range) + '</small></div>' +
      '<div class="kv-list">' +
      '<div class="kv-row"><span>' + esc(APD.i18n.t('overview.requests')) + '</span><b>' + reqCount.toLocaleString() + '</b></div>' +
      '<div class="kv-row"><span>' + esc(APD.i18n.t('overview.totalTokens')) + '</span><b>' + APD.i18n.fmtTokens(usedTokens) + '</b></div>' +
      '<div class="kv-row"><span>' + esc(APD.i18n.t('overview.cacheHitRate')) + '</span><b>' + APD.i18n.fmtPct(hitRate) + ' · ' + APD.i18n.fmtTokens(cachedTok) + '</b></div>' +
      '</div></div>' +

      '<div class="sheet box">' +
      '<div class="line"><b>' + (isEn ? 'Full-Quota Projection' : '满额等效推算') + '</b><small>' + (prefs.quotaForecast ? (isEn ? 'Enabled' : '预测已开启') : (isEn ? 'Disabled' : '已关闭')) + '</small></div>' +
      '<div class="kv-list">' +
      '<div class="kv-row"><span>' + (isEn ? 'Projected 100% Tokens' : '100% 额度等效 Token') + '</span><b>' + (projectedTokens ? APD.i18n.fmtTokens(projectedTokens) : '—') + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Projected 100% Requests' : '100% 额度等效请求') + '</span><b>' + (projectedReqs ? projectedReqs.toLocaleString() : '—') + '</b></div>' +
      '<div class="kv-row"><span>' + esc(APD.i18n.t('quota.forecast')) + '</span><b>' + esc(formatForecast(q.forecast, isEn)) + '</b></div>' +
      '</div></div></section>';

    return html;
  }

  APD.views.quota = { render: render };
})();
