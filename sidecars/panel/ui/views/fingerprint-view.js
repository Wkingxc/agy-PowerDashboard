// Fingerprint tab view: Top-level multi-model Dubias (Ikaleio/dubias) detection console.
// Supports selecting any Antigravity model (live from LS GetUserStatus) or custom model ID,
// real-time 3-step isolated probe progress, visual probability bars, multi-model history comparison,
// and offline manual-paste local scoring fallback.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});
  APD.views = APD.views || {};

  function groupModelsByFamily(models) {
    const order = ['Gemini', 'Claude', 'Orchestrator', 'Other'];
    const map = {};
    (Array.isArray(models) ? models : []).forEach(function (m) {
      if (!m || !m.id) return;
      const fam = m.family || 'Other';
      if (!map[fam]) map[fam] = [];
      map[fam].push(m);
    });
    return order
      .filter(function (fam) { return map[fam] && map[fam].length; })
      .map(function (fam) { return { family: fam, items: map[fam] }; });
  }

  function pickQuickModels(models) {
    if (!Array.isArray(models) || !models.length) return [];
    // Pick up to 6 representative distinct models across families for 1-click testing
    const picked = [];
    const seen = new Set();
    const preferredPatterns = [
      /neon.*xhigh/i,
      /neon.*medium/i,
      /carbon.*high/i,
      /helium.*high/i,
      /opus.*high/i,
      /sonnet.*high/i,
    ];
    preferredPatterns.forEach(function (re) {
      const hit = models.find(function (m) { return re.test(m.label || m.id) && !seen.has(m.id); });
      if (hit) {
        seen.add(hit.id);
        picked.push(hit);
      }
    });
    models.forEach(function (m) {
      if (picked.length < 6 && !seen.has(m.id)) {
        seen.add(m.id);
        picked.push(m);
      }
    });
    return picked;
  }

  function render() {
    const st = APD.state.get();
    const isEn = APD.i18n.getLang() === 'en';
    const esc = APD.icons.esc;
    const ico = APD.icons.icon;
    const d = st.dubias || {};
    const job = d.job || null;
    const busy = Boolean(job && job.busy);
    const step = (job && Number(job.step)) || 0;
    const models = Array.isArray(d.models) ? d.models : [];
    const grouped = groupModelsByFamily(models);
    const quickModels = pickQuickModels(models);
    const history = Array.isArray(d.history) ? d.history : [];
    const manual = st.dubiasManual || { challenges: null, answers: ['', '', ''], label: '', result: null, error: null };

    const selectedModelId = st.dubiasSelectedModel || '';
    const customModelId = st.dubiasCustomModel || '';
    const activeModelName = (d.target && d.target.model) || (st.metrics && st.metrics.model) || (isEn ? 'Current Active Model' : '当前活跃模型');

    const selectedMeta = models.find(function (m) { return m.id === selectedModelId; });
    const effectiveTargetLabel = customModelId.trim()
      ? customModelId.trim()
      : (selectedMeta ? selectedMeta.label : activeModelName);

    const bank = d.bank || {};
    const bankBadge = bank.loaded
      ? (isEn
          ? 'Bank ' + (bank.date || 'ready') + ' · ' + (bank.modelCount || 0) + ' models'
          : '参考库 ' + (bank.date || '已就绪') + ' · ' + (bank.modelCount || 0) + ' 个模型')
      : (isEn ? 'Bank loads automatically on first run' : '首次评分自动缓存参考库');

    // Header bar
    let html = '<div class="line filters">' +
      '<div><b style="font-size:17px">' + esc(APD.i18n.t('dubias.title')) + '</b>' +
      '<small style="display:block">' + esc(APD.i18n.t('dubias.subtitle')) + '</small></div>' +
      '<div class="actions">' +
      '<span class="tag ' + (bank.loaded ? '' : 'neutral') + '">' + esc(bankBadge) + '</span>' +
      '</div></div>';

    // Target Model Selector & Probe Control Card
    html += '<section class="sheet box" style="display:grid;gap:16px">' +
      '<div class="line">' +
      '<div><b>' + esc(APD.i18n.t('dubias.selectModel')) + '</b>' +
      '<small style="display:block">' + (isEn ? 'Target: ' : '当前目标：') + '<span class="mono">' + esc(effectiveTargetLabel) + '</span></small></div>' +
      '<button type="button" class="' + (busy ? 'pill danger-btn' : 'primary') + '" data-dubias-action="' + (busy ? 'stop' : 'start') + '">' +
      esc(busy ? APD.i18n.t('dubias.stop') : APD.i18n.t('dubias.start')) + '</button>' +
      '</div>';

    // Model select + custom ID input
    html += '<div class="fp-controls">' +
      '<select data-dubias-model aria-label="Target Model"' + (busy ? ' disabled' : '') + '>' +
      '<option value="">' + esc(APD.i18n.t('dubias.autoActive')) + ' · ' + esc(activeModelName) + '</option>' +
      grouped.map(function (g) {
        return '<optgroup label="' + esc(g.family) + '">' +
          g.items.map(function (m) {
            return '<option value="' + esc(m.id) + '"' + (selectedModelId === m.id ? ' selected' : '') + '>' + esc(m.label) + '</option>';
          }).join('') +
          '</optgroup>';
      }).join('') +
      '</select>' +
      '<input type="text" class="fp-custom-input" data-dubias-custom-model value="' + esc(customModelId) + '"' +
      ' placeholder="' + esc(APD.i18n.t('dubias.customModelPlaceholder')) + '"' + (busy ? ' disabled' : '') + '>' +
      '</div>';

    // Quick-pick model chips
    if (quickModels.length) {
      html += '<div class="fp-quick-list">' +
        '<button type="button" class="chip-toggle" data-dubias-pick="" aria-pressed="' + (!selectedModelId && !customModelId.trim()) + '"' + (busy ? ' disabled' : '') + '>' +
        esc(isEn ? 'Auto Active' : '当前默认') + '</button>' +
        quickModels.map(function (m) {
          const active = selectedModelId === m.id && !customModelId.trim();
          return '<button type="button" class="chip-toggle" data-dubias-pick="' + esc(m.id) + '" aria-pressed="' + active + '"' + (busy ? ' disabled' : '') + '>' +
            esc(m.label) + '</button>';
        }).join('') +
        '</div>';
    }

    // Live progress or status banner
    if (busy || (job && job.error)) {
      const statusText = busy
        ? (job.status === 'scoring'
            ? APD.i18n.t('dubias.scoring')
            : (step ? APD.i18n.t('dubias.sampling', { step: step }) : APD.i18n.t('dubias.loadingBank')))
        : String(job.error || '');
      html += '<div class="fp-status-bar' + (job && job.error ? ' is-error' : '') + '" aria-live="polite">' +
        '<div><b>' + esc(statusText) + '</b>' +
        '<small style="display:block">' + esc(job.modelLabel || effectiveTargetLabel) + '</small></div>' +
        (busy
          ? '<div class="detect-steps">' + [1, 2, 3].map(function (n) {
              return '<i class="' + (n <= step || job.status === 'scoring' ? 'done' : '') + '"></i>';
            }).join('') + '</div>'
          : '') +
        '</div>';
    }

    html += '<small>' + esc(APD.i18n.t('dubias.privacyNote')) + '</small>' +
      '</section>';

    // Latest Result Card
    const activeResult = (job && job.result) || manual.result;
    if (activeResult) {
      const decText = APD.i18n.t('dubias.decision.' + activeResult.decision, null, activeResult.decision || '');
      const testedName = (job && job.modelLabel) || manual.label || effectiveTargetLabel;
      const rows = Array.isArray(activeResult.rows) ? activeResult.rows : [];
      const topRow = rows[0] || null;
      const isOk = activeResult.decision === 'scored';

      html += '<section class="sheet box" style="display:grid;gap:14px">' +
        '<div class="line">' +
        '<div><b>' + esc(decText) + ' · ' + esc(testedName) + '</b>' +
        '<small style="display:block">' +
        (isEn ? 'Valid samples: ' : '有效样本：') + esc(String(activeResult.used || 0)) + ' / 3' +
        (job && job.seconds != null ? ' · ' + job.seconds + 's' : '') +
        (activeResult.date ? ' · ' + (isEn ? 'Bank ' : '参考库 ') + esc(activeResult.date) : '') +
        '</small></div>' +
        (topRow
          ? '<span class="tag ' + (isOk ? '' : 'warn') + '">' + esc(topRow.name || topRow.model) +
            (Number.isFinite(Number(topRow.probability)) ? ' · ' + (Number(topRow.probability) * 100).toFixed(1) + '%' : '') +
            '</span>'
          : '<span class="tag warn">' + esc(activeResult.decision || '—') + '</span>') +
        '</div>';

      if (rows.length) {
        html += '<div class="fp-rank-list">' +
          '<div class="fp-rank-head"><small>' + esc(APD.i18n.t('dubias.candidate')) + '</small><small>' + esc(APD.i18n.t('dubias.score')) + '</small><small>' + esc(APD.i18n.t('dubias.weight')) + '</small></div>' +
          rows.slice(0, 5).map(function (r, idx) {
            const prob = Number.isFinite(Number(r.probability)) ? Number(r.probability) * 100 : null;
            const barW = prob != null ? Math.max(2, Math.min(100, prob)) : 0;
            return '<div class="fp-rank-row' + (idx === 0 ? ' is-top' : '') + '">' +
              '<div class="fp-rank-name">' +
              '<span class="fp-rank-idx">#' + (idx + 1) + '</span>' +
              '<b>' + esc(r.name || r.model) + '</b>' +
              '<div class="fp-rank-track"><i style="width:' + barW.toFixed(1) + '%"></i></div>' +
              '</div>' +
              '<span class="mono">' + (Number.isFinite(Number(r.score)) ? Number(r.score).toFixed(3) : '—') + '</span>' +
              '<b class="mono">' + (prob != null ? prob.toFixed(1) + '%' : '—') + '</b>' +
              '</div>';
          }).join('') +
          '</div>';
      }
      html += '</section>';
    }

    // Multi-Model Comparison History Card
    html += '<section class="sheet box">' +
      '<div class="line">' +
      '<div><b>' + esc(APD.i18n.t('dubias.historyTitle')) + '</b><small style="display:block">' + history.length + (isEn ? ' runs in this session' : ' 次检测记录') + '</small></div>' +
      (history.length ? '<button type="button" class="pill" data-dubias-action="clear-history">' + esc(APD.i18n.t('dubias.clearHistory')) + '</button>' : '') +
      '</div>';

    if (!history.length) {
      html += '<div class="blank"><small>' + (isEn ? 'Run detection on different models above to compare their fingerprints side by side.' : '在上方切换不同模型并点击“开始检测”，结果将汇总在此便于横向对比。') + '</small></div>';
    } else {
      html += '<div class="scroll-x"><table><thead><tr>' +
        '<th>' + (isEn ? 'Time' : '时间') + '</th>' +
        '<th>' + (isEn ? 'Target Model' : '待测模型') + '</th>' +
        '<th>' + (isEn ? 'Top Fingerprint Match' : '最高匹配指纹') + '</th>' +
        '<th>' + esc(APD.i18n.t('dubias.score')) + '</th>' +
        '<th>' + esc(APD.i18n.t('dubias.weight')) + '</th>' +
        '<th>' + (isEn ? 'Mode' : '方式') + '</th>' +
        '</tr></thead><tbody>' +
        history.map(function (h) {
          const top = h.result && Array.isArray(h.result.rows) && h.result.rows[0] ? h.result.rows[0] : null;
          const prob = top && Number.isFinite(Number(top.probability)) ? (Number(top.probability) * 100).toFixed(1) + '%' : '—';
          const score = top && Number.isFinite(Number(top.score)) ? Number(top.score).toFixed(3) : '—';
          return '<tr>' +
            '<td>' + esc(APD.i18n.fmtTime(h.at)) + '</td>' +
            '<td><b>' + esc(h.modelLabel || h.modelId || 'Auto') + '</b>' + (h.modelId && h.modelId !== h.modelLabel ? '<small class="mono">' + esc(h.modelId) + '</small>' : '') + '</td>' +
            '<td>' + (top ? '<span class="good"><b>' + esc(top.name || top.model) + '</b></span>' : '<span class="bad">' + esc(h.error || (h.result && h.result.decision) || '—') + '</span>') + '</td>' +
            '<td class="mono">' + score + '</td>' +
            '<td class="mono"><b>' + prob + '</b></td>' +
            '<td><span class="tag neutral">' + esc(h.mode === 'manual' ? (isEn ? 'Manual' : '手动') : (isEn ? 'Auto' : '自动')) + '</span></td>' +
            '</tr>';
        }).join('') +
        '</tbody></table></div>';
    }
    html += '</section>';

    // Offline / Manual Fallback Card
    const autoOpenManual = Boolean(manual.challenges || (d.manualFallback && d.manualFallback.reason === 'LS_OFFLINE'));
    const challenges = manual.challenges || (d.manualFallback && d.manualFallback.challenges) || null;
    html += '<details class="sheet"' + (autoOpenManual ? ' open' : '') + '>' +
      '<summary><div><b>' + (isEn ? 'Manual Fallback (External / Offline Models)' : '手动离线模式（外部模型 / 粘贴回答本机评分）') + '</b>' +
      '<small style="display:block">' + (isEn ? 'Generate 3 numeric prompts, paste replies from any model, and score locally.' : '生成 3 道随机整数题，粘贴任意模型的回答即可在本地完成指纹评分。') + '</small></div>' +
      ico('chevron', 16) + '</summary>' +
      '<div class="detail-drawer">' +
      '<div class="actions">' +
      '<button type="button" class="pill" data-dubias-manual-gen>' + (isEn ? 'Generate 3 Numeric Prompts' : '生成 3 道数字题') + '</button>' +
      '<input type="text" class="fp-custom-input" data-dubias-manual-label value="' + esc(manual.label || '') + '"' +
      ' placeholder="' + (isEn ? 'Label for pasted model (e.g. GPT-5)' : '标注粘贴来源模型名称（可选）') + '">' +
      '</div>';

    if (Array.isArray(challenges) && challenges.length) {
      challenges.forEach(function (ch, idx) {
        const promptText = typeof ch === 'string' ? ch : (ch.prompt || '');
        html += '<div class="challenge-box">' +
          '<div class="line"><b>#' + (idx + 1) + '</b><button type="button" class="pill" data-copy-text="' + esc(promptText) + '">' + esc(APD.i18n.t('common.copy')) + '</button></div>' +
          '<small class="mono">' + esc(promptText) + '</small>' +
          '<textarea data-dubias-ans="' + idx + '" placeholder="' + (isEn ? 'Paste model reply here…' : '将模型回复粘贴到此处…') + '">' + esc((manual.answers && manual.answers[idx]) || '') + '</textarea>' +
          '</div>';
      });
      html += '<div class="actions"><button type="button" class="primary" data-dubias-manual-score>' + (isEn ? 'Score Locally' : '本机评分') + '</button>' +
        (manual.error ? '<small class="bad">' + esc(manual.error) + '</small>' : '') + '</div>';
    }
    html += '</div></details>';

    return html;
  }

  APD.views.fingerprint = { render: render };
})();
