// Prices tab view: PowerTools-style pricing page with tier & context selectors,
// official price table + refresh button, inline Custom Price Editor (save/discard per tier),
// and USD/CNY conversion matching user preferences.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});
  APD.views = APD.views || {};

  const TIERS = ['standard', 'fast', 'ultrafast', 'batch', 'flex'];

  function formatRate(usdPerM, prefs) {
    if (usdPerM === null || usdPerM === undefined || !Number.isFinite(Number(usdPerM))) return '—';
    const isCny = prefs.currency === 'CNY';
    const fx = Number(prefs.fxRate) > 0 ? Number(prefs.fxRate) : 7.2;
    const val = isCny ? Number(usdPerM) * fx : Number(usdPerM);
    const sym = isCny ? '¥' : '$';
    return sym + (val >= 10 ? val.toFixed(2) : val >= 1 ? val.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') : val.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''));
  }

  function unpackTuple(raw) {
    if (!raw) return {};
    if (Array.isArray(raw)) {
      return {
        input: raw[0],
        output: raw[1],
        cacheRead: raw[2],
        cacheWrite30m: raw[3],
        cacheWrite12h: raw[4],
      };
    }
    if (typeof raw === 'object') return raw;
    return {};
  }

  function resolveOfficialRates(entry, tier, ctx) {
    if (!entry || typeof entry !== 'object') return {};
    const tierBlock = (entry.tiers && entry.tiers[tier]) || entry[tier] || entry;
    if (Array.isArray(tierBlock)) return unpackTuple(tierBlock);
    if (tierBlock && typeof tierBlock === 'object') {
      if (tierBlock[ctx] !== undefined) return unpackTuple(tierBlock[ctx]);
      if (tierBlock.short !== undefined) return unpackTuple(tierBlock.short);
      return unpackTuple(tierBlock);
    }
    return {};
  }

  function modelSortWeight(name, entry) {
    const s = (String(name || '') + ' ' + String((entry && entry.label) || '')).toLowerCase();
    if (/gemini[-_\s]?4|neon|carbon|hydrogen|argon|helium/.test(s)) return 0;
    if (/gemini/.test(s)) return 1;
    if (/claude/.test(s)) return 2;
    return 3;
  }

  function render() {
    const st = APD.state.get();
    const prefs = st.preferences;
    const isEn = APD.i18n.getLang() === 'en';
    const esc = APD.icons.esc;
    const ico = APD.icons.icon;
    const pricing = st.pricing || {};
    const officialRoot = pricing.official || {};
    const officialModels = (officialRoot.models && typeof officialRoot.models === 'object') ? officialRoot.models : {};
    const overridesRoot = pricing.overrides || {};
    const tier = st.pricingTier || 'standard';
    const ctx = st.pricingContext || 'short';
    const tierOverrides = (overridesRoot[tier] && typeof overridesRoot[tier] === 'object') ? overridesRoot[tier] : {};
    const editing = Boolean(st.pricingEditing);

    const modelNames = Array.from(new Set(Object.keys(officialModels).concat(Object.keys(tierOverrides)))).sort(function (a, b) {
      const wa = modelSortWeight(a, officialModels[a]);
      const wb = modelSortWeight(b, officialModels[b]);
      if (wa !== wb) return wa - wb;
      return a.localeCompare(b);
    });
    const checkedLabel = pricing.checkedAt ? APD.i18n.fmtTime(pricing.checkedAt) : (isEn ? 'Not synced yet' : '尚未同步');

    let html = '<div class="line filters">' +
      '<div><b style="font-size:17px">' + esc(APD.i18n.t('prices.title', { currency: prefs.currency })) + '</b>' +
      '<small style="display:block">' + esc(prefs.pricingBasis === 'official' ? APD.i18n.t('prices.source.official') : APD.i18n.t('prices.source.custom')) +
      ' · ' + esc(checkedLabel) + (prefs.currency === 'CNY' ? ' · 1 USD = ¥' + Number(prefs.fxRate || 7.2).toFixed(2) : '') + '</small></div>' +
      '<div class="actions">' +
      '<button type="button" class="pill" data-price-refresh>' + ico('refresh', 14) + '<span>' + esc(APD.i18n.t('prices.refresh')) + '</span></button>' +
      (editing
        ? '<button type="button" class="primary" data-price-save>' + esc(APD.i18n.t('prices.save')) + '</button>' +
          '<button type="button" class="pill" data-price-cancel>' + esc(APD.i18n.t('prices.cancelEdit')) + '</button>'
        : '<button type="button" class="pill" data-price-edit>' + esc(APD.i18n.t('prices.edit')) + '</button>') +
      '</div></div>';

    // Tier & Context Selectors
    html += '<div class="price-options">' +
      '<div class="price-choice"><small>' + (isEn ? 'Tier / Speed' : '速率档位') + '</small>' +
      '<div class="segments" role="group">' +
      TIERS.map(function (tId) {
        return '<button type="button" data-price-tier="' + tId + '" aria-pressed="' + (tier === tId) + '">' + esc(APD.i18n.t('prices.tier.' + tId)) + '</button>';
      }).join('') +
      '</div></div>' +
      '<div class="price-choice"><small>' + (isEn ? 'Context Length' : '上下文长度') + '</small>' +
      '<div class="segments" role="group">' +
      '<button type="button" data-price-ctx="short" aria-pressed="' + (ctx === 'short') + '">' + (isEn ? 'Short (≤200K)' : '短上下文') + '</button>' +
      '<button type="button" data-price-ctx="long" aria-pressed="' + (ctx === 'long') + '">' + (isEn ? 'Long (>200K)' : '长上下文') + '</button>' +
      '</div></div></div>';

    // Table / Inline Editor
    html += '<section class="sheet">';
    if (!modelNames.length) {
      html += '<div class="blank"><small>' + esc(APD.i18n.t('common.empty')) + '</small></div>';
    } else {
      html += '<form id="apd-pricing-form"><div class="scroll-x"><table class="' + (editing ? 'rates' : 'official') + '">' +
        '<thead><tr>' +
        '<th>' + esc(APD.i18n.t('prices.col.model')) + '</th>' +
        '<th>' + esc(APD.i18n.t('prices.col.input')) + '</th>' +
        '<th>' + esc(APD.i18n.t('prices.col.output')) + '</th>' +
        '<th>' + esc(APD.i18n.t('prices.col.cacheRead')) + '</th>' +
        '<th>' + esc(APD.i18n.t('prices.col.cacheWrite30m')) + '</th>' +
        '<th>' + esc(APD.i18n.t('prices.col.cacheWrite12h')) + '</th>' +
        '<th>' + (isEn ? 'Source' : '来源') + '</th>' +
        '</tr></thead><tbody>';

      modelNames.forEach(function (name) {
        const entry = officialModels[name];
        const label = (entry && entry.label) || name;
        const offRate = resolveOfficialRates(entry, tier, ctx);
        const ovRate = unpackTuple(tierOverrides[name]);
        const hasOverride = tierOverrides[name] != null && Object.keys(ovRate).some(function (k) { return ovRate[k] !== undefined && ovRate[k] !== null; });
        const active = prefs.pricingBasis === 'official' ? offRate : Object.assign({}, offRate, ovRate);

        const cell = function (field) {
          const val = active[field];
          if (!editing) return '<td>' + esc(formatRate(val, prefs)) + '</td>';
          const raw = ovRate[field] != null ? ovRate[field] : (offRate[field] != null ? offRate[field] : '');
          return '<td><input type="number" step="0.0001" min="0" data-rate data-model="' + esc(name) + '" data-field="' + field + '" value="' + esc(raw) + '" placeholder="USD"></td>';
        };

        html += '<tr>' +
          '<td><b>' + esc(label) + '</b><small>' + (ctx === 'long' ? (isEn ? 'Long context' : '长上下文') : (isEn ? 'Standard context' : '短上下文')) + '</small></td>' +
          cell('input') +
          cell('output') +
          cell('cacheRead') +
          cell('cacheWrite30m') +
          cell('cacheWrite12h') +
          '<td>' + (hasOverride
            ? '<span class="tag">' + esc(APD.i18n.t('prices.source.custom')) + '</span> ' +
              (editing ? '' : '<button type="button" class="text-btn" data-price-reset="' + esc(name) + '">' + esc(APD.i18n.t('common.reset')) + '</button>')
            : '<span class="tag neutral">' + esc(APD.i18n.t('prices.source.official')) + '</span>') + '</td>' +
          '</tr>';
      });

      html += '</tbody></table></div></form>';
    }
    html += '</section>';

    return html;
  }

  APD.views.prices = { render: render };
})();
