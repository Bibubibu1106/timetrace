// 时光待办 · 本地状态、时间戳格式化与耗时计算模块
window.TimeTraceStore = (function () {
  const STORAGE_KEY = 'timetrace_todo_store_v1';
  const CFG_KEY = 'timetrace_todo_cfg_v1';

  const PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16'];

  function defaultCategories() {
    const t = 1700000000002;
    return [
      { id: 'cat_work', name: '工作', color: '#3b82f6', updatedAt: t, deletedAt: null },
      { id: 'cat_life', name: '生活', color: '#10b981', updatedAt: t, deletedAt: null },
      { id: 'cat_shop', name: '购物', color: '#f59e0b', updatedAt: t, deletedAt: null },
      { id: 'cat_idea', name: '灵感', color: '#ec4899', updatedAt: t, deletedAt: null }
    ];
  }

  function seedSampleTasks() {
    const now = Date.now();
    const d = new Date(now);
    const todayKey = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const ddlD = new Date(now + 5 * 86400000);
    const ddlKey = ddlD.getFullYear() + '-' + pad(ddlD.getMonth() + 1) + '-' + pad(ddlD.getDate());
    return [
      {
        id: 't_welcome_0',
        title: '给小猫做体内外驱虫',
        note: '全天任意时间做即可（有固定日期、无具体几点，每6个月提醒一次）',
        completeNote: '',
        categoryId: 'cat_life',
        taskKind: 'schedule',
        dueDate: todayKey,
        dueTime: null,
        repeatSeriesId: 'rep_welcome_cat',
        repeatTag: '长期·每6个月 (1/10)',
        createdAt: now - 40 * 60000,
        completedAt: null,
        expiredAt: null,
        updatedAt: now - 40 * 60000,
        deletedAt: null
      },
      {
        id: 't_welcome_ddl',
        title: '提交阶段性研究论文初稿',
        note: '属于【待办清单】里的带 DDL 事项：在清单中置顶显示「剩5天」倒计时方便每天推进，同时在日历截止日那天同步打点挂号！',
        completeNote: '',
        categoryId: 'cat_work',
        taskKind: 'list',
        dueDate: ddlKey,
        dueTime: null,
        createdAt: now - 2 * 86400000,
        completedAt: null,
        expiredAt: null,
        updatedAt: now - 38 * 60000,
        deletedAt: null
      },
      {
        id: 't_welcome_1',
        title: '看朋友安利的电影《星际穿越》',
        note: '属于【待办清单】无日期事项，跨天常驻不消失；哪天看完了打勾，会自动记录到那天的【日程】里。',
        completeNote: '',
        categoryId: 'cat_idea',
        taskKind: 'list',
        dueDate: null,
        dueTime: null,
        createdAt: now - 3 * 86400000 - 35 * 60000,
        completedAt: null,
        expiredAt: null,
        updatedAt: now - 35 * 60000,
        deletedAt: null
      },
      {
        id: 't_welcome_2',
        title: '拔草收藏很久的街角咖啡馆',
        note: '朋友推荐桂花拿铁很棒',
        completeNote: '今天去喝了，阳光很好，从清单完成后已自动同步到今日日程！',
        categoryId: 'cat_life',
        taskKind: 'list',
        dueDate: null,
        dueTime: null,
        createdAt: now - 12 * 86400000 - 2 * 3600000,
        completedAt: now - 25 * 60000,
        expiredAt: null,
        updatedAt: now - 25 * 60000,
        deletedAt: null
      }
    ];
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.tasks)) {
          if (!Array.isArray(parsed.categories) || !parsed.categories.length) {
            parsed.categories = defaultCategories();
          } else {
            const defMap = { cat_work: '#3b82f6', cat_life: '#10b981', cat_shop: '#f59e0b', cat_idea: '#ec4899' };
            parsed.categories.forEach((c) => {
              if ((c.updatedAt === 1700000000000 || c.updatedAt === 1700000000001) && defMap[c.id]) {
                c.color = defMap[c.id];
                c.updatedAt = 1700000000002;
              }
            });
          }
          return parsed;
        }
      }
    } catch (e) {}
    const init = {
      schemaVersion: 1,
      updatedAt: Date.now(),
      categories: defaultCategories(),
      tasks: seedSampleTasks()
    };
    saveStore(init);
    return init;
  }

  let memStore = null;
  let memCfg = null;

  function saveStore(store) {
    store.updatedAt = Date.now();
    memStore = store;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) {}
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    if (memCfg) return memCfg;
    return {
      theme: 'light',
      mode: 'gitee',
      giteeToken: '',
      gistId: '',
      serverUrl: '',
      serverToken: '',
      lastSyncAt: 0
    };
  }

  function saveConfig(cfg) {
    memCfg = cfg;
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) {}
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function formatShortTime(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const nowYear = new Date().getFullYear();
    const yPrefix = d.getFullYear() !== nowYear ? d.getFullYear() + '-' : '';
    return yPrefix + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function formatFullTime(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function formatDateKey(ms) {
    const d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function formatClock(ms) {
    const d = new Date(ms);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function toDatetimeLocal(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function formatDuration(startMs, endMs) {
    if (startMs == null || endMs == null) return '';
    const diff = Math.max(0, endMs - startMs);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return '<1分钟';
    if (mins < 60) return mins + '分钟';
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) return remMins > 0 ? (hours + '小时' + remMins + '分') : (hours + '小时');
    const days = Math.floor(hours / 24);
    if (days >= 3) return days + '天';
    const remHours = hours % 24;
    return remHours > 0 ? (days + '天' + remHours + '小时') : (days + '天');
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  return {
    PALETTE, loadStore, saveStore, loadConfig, saveConfig,
    formatShortTime, formatFullTime, formatDateKey, formatClock,
    toDatetimeLocal, formatDuration, uid
  };
})();
