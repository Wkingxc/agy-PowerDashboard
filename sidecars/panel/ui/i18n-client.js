// Trilingual runtime i18n lookup + formatting helpers registered on window.APD.i18n.
(function () {
  'use strict';
  const APD = (window.APD = window.APD || {});

  const FALLBACK_ZH = {
    'app.name': 'AGY PowerDashboard',
    'nav.overview': '概览',
    'nav.session': '会话',
    'nav.requests': '请求',
    'nav.quota': '额度',
    'nav.prices': '价格',
    'nav.settings': '设置',
    'common.save': '保存',
    'common.saved': '已保存',
    'common.cancel': '取消',
    'common.confirm': '确认',
    'common.reset': '重置',
    'common.refresh': '刷新',
    'common.copy': '复制',
    'common.copied': '已复制',
    'common.import': '导入',
    'common.export': '导出',
    'common.apply': '应用',
    'common.clear': '清空',
    'common.loading': '加载中…',
    'common.empty': '暂无数据',
    'common.error': '发生错误',
    'common.enabled': '已启用',
    'common.disabled': '已关闭',
    'common.connected': '已连接',
    'common.disconnected': '未连接',
    'overview.totalTokens': '累计 Token',
    'overview.estimatedCost': '估算费用',
    'overview.cacheSaved': '缓存约省',
    'overview.cacheHitRate': '缓存命中',
    'overview.requests': '请求次数',
    'overview.dailyHeatmap': '用量热力图',
    'overview.modelBreakdown': '模型分布',
    'overview.projectBreakdown': '项目用量',
    'overview.quotaStrip': '剩余额度',
    'session.title': '会话上下文审计',
    'session.composition': '上下文构成',
    'session.turns': '轮次明细',
    'session.live': '运行中会话',
    'session.selectPrompt': '请选择一个会话以查看上下文分解',
    'requests.title': '请求日志',
    'requests.searchPlaceholder': '搜索模型、项目或会话',
    'requests.time': '时间',
    'requests.model': '模型',
    'requests.input': '输入',
    'requests.output': '输出',
    'requests.cached': '缓存读取',
    'requests.speed': '吞吐速度',
    'requests.cost': '费用',
    'quota.title': '额度与周期预测',
    'quota.weekly': '周限额',
    'quota.session': '5 小时窗口',
    'quota.resetAt': '重置时间',
    'quota.forecast': '耗尽预测',
    'quota.refreshNow': '立即刷新额度',
    'prices.title': '每百万 Token 单价 ({currency})',
    'prices.refresh': '重新拉取价格',
    'prices.edit': '自定义单价',
    'prices.save': '保存单价',
    'prices.cancelEdit': '取消编辑',
    'prices.tier.standard': '标准',
    'prices.tier.fast': '快速',
    'prices.tier.ultrafast': '超快速',
    'prices.tier.batch': '批处理',
    'prices.tier.flex': '弹性处理',
    'prices.col.model': '模型',
    'prices.col.input': '输入',
    'prices.col.output': '输出',
    'prices.col.cacheRead': '缓存读取',
    'prices.col.cacheWrite30m': '写入 30 分钟',
    'prices.col.cacheWrite12h': '写入 12 小时',
    'prices.source.custom': '自定义',
    'prices.source.official': '官方价',
    'bar.speed': '速度',
    'bar.context': '上下文',
    'bar.cache': '缓存',
    'bar.quota': '额度',
    'bar.preview': '状态栏实时预览',
    'bar.rounds': '{count} 轮',
    'bar.weeklyRemaining': '周剩余 {percent}%',
    'settings.title': '设置',
    'settings.searchPlaceholder': '搜索设置',
    'settings.modified': '已修改',
    'settings.resetGroup': '恢复本组默认',
    'settings.resetConfirm': '本组的修改将恢复为默认值。',
    'settings.noMatch': '没有匹配的设置',
    'settings.allDefault': '所有设置均为默认值',
    'settings.group.general': '常规与外观',
    'settings.group.bar': '状态栏与浮窗',
    'settings.group.usage': '用量与费用',
    'settings.group.model': '模型检测',
    'settings.group.accounts': '账号管理',
    'settings.group.system': '系统与维护',
    'settings.section.appearance': '界面与主题',
    'settings.section.localization': '宿主语言与本地化',
    'settings.section.behavior': '交互行为',
    'settings.section.layout': '布局与位置',
    'settings.section.chips': '指标与排序',
    'settings.section.colors': '配色与缓存分层',
    'settings.section.extras': '附加浮窗与入口',
    'settings.section.stats': '统计范围与格式',
    'settings.section.cost': '费用与汇率',
    'settings.section.quota': '额度拉取与预测',
    'settings.section.detection': 'Dubias · 模型指纹检测',
    'settings.section.localAccounts': '本机手动账号切换',
    'settings.section.debug': '调试端口与重启',
    'settings.section.migration': '配置迁移与备份',
    'settings.section.updates': '版本与更新',
    'dubias.start': '开始检测',
    'dubias.stop': '停止检测',
    'dubias.sampling': '采样 {step} / 3',
    'dubias.loadingBank': '正在加载参考库…',
    'dubias.candidate': '候选模型',
    'dubias.score': '分数',
    'dubias.weight': '相对权重',
    'dubias.decision.scored': '候选模型排名',
    'dubias.decision.partial': '有效样本不足，仅显示初步排名。',
    'dubias.decision.unscorable': '有效数字不足，无法评分。',
    'dubias.decision.not_model': '序列特征异常，无法判断。',
    'dubias.privacyNote': '仅发送数字题，不附带当前对话。回答在本机评分，不上传聊天记录。',
    'accounts.compliance': '合规声明：本功能默认关闭，仅支持用户显式触发的本机手动切换，不收集、上传或自动化绕过登录。',
    'migrate.title': '从旧版 antigravity-pulse 一键迁移',
    'migrate.detected': '检测到旧版 antigravity-pulse 配置，可无损导入偏好与壁纸。',
    'migrate.notFound': '未检测到旧版 antigravity-pulse 配置。',
    'migrate.action': '一键迁移配置',
    'migrate.done': '迁移完成：已导入 {count} 项偏好设置。',
    'portable.title': '便携配置导出 / 导入',
    'portable.hint': '仅包含界面与统计偏好（JSON），不含账号、凭据或对话内容。',
    'portable.copyJson': '复制配置 JSON',
    'portable.importJson': '导入配置 JSON',
    'debug.portStatus': '调试端口状态 ({port})',
    'debug.relaunch': '一键带调试端口重启',
  };

  const FALLBACK_EN = {
    'app.name': 'AGY PowerDashboard',
    'nav.overview': 'Overview',
    'nav.session': 'Session',
    'nav.requests': 'Requests',
    'nav.quota': 'Quota',
    'nav.prices': 'Prices',
    'nav.settings': 'Settings',
    'common.save': 'Save',
    'common.saved': 'Saved',
    'common.cancel': 'Cancel',
    'common.confirm': 'Confirm',
    'common.reset': 'Reset',
    'common.refresh': 'Refresh',
    'common.copy': 'Copy',
    'common.copied': 'Copied',
    'common.import': 'Import',
    'common.export': 'Export',
    'common.loading': 'Loading…',
    'common.empty': 'No data yet',
    'common.connected': 'Connected',
    'common.disconnected': 'Disconnected',
    'settings.title': 'Settings',
    'settings.searchPlaceholder': 'Search settings',
    'settings.modified': 'Modified',
    'settings.resetGroup': 'Reset Group Defaults',
    'settings.resetConfirm': 'Changes in this group will be restored to defaults.',
    'settings.group.general': 'General & Appearance',
    'settings.group.bar': 'Status Bar & Popover',
    'settings.group.usage': 'Usage & Cost',
    'settings.group.model': 'Model Detection',
    'settings.group.accounts': 'Accounts',
    'settings.group.system': 'System & Maintenance',
  };

  let currentLang = 'zh-CN';
  let catalog = { 'zh-CN': Object.assign({}, FALLBACK_ZH), en: Object.assign({}, FALLBACK_EN), 'zh-TW': Object.assign({}, FALLBACK_ZH) };

  async function load(lang) {
    if (lang) currentLang = lang;
    try {
      const res = await fetch('/i18n.json?lang=' + encodeURIComponent(currentLang), { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object') {
          if (data.messages && typeof data.messages === 'object') {
            catalog[currentLang] = Object.assign({}, currentLang === 'en' ? FALLBACK_EN : FALLBACK_ZH, data.messages);
          } else if (data['zh-CN'] || data.en) {
            if (data['zh-CN']) catalog['zh-CN'] = Object.assign({}, FALLBACK_ZH, data['zh-CN']);
            if (data.en) catalog.en = Object.assign({}, FALLBACK_EN, data.en);
            if (data['zh-TW']) catalog['zh-TW'] = Object.assign({}, FALLBACK_ZH, data['zh-TW']);
          } else {
            catalog[currentLang] = Object.assign({}, currentLang === 'en' ? FALLBACK_EN : FALLBACK_ZH, data);
          }
        }
      }
    } catch (_) {
      // Built-in fallback stays active.
    }
  }

  function setLang(lang) {
    currentLang = lang === 'en' || lang === 'zh-TW' ? lang : 'zh-CN';
    document.documentElement.lang = currentLang;
  }

  function getLang() {
    return currentLang;
  }

  function t(key, vars, fallback) {
    const dict = catalog[currentLang] || FALLBACK_ZH;
    let raw = dict[key];
    if (raw === undefined) raw = FALLBACK_ZH[key];
    if (raw === undefined) raw = FALLBACK_EN[key];
    if (raw === undefined) raw = fallback !== undefined ? fallback : key;
    if (!vars || typeof vars !== 'object') return String(raw);
    return String(raw).replace(/\{(\w+)\}/g, function (_, k) {
      return vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : '{' + k + '}';
    });
  }

  function fmtTokens(n, unit) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '—';
    const mode = unit || (APD.state && APD.state.get().preferences.tokenUnit) || 'short';
    if (mode === 'exact') return Math.round(v).toLocaleString();
    const abs = Math.abs(v);
    if (mode === 'zh') {
      if (abs >= 1e8) return (v / 1e8).toFixed(2) + '亿';
      if (abs >= 1e4) return (v / 1e4).toFixed(abs >= 1e6 ? 1 : 2) + '万';
      return Math.round(v).toLocaleString();
    }
    if (abs >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(Math.round(v));
  }

  function fmtCost(usd, prefs) {
    const v = Number(usd);
    if (!Number.isFinite(v)) return '—';
    const p = prefs || (APD.state && APD.state.get().preferences) || {};
    const isCny = p.currency === 'CNY';
    const fx = Number(p.fxRate) > 0 ? Number(p.fxRate) : 7.2;
    const val = isCny ? v * fx : v;
    const sym = isCny ? '¥' : '$';
    if (Math.abs(val) >= 100) return sym + val.toFixed(2);
    if (Math.abs(val) >= 1) return sym + val.toFixed(2);
    if (Math.abs(val) >= 0.01) return sym + val.toFixed(4);
    return sym + val.toFixed(5);
  }

  function fmtPct(ratio, alreadyPercent) {
    const v = Number(ratio);
    if (!Number.isFinite(v)) return '—';
    const p = alreadyPercent ? v : v * 100;
    return p.toFixed(1) + '%';
  }

  function fmtTime(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function fmtShortDate(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtCountdown(targetTs) {
    if (!targetTs) return '—';
    const diff = new Date(targetTs).getTime() - Date.now();
    if (!Number.isFinite(diff) || diff <= 0) return currentLang === 'en' ? 'Soon' : '即将重置';
    const mins = Math.floor(diff / 60000);
    const days = Math.floor(mins / 1440);
    const hrs = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (currentLang === 'en') {
      if (days > 0) return days + 'd ' + hrs + 'h';
      if (hrs > 0) return hrs + 'h ' + m + 'm';
      return m + 'm';
    }
    if (days > 0) return days + ' 天 ' + hrs + ' 小时';
    if (hrs > 0) return hrs + ' 小时 ' + m + ' 分钟';
    return m + ' 分钟';
  }

  function fmtDuration(ms) {
    const v = Number(ms);
    if (!Number.isFinite(v) || v <= 0) return '—';
    if (v >= 1000) return (v / 1000).toFixed(1) + (currentLang === 'en' ? 's' : ' 秒');
    return Math.round(v) + ' ms';
  }

  APD.i18n = {
    load: load,
    setLang: setLang,
    getLang: getLang,
    t: t,
    fmtTokens: fmtTokens,
    fmtCost: fmtCost,
    fmtPct: fmtPct,
    fmtTime: fmtTime,
    fmtShortDate: fmtShortDate,
    fmtCountdown: fmtCountdown,
    fmtDuration: fmtDuration,
  };
})();
