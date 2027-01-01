// Session tab view: active session selector, live running sessions strip,
// Speed/TTFT card, Token & Cache meter, Context Window (Pie|Bar|List|Map),
// Rules/Skills drilldown & Session Audit (Files|Commands|Steps).
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});
  APD.views = APD.views || {};

  const SEG_META = [
    { key: 'system', zh: '系统提示', en: 'System', color: 'var(--apd-seg-system)' },
    { key: 'rules', zh: '规则配置', en: 'Rules', color: 'var(--apd-seg-rules)' },
    { key: 'skills', zh: '技能 / MCP', en: 'Skills & MCP', color: 'var(--apd-seg-skills)' },
    { key: 'chat', zh: '用户对话', en: 'User Chat', color: 'var(--apd-seg-chat)' },
    { key: 'tool', zh: '工具结果', en: 'Tool Outputs', color: 'var(--apd-seg-tool)' },
    { key: 'thinking', zh: '思考过程', en: 'Thinking', color: 'var(--apd-seg-thinking)' },
    { key: 'reply', zh: '助手回复', en: 'Assistant Reply', color: 'var(--apd-seg-reply)' },
    { key: 'other', zh: '其他', en: 'Other', color: 'var(--apd-seg-other)' },
  ];

  function normalizeSegments(raw) {
    const map = {};
    if (Array.isArray(raw)) {
      raw.forEach(function (item) {
        const k = String(item.key || item.category || item.type || 'other').toLowerCase().replace(/^seg-/, '');
        map[k] = (map[k] || 0) + Number(item.tokens || item.value || 0);
      });
    }
    return SEG_META.map(function (m) {
      return {
        key: m.key,
        zh: m.zh,
        en: m.en,
        color: m.color,
        tokens: map[m.key] || 0,
      };
    });
  }

  function speedSpark(turns) {
    const vals = (Array.isArray(turns) ? turns : []).map(function (t) { return Number(t.tokensPerSec || t.speed || 0); }).filter(function (v) { return v > 0; });
    const ptsArr = vals.length > 1 ? vals : [0, 0, 0, 0];
    const max = Math.max.apply(null, ptsArr.concat([1]));
    const w = 220;
    const h = 38;
    const step = w / Math.max(1, ptsArr.length - 1);
    const pts = ptsArr.map(function (v, idx) {
      return (idx * step).toFixed(1) + ',' + (h - 4 - (v / max) * (h - 10)).toFixed(1);
    }).join(' ');
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<polyline points="' + pts + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' +
      '</svg>';
  }

  function renderContextVisual(mode, segments, totalUsed, isEn) {
    const esc = APD.icons.esc;
    const nonZero = segments.filter(function (s) { return s.tokens > 0; });
    const total = Math.max(1, totalUsed || nonZero.reduce(function (acc, s) { return acc + s.tokens; }, 0));

    if (mode === 'pie') {
      const r = 46;
      const c = 2 * Math.PI * r;
      let offset = 0;
      const arcs = nonZero.map(function (s) {
        const len = (s.tokens / total) * c;
        const arc = '<circle cx="62" cy="62" r="' + r + '" fill="none" stroke="' + s.color + '" stroke-width="12" stroke-dasharray="' + len.toFixed(2) + ' ' + c.toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '"/>';
        offset += len;
        return arc;
      }).join('');
      return '<div class="distribution">' +
        '<div class="donut"><svg viewBox="0 0 124 124"><circle cx="62" cy="62" r="' + r + '" fill="none" stroke="var(--pt-cell)" stroke-width="12"/>' + arcs + '</svg>' +
        '<b>' + APD.i18n.fmtTokens(totalUsed) + '</b><small>Context</small></div>' +
        '<div class="parts">' + segments.map(function (s) {
          return '<div><i style="background:' + s.color + '"></i><span>' + esc(isEn ? s.en : s.zh) + '</span><b>' + APD.i18n.fmtTokens(s.tokens) + '</b><small>' + ((s.tokens / total) * 100).toFixed(1) + '%</small></div>';
        }).join('') + '</div></div>';
    }

    if (mode === 'list') {
      return '<div class="kv-list">' + segments.map(function (s) {
        const pct = ((s.tokens / total) * 100).toFixed(1) + '%';
        return '<div class="kv-row"><span><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + s.color + ';margin-right:8px"></i>' + esc(isEn ? s.en : s.zh) + '</span>' +
          '<b>' + APD.i18n.fmtTokens(s.tokens) + ' <small>(' + pct + ')</small></b></div>';
      }).join('') + '</div>';
    }

    if (mode === 'map') {
      return '<div class="treemap">' + segments.map(function (s) {
        const weight = Math.max(12, Math.round((s.tokens / total) * 100));
        return '<div class="treemap-cell" style="--seg-c:' + s.color + ';flex:' + weight + ' 1 110px">' +
          '<b>' + esc(isEn ? s.en : s.zh) + '</b>' +
          '<small>' + APD.i18n.fmtTokens(s.tokens) + ' · ' + ((s.tokens / total) * 100).toFixed(1) + '%</small></div>';
      }).join('') + '</div>';
    }

    // Default: 'bar'
    const barSpans = nonZero.map(function (s) {
      const w = Math.max(1, (s.tokens / total) * 100).toFixed(2);
      return '<span style="width:' + w + '%;background:' + s.color + '" title="' + esc((isEn ? s.en : s.zh) + ': ' + APD.i18n.fmtTokens(s.tokens)) + '"></span>';
    }).join('');
    return '<div class="stacked-bar">' + barSpans + '</div>' +
      '<div class="parts">' + segments.map(function (s) {
        return '<div><i style="background:' + s.color + '"></i><span>' + esc(isEn ? s.en : s.zh) + '</span><b>' + APD.i18n.fmtTokens(s.tokens) + '</b><small>' + ((s.tokens / total) * 100).toFixed(1) + '%</small></div>';
      }).join('') + '</div>';
  }

  function render() {
    const st = APD.state.get();
    const isEn = APD.i18n.getLang() === 'en';
    const esc = APD.icons.esc;
    const sessionsData = st.sessions || {};
    const sessions = Array.isArray(sessionsData.sessions) ? sessionsData.sessions : [];
    const live = (st.metrics && Array.isArray(st.metrics.liveSessions)) ? st.metrics.liveSessions : [];
    const activeId = st.selectedSessionId || sessionsData.activeSessionId || (sessions[0] && sessions[0].id) || '';
    const audit = st.sessionAudit || {};
    const cw = audit.contextWindow || (st.metrics && st.metrics.context) || { usedTokens: 0, maxTokens: 200000, percent: 0 };
    const turns = Array.isArray(audit.turns) ? audit.turns : [];
    const segments = normalizeSegments(audit.segments);

    // Speed & TTFT stats
    const speeds = turns.map(function (t) { return Number(t.tokensPerSec || t.speed || 0); }).filter(function (v) { return v > 0; });
    const ttfts = turns.map(function (t) { return Number(t.ttftMs || 0); }).filter(function (v) { return v > 0; }).sort(function (a, b) { return a - b; });
    const lastSpeed = (st.metrics && st.metrics.speed && st.metrics.speed.tokensPerSec) || speeds[speeds.length - 1] || null;
    const peakSpeed = speeds.length ? Math.max.apply(null, speeds) : lastSpeed;
    const ttftP50 = ttfts.length ? ttfts[Math.floor(ttfts.length / 2)] : null;
    const ttftLast = turns.length ? turns[turns.length - 1].ttftMs : null;
    const lastE2e = (st.metrics && st.metrics.speed && st.metrics.speed.durationMs) || (turns.length ? turns[turns.length - 1].durationMs : null);

    // Cache stats
    const cache = (st.metrics && st.metrics.cache) || {};
    const readTok = Number(cache.readTokens || 0);
    const writeTok = Number(cache.writeTokens || 0);
    const hitRate = cache.hitRate != null ? Number(cache.hitRate) : (readTok + writeTok > 0 ? readTok / (readTok + writeTok) : null);

    // Session selector & Live strip
    let html = '<div class="line filters">' +
      '<div class="period">' +
      '<select data-sess-select aria-label="Active Session">' +
      (sessions.length
        ? sessions.map(function (s) {
            const label = (s.title || s.id || 'Session') + (s.model ? ' · ' + s.model : '');
            return '<option value="' + esc(s.id) + '"' + (s.id === activeId ? ' selected' : '') + '>' + esc(label) + '</option>';
          }).join('')
        : '<option value="">' + esc(APD.i18n.t('session.selectPrompt')) + '</option>') +
      '</select>' +
      (audit.model ? '<span class="tag neutral">' + esc(audit.model) + '</span>' : '') +
      '</div>' +
      '<small>' + sessions.length + (isEn ? ' sessions' : ' 个会话') + '</small>' +
      '</div>';

    if (live.length) {
      html += '<section class="sheet box"><div class="line"><b>' + esc(APD.i18n.t('session.live')) + '</b><small>' + live.length + (isEn ? ' running' : ' 个活跃中') + '</small></div>' +
        '<div class="live-strip">' + live.map(function (ls) {
          const isSel = ls.id === activeId;
          return '<button type="button" class="live-pill' + (isSel ? ' active' : '') + '" data-sess-pick="' + esc(ls.id) + '">' +
            '<span class="pulse-dot"></span><span>' + esc(ls.title || ls.id) + '</span>' +
            (ls.model ? '<small>' + esc(ls.model) + '</small>' : '') +
            '</button>';
        }).join('') + '</div></section>';
    }

    // Speed/TTFT + Token & Cache Meter
    html += '<section class="pair">' +
      '<div class="sheet box">' +
      '<div class="line"><b>' + (isEn ? 'Speed & Latency (TTFT)' : '生成速度与首字延迟') + '</b><span class="tag">' + (lastSpeed ? Number(lastSpeed).toFixed(1) + ' tok/s' : '—') + '</span></div>' +
      '<div class="quad" style="margin-bottom:12px">' +
      '<div><small>' + (isEn ? 'Decode' : '解码速度') + '</small><div><b>' + (lastSpeed ? Number(lastSpeed).toFixed(1) : '—') + '</b></div></div>' +
      '<div><small>' + (isEn ? 'Peak' : '峰值速度') + '</small><div><b>' + (peakSpeed ? Number(peakSpeed).toFixed(1) : '—') + '</b></div></div>' +
      '<div><small>TTFT P50</small><div><b>' + APD.i18n.fmtDuration(ttftP50) + '</b></div></div>' +
      '<div><small>' + (isEn ? 'E2E / Last' : '端到端 / 末次') + '</small><div><b>' + APD.i18n.fmtDuration(lastE2e || ttftLast) + '</b></div></div>' +
      '</div>' + speedSpark(turns) + '</div>' +

      '<div class="sheet box">' +
      '<div class="line"><b>' + (isEn ? 'Session Token & Cache Meter' : '会话 Token 与缓存命中') + '</b><span class="tag good">' + APD.i18n.fmtPct(hitRate) + '</span></div>' +
      '<div class="bar good"><i style="width:' + (hitRate != null ? Math.min(100, Math.round(hitRate * 100)) : 0) + '%"></i></div>' +
      '<div class="kv-list" style="margin-top:12px">' +
      '<div class="kv-row"><span>' + (isEn ? 'Cache Read' : '缓存读取') + '</span><b>' + APD.i18n.fmtTokens(readTok) + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Cache Write' : '缓存写入') + '</span><b>' + APD.i18n.fmtTokens(writeTok) + '</b></div>' +
      '<div class="kv-row"><span>' + (isEn ? 'Context Used' : '上下文占用') + '</span><b>' + APD.i18n.fmtTokens(cw.usedTokens || 0) + ' / ' + APD.i18n.fmtTokens(cw.maxTokens || 200000) + ' (' + Number(cw.percent || 0).toFixed(1) + '%)</b></div>' +
      '</div></div></section>';

    // Context Window 8-Category Composition
    const mode = st.contextViewMode || 'bar';
    html += '<section class="sheet box">' +
      '<div class="line">' +
      '<div><b>' + esc(APD.i18n.t('session.composition')) + '</b><small style="display:block">' + APD.i18n.fmtTokens(cw.usedTokens || 0) + ' / ' + APD.i18n.fmtTokens(cw.maxTokens || 200000) + '</small></div>' +
      '<div class="segments" role="group">' +
      ['pie', 'bar', 'list', 'map'].map(function (m) {
        const lbl = m === 'pie' ? 'Pie' : m === 'bar' ? 'Bar' : m === 'list' ? 'List' : 'Map';
        return '<button type="button" data-ctx-mode="' + m + '" aria-pressed="' + (mode === m) + '">' + lbl + '</button>';
      }).join('') +
      '</div></div>' +
      renderContextVisual(mode, segments, cw.usedTokens || 0, isEn) +
      '</section>';

    // Session Audit: Files | Commands | Steps + Rules/Skills config drilldown
    const auditTab = st.auditTab || 'files';
    const files = Array.isArray(audit.files) ? audit.files : [];
    const commands = Array.isArray(audit.commands) ? audit.commands : [];
    const rulesSkills = Array.isArray(audit.rulesSkills) ? audit.rulesSkills : [];

    let auditBody = '';
    if (auditTab === 'files') {
      auditBody = files.length
        ? '<div class="kv-list">' + files.map(function (f) {
            return '<div class="kv-row"><span class="mono">' + esc(f.path || f.name || f) + '</span><b>' + esc(f.action || f.tokens || '') + '</b></div>';
          }).join('') + '</div>'
        : '<div class="blank"><small>' + esc(APD.i18n.t('common.empty')) + '</small></div>';
    } else if (auditTab === 'commands') {
      auditBody = commands.length
        ? '<div class="kv-list">' + commands.map(function (c) {
            return '<div class="kv-row"><span class="mono">' + esc(c.command || c.name || c) + '</span><b>' + esc(c.status || c.exitCode || '') + '</b></div>';
          }).join('') + '</div>'
        : '<div class="blank"><small>' + esc(APD.i18n.t('common.empty')) + '</small></div>';
    } else {
      auditBody = turns.length
        ? '<div class="scroll-x"><table><thead><tr><th>#</th><th>' + (isEn ? 'Role / Model' : '轮次 / 模型') + '</th><th>' + (isEn ? 'Input' : '输入') + '</th><th>' + (isEn ? 'Output' : '输出') + '</th><th>' + (isEn ? 'Speed' : '速度') + '</th></tr></thead><tbody>' +
          turns.map(function (t, i) {
            return '<tr><td>' + (i + 1) + '</td><td>' + esc(t.model || t.role || 'Turn ' + (i + 1)) + '</td>' +
              '<td>' + APD.i18n.fmtTokens(t.inputTokens || 0) + '</td>' +
              '<td>' + APD.i18n.fmtTokens(t.outputTokens || 0) + '</td>' +
              '<td>' + (t.tokensPerSec ? Number(t.tokensPerSec).toFixed(1) + ' tok/s' : '—') + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<div class="blank"><small>' + esc(APD.i18n.t('common.empty')) + '</small></div>';
    }

    html += '<section class="sheet box">' +
      '<div class="line">' +
      '<div><b>' + (isEn ? 'Session Audit' : '会话审计') + '</b>' +
      (rulesSkills.length ? '<small style="display:block">' + (isEn ? 'Rules & Skills loaded: ' : '已加载规则与技能：') + rulesSkills.length + '</small>' : '') +
      '</div>' +
      '<div class="segments" role="group">' +
      '<button type="button" data-audit-tab="files" aria-pressed="' + (auditTab === 'files') + '">' + (isEn ? 'Files' : '文件') + '</button>' +
      '<button type="button" data-audit-tab="commands" aria-pressed="' + (auditTab === 'commands') + '">' + (isEn ? 'Commands' : '命令') + '</button>' +
      '<button type="button" data-audit-tab="steps" aria-pressed="' + (auditTab === 'steps') + '">' + (isEn ? 'Steps' : '步骤') + '</button>' +
      '</div></div>' +
      auditBody +
      '</section>';

    return html;
  }

  APD.views.session = { render: render };
})();
