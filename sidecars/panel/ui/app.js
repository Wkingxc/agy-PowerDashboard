// AGY PowerDashboard — Unified Panel UI Bootstrapper & Event Delegation Controller.
// Classic script IIFE (plugin:// compatible, zero inline scripts/handlers, 100% CSP safe).
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});

  let dubiasPollTimer = 0;
  let saveClearTimer = 0;
  let draggedChipKey = null;

  function renderHeader() {
    const st = APD.state.get();
    const brandIcon = document.getElementById('apd-brand-icon');
    const refreshBtn = document.getElementById('apd-refresh-btn');
    const connDot = document.getElementById('apd-conn-dot');
    const nav = document.getElementById('apd-nav');

    if (brandIcon && !brandIcon.innerHTML) brandIcon.innerHTML = APD.icons.icon('logo', 20);
    if (refreshBtn) {
      refreshBtn.innerHTML = APD.icons.icon('refresh', 15);
      refreshBtn.setAttribute('aria-busy', st.loading ? 'true' : 'false');
      refreshBtn.title = APD.i18n.t('common.refresh');
    }
    if (connDot) {
      const online = Boolean((st.integration && st.integration.hostConnected) || (st.metrics && st.metrics.connected));
      connDot.className = 'conn-dot' + (online ? ' online' : '');
      connDot.title = online ? APD.i18n.t('common.connected') : APD.i18n.t('common.disconnected');
    }
    if (nav) {
      const dubJob = st.dubias && st.dubias.job;
      const dubBusy = Boolean(dubJob && dubJob.busy);
      nav.querySelectorAll('button[data-tab]').forEach(function (btn) {
        const tab = btn.getAttribute('data-tab');
        const sel = tab === st.tab;
        btn.classList.toggle('selected', sel);
        btn.setAttribute('aria-selected', sel ? 'true' : 'false');
        let label = APD.i18n.t('nav.' + tab);
        if (tab === 'fingerprint' && dubBusy) {
          const stepTxt = dubJob.status === 'scoring'
            ? '···'
            : ((Number(dubJob.step) || 1) + '/' + (Number(dubJob.totalSteps) || 3));
          label += ' ' + stepTxt;
        }
        btn.textContent = label;
      });
    }
  }

  function renderActiveView() {
    const st = APD.state.get();
    const root = document.getElementById('apd-content');
    if (!root) return;
    renderHeader();

    // Preserve search input focus/selection when typing in settings search
    const activeEl = document.activeElement;
    const keepSearchFocus = activeEl && activeEl.id === 'apd-settings-search';
    const selStart = keepSearchFocus ? activeEl.selectionStart : null;
    const selEnd = keepSearchFocus ? activeEl.selectionEnd : null;

    const view = APD.views[st.tab] || APD.views.overview;
    root.innerHTML = view ? view.render() : '';

    if (keepSearchFocus) {
      const nextSearch = document.getElementById('apd-settings-search');
      if (nextSearch) {
        nextSearch.focus();
        if (selStart != null && selEnd != null) {
          try { nextSearch.setSelectionRange(selStart, selEnd); } catch (_) {}
        }
      }
    }
  }

  function flashSave(text, isErr) {
    clearTimeout(saveClearTimer);
    APD.state.set({ saveStatus: text, saveError: Boolean(isErr) }, 'save-status');
    if (text) {
      saveClearTimer = setTimeout(function () {
        APD.state.set({ saveStatus: '', saveError: false }, 'save-status');
      }, 2200);
    }
  }

  async function patchPref(patch) {
    const st = APD.state.get();
    const optimistic = Object.assign({}, st.preferences, patch);
    APD.state.setPreferences(optimistic);
    try {
      const res = await APD.api.patchPreferences(patch);
      if (res && res.preferences) {
        APD.state.setPreferences(res.preferences, res.modifiedKeys);
      }
      if (patch.language) {
        await APD.i18n.load(patch.language);
        renderActiveView();
      }
      flashSave(APD.i18n.t('common.saved'), false);
    } catch (err) {
      flashSave(err.message || APD.i18n.t('common.error'), true);
      APD.state.showToast(err.message || APD.i18n.t('common.error'));
    }
  }

  async function loadTabData(tab) {
    const st = APD.state.get();
    APD.state.set({ loading: true }, 'loading');
    try {
      if (tab === 'overview') {
        const q = { range: st.range, scope: st.preferences.usageScope };
        if (st.range === 'custom') {
          if (st.customFrom) q.from = st.customFrom;
          if (st.customTo) q.to = st.customTo;
        }
        const [ov, met] = await Promise.all([
          APD.api.getOverview(q).catch(function () { return null; }),
          APD.api.getMetrics().catch(function () { return null; }),
        ]);
        APD.state.set({ overview: ov || st.overview, metrics: met || st.metrics });
      } else if (tab === 'session') {
        const [sess, met] = await Promise.all([
          APD.api.getSessions().catch(function () { return null; }),
          APD.api.getMetrics().catch(function () { return null; }),
        ]);
        const targetId = st.selectedSessionId || (sess && sess.activeSessionId) || (sess && sess.sessions && sess.sessions[0] && sess.sessions[0].id) || null;
        let audit = st.sessionAudit;
        if (targetId) {
          audit = await APD.api.getSessionAudit(targetId).catch(function () { return audit; });
        }
        APD.state.set({ sessions: sess || st.sessions, metrics: met || st.metrics, selectedSessionId: targetId, sessionAudit: audit });
      } else if (tab === 'requests') {
        const f = st.requestFilters;
        const logs = await APD.api.getRequestLogs({
          page: f.page,
          pageSize: f.pageSize,
          q: f.q,
          model: f.model,
          session: f.session,
          role: f.role,
          result: f.result,
          range: st.range,
        }).catch(function () { return null; });
        if (logs) APD.state.set({ requestLogs: logs });
      } else if (tab === 'quota') {
        const [met, ov] = await Promise.all([
          APD.api.getMetrics().catch(function () { return null; }),
          APD.api.getOverview({ range: st.range }).catch(function () { return null; }),
        ]);
        APD.state.set({ metrics: met || st.metrics, overview: ov || st.overview });
      } else if (tab === 'fingerprint') {
        const [d, met] = await Promise.all([
          APD.api.getDubias().catch(function () { return null; }),
          APD.api.getMetrics().catch(function () { return null; }),
        ]);
        APD.state.set({ dubias: d || st.dubias, metrics: met || st.metrics });
        if (d) scheduleDubiasPoll(d);
      } else if (tab === 'settings') {
        await loadSettingsGroupData(st.settingsGroup);
      }
    } finally {
      APD.state.set({ loading: false }, 'loaded');
    }
  }

  async function loadSettingsGroupData(group) {
    if (group === 'accounts') {
      const acc = await APD.api.getAccounts().catch(function () { return null; });
      if (acc) APD.state.set({ accounts: acc });
    } else if (group === 'system') {
      const [dbg, mig, integ] = await Promise.all([
        APD.api.getRelaunchDebug().catch(function () { return null; }),
        APD.api.getMigrate().catch(function () { return null; }),
        APD.api.getIntegration().catch(function () { return null; }),
      ]);
      APD.state.set({
        relaunchDebug: dbg || APD.state.get().relaunchDebug,
        migrate: mig || APD.state.get().migrate,
        integration: integ || APD.state.get().integration,
      });
    } else if (group === 'general') {
      const ni = await APD.api.getNativeI18n().catch(function () { return null; });
      if (ni) APD.state.set({ nativeI18n: ni });
    }
  }

  function scheduleDubiasPoll(dubiasPayload) {
    clearTimeout(dubiasPollTimer);
    if (dubiasPayload && dubiasPayload.job && dubiasPayload.job.busy) {
      dubiasPollTimer = setTimeout(async function () {
        const prevBusy = Boolean(APD.state.get().dubias && APD.state.get().dubias.job && APD.state.get().dubias.job.busy);
        const next = await APD.api.getDubias().catch(function () { return null; });
        if (next) {
          APD.state.set({ dubias: next });
          if (prevBusy && next.job && !next.job.busy) {
            if (next.job.status === 'done' && next.job.result) {
              const top = next.job.result.rows && next.job.result.rows[0];
              const msg = APD.i18n.getLang() === 'en'
                ? 'Fingerprint done: ' + (top ? (top.name || top.model) : next.job.result.decision)
                : '指纹检测完成：' + (top ? (top.name || top.model) : next.job.result.decision);
              APD.state.showToast(msg);
            } else if (next.job.error && next.job.status === 'error') {
              APD.state.showToast(next.job.error);
            }
          }
          scheduleDubiasPoll(next);
        } else {
          // Transient sidecar hiccup or restart: keep retrying so we seamlessly reconnect & resume!
          dubiasPollTimer = setTimeout(function () {
            void syncDubiasBackground();
          }, 2500);
        }
      }, 1500);
    }
  }

  async function syncDubiasBackground() {
    const d = await APD.api.getDubias().catch(function () { return null; });
    if (!d) return;
    APD.state.set({ dubias: d });
    scheduleDubiasPoll(d);
  }

  function navigate(tab, group) {
    const patch = {};
    if (tab && APD.state.TABS.indexOf(tab) !== -1) patch.tab = tab;
    if (group && APD.state.SETTINGS_GROUPS.indexOf(group) !== -1) {
      patch.settingsGroup = group;
      patch.settingsFilter = 'group';
      patch.settingsQuery = '';
    }
    if (APD.views.settings) APD.views.settings.setConfirmReset(false);
    APD.state.set(patch, 'navigate');
    APD.state.updateHash();
    loadTabData(APD.state.get().tab);
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      APD.state.showToast(APD.i18n.t('common.copied'));
    } catch (_) {
      APD.state.showToast(APD.i18n.t('common.error'));
    }
  }

  function bindEvents() {
    // Top navigation
    const nav = document.getElementById('apd-nav');
    if (nav) {
      nav.addEventListener('click', function (e) {
        const btn = e.target.closest('button[data-tab]');
        if (!btn) return;
        navigate(btn.getAttribute('data-tab'));
      });
    }

    const refreshBtn = document.getElementById('apd-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        loadTabData(APD.state.get().tab);
      });
    }

    // Keyboard Ctrl+F inside settings focuses settings search
    window.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (APD.state.get().tab === 'settings') {
          const input = document.getElementById('apd-settings-search');
          if (input) {
            e.preventDefault();
            input.focus();
            input.select();
          }
        }
      }
    });

    // Deep linking via postMessage from host/sidebar-shell.js and host/inline-bar.js
    window.addEventListener('message', function (e) {
      const msg = e && e.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'apd:navigate' || msg.type === 'apd-navigate' || msg.type === 'navigate') {
        navigate(msg.tab, msg.group || msg.settingsGroup);
      } else if (msg.type === 'apd:theme' && (msg.theme === 'dark' || msg.theme === 'light')) {
        if (APD.state.get().preferences.themeMode === 'auto') {
          document.documentElement.setAttribute('data-apd-theme', msg.theme);
        }
      }
    });

    window.addEventListener('hashchange', function () {
      const link = APD.state.parseDeepLink();
      if (link.tab) navigate(link.tab, link.settingsGroup);
    });

    const content = document.getElementById('apd-content');
    if (!content) return;

    // Click delegation
    content.addEventListener('click', async function (e) {
      const el = e.target.closest('[data-ov-heat],[data-sess-pick],[data-ctx-mode],[data-audit-tab],[data-req-row],[data-req-close],[data-req-page],[data-quota-as],[data-quota-time],[data-quota-refresh],[data-settings-group],[data-settings-modified],[data-clear-settings],[data-reset-group-ask],[data-reset-group-cancel],[data-reset-group-confirm],[data-pref-reset],[data-pref-chip],[data-chip-move],[data-wp-clear],[data-dubias-action],[data-dubias-pick],[data-dubias-manual-gen],[data-dubias-manual-score],[data-copy-text],[data-account-switch],[data-debug-relaunch],[data-run-migrate],[data-portable-copy],[data-portable-import],[data-check-updates],[data-open-release]');
      if (!el) return;
      const st = APD.state.get();

      if (el.hasAttribute('data-ov-heat')) {
        APD.state.set({ heatmapMetric: el.getAttribute('data-ov-heat') });
      } else if (el.hasAttribute('data-sess-pick')) {
        const sid = el.getAttribute('data-sess-pick');
        APD.state.set({ selectedSessionId: sid });
        const audit = await APD.api.getSessionAudit(sid).catch(function () { return null; });
        if (audit) APD.state.set({ sessionAudit: audit });
      } else if (el.hasAttribute('data-ctx-mode')) {
        APD.state.set({ contextViewMode: el.getAttribute('data-ctx-mode') });
      } else if (el.hasAttribute('data-audit-tab')) {
        APD.state.set({ auditTab: el.getAttribute('data-audit-tab') });
      } else if (el.hasAttribute('data-req-row')) {
        const id = el.getAttribute('data-req-row');
        APD.state.set({ selectedRequestId: st.selectedRequestId === id ? null : id });
      } else if (el.hasAttribute('data-req-close')) {
        APD.state.set({ selectedRequestId: null });
      } else if (el.hasAttribute('data-req-page')) {
        const nextF = Object.assign({}, st.requestFilters, { page: Number(el.getAttribute('data-req-page')) || 1 });
        APD.state.set({ requestFilters: nextF });
        loadTabData('requests');
      } else if (el.hasAttribute('data-quota-as')) {
        APD.state.set({ quotaDisplayAs: el.getAttribute('data-quota-as') });
      } else if (el.hasAttribute('data-quota-time')) {
        APD.state.set({ quotaTimeMode: el.getAttribute('data-quota-time') });
      } else if (el.hasAttribute('data-quota-refresh')) {
        loadTabData('quota');
      } else if (el.hasAttribute('data-dubias-pick')) {
        const picked = el.getAttribute('data-dubias-pick') || '';
        try { localStorage.setItem('apd-dubias-model', picked); } catch (_) {}
        APD.state.set({ dubiasSelectedModel: picked, dubiasCustomModel: '' });
      } else if (el.hasAttribute('data-settings-group')) {
        const grp = el.getAttribute('data-settings-group');
        APD.views.settings.setConfirmReset(false);
        APD.state.set({ settingsGroup: grp, settingsFilter: 'group', settingsQuery: '' });
        APD.state.updateHash();
        loadSettingsGroupData(grp);
      } else if (el.hasAttribute('data-settings-modified')) {
        APD.views.settings.setConfirmReset(false);
        APD.state.set({ settingsFilter: 'modified', settingsQuery: '' });
      } else if (el.hasAttribute('data-clear-settings')) {
        APD.state.set({ settingsQuery: '', settingsFilter: 'group' });
      } else if (el.hasAttribute('data-reset-group-ask')) {
        APD.views.settings.setConfirmReset(true);
        renderActiveView();
      } else if (el.hasAttribute('data-reset-group-cancel')) {
        APD.views.settings.setConfirmReset(false);
        renderActiveView();
      } else if (el.hasAttribute('data-reset-group-confirm')) {
        const grp = el.getAttribute('data-reset-group-confirm');
        APD.views.settings.setConfirmReset(false);
        try {
          const res = await APD.api.putPreferences({ action: 'resetGroup', group: grp });
          if (res && res.preferences) APD.state.setPreferences(res.preferences, res.modifiedKeys);
          flashSave(APD.i18n.t('common.saved'), false);
        } catch (err) { flashSave(err.message, true); }
      } else if (el.hasAttribute('data-pref-reset')) {
        const key = el.getAttribute('data-pref-reset');
        const def = APD.state.DEFAULT_PREFERENCES[key];
        const patch = {};
        patch[key] = Array.isArray(def) ? def.slice() : (def && typeof def === 'object' ? Object.assign({}, def) : def);
        if (key === 'barOrder') patch.barHidden = [];
        patchPref(patch);
      } else if (el.hasAttribute('data-pref-chip')) {
        const key = el.getAttribute('data-pref-chip');
        const val = el.getAttribute('data-chip-val');
        const cur = Array.isArray(st.preferences[key]) ? st.preferences[key].slice() : [];
        const idx = cur.indexOf(val);
        if (idx === -1) cur.push(val); else cur.splice(idx, 1);
        const patch = {};
        patch[key] = cur;
        patchPref(patch);
      } else if (el.hasAttribute('data-chip-move')) {
        const key = el.getAttribute('data-chip-move');
        const dir = Number(el.getAttribute('data-dir'));
        const order = st.preferences.barOrder.slice();
        const idx = order.indexOf(key);
        const nextIdx = idx + dir;
        if (idx !== -1 && nextIdx >= 0 && nextIdx < order.length) {
          const tmp = order[idx];
          order[idx] = order[nextIdx];
          order[nextIdx] = tmp;
          patchPref({ barOrder: order });
        }
      } else if (el.hasAttribute('data-wp-clear')) {
        try {
          await APD.api.deleteWallpaper();
          patchPref({ panelWallpaper: Object.assign({}, st.preferences.panelWallpaper, { type: 'none', rev: 0 }) });
        } catch (err) { APD.state.showToast(err.message); }
      } else if (el.hasAttribute('data-dubias-action')) {
        const action = el.getAttribute('data-dubias-action');
        try {
          const body = { action: action };
          if (action === 'start') {
            const customId = (st.dubiasCustomModel || '').trim();
            const pickedId = (st.dubiasSelectedModel || '').trim();
            const targetModel = customId || pickedId;
            if (targetModel) {
              body.model = targetModel;
              const list = (st.dubias && Array.isArray(st.dubias.models)) ? st.dubias.models : [];
              const hit = list.find(function (m) { return m.id === targetModel; });
              if (hit && hit.label) body.modelLabel = hit.label;
            }
          }
          const res = await APD.api.postDubias(body);
          APD.state.set({ dubias: res });
          scheduleDubiasPoll(res);
        } catch (err) { APD.state.showToast(err.message); }
      } else if (el.hasAttribute('data-dubias-manual-gen')) {
        try {
          const res = await APD.api.postDubias({ action: 'manual-challenges' });
          const chs = (res.manualFallback && res.manualFallback.challenges) || res.challenges || [];
          APD.state.set({ dubiasManual: Object.assign({}, st.dubiasManual, { challenges: chs, answers: ['', '', ''], result: null, error: null }) });
        } catch (err) { APD.state.showToast(err.message); }
      } else if (el.hasAttribute('data-dubias-manual-score')) {
        try {
          const body = { action: 'manual-score', answers: st.dubiasManual.answers };
          if (st.dubiasManual.label && st.dubiasManual.label.trim()) {
            body.modelLabel = st.dubiasManual.label.trim();
          }
          const res = await APD.api.postDubias(body);
          const scored = (res.job && res.job.result) || (res.manualFallback && res.manualFallback.result) || res.result || null;
          APD.state.set({
            dubias: res,
            dubiasManual: Object.assign({}, st.dubiasManual, { result: scored, error: null }),
          });
        } catch (err) {
          APD.state.set({ dubiasManual: Object.assign({}, st.dubiasManual, { error: err.message }) });
        }
      } else if (el.hasAttribute('data-copy-text')) {
        copyToClipboard(el.getAttribute('data-copy-text'));
      } else if (el.hasAttribute('data-account-switch')) {
        try {
          const res = await APD.api.postAccounts({ action: 'switch', accountId: el.getAttribute('data-account-switch') });
          APD.state.set({ accounts: res });
          APD.state.showToast(APD.i18n.t('common.saved'));
        } catch (err) { APD.state.showToast(err.message); }
      } else if (el.hasAttribute('data-debug-relaunch')) {
        try {
          const res = await APD.api.triggerRelaunchDebug();
          APD.state.set({ relaunchDebug: res });
          APD.state.showToast(APD.i18n.t('common.saved'));
        } catch (err) { APD.state.showToast(err.message); }
      } else if (el.hasAttribute('data-run-migrate')) {
        try {
          const res = await APD.api.runMigrate();
          APD.state.set({ migrate: res });
          const prefRes = await APD.api.getPreferences().catch(function () { return null; });
          if (prefRes && prefRes.preferences) APD.state.setPreferences(prefRes.preferences, prefRes.modifiedKeys);
          APD.state.showToast(APD.i18n.t('migrate.done', { count: (res.importedKeys || []).length }));
        } catch (err) { APD.state.showToast(err.message); }
      } else if (el.hasAttribute('data-portable-copy')) {
        try {
          const res = await APD.api.putPreferences({ action: 'export' });
          const payload = res.export || res.portable || res;
          await copyToClipboard(JSON.stringify(payload, null, 2));
        } catch (err) { APD.state.showToast(err.message); }
      } else if (el.hasAttribute('data-check-updates')) {
        try {
          const res = await APD.api.postIntegration({ action: 'checkUpdates' });
          APD.state.set({ integration: res });
          const upd = res && res.update;
          if (upd && upd.hasUpdate) {
            const ack = await APD.api.postIntegration({ action: 'acknowledgeUpdate', version: upd.latestVersion }).catch(function () { return null; });
            if (ack) APD.state.set({ integration: ack });
            APD.state.showToast(APD.i18n.getLang() === 'en' ? 'Update available: v' + upd.latestVersion : '发现新版本：v' + upd.latestVersion);
          } else if (upd && upd.error) {
            APD.state.showToast(APD.i18n.getLang() === 'en' ? 'Update check failed' : '检查更新失败：' + upd.error);
          } else {
            APD.state.showToast(APD.i18n.getLang() === 'en' ? 'Already up to date' : '当前已是最新版本');
          }
        } catch (err) { APD.state.showToast(err.message); }
      } else if (el.hasAttribute('data-apply-update')) {
        const ver = el.getAttribute('data-release-ver') || null;
        APD.state.set({ updateApplying: true });
        try {
          if (ver) {
            await APD.api.postIntegration({ action: 'acknowledgeUpdate', version: ver }).catch(function () {});
          }
          const res = await APD.api.postIntegration({ action: 'applyUpdate' });
          APD.state.set({ integration: res, updateApplying: false });
          const upd = res && res.update;
          if (upd && upd.needsRestart) {
            APD.state.showToast(
              APD.i18n.getLang() === 'en'
                ? 'Updated to v' + upd.installedVersion + '. Restart Antigravity to take effect.'
                : '已覆盖更新至 v' + upd.installedVersion + '，请重启 Antigravity 生效'
            );
          } else if (upd && upd.error) {
            APD.state.showToast(APD.i18n.getLang() === 'en' ? 'Update failed: ' + upd.error : '更新失败：' + upd.error);
          }
        } catch (err) {
          APD.state.set({ updateApplying: false });
          APD.state.showToast(err.message);
        }
      } else if (el.hasAttribute('data-open-release')) {
        const url = el.getAttribute('data-open-release');
        const ver = el.getAttribute('data-release-ver') || null;
        APD.api.postIntegration({ action: 'acknowledgeUpdate', version: ver }).then(function (ack) {
          if (ack) APD.state.set({ integration: ack });
        }).catch(function () {});
        if (url) {
          try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (_) {}
        }
      } else if (el.hasAttribute('data-portable-import')) {
        const ta = document.getElementById('apd-portable-input');
        if (!ta || !ta.value.trim()) return;
        try {
          const res = await APD.api.putPreferences({ action: 'import', data: ta.value.trim() });
          if (res && res.preferences) APD.state.setPreferences(res.preferences, res.modifiedKeys);
          ta.value = '';
          APD.state.showToast(APD.i18n.t('common.saved'));
        } catch (err) { APD.state.showToast(err.message); }
      }
    });

    // Change & Input delegation
    content.addEventListener('change', async function (e) {
      const target = e.target;
      const st = APD.state.get();

      if (target.hasAttribute('data-ov-range')) {
        APD.state.set({ range: target.value });
        loadTabData('overview');
      } else if (target.hasAttribute('data-dubias-model')) {
        const picked = target.value || '';
        try { localStorage.setItem('apd-dubias-model', picked); } catch (_) {}
        APD.state.set({ dubiasSelectedModel: picked, dubiasCustomModel: '' });
      } else if (target.hasAttribute('data-ov-from')) {
        APD.state.set({ customFrom: target.value });
        if (st.customTo) loadTabData('overview');
      } else if (target.hasAttribute('data-ov-to')) {
        APD.state.set({ customTo: target.value });
        if (st.customFrom) loadTabData('overview');
      } else if (target.hasAttribute('data-sess-select')) {
        const sid = target.value;
        APD.state.set({ selectedSessionId: sid });
        if (sid) {
          const audit = await APD.api.getSessionAudit(sid).catch(function () { return null; });
          if (audit) APD.state.set({ sessionAudit: audit });
        }
      } else if (target.hasAttribute('data-req-filter')) {
        const k = target.getAttribute('data-req-filter');
        const nextF = Object.assign({}, st.requestFilters, { page: 1 });
        nextF[k] = target.value;
        APD.state.set({ requestFilters: nextF });
        loadTabData('requests');
      } else if (target.hasAttribute('data-pref-key')) {
        const key = target.getAttribute('data-pref-key');
        const val = target.type === 'checkbox' ? Boolean(target.checked) : target.value;
        const patch = {};
        patch[key] = val;
        await patchPref(patch);
        if (key === 'accountSwitcher') loadSettingsGroupData('accounts');
      } else if (target.hasAttribute('data-pref-num')) {
        const key = target.getAttribute('data-pref-num');
        const num = Number(target.value);
        if (Number.isFinite(num) && num > 0) {
          const patch = {};
          patch[key] = num;
          patchPref(patch);
        }
      } else if (target.hasAttribute('data-chip-vis')) {
        const chipKey = target.getAttribute('data-chip-vis');
        const hidden = new Set(st.preferences.barHidden || []);
        if (target.checked) hidden.delete(chipKey); else hidden.add(chipKey);
        if (hidden.size < st.preferences.barOrder.length) {
          patchPref({ barHidden: Array.from(hidden) });
        }
      } else if (target.hasAttribute('data-bar-color')) {
        const colorKey = target.getAttribute('data-bar-color');
        const nextColors = Object.assign({}, st.preferences.barColors || {});
        nextColors[colorKey] = target.value;
        patchPref({ barColors: nextColors });
      } else if (target.hasAttribute('data-wp-mode')) {
        const v = target.value;
        const cur = Object.assign({}, st.preferences.panelWallpaper || {});
        if (v === 'none') {
          patchPref({ panelWallpaper: { type: 'none', scrim: cur.scrim || 68, blur: cur.blur || 4, cardOpacity: cur.cardOpacity || 82, rev: 0 } });
        } else if (v.indexOf('preset:') === 0) {
          patchPref({ panelWallpaper: { type: 'preset', id: v.slice(7), scrim: cur.scrim || 68, blur: cur.blur || 4, cardOpacity: cur.cardOpacity || 82, rev: 0 } });
        } else if (v === 'custom') {
          patchPref({ panelWallpaper: { type: 'custom', scrim: cur.scrim || 68, blur: cur.blur || 4, cardOpacity: cur.cardOpacity || 82, rev: cur.rev || 1 } });
        }
      } else if (target.hasAttribute('data-wp-range')) {
        const field = target.getAttribute('data-wp-range');
        const nextWp = Object.assign({}, st.preferences.panelWallpaper || {});
        nextWp[field] = Number(target.value);
        patchPref({ panelWallpaper: nextWp });
      } else if (target.hasAttribute('data-wp-upload')) {
        const file = target.files && target.files[0];
        if (!file) return;
        try {
          const res = await APD.api.uploadWallpaper(file);
          const cur = st.preferences.panelWallpaper || {};
          patchPref({
            panelWallpaper: {
              type: 'custom',
              scrim: cur.scrim || 68,
              blur: cur.blur || 4,
              cardOpacity: cur.cardOpacity || 82,
              rev: (res && res.rev) || Date.now(),
            },
          });
        } catch (err) { APD.state.showToast(err.message); }
      }
    });

    // Live input delegation (settings search, requests search, dubias manual answers)
    let reqSearchTimer = 0;
    content.addEventListener('input', function (e) {
      const target = e.target;
      const st = APD.state.get();
      if (target.hasAttribute('data-settings-search')) {
        APD.state.set({ settingsQuery: target.value });
      } else if (target.hasAttribute('data-req-q')) {
        const nextF = Object.assign({}, st.requestFilters, { q: target.value, page: 1 });
        APD.state.set({ requestFilters: nextF }, 'silent');
        clearTimeout(reqSearchTimer);
        reqSearchTimer = setTimeout(function () { loadTabData('requests'); }, 220);
      } else if (target.hasAttribute('data-dubias-ans')) {
        const idx = Number(target.getAttribute('data-dubias-ans'));
        const nextAns = st.dubiasManual.answers.slice();
        nextAns[idx] = target.value;
        st.dubiasManual.answers = nextAns;
      } else if (target.hasAttribute('data-dubias-custom-model')) {
        st.dubiasCustomModel = target.value;
      } else if (target.hasAttribute('data-dubias-manual-label')) {
        st.dubiasManual.label = target.value;
      }
    });

    // Instant 0ms custom tooltip for heatmap cells + dismiss-on-focus for update button
    const heatTip = document.getElementById('apd-heat-tip');
    let heatTipAnchor = null;
    function hideHeatTip() {
      heatTipAnchor = null;
      if (heatTip) {
        heatTip.classList.remove('visible');
        heatTip.hidden = true;
      }
    }
    function showHeatTip(target) {
      if (!heatTip || !target) return;
      const title = target.getAttribute('data-heat-tip') || '';
      const sub = target.getAttribute('data-heat-sub') || '';
      if (!title && !sub) return;
      heatTipAnchor = target;
      heatTip.innerHTML = '<b>' + APD.icons.esc(sub || title) + '</b>' + (sub && title ? '<small>' + APD.icons.esc(title) + '</small>' : '');
      heatTip.hidden = false;
      const rect = target.getBoundingClientRect();
      const tipRect = heatTip.getBoundingClientRect();
      const vw = window.innerWidth || 960;
      const left = Math.max(8, Math.min(vw - tipRect.width - 8, rect.left + rect.width / 2 - tipRect.width / 2));
      const top = rect.top >= tipRect.height + 10 ? rect.top - tipRect.height - 8 : rect.bottom + 8;
      heatTip.style.left = Math.round(left) + 'px';
      heatTip.style.top = Math.round(top) + 'px';
      heatTip.classList.add('visible');
    }

    content.addEventListener('pointerover', function (e) {
      const cell = e.target.closest('[data-heat-tip]');
      if (cell) {
        if (cell !== heatTipAnchor) showHeatTip(cell);
        return;
      }
      if (heatTipAnchor) hideHeatTip();

      const updBtn = e.target.closest('[data-check-updates],[data-apply-update],[data-open-release]');
      if (updBtn) {
        const curUpd = APD.state.get().integration && APD.state.get().integration.update;
        if (curUpd && curUpd.showBadge) {
          APD.api.postIntegration({ action: 'acknowledgeUpdate', version: curUpd.latestVersion }).then(function (ack) {
            if (ack) APD.state.set({ integration: ack });
          }).catch(function () {});
        }
      }
    });
    content.addEventListener('pointerleave', hideHeatTip);
    const scroller = document.getElementById('apd-scroll');
    if (scroller) scroller.addEventListener('scroll', hideHeatTip, { passive: true });

    // Re-attach to any running/resumed Dubias job whenever the panel becomes visible again
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        void syncDubiasBackground();
      }
    });
    window.addEventListener('focus', function () {
      void syncDubiasBackground();
    });

    // Drag-and-drop chip reordering inside Settings -> Bar
    content.addEventListener('dragstart', function (e) {
      const item = e.target.closest('[data-chip-drag]');
      if (!item) return;
      draggedChipKey = item.getAttribute('data-chip-drag');
      item.classList.add('dragging');
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    content.addEventListener('dragover', function (e) {
      const item = e.target.closest('[data-chip-drag]');
      if (!item || !draggedChipKey) return;
      e.preventDefault();
      item.classList.add('drag-over');
    });
    content.addEventListener('dragleave', function (e) {
      const item = e.target.closest('[data-chip-drag]');
      if (item) item.classList.remove('drag-over');
    });
    content.addEventListener('drop', function (e) {
      const item = e.target.closest('[data-chip-drag]');
      if (!item || !draggedChipKey) return;
      e.preventDefault();
      item.classList.remove('drag-over');
      const targetKey = item.getAttribute('data-chip-drag');
      if (targetKey === draggedChipKey) return;
      const order = APD.state.get().preferences.barOrder.slice();
      const fromIdx = order.indexOf(draggedChipKey);
      const toIdx = order.indexOf(targetKey);
      if (fromIdx !== -1 && toIdx !== -1) {
        order.splice(fromIdx, 1);
        order.splice(toIdx, 0, draggedChipKey);
        patchPref({ barOrder: order });
      }
      draggedChipKey = null;
    });
    content.addEventListener('dragend', function () {
      draggedChipKey = null;
      content.querySelectorAll('.dragging,.drag-over').forEach(function (n) {
        n.classList.remove('dragging', 'drag-over');
      });
    });
  }

  async function init() {
    APD.state.subscribe(function (_, reason) {
      if (reason !== 'silent') renderActiveView();
    });

    const link = APD.state.parseDeepLink();
    if (link.tab) {
      APD.state.set({
        tab: link.tab,
        settingsGroup: link.settingsGroup || 'general',
      }, 'init-link');
    }

    bindEvents();
    renderActiveView();

    const [prefRes, integRes] = await Promise.all([
      APD.api.getPreferences().catch(function () { return null; }),
      APD.api.getIntegration().catch(function () { return null; }),
    ]);

    if (prefRes && prefRes.preferences) {
      APD.state.setPreferences(prefRes.preferences, prefRes.modifiedKeys);
      const rawRange = prefRes.preferences.defaultRange || '7d';
      const normalizedRange = (rawRange === '24h' || rawRange === 'today')
        ? '24h'
        : (rawRange === '30d' || rawRange === 'month' || rawRange === '90d')
          ? '30d'
          : rawRange === 'all'
            ? 'all'
            : '7d';
      APD.state.set({ range: normalizedRange }, 'init-range');
    }
    if (integRes) APD.state.set({ integration: integRes });

    await APD.i18n.load(APD.state.get().preferences.language);
    renderActiveView();
    await loadTabData(APD.state.get().tab);
    if (APD.state.get().tab !== 'fingerprint') {
      void syncDubiasBackground();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
