// Requests tab view: range + search + model/session/role/result filters,
// paginated table with cache-drop anomaly highlight, and detail drawer.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});
  APD.views = APD.views || {};

  function render() {
    const st = APD.state.get();
    const prefs = st.preferences;
    const isEn = APD.i18n.getLang() === 'en';
    const esc = APD.icons.esc;
    const ico = APD.icons.icon;
    const f = st.requestFilters;
    const data = st.requestLogs || { page: 1, pageSize: 25, total: 0, rows: [] };
    const rows = Array.isArray(data.rows) ? data.rows : [];
    const total = Number(data.total || rows.length);
    const page = Number(data.page || f.page || 1);
    const pageSize = Number(data.pageSize || f.pageSize || 25);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    const models = Array.from(new Set(rows.map(function (r) { return r.model; }).filter(Boolean)));
    const sessions = Array.from(new Set(rows.map(function (r) { return r.sessionId || r.session; }).filter(Boolean)));

    let html = '<div class="line filters">' +
      '<label class="find">' + ico('search', 15) +
      '<input type="search" data-req-q value="' + esc(f.q) + '" placeholder="' + esc(APD.i18n.t('requests.searchPlaceholder')) + '">' +
      '</label>' +
      '<div class="actions">' +
      '<select data-req-filter="model" aria-label="Model">' +
      '<option value="">' + (isEn ? 'All Models' : '全部模型') + '</option>' +
      models.map(function (m) {
        return '<option value="' + esc(m) + '"' + (f.model === m ? ' selected' : '') + '>' + esc(m) + '</option>';
      }).join('') +
      '</select>' +
      '<select data-req-filter="session" aria-label="Session">' +
      '<option value="">' + (isEn ? 'All Sessions' : '全部会话') + '</option>' +
      sessions.map(function (s) {
        return '<option value="' + esc(s) + '"' + (f.session === s ? ' selected' : '') + '>' + esc(s) + '</option>';
      }).join('') +
      '</select>' +
      '<select data-req-filter="role" aria-label="Role">' +
      '<option value="">' + (isEn ? 'All Roles' : '全部角色') + '</option>' +
      '<option value="main"' + (f.role === 'main' ? ' selected' : '') + '>' + (isEn ? 'Main Agent' : '主会话') + '</option>' +
      '<option value="subagent"' + (f.role === 'subagent' ? ' selected' : '') + '>' + (isEn ? 'Subagent' : '子智能体') + '</option>' +
      '</select>' +
      '<select data-req-filter="result" aria-label="Result">' +
      '<option value="">' + (isEn ? 'All Results' : '全部结果') + '</option>' +
      '<option value="ok"' + (f.result === 'ok' ? ' selected' : '') + '>' + (isEn ? 'Recorded' : '已记录') + '</option>' +
      '<option value="cache_drop"' + (f.result === 'cache_drop' ? ' selected' : '') + '>' + (isEn ? 'Cache Drop' : '缓存异常') + '</option>' +
      '<option value="error"' + (f.result === 'error' ? ' selected' : '') + '>' + (isEn ? 'Error' : '错误') + '</option>' +
      '</select>' +
      '</div></div>';

    // Table
    html += '<section class="sheet">';
    if (!rows.length) {
      html += '<div class="blank"><small>' + esc(APD.i18n.t('common.empty')) + '</small></div>';
    } else {
      let selectedRow = null;
      html += '<div class="scroll-x"><table><thead><tr>' +
        '<th>' + esc(APD.i18n.t('requests.time')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.model')) + '</th>' +
        '<th>' + (isEn ? 'Status' : '结果') + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.speed')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.input')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.cached')) + '</th>' +
        '<th>' + (isEn ? 'Hit %' : '命中率') + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.output')) + '</th>' +
        '<th>' + esc(APD.i18n.t('requests.cost')) + '</th>' +
        '</tr></thead><tbody>';

      rows.forEach(function (r, idx) {
        const rowId = r.id || String(idx);
        const isSel = st.selectedRequestId === rowId;
        if (isSel) selectedRow = r;
        const inTok = Number(r.inputTokens || 0);
        const cacheTok = Number(r.cachedTokens || r.cacheReadTokens || 0);
        const rawHit = r.cacheHitRate != null ? r.cacheHitRate : r.hitRate;
        const hit = rawHit != null ? Number(rawHit) : (inTok > 0 ? cacheTok / inTok : null);
        const ts = r.timestamp != null ? r.timestamp : r.at;
        const tps = r.tokensPerSec != null ? r.tokensPerSec : r.tps;
        const ttftMs = r.ttftMs != null ? r.ttftMs : (r.ttft != null ? Number(r.ttft) * 1000 : null);
        const isAnomaly = Boolean(r.cacheDrop || r.anomaly);
        const statusLabel = r.error
          ? '<span class="bad">' + (isEn ? 'Error' : '错误') + '</span>'
          : isAnomaly
            ? '<span class="caution">' + (isEn ? 'Cache Drop' : '缓存异常') + '</span>'
            : '<span class="good">' + (isEn ? 'Recorded' : '已记录') + '</span>';

        html += '<tr class="' + (isAnomaly ? 'anomaly' : '') + '" data-req-row="' + esc(rowId) + '" style="cursor:pointer">' +
          '<td>' + esc(APD.i18n.fmtTime(ts)) + '</td>' +
          '<td><b>' + esc(r.model || 'unknown') + '</b><small>' + esc(r.project || r.sessionId || '') + '</small></td>' +
          '<td>' + statusLabel + '</td>' +
          '<td>' + (tps ? Number(tps).toFixed(1) + ' tok/s' : '—') +
          (ttftMs ? '<small>' + APD.i18n.fmtDuration(ttftMs) + '</small>' : '') + '</td>' +
          '<td>' + APD.i18n.fmtTokens(inTok) + '</td>' +
          '<td>' + APD.i18n.fmtTokens(cacheTok) + '</td>' +
          '<td>' + APD.i18n.fmtPct(hit) + '</td>' +
          '<td>' + APD.i18n.fmtTokens(r.outputTokens || 0) + '</td>' +
          '<td>' + APD.i18n.fmtCost(r.estimatedCostUsd || r.costUsd || 0, prefs) +
          (r.tier ? '<small>' + esc(r.tier) + '</small>' : '') + '</td>' +
          '</tr>';
      });

      html += '</tbody></table></div>';

      // Detail Drawer
      if (selectedRow) {
        const thinkTok = Number(selectedRow.thinkingTokens || 0);
        const respTok = Math.max(0, Number(selectedRow.outputTokens || 0) - thinkTok);
        html += '<div class="detail-drawer">' +
          '<div class="line"><b>' + (isEn ? 'Request Breakdown' : '请求详情拆分') + ' · ' + esc(selectedRow.model || '') + '</b>' +
          '<button type="button" class="pill" data-req-close>' + (isEn ? 'Close' : '收起') + '</button></div>' +
          '<div class="detail-grid">' +
          '<div class="detail-card"><small>' + (isEn ? 'Thinking / Response Split' : '思考 / 正文输出拆分') + '</small>' +
          '<b>' + APD.i18n.fmtTokens(thinkTok) + ' / ' + APD.i18n.fmtTokens(respTok) + '</b>' +
          '<small>' + (isEn ? 'Total Output: ' : '总输出：') + APD.i18n.fmtTokens(selectedRow.outputTokens || 0) + '</small></div>' +
          '<div class="detail-card"><small>' + (isEn ? 'Cost Breakdown' : '费用拆解') + '</small>' +
          '<b>' + APD.i18n.fmtCost(selectedRow.estimatedCostUsd || selectedRow.costUsd || 0, prefs) + '</b>' +
          '<small>' + (isEn ? 'Saved via cache: ' : '缓存约省：') + APD.i18n.fmtCost(selectedRow.savedCostUsd != null ? selectedRow.savedCostUsd : (selectedRow.savedUsd || 0), prefs) + '</small></div>' +
          '<div class="detail-card"><small>' + (isEn ? 'Timing & Session' : '耗时与会话') + '</small>' +
          '<b>' + APD.i18n.fmtDuration(selectedRow.durationMs != null ? selectedRow.durationMs : (selectedRow.duration != null ? Number(selectedRow.duration) * 1000 : 0)) + '</b>' +
          '<small>' + esc(selectedRow.sessionId || '—') + '</small></div>' +
          '</div></div>';
      }
    }
    html += '</section>';

    // Pagination
    html += '<div class="line pager">' +
      '<small>' + (isEn ? 'Total ' + total + ' requests · Page ' + page + ' / ' + totalPages : '共 ' + total + ' 条请求 · 第 ' + page + ' / ' + totalPages + ' 页') + '</small>' +
      '<div class="actions">' +
      '<button type="button" class="pill" data-req-page="' + Math.max(1, page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>' + (isEn ? 'Prev' : '上一页') + '</button>' +
      '<button type="button" class="pill" data-req-page="' + Math.min(totalPages, page + 1) + '"' + (page >= totalPages ? ' disabled' : '') + '>' + (isEn ? 'Next' : '下一页') + '</button>' +
      '</div></div>';

    return html;
  }

  APD.views.requests = { render: render };
})();
