// 时光待办 · 视图交互主控制器
(function () {
  const S = window.TimeTraceStore;
  const Sync = window.TimeTraceSync;

  let store = S.loadStore();
  let cfg = S.loadConfig();

  let activeTab = 'todo';          // 'todo' (日程) | 'list' (清单) | 'add' (添加) | 'settings' (我的)
  let lastBrowseTab = 'todo';      // 'todo' | 'list'
  let addMode = 'schedule';        // 'schedule' (📅 日程提醒) | 'list' (📋 待办清单)
  let filterCat = 'all';           // 'all' | categoryId
  let filterStatus = 'open';       // 默认展示「待办」('open') | 'all' | 'done' | 'expired'
  let searchQuery = '';
  let newCatId = 'cat_work';
  const initNow = new Date();
  let newDueDate = S.formatDateKey(initNow.getTime()); // 日程模式下默认选中今天
  let newListDdl = '';             // 清单模式下可选填的截止日期 DDL ('YYYY-MM-DD' or '')
  let newDueTime = '';             // '' (默认全天·时间随机) or 'HH:mm'
  let newRepeatFreq = 'none';      // 'none' | 'interval' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  let newRepeatRange = 'long';     // 'long' (长期重复·无结束日期) | 'short' (短期重复·有结束日期)
  let newRepeatEndDate = '';       // 'YYYY-MM-DD' when short
  let intervalStep = 6;            // 每隔 N (默认 6)
  let intervalUnit = 'months';     // 'months' | 'weeks' | 'days'
  let intervalStartDate = S.formatDateKey(initNow.getTime());
  let repeatWeekdays = [initNow.getDay()]; // [0..6]
  let repeatMonthdays = [initNow.getDate()]; // [1..31]
  let repeatYearDates = [pad2(initNow.getMonth() + 1) + '-' + pad2(initNow.getDate())]; // ['MM-DD']
  let pickedCatHue = 215;
  let pickedCatColor = '#3b82f6';
  let isCatSortMode = false;

  function hslToHex(h, s, l) {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    const toHex = (x) => Math.round(255 * x).toString(16).padStart(2, '0');
    return '#' + toHex(f(0)) + toHex(f(8)) + toHex(f(4));
  }
  let timelineDate = S.formatDateKey(initNow.getTime()); // 默认展示今天的日程；'' 为全部日程
  let calCollapsed = true;         // true=周视图(上划收起只看本周), false=全月视图(下滑展开全月)
  let calCursorDate = new Date(initNow.getFullYear(), initNow.getMonth(), initNow.getDate());
  let calYear = initNow.getFullYear();
  let calMonth = initNow.getMonth(); // 0-11
  let editingTaskId = null;
  let editDueTime = '';            // '' or 'HH:mm'
  let clockTarget = 'new';         // 'new' | 'edit'
  let clockStep = 'hour';          // 'hour' | 'min'
  let clockHour = 9;
  let clockMin = 0;
  let toastTimer = null;
  let autoSyncTimer = null;
  let isSyncing = false;

  const $ = (id) => document.getElementById(id);

  function showToast(msg, actionLabel, onAction, opts) {
    const el = $('toast');
    if (!el) return;
    if (actionLabel && typeof onAction === 'function') {
      const primaryCls = (opts && opts.primary) ? ' primary' : '';
      const secHtml = (opts && opts.secondLabel && typeof opts.onSecond === 'function')
        ? `<button type="button" class="toast-act-btn toast-sec-btn">${esc(opts.secondLabel)}</button>`
        : '';
      el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="toast-act-btn toast-pri-btn${primaryCls}">${esc(actionLabel)}</button>${secHtml}`;
      const priBtn = el.querySelector('.toast-pri-btn');
      if (priBtn) {
        priBtn.addEventListener('click', () => {
          el.classList.remove('show');
          onAction();
        });
      }
      const secBtn = el.querySelector('.toast-sec-btn');
      if (secBtn && opts && typeof opts.onSecond === 'function') {
        secBtn.addEventListener('click', () => {
          el.classList.remove('show');
          opts.onSecond();
        });
      }
      el.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      const waitMs = (opts && opts.duration) ? opts.duration : 5500;
      toastTimer = setTimeout(() => el.classList.remove('show'), waitMs);
    } else {
      el.textContent = msg;
      el.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      const isLongOrErr = String(msg || '').length > 20 || /失败|异常|错误/.test(String(msg || ''));
      toastTimer = setTimeout(() => el.classList.remove('show'), isLongOrErr ? 6000 : 2400);
    }
  }

  function isSystemDark() {
    if (window.AndroidBridge && typeof window.AndroidBridge.isSystemDarkMode === 'function') {
      try {
        return Boolean(window.AndroidBridge.isSystemDarkMode());
      } catch (e) {}
    }
    if (window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  }

  function applyTheme(explicitDark) {
    const isDark = typeof explicitDark === 'boolean' ? explicitDark : isSystemDark();
    cfg.theme = isDark ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0b091e' : '#2b1e54');
    if (window.AndroidBridge && typeof window.AndroidBridge.setStatusBarDark === 'function') {
      window.AndroidBridge.setStatusBarDark(isDark);
    }
  }

  function activeCategories() {
    const list = (store.categories || []).filter((c) => !c.deletedAt);
    return list
      .map((c, idx) => ({ c, idx }))
      .sort((a, b) => {
        const oa = typeof a.c.sortOrder === 'number' ? a.c.sortOrder : (100000 + a.idx);
        const ob = typeof b.c.sortOrder === 'number' ? b.c.sortOrder : (100000 + b.idx);
        if (oa !== ob) return oa - ob;
        return a.idx - b.idx;
      })
      .map((x) => x.c);
  }

  function applyCategoryOrder(orderedIds, shouldSync) {
    const active = activeCategories();
    const byId = new Map(active.map((c) => [c.id, c]));
    const nowTs = Date.now();
    const nextActive = [];
    orderedIds.forEach((id) => {
      const c = byId.get(id);
      if (c) {
        nextActive.push(c);
        byId.delete(id);
      }
    });
    byId.forEach((c) => nextActive.push(c));
    nextActive.forEach((c, idx) => {
      c.sortOrder = idx;
      c.updatedAt = nowTs;
    });
    const deleted = (store.categories || []).filter((c) => c && c.deletedAt);
    store.categories = nextActive.concat(deleted);
    S.saveStore(store);
    renderComposerCats();
    renderFilterCats();
    renderManageCats();
    if (shouldSync) scheduleAutoSync();
  }

  function renderManageCats() {
    const el = $('manageCatsList');
    const toggleBtn = $('toggleCatSortBtn');
    const hintEl = $('catSortHint');
    if (!el) return;
    const cats = activeCategories();
    if (cats.length <= 1 && isCatSortMode) isCatSortMode = false;
    if (toggleBtn) {
      toggleBtn.classList.toggle('hidden', cats.length <= 1);
      toggleBtn.classList.toggle('active', isCatSortMode);
      toggleBtn.textContent = isCatSortMode ? '✓ 完成' : '⇅ 排序';
    }
    if (hintEl) {
      hintEl.textContent = isCatSortMode
        ? '按住 ⋮⋮ 上下拖动即可调整顺序（全页面实时同步）'
        : '轻点标签可换色；点右上角「排序」可调整显示顺序';
    }
    if (isCatSortMode) {
      el.className = 'cat-sort-list';
      el.innerHTML = cats.map((c) => `
        <div class="cat-sort-row" data-sort-cat="${esc(c.id)}" data-drag-cat="${esc(c.id)}">
          <div class="cat-sort-left">
            <span class="cat-sort-grip">⋮⋮</span>
            <span class="cat-dot" style="background:${esc(c.color)}"></span>
            <span class="cat-sort-name">${esc(c.name)}</span>
          </div>
          <span class="cat-sort-tag">拖动调序</span>
        </div>
      `).join('');
    } else {
      el.className = 'manage-cats-wrap';
      el.innerHTML = cats.map((c) => `
        <span class="chip" data-recolor-cat="${esc(c.id)}" title="点击将该标签圆点染成下方颜色条所选颜色">
          <span class="cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}
          ${cats.length > 1 ? `<button type="button" data-del-cat="${esc(c.id)}" style="border:none;background:none;color:var(--danger);cursor:pointer;padding:0 0 0 4px;font-size:14px">×</button>` : ''}
        </span>
      `).join('');
    }
  }

  function activeTasks() {
    return (store.tasks || []).filter((t) => !t.deletedAt);
  }

  function getCat(catId) {
    return activeCategories().find((c) => c.id === catId) || { id: 'none', name: '默认', color: '#2da4c8' };
  }

  function esc(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function getUnsavedTasksCount() {
    const savedAt = Math.max(Number(cfg.lastSyncAt) || 0, Number(cfg.lastBackupAt) || 0);
    const userTasks = activeTasks().filter((t) => !String(t.id || '').startsWith('t_welcome_'));
    if (!userTasks.length) return 0;
    if (!savedAt) return userTasks.length;
    return userTasks.filter((t) => (Number(t.updatedAt) || 0) > savedAt).length;
  }

  function refreshGuardBadge() {
    if (isSyncing) return;
    const isBound = (cfg.mode === 'gitee' && cfg.giteeToken && cfg.gistId) || (cfg.mode === 'server' && cfg.serverUrl);
    const unsaved = getUnsavedTasksCount();
    if (unsaved > 0) {
      updateSyncBadge('warn', isBound ? `待同步(${unsaved})` : `未备份(${unsaved})`);
    } else if (isBound) {
      updateSyncBadge('ok', cfg.lastSyncAt ? '已同步' : '已绑定');
    } else {
      updateSyncBadge('', cfg.lastBackupAt ? '已本地备份' : '本地模式');
    }
  }

  function checkUnsavedOnExit() {
    const unsaved = getUnsavedTasksCount();
    if (unsaved > 0) {
      triggerSync(true);
      return 'unsaved:' + unsaved;
    }
    return 'none';
  }

  function scheduleAutoSync() {
    refreshGuardBadge();
    const ready = (cfg.mode === 'gitee' && cfg.giteeToken && cfg.gistId) ||
                  (cfg.mode === 'server' && cfg.serverUrl);
    if (!ready) return;
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => triggerSync(true), 2200);
  }

  function renderComposerCats() {
    const cats = activeCategories();
    if (!cats.some((c) => c.id === newCatId) && cats.length) newCatId = cats[0].id;
    $('composerCats').innerHTML = cats.map((c) => `
      <button type="button" class="chip ${c.id === newCatId ? 'active' : ''}" data-pick-cat="${esc(c.id)}">
        <span class="cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}
      </button>
    `).join('');
  }

  function isListTask(t) {
    if (t.taskKind === 'list') return true;
    if (t.taskKind === 'schedule') return false;
    return !t.dueDate;
  }

  function renderFilterCats() {
    const cats = activeCategories();
    const isListMode = activeTab === 'list';
    const baseOpen = activeTasks().filter((t) => {
      if (t.completedAt || t.expiredAt) return false;
      return isListMode ? isListTask(t) : !isListTask(t);
    });
    const allCount = baseOpen.length;
    let html = `<button type="button" class="chip ${filterCat === 'all' ? 'active' : ''}" data-filter-cat="all">全部 (${allCount})</button>`;
    html += cats.map((c) => {
      const cnt = baseOpen.filter((t) => t.categoryId === c.id).length;
      return `<button type="button" class="chip ${filterCat === c.id ? 'active' : ''}" data-filter-cat="${esc(c.id)}">
        <span class="cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)} (${cnt})
      </button>`;
    }).join('');
    $('filterCats').innerHTML = html;

    const sideEl = $('sidebarCats');
    if (sideEl) {
      const isBrowse = (activeTab === 'todo' || activeTab === 'list');
      let sHtml = `<button type="button" class="side-nav-btn ${isBrowse && filterCat === 'all' ? 'active' : ''}" data-filter-cat="all">
        <span class="side-nav-left"><span class="cat-dot" style="background:var(--primary)"></span>全部事项</span>
        <span class="side-cnt">${allCount}</span>
      </button>`;
      sHtml += cats.map((c) => {
        const cnt = baseOpen.filter((t) => t.categoryId === c.id).length;
        return `<button type="button" class="side-nav-btn ${isBrowse && filterCat === c.id ? 'active' : ''}" data-filter-cat="${esc(c.id)}">
          <span class="side-nav-left"><span class="cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</span>
          <span class="side-cnt">${cnt}</span>
        </button>`;
      }).join('');
      sideEl.innerHTML = sHtml;
    }
  }

  function formatDdlBadge(t, todayKey) {
    const listItem = isListTask(t);
    if (!t.dueDate) {
      if (t.completedAt) {
        return `<span class="meta-badge badge-list-tag">📋 清单达成</span>`;
      }
      return `<span class="meta-badge badge-list-tag">📋 待办清单</span>`;
    }
    const nowYear = String(new Date().getFullYear());
    const datePart = t.dueDate.startsWith(nowYear + '-') ? t.dueDate.slice(5) : t.dueDate;
    const tMs = new Date(todayKey.replace(/-/g, '/') + ' 00:00:00').getTime();
    const dMs = new Date(t.dueDate.replace(/-/g, '/') + ' 00:00:00').getTime();
    const diffDays = Math.round((dMs - tMs) / 86400000);

    if (listItem) {
      // 属于【📋 待办清单】但带有 DDL（如提交xx论文）：置顶显示倒计时，同时同步至日历截止日
      if (t.completedAt) {
        return `<span class="meta-badge badge-list-tag">📋 清单达成 · DDL ${esc(datePart)}</span>`;
      }
      if (t.expiredAt) {
        return `<span class="meta-badge badge-cat">📋 清单DDL ${esc(datePart)}</span>`;
      }
      if (diffDays < 0) return `<span class="meta-badge badge-ddl-overdue">🔥 清单DDL ${esc(datePart)} · 超期${Math.abs(diffDays)}天</span>`;
      if (diffDays === 0) return `<span class="meta-badge badge-ddl-soon">🔥 清单DDL 今天截止</span>`;
      if (diffDays <= 3) return `<span class="meta-badge badge-ddl-soon">🔥 清单DDL ${esc(datePart)} · 剩${diffDays}天</span>`;
      return `<span class="meta-badge badge-ddl">🔥 清单DDL ${esc(datePart)} · 剩${diffDays}天</span>`;
    }

    const timePart = t.dueTime ? (' ' + t.dueTime) : ' · 全天';
    const shortDue = datePart + timePart;
    if (t.completedAt || t.expiredAt) {
      return `<span class="meta-badge badge-cat">📅 日程 ${esc(shortDue)}</span>`;
    }
    if (diffDays < 0) return `<span class="meta-badge badge-ddl-overdue">📅 ${esc(shortDue)} · 超期${Math.abs(diffDays)}天</span>`;
    if (diffDays === 0) return `<span class="meta-badge badge-ddl-soon">📅 今天${esc(t.dueTime ? (' ' + t.dueTime) : ' · 全天提醒')}</span>`;
    if (diffDays <= 3) return `<span class="meta-badge badge-ddl-soon">📅 ${esc(shortDue)} · 剩${diffDays}天</span>`;
    return `<span class="meta-badge badge-ddl">📅 ${esc(shortDue)} · 剩${diffDays}天</span>`;
  }

  function renderNewDdlPill() {
    const wrap = $('newDueWrap');
    const clr = $('clearNewDdlBtn');
    const inp = $('newDueInput');
    if (wrap && clr && inp) {
      inp.value = newDueDate || '';
      wrap.classList.toggle('is-empty', !newDueDate);
      clr.classList.toggle('hidden', !newDueDate);
    }
    const lWrap = $('newListDdlWrap');
    const lClr = $('clearNewListDdlBtn');
    const lClrRow = $('clearNewListDdlRow');
    const lInp = $('newListDdlInput');
    if (lWrap && lClr && lInp) {
      lInp.value = newListDdl || '';
      lWrap.classList.toggle('is-empty', !newListDdl);
      lClr.classList.toggle('hidden', !newListDdl);
      if (lClrRow) lClrRow.classList.toggle('hidden', !newListDdl);
    }
    const cBtn = $('newClockTriggerBtn');
    const cTxt = $('newClockTriggerText');
    const cClr = $('clearNewTimeBtn');
    if (cBtn && cTxt && cClr) {
      cBtn.classList.toggle('is-empty', !newDueTime);
      cTxt.textContent = newDueTime ? ('提醒时间 ' + newDueTime) : '全天（点击选时）';
      cClr.classList.toggle('hidden', !newDueTime);
    }
  }

  function renderClockFace() {
    $('clockStepHourBtn').textContent = pad2(clockHour);
    $('clockStepMinBtn').textContent = pad2(clockMin);
    $('clockStepHourBtn').classList.toggle('active', clockStep === 'hour');
    $('clockStepMinBtn').classList.toggle('active', clockStep === 'min');
    $('clockStepHint').textContent = clockStep === 'hour' ? '拨动或点击表盘选择「小时」' : '拨动或点击表盘选择「分钟」';

    const cx = 120, cy = 120;
    const numsEl = $('clockNumbers');
    let html = '';

    if (clockStep === 'hour') {
      const rOuter = 90, rInner = 56;
      for (let i = 1; i <= 12; i++) {
        const ang = (i * 30 - 90) * Math.PI / 180;
        const x = cx + rOuter * Math.cos(ang);
        const y = cy + rOuter * Math.sin(ang);
        const act = clockHour === i ? 'active' : '';
        html += `<button type="button" class="clock-num ${act}" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px" data-clk-h="${i}">${i}</button>`;
      }
      for (let i = 0; i < 12; i++) {
        const val = i === 0 ? 0 : i + 12;
        const idx = i === 0 ? 12 : i;
        const ang = (idx * 30 - 90) * Math.PI / 180;
        const x = cx + rInner * Math.cos(ang);
        const y = cy + rInner * Math.sin(ang);
        const act = clockHour === val ? 'active' : '';
        html += `<button type="button" class="clock-num inner ${act}" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px" data-clk-h="${val}">${pad2(val)}</button>`;
      }
      const isInner = (clockHour === 0 || clockHour > 12);
      const rHand = isInner ? rInner : rOuter;
      const idx = (clockHour % 12) || 12;
      const ang = (idx * 30 - 90) * Math.PI / 180;
      const tx = cx + rHand * Math.cos(ang);
      const ty = cy + rHand * Math.sin(ang);
      $('clockHandLine').setAttribute('x2', tx.toFixed(1));
      $('clockHandLine').setAttribute('y2', ty.toFixed(1));
      $('clockHandTip').setAttribute('cx', tx.toFixed(1));
      $('clockHandTip').setAttribute('cy', ty.toFixed(1));
    } else {
      const rOuter = 90;
      for (let m = 0; m < 60; m += 5) {
        const ang = (m * 6 - 90) * Math.PI / 180;
        const x = cx + rOuter * Math.cos(ang);
        const y = cy + rOuter * Math.sin(ang);
        const act = clockMin === m ? 'active' : '';
        html += `<button type="button" class="clock-num ${act}" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px" data-clk-m="${m}">${pad2(m)}</button>`;
      }
      const ang = (clockMin * 6 - 90) * Math.PI / 180;
      const tx = cx + rOuter * Math.cos(ang);
      const ty = cy + rOuter * Math.sin(ang);
      $('clockHandLine').setAttribute('x2', tx.toFixed(1));
      $('clockHandLine').setAttribute('y2', ty.toFixed(1));
      $('clockHandTip').setAttribute('cx', tx.toFixed(1));
      $('clockHandTip').setAttribute('cy', ty.toFixed(1));
    }
    numsEl.innerHTML = html;
  }

  function openClockPicker(target) {
    clockTarget = target;
    const curVal = target === 'new' ? newDueTime : editDueTime;
    if (curVal && curVal.includes(':')) {
      const p = curVal.split(':').map(Number);
      clockHour = isNaN(p[0]) ? 9 : p[0];
      clockMin = isNaN(p[1]) ? 0 : p[1];
    } else {
      clockHour = 9;
      clockMin = 0;
    }
    clockStep = 'hour';
    renderClockFace();
    $('clockModal').classList.add('open');
  }

  function closeClockPicker() {
    if ($('clockModal')) $('clockModal').classList.remove('open');
  }

  function renderRepeatControls() {
    document.querySelectorAll('[data-add-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.addMode === addMode);
    });
    const isListAdd = addMode === 'list';
    if ($('scheduleConfigBox')) $('scheduleConfigBox').classList.toggle('hidden', isListAdd);
    if ($('listConfigBox')) $('listConfigBox').classList.toggle('hidden', !isListAdd);
    if ($('newTaskInput')) {
      $('newTaskInput').placeholder = '输入事项名称...';
    }
    if ($('submitAddBtn')) {
      $('submitAddBtn').textContent = isListAdd ? '加入清单' : '添加日程';
    }

    const freqSel = $('repeatFreqSelect');
    const detailPanel = $('repeatDetailPanel');
    const singleDdlRow = $('singleDdlRow');
    if (!freqSel || !detailPanel) return;
    freqSel.value = newRepeatFreq;
    const isRepeat = newRepeatFreq !== 'none';
    detailPanel.classList.toggle('hidden', !isRepeat);
    if (singleDdlRow) singleDdlRow.classList.toggle('hidden', isRepeat);

    if ($('repeatIntervalBox')) $('repeatIntervalBox').classList.toggle('hidden', newRepeatFreq !== 'interval');
    $('repeatWeeklyBox').classList.toggle('hidden', newRepeatFreq !== 'weekly');
    $('repeatMonthlyBox').classList.toggle('hidden', newRepeatFreq !== 'monthly');
    $('repeatYearlyBox').classList.toggle('hidden', newRepeatFreq !== 'yearly');

    if (newRepeatFreq === 'interval') {
      if ($('intervalStepInput')) $('intervalStepInput').value = String(intervalStep);
      if ($('intervalUnitSelect')) $('intervalUnitSelect').value = intervalUnit;
      if ($('intervalStartDateInput')) {
        if (!intervalStartDate) intervalStartDate = timelineDate || S.formatDateKey(Date.now());
        $('intervalStartDateInput').value = intervalStartDate;
      }
      document.querySelectorAll('.interval-preset-btn').forEach((btn) => {
        const match = Number(btn.dataset.intStep) === Number(intervalStep) && btn.dataset.intUnit === intervalUnit;
        btn.classList.toggle('active', match);
      });
    }

    document.querySelectorAll('#weekdayPicker [data-wk]').forEach((btn) => {
      const wk = Number(btn.dataset.wk);
      btn.classList.toggle('active', repeatWeekdays.includes(wk));
    });

    const mGrid = $('monthdayPicker');
    if (mGrid && newRepeatFreq === 'monthly') {
      let mHtml = '';
      for (let d = 1; d <= 31; d++) {
        mHtml += `<button type="button" class="day-pill ${repeatMonthdays.includes(d) ? 'active' : ''}" data-md="${d}">${d}</button>`;
      }
      mGrid.innerHTML = mHtml;
    }

    const yList = $('yearlyChipList');
    if (yList && newRepeatFreq === 'yearly') {
      yList.innerHTML = repeatYearDates.map((md) => `
        <span class="chip active" style="height:28px;padding:0 10px;font-size:12px">
          每年 ${esc(md)}
          ${repeatYearDates.length > 1 ? `<button type="button" data-del-yd="${esc(md)}" style="border:none;background:none;color:inherit;cursor:pointer;padding:0 0 0 4px;font-size:14px">×</button>` : ''}
        </span>
      `).join('');
    }

    if ($('repeatRangeSelect')) $('repeatRangeSelect').value = newRepeatRange;
    if ($('repeatEndRow')) $('repeatEndRow').classList.toggle('hidden', newRepeatRange !== 'short');
    if ($('repeatEndDateInput')) {
      if (newRepeatRange === 'short' && !newRepeatEndDate) {
        const d = new Date();
        d.setMonth(d.getMonth() + 1);
        newRepeatEndDate = S.formatDateKey(d.getTime());
      }
      $('repeatEndDateInput').value = newRepeatEndDate || '';
    }
  }

  function stepIntervalDate(baseY, baseM, baseD, step, unit, k) {
    if (unit === 'days') {
      const d = new Date(baseY, baseM - 1, baseD + k * step);
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    if (unit === 'weeks') {
      const d = new Date(baseY, baseM - 1, baseD + k * step * 7);
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    // months
    const targetMonth = (baseM - 1) + k * step;
    const tmp = new Date(baseY, targetMonth, 1);
    const maxDay = new Date(tmp.getFullYear(), tmp.getMonth() + 1, 0).getDate();
    const res = new Date(tmp.getFullYear(), tmp.getMonth(), Math.min(baseD, maxDay));
    return res.getFullYear() + '-' + pad2(res.getMonth() + 1) + '-' + pad2(res.getDate());
  }

  function generateRepeatDates() {
    if (newRepeatFreq === 'interval') {
      const sKey = intervalStartDate || timelineDate || S.formatDateKey(Date.now());
      const sp = sKey.split('-').map(Number);
      const baseY = sp[0], baseM = sp[1], baseD = sp[2];
      const step = Math.max(1, Number(intervalStep) || 1);
      const out = [];

      if (newRepeatRange === 'short' && newRepeatEndDate) {
        const ep = newRepeatEndDate.split('-').map(Number);
        const endMs = new Date(ep[0], ep[1] - 1, ep[2], 23, 59, 59).getTime();
        for (let k = 0; k < 180; k++) {
          const dk = stepIntervalDate(baseY, baseM, baseD, step, intervalUnit, k);
          const dp = dk.split('-').map(Number);
          if (new Date(dp[0], dp[1] - 1, dp[2]).getTime() > endMs) break;
          out.push(dk);
        }
      } else {
        // 长期重复：按单位预生成合理期数（如每6个月预生成10期覆盖5年，每3个月生成20期覆盖5年）
        let count = 12;
        if (intervalUnit === 'months') count = Math.min(36, Math.max(10, Math.ceil(60 / step)));
        else if (intervalUnit === 'weeks') count = Math.min(60, Math.max(12, Math.ceil(104 / step)));
        else count = Math.min(90, Math.max(15, Math.ceil(180 / step)));
        for (let k = 0; k < count; k++) {
          out.push(stepIntervalDate(baseY, baseM, baseD, step, intervalUnit, k));
        }
      }
      return out;
    }

    const startObj = new Date();
    startObj.setHours(0, 0, 0, 0);
    let endObj = new Date(startObj.getTime());

    if (newRepeatRange === 'short' && newRepeatEndDate) {
      const p = newRepeatEndDate.split('-').map(Number);
      endObj = new Date(p[0], p[1] - 1, p[2]);
    } else {
      // 长期重复（无结束日期）：按类型预生成充裕周期供日历展示与逐期完成
      if (newRepeatFreq === 'daily') endObj.setDate(endObj.getDate() + 89);       // 90 天
      else if (newRepeatFreq === 'weekly') endObj.setDate(endObj.getDate() + 364); // 52 周
      else if (newRepeatFreq === 'monthly') endObj.setMonth(endObj.getMonth() + 24); // 24 个月
      else if (newRepeatFreq === 'yearly') endObj.setFullYear(endObj.getFullYear() + 5); // 5 年
    }

    const out = [];
    const cur = new Date(startObj.getTime());
    const maxCap = 180;
    while (cur <= endObj && out.length < maxCap) {
      const y = cur.getFullYear();
      const m = cur.getMonth() + 1;
      const d = cur.getDate();
      const wk = cur.getDay();
      const mmdd = pad2(m) + '-' + pad2(d);
      const fullKey = y + '-' + mmdd;

      let match = false;
      if (newRepeatFreq === 'daily') match = true;
      else if (newRepeatFreq === 'weekly') match = repeatWeekdays.includes(wk);
      else if (newRepeatFreq === 'monthly') match = repeatMonthdays.includes(d);
      else if (newRepeatFreq === 'yearly') match = repeatYearDates.includes(mmdd);

      if (match) out.push(fullKey);
      cur.setDate(cur.getDate() + 1);
    }
    return out;
  }

  function buildRepeatSummaryLabel() {
    const rangeTxt = newRepeatRange === 'short' ? '短期' : '长期';
    if (newRepeatFreq === 'interval') {
      const step = Math.max(1, Number(intervalStep) || 1);
      const uTxt = intervalUnit === 'months' ? '个月' : (intervalUnit === 'weeks' ? '周' : '天');
      return `${rangeTxt}·每${step}${uTxt}`;
    }
    if (newRepeatFreq === 'daily') return `${rangeTxt}·每天`;
    if (newRepeatFreq === 'weekly') {
      const wkNames = ['日', '一', '二', '三', '四', '五', '六'];
      const days = repeatWeekdays.map((w) => wkNames[w]).join('/');
      return `${rangeTxt}·每周${days}`;
    }
    if (newRepeatFreq === 'monthly') {
      return `${rangeTxt}·每月${repeatMonthdays.slice().sort((a, b) => a - b).join('/')}日`;
    }
    if (newRepeatFreq === 'yearly') {
      return `${rangeTxt}·每年${repeatYearDates.join('/')}`;
    }
    return '';
  }

  function openAddModal(preferredMode) {
    if (filterCat !== 'all') newCatId = filterCat;
    if (preferredMode === 'list' || preferredMode === 'schedule') {
      addMode = preferredMode;
    } else {
      addMode = lastBrowseTab === 'list' ? 'list' : 'schedule';
    }
    const defDate = timelineDate || S.formatDateKey(Date.now());
    if (!newDueDate) newDueDate = defDate;
    if (!intervalStartDate) intervalStartDate = defDate;
    switchTab('add');
  }

  function closeAddModal() {
    switchTab(lastBrowseTab || 'todo');
  }

  function stepRepeatDateKey(baseDateKey, freq, stepIndex) {
    const parts = baseDateKey.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    if (freq === 'daily') {
      d.setDate(d.getDate() + stepIndex);
    } else if (freq === 'weekly') {
      d.setDate(d.getDate() + stepIndex * 7);
    } else if (freq === 'monthly') {
      const targetMonth = d.getMonth() + stepIndex;
      const origDay = parts[2];
      const tmp = new Date(parts[0], targetMonth, 1);
      const maxDay = new Date(tmp.getFullYear(), tmp.getMonth() + 1, 0).getDate();
      d.setFullYear(tmp.getFullYear(), tmp.getMonth(), Math.min(origDay, maxDay));
    }
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  // 【📅 日程】匹配逻辑：
  // 1) 当天有提醒日期 (t.dueDate === dKey)，无论是否设具体几点（含每6个月驱虫等全天提醒）
  // 2) 或者当天实际完成了某项任务 (t.completedAt 落在 dKey)，包括从【📋 清单】里打勾完成的事项！
  // 3) 若正在看「今天」的日程 (dKey === todayKey)，自动把过去日期里超期未完成、且未失效的日程提醒汇总展示在最上方，防止跨天漏看！
  function taskMatchesScheduleDate(t, dKey) {
    if (!dKey) {
      return !!t.dueDate || !!t.completedAt;
    }
    if (t.dueDate === dKey) return true;
    if (t.completedAt && S.formatDateKey(t.completedAt) === dKey) return true;
    const todayKey = S.formatDateKey(Date.now());
    if (dKey === todayKey && !isListTask(t) && t.dueDate && t.dueDate < todayKey && !t.completedAt && !t.expiredAt) {
      return true;
    }
    return false;
  }

  function renderTaskList() {
    const isListView = activeTab === 'list';
    let list = activeTasks();

    if (isListView) {
      // 【📋 清单】展示所有归属待办清单的事项（含带 DDL 置顶事项 + 无日期长期事项）
      list = list.filter((t) => isListTask(t));
    } else {
      // 【📅 日程】展示所选日期的日程提醒 + 当天截止的清单DDL + 当天完成的事项 + 今日视图下的超期未完日程
      list = list.filter((t) => taskMatchesScheduleDate(t, timelineDate));
    }

    if (filterCat !== 'all') list = list.filter((t) => t.categoryId === filterCat);
    if (filterStatus === 'open') list = list.filter((t) => !t.completedAt && !t.expiredAt);
    if (filterStatus === 'done') list = list.filter((t) => !!t.completedAt);
    if (filterStatus === 'expired') list = list.filter((t) => !!t.expiredAt && !t.completedAt);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter((t) =>
        (t.title || '').toLowerCase().includes(q) ||
        (t.note || '').toLowerCase().includes(q) ||
        (t.completeNote || '').toLowerCase().includes(q)
      );
    }

    const todayKey = S.formatDateKey(Date.now());
    const banner = $('selectedDateBanner');
    if (banner) {
      banner.classList.remove('hidden');
      if (isListView) {
        const allListTasks = activeTasks().filter((t) => isListTask(t));
        const openListCnt = allListTasks.filter((t) => !t.completedAt && !t.expiredAt).length;
        const doneListCnt = allListTasks.filter((t) => !!t.completedAt).length;
        $('selectedDateText').textContent = `📋 待办清单 · 待办 ${openListCnt} · 已完 ${doneListCnt}`;
        $('exitDateFilterBtn').textContent = '+ 记入清单';
      } else if (timelineDate) {
        const isToday = timelineDate === todayKey;
        const curY = String(new Date().getFullYear()) + '-';
        const shortD = timelineDate.startsWith(curY) ? timelineDate.slice(5) : timelineDate;
        const overdueCnt = isToday
          ? list.filter((t) => !t.completedAt && !t.expiredAt && t.dueDate && t.dueDate < todayKey).length
          : 0;
        $('selectedDateText').textContent = `${isToday ? '📅 今日日程' : '📅 已选日程'} ${shortD} · 共 ${list.length} 项${overdueCnt ? ` (含 ${overdueCnt} 超期)` : ''}`;
        $('exitDateFilterBtn').textContent = '全部日程';
      } else {
        $('selectedDateText').textContent = `📅 全部日程 · 共 ${list.length} 项`;
        $('exitDateFilterBtn').textContent = '回到今天';
      }
    }

    list.sort((a, b) => {
      const rank = (x) => (x.completedAt ? 1 : (x.expiredAt ? 2 : 0));
      const rA = rank(a), rB = rank(b);
      if (rA !== rB) return rA - rB;
      if (rA === 0) {
        // 1. 超期未完成的日程提醒置顶最前
        const aOverdue = !!(a.dueDate && a.dueDate < todayKey);
        const bOverdue = !!(b.dueDate && b.dueDate < todayKey);
        if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;
        // 2. 星标置顶 (⭐) 优先
        const aStar = !!a.starred;
        const bStar = !!b.starred;
        if (aStar !== bStar) return aStar ? -1 : 1;
        // 3. 有日期/DDL 优先，按日期升序
        const aHasDue = !!a.dueDate;
        const bHasDue = !!b.dueDate;
        if (aHasDue !== bHasDue) return aHasDue ? -1 : 1;
        if (aHasDue && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
        if (a.dueTime && b.dueTime && a.dueTime !== b.dueTime) return a.dueTime < b.dueTime ? -1 : 1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      }
      if (rA === 1) return (b.completedAt || 0) - (a.completedAt || 0);
      return (b.expiredAt || 0) - (a.expiredAt || 0);
    });

    const box = $('taskList');
    syncNativeTodayWidget(todayKey);
    renderShelfLifeBridge(isListView, timelineDate, todayKey);
    if (!list.length) {
      const emptyTip = isListView ? '暂无清单事项' : '暂无日程事项';
      box.innerHTML = `<div class="glass-card empty-box">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" style="opacity:0.48">
          <circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/>
        </svg>
        <p>${esc(emptyTip)}</p>
      </div>`;
      return;
    }

    const nowMs = Date.now();
    box.innerHTML = list.map((t) => {
      const done = !!t.completedAt;
      const expired = !done && !!t.expiredAt;
      const isOverdue = !done && !expired && !!t.dueDate && t.dueDate < todayKey;
      const cat = getCat(t.categoryId);
      const dur = done ? S.formatTaskDuration(t) : '';
      const waitDays = (!done && !expired && t.createdAt) ? Math.floor((nowMs - t.createdAt) / 86400000) : 0;
      const ddlBadge = formatDdlBadge(t, todayKey);
      const stateCls = done ? 'done' : (expired ? 'expired' : '');
      const checkSvg = expired
        ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>`
        : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
      const starSvg = t.starred
        ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`
        : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;

      return `<div class="task-swipe-wrap" data-swipe-id="${esc(t.id)}">
        <div class="swipe-bg">
          <span class="swipe-hint swipe-hint-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
            <em class="swipe-left-txt" style="font-style:normal">${expired ? '恢复待办' : '失效'}</em>
          </span>
          <span class="swipe-hint swipe-hint-right">
            <em class="swipe-right-txt" style="font-style:normal">删除</em>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path></svg>
          </span>
        </div>
        <div class="glass-card task-item ${stateCls}" data-task-id="${esc(t.id)}">
          <button type="button" class="check-btn" data-toggle-id="${esc(t.id)}" aria-label="切换完成状态">
            ${checkSvg}
          </button>
          <div class="task-body">
            <div class="task-top">
              <div class="task-title">${esc(t.title)}</div>
              <button type="button" class="star-btn ${t.starred ? 'active' : ''}" data-star-id="${esc(t.id)}" aria-label="星标置顶" title="${t.starred ? '取消星标置顶' : '设为星标置顶'}">
                ${starSvg}
              </button>
            </div>
            ${t.note ? `<div class="task-note"><span class="task-note-tag">创建备注:</span>${esc(t.note)}</div>` : ''}
            ${t.completeNote ? `<div class="task-note"><span class="task-note-tag">完成备注:</span>${esc(t.completeNote)}</div>` : ''}
            <div class="time-meta-row">
              <span class="meta-badge badge-cat"><span class="cat-dot" style="background:${esc(cat.color)}"></span>${esc(cat.name)}</span>
              ${(!done && !expired && t.starred) ? `<span class="meta-badge badge-starred">⭐ 置顶</span>` : ''}
              ${t.repeatTag ? `<span class="meta-badge badge-created">${esc(t.repeatTag)}</span>` : ''}
              ${ddlBadge}
              ${isOverdue ? `<button type="button" class="postpone-mini-btn" data-postpone-today="${esc(t.id)}">↪ 顺延至今天</button>` : ''}
              <span class="meta-badge badge-created">创建 ${esc(S.formatShortTime(t.createdAt))}</span>
              ${(!done && !expired && !t.dueDate && waitDays >= 1) ? `<span class="meta-badge badge-cat">已记下 ${waitDays}天</span>` : ''}
              ${expired ? `<span class="meta-badge badge-expired">已失效 ${esc(S.formatShortTime(t.expiredAt))}</span>` : ''}
              ${done ? `<span class="meta-badge badge-completed">完成 ${esc(S.formatShortTime(t.completedAt))}</span>` : ''}
              ${dur ? `<span class="meta-badge badge-duration">时隔 ${esc(dur)}</span>` : ''}
              ${(done && t.archivedAt) ? `<span class="meta-badge badge-archived">📦 已归档</span>` : ''}
            </div>
          </div>
        </div>
      </div>`;
    }).join('');
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  // 同步「今日待办事项」至安卓原生桌面小组件 (TimeTraceWidgetProvider)
  function syncNativeTodayWidget(todayKey) {
    if (!window.AndroidBridge) return;
    try {
      const dKey = todayKey || S.formatDateKey(Date.now());
      const curYPrefix = dKey.slice(0, 5);
      const allActive = activeTasks();
      const todayOpen = allActive.filter((t) => {
        if (t.completedAt || t.expiredAt) return false;
        if (t.dueDate === dKey) return true;
        if (!isListTask(t) && t.dueDate && t.dueDate < dKey) return true;
        return false;
      });
      const todayDoneCount = allActive.filter((t) => {
        if (!t.completedAt) return false;
        return S.formatDateKey(t.completedAt) === dKey || t.dueDate === dKey;
      }).length;

      todayOpen.sort((a, b) => {
        const aOver = !!(a.dueDate && a.dueDate < dKey);
        const bOver = !!(b.dueDate && b.dueDate < dKey);
        if (aOver !== bOver) return aOver ? -1 : 1;
        if (!!a.starred !== !!b.starred) return a.starred ? -1 : 1;
        if (a.dueTime && b.dueTime && a.dueTime !== b.dueTime) return a.dueTime < b.dueTime ? -1 : 1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });

      const totalCount = todayOpen.length + todayDoneCount;
      const title = '今日待办';
      const badge = todayOpen.length > 0
        ? ('待办 ' + todayOpen.length + '/' + totalCount)
        : (totalCount > 0 ? ('已完成 ' + todayDoneCount + '/' + totalCount) : '今日已清');

      const items = todayOpen.slice(0, 30).map((t) => {
        const isOver = !!(t.dueDate && t.dueDate < dKey);
        const cat = getCat(t.categoryId);
        const shortDue = t.dueDate
          ? (t.dueDate.startsWith(curYPrefix) ? t.dueDate.slice(5) : t.dueDate)
          : '';
        let sub = cat.name;
        if (t.repeatTag) {
          sub += ' · 重复:' + t.repeatTag.replace(/\s*\(\d+\/\d+\)$/, '') + (shortDue ? (' ' + shortDue) : '') + (t.dueTime ? (' ' + t.dueTime) : '');
        } else if (isListTask(t)) {
          sub += ' · 清单' + (shortDue ? (' DDL:' + shortDue) : '');
        } else {
          sub += ' · 日程:' + (shortDue || '') + (t.dueTime ? (' ' + t.dueTime) : ' 全天');
        }
        if (isOver) sub += ' · 超期';
        return {
          id: t.id,
          title: t.title || '未命名事项',
          sub,
          isOverdue: isOver
        };
      });

      if (typeof window.AndroidBridge.updateTodayWidgetV2 === 'function') {
        window.AndroidBridge.updateTodayWidgetV2(
          title,
          badge,
          JSON.stringify(items),
          todayDoneCount,
          totalCount,
          (cfg.giteeToken || '').trim(),
          (cfg.gistId || '').trim()
        );
      } else if (typeof window.AndroidBridge.updateTodayWidget === 'function') {
        const lines = items.map((it) => '○ ' + it.title + ' (' + it.sub + ')');
        window.AndroidBridge.updateTodayWidget(title, badge, lines.join('\n'));
      }
    } catch (e) {}
  }

  // 生成预填好本机 Gitee Token 与 Gist ID 的 iPhone Scriptable 桌面小组件脚本（支持大字号+点击圆圈直接完成事项+点击进入日程页）
  function buildIosScriptableWidgetCode(token, gistId) {
    const safeToken = String(token || '').trim() || '请填入你的Gitee私人令牌';
    const safeGistId = String(gistId || '').trim() || '请填入你的云端同步库ID';
    return [
      '// Variables used by Scriptable.',
      '// icon-color: deep-purple; icon-glyph: calendar-check;',
      '// 时光待办 (TimeTrace Todo) · iPhone 桌面小组件脚本（大字号 + 点击事项直接完成 + 点击打开日程页）',
      '// 使用方法：在 App Store 下载免费 App「Scriptable」-> 右上角 + 新建脚本 -> 粘贴本代码 -> 在 iPhone 桌面添加 Scriptable 小组件并选择本脚本即可。',
      '',
      'const GITEE_TOKEN = ' + JSON.stringify(safeToken) + ';',
      'const GIST_ID = ' + JSON.stringify(safeGistId) + ';',
      'const APP_URL = "https://bibubibu1106.github.io/timetrace/?from=widget";',
      '',
      'function pad2(n) { return n < 10 ? "0" + n : "" + n; }',
      'const now = new Date();',
      'const todayKey = now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());',
      'const curYPrefix = now.getFullYear() + "-";',
      '',
      'let todayOpen = [];',
      'let todayDoneCnt = 0;',
      'let catMap = { cat_work: "工作", cat_life: "生活", cat_shop: "购物", cat_idea: "灵感" };',
      'try {',
      '  const url = "https://gitee.com/api/v5/gists/" + encodeURIComponent(GIST_ID) + "?access_token=" + encodeURIComponent(GITEE_TOKEN) + "&_t=" + Date.now();',
      '  const req = new Request(url);',
      '  req.timeoutInterval = 8;',
      '  const gist = await req.loadJSON();',
      '  const content = gist && gist.files && gist.files["timetrace_todo_sync_v1.json"] && gist.files["timetrace_todo_sync_v1.json"].content;',
      '  if (content) {',
      '    const store = JSON.parse(content);',
      '    if (Array.isArray(store.categories)) {',
      '      store.categories.forEach(c => { if (c && c.id && !c.deletedAt) catMap[c.id] = c.name || "默认"; });',
      '    }',
      '    const tasks = Array.isArray(store.tasks) ? store.tasks : [];',
      '    tasks.forEach(t => {',
      '      if (!t || t.deletedAt || String(t.id || "").startsWith("t_welcome_")) return;',
      '      if (t.completedAt) {',
      '        const d = new Date(t.completedAt);',
      '        const dk = d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());',
      '        if (dk === todayKey || t.dueDate === todayKey) todayDoneCnt++;',
      '        return;',
      '      }',
      '      if (t.expiredAt) return;',
      '      const isList = t.taskKind === "list" || (!t.taskKind && !t.dueDate);',
      '      if (t.dueDate === todayKey || (!isList && t.dueDate && t.dueDate < todayKey)) {',
      '        todayOpen.push(t);',
      '      }',
      '    });',
      '    todayOpen.sort((a, b) => {',
      '      const aOver = !!(a.dueDate && a.dueDate < todayKey);',
      '      const bOver = !!(b.dueDate && b.dueDate < todayKey);',
      '      if (aOver !== bOver) return aOver ? -1 : 1;',
      '      if (!!a.starred !== !!b.starred) return a.starred ? -1 : 1;',
      '      return (b.createdAt || 0) - (b.createdAt || 0);',
      '    });',
      '  }',
      '} catch (e) {}',
      '',
      'const totalCnt = todayOpen.length + todayDoneCnt;',
      'const w = new ListWidget();',
      'w.url = APP_URL;',
      'const grad = new LinearGradient();',
      'grad.colors = [new Color("#261B4D"), new Color("#3B276B")];',
      'grad.locations = [0, 1];',
      'w.backgroundGradient = grad;',
      'w.setPadding(13, 15, 12, 15);',
      '',
      'const head = w.addStack();',
      'head.layoutHorizontally();',
      'head.centerAlignContent();',
      'head.url = APP_URL;',
      'const titleTxt = head.addText("今日待办");',
      'titleTxt.font = Font.boldSystemFont(15.5);',
      'titleTxt.textColor = new Color("#FFFFFF");',
      'head.addSpacer(6);',
      'const cntTxt = head.addText(todayOpen.length + "/" + totalCnt);',
      'cntTxt.font = Font.boldSystemFont(13);',
      'cntTxt.textColor = new Color("#CBD5E1");',
      'head.addSpacer();',
      'const moreTxt = head.addText("日程 ›");',
      'moreTxt.font = Font.boldSystemFont(12);',
      'moreTxt.textColor = new Color("#FDE68A");',
      '',
      'w.addSpacer(8);',
      'const maxShow = config.widgetFamily === "small" ? 2 : (config.widgetFamily === "large" ? 6 : 3);',
      'if (todayOpen.length === 0) {',
      '  const empty = w.addText("✨ 今日待办事项已全部完成");',
      '  empty.font = Font.systemFont(14);',
      '  empty.textColor = new Color("#CBD5E1");',
      '} else {',
      '  const slice = todayOpen.slice(0, maxShow);',
      '  for (let i = 0; i < slice.length; i++) {',
      '    const t = slice[i];',
      '    const isOver = t.dueDate && t.dueDate < todayKey;',
      '    const shortDue = t.dueDate ? (t.dueDate.startsWith(curYPrefix) ? t.dueDate.slice(5) : t.dueDate) : "";',
      '    const cName = catMap[t.categoryId] || "默认";',
      '    const subStr = cName + " · 日程:" + shortDue + (t.dueTime ? (" " + t.dueTime) : " 全天") + (isOver ? " · 超期" : "");',
      '    const row = w.addStack();',
      '    row.layoutHorizontally();',
      '    row.centerAlignContent();',
      '    row.url = APP_URL + "&completeId=" + encodeURIComponent(t.id);',
      '    const circle = row.addText("◯");',
      '    circle.font = Font.boldSystemFont(16);',
      '    circle.textColor = new Color("#7DD3FC");',
      '    row.addSpacer(8);',
      '    const col = row.addStack();',
      '    col.layoutVertically();',
      '    const tLine = col.addText(t.title || "未命名事项");',
      '    tLine.font = Font.boldSystemFont(14.5);',
      '    tLine.textColor = new Color("#FFFFFF");',
      '    tLine.lineLimit = 1;',
      '    const sLine = col.addText(subStr);',
      '    sLine.font = Font.systemFont(11.5);',
      '    sLine.textColor = isOver ? new Color("#FCA5A5") : new Color("#CBD5E1");',
      '    sLine.lineLimit = 1;',
      '    row.addSpacer();',
      '    if (i < slice.length - 1) w.addSpacer(6);',
      '  }',
      '}',
      'w.addSpacer();',
      'Script.setWidget(w);',
      'if (config.runsInApp) await w.presentMedium();',
      'Script.complete();'
    ].join('\n');
  }

  // ==================== 赏味志 ⇄ 时光待办 临期保鲜联动渲染与双向销账 ====================
  const PRESET_LOC_NAMES = {
    fridge_cold: '冰箱冷藏室',
    fridge_freeze: '冰箱冷冻室',
    fridge_fresh: '果蔬变温室',
    cabinet_room: '常温储物柜',
    cabinet_kitchen: '厨房调料架',
    cabinet_dark: '阴凉避光处',
    care_vanity: '梳妆护肤柜',
    care_med: '家庭医药箱',
    care_bath: '洗漱浴室柜'
  };

  function computeShelfItemBridgeInfo(it, shelfStore, todayKey) {
    if (!it || it.status === 'consumed' || it.status === 'discarded') return null;
    const isOpened = Boolean(it.isOpened);
    const locId = (isOpened && it.openedStorage) ? it.openedStorage : (it.initialStorage || 'fridge_cold');
    let locName = PRESET_LOC_NAMES[locId] || '保鲜库';
    if (shelfStore && shelfStore.presetCustomMeta && shelfStore.presetCustomMeta[locId] && shelfStore.presetCustomMeta[locId].name) {
      locName = shelfStore.presetCustomMeta[locId].name;
    }
    if (shelfStore && Array.isArray(shelfStore.customStorages)) {
      const cLoc = shelfStore.customStorages.find((c) => c && c.id === locId);
      if (cLoc && cLoc.name) locName = cLoc.name;
    }

    const effExp = (isOpened && it.openedExpiryDate)
      ? ((it.unopenedExpiryDate && it.unopenedExpiryDate < it.openedExpiryDate) ? it.unopenedExpiryDate : it.openedExpiryDate)
      : (it.unopenedExpiryDate || '');
    if (!effExp) return null;

    const p1 = effExp.split('-');
    const p0 = todayKey.split('-');
    if (p1.length !== 3 || p0.length !== 3) return null;
    const dtExp = new Date(parseInt(p1[0], 10), parseInt(p1[1], 10) - 1, parseInt(p1[2], 10), 0, 0, 0, 0);
    const dtNow = new Date(parseInt(p0[0], 10), parseInt(p0[1], 10) - 1, parseInt(p0[2], 10), 0, 0, 0, 0);
    const daysLeft = Math.round((dtExp.getTime() - dtNow.getTime()) / 86400000);

    let statusText = '';
    if (daysLeft < 0) statusText = '已过期 ' + Math.abs(daysLeft) + ' 天';
    else if (daysLeft === 0) statusText = '今天到期';
    else statusText = '剩 ' + daysLeft + ' 天';

    return {
      id: it.id,
      name: it.name || '未命名物品',
      stickerDataUrl: it.stickerDataUrl || '',
      locName,
      isOpened,
      effExp,
      daysLeft,
      statusText
    };
  }

  function getTodoShelfAlertDays(shelfStore) {
    if (shelfStore && shelfStore.alertConfig && Number(shelfStore.alertConfig.todoDays) > 0) {
      return Number(shelfStore.alertConfig.todoDays);
    }
    if (Number(cfg.shelfTodoAlertDays) > 0) {
      return Number(cfg.shelfTodoAlertDays);
    }
    return 3;
  }

  function renderShelfLifeBridge(isListView, selectedDateKey, todayKey) {
    const bridgeEl = $('shelfLifeBridgeBox');
    if (!bridgeEl) return;
    if (isListView || typeof Sync.loadShelfLifeCache !== 'function') {
      bridgeEl.classList.add('hidden');
      return;
    }

    const shelfStore = Sync.loadShelfLifeCache();
    const todoAlertDays = getTodoShelfAlertDays(shelfStore);
    const rawItems = (shelfStore && Array.isArray(shelfStore.items)) ? shelfStore.items : [];
    const matched = [];

    rawItems.forEach((it) => {
      const info = computeShelfItemBridgeInfo(it, shelfStore, todayKey);
      if (!info) return;
      if (!selectedDateKey || selectedDateKey === todayKey) {
        // 今日日程或全部日程：展示所有剩 <= todoAlertDays 天或已过期的物品
        if (info.daysLeft <= todoAlertDays) matched.push(info);
      } else {
        // 点选未来某天：展示当天到期的物品
        if (info.effExp === selectedDateKey) matched.push(info);
      }
    });

    if (matched.length === 0) {
      bridgeEl.classList.add('hidden');
      bridgeEl.innerHTML = '';
      return;
    }

    matched.sort((a, b) => a.daysLeft - b.daysLeft);
    bridgeEl.classList.remove('hidden');
    bridgeEl.innerHTML = `
      <div class="glass-card shelflife-bridge-card">
        <div class="shelflife-bridge-head">
          <span>❄️ 赏味志 · 临期提醒 (${matched.length}件)</span>
          <span class="shelflife-bridge-legend"><span class="legend-use-up">✓ 已用完</span><span class="legend-sep">/</span><span class="legend-discard">✕ 已丢弃</span></span>
        </div>
        <div class="shelflife-bridge-list">
          ${matched.map((m) => `
            <div class="shelflife-bridge-row">
              <div class="shelflife-row-left">
                ${m.stickerDataUrl ? `<img class="shelflife-row-thumb" src="${m.stickerDataUrl}" alt="${esc(m.name)}" />` : ''}
                <div class="shelflife-row-text">
                  <div class="shelflife-row-name">${esc(m.name)}</div>
                  <div class="shelflife-row-meta">${esc(m.locName)}${m.isOpened ? ' · 已开封' : ''} · <strong>${esc(m.statusText)}</strong></div>
                </div>
              </div>
              <div class="shelflife-act-group">
                <button type="button" class="shelf-act-btn use-up" title="已用完" aria-label="已用完" onclick="window.TimeTraceApp.finishShelfLifeItem('${esc(m.id)}', 'consumed')">✓</button>
                <button type="button" class="shelf-act-btn discard" title="已丢弃" aria-label="已丢弃" onclick="window.TimeTraceApp.finishShelfLifeItem('${esc(m.id)}', 'discarded')">✕</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function finishShelfLifeItem(itemId, endingStatus) {
    if (typeof Sync.loadShelfLifeCache !== 'function') return;
    const shelfStore = Sync.loadShelfLifeCache();
    const item = (shelfStore.items || []).find((x) => x && x.id === itemId);
    if (!item) return;
    const prevStatus = item.status || 'active';
    item.status = endingStatus || 'consumed';
    item.finishedAt = Date.now();
    item.updatedAt = Date.now();
    Sync.updateShelfLifeItemInCloud(cfg, shelfStore);
    renderCalendar();
    renderTaskList();

    const msg = endingStatus === 'discarded'
      ? `✕「${item.name}」已丢弃`
      : `✓「${item.name}」已用完`;
    showToast(msg, '撤销', () => {
      const curStore = Sync.loadShelfLifeCache();
      const target = (curStore.items || []).find((x) => x && x.id === itemId);
      if (target) {
        target.status = prevStatus;
        target.updatedAt = Date.now();
        Sync.updateShelfLifeItemInCloud(cfg, curStore);
        renderCalendar();
        renderTaskList();
      }
    });
  }

  // 日历圆点仅标记两类：1. 有日程提醒(ddl，含赏味志到期物品)  2. 已完成(finish，含从清单打勾完成的事项)
  function buildDayMap() {
    const dayMap = new Map();
    const ensureDay = (k) => {
      if (!dayMap.has(k)) dayMap.set(k, { ddl: 0, finish: 0 });
      return dayMap.get(k);
    };
    activeTasks().forEach((t) => {
      if (t.completedAt) ensureDay(S.formatDateKey(t.completedAt)).finish++;
      if (t.dueDate && !t.completedAt && !t.expiredAt) ensureDay(t.dueDate).ddl++;
    });
    if (typeof Sync.loadShelfLifeCache === 'function') {
      const todayKey = S.formatDateKey(Date.now());
      const shelfStore = Sync.loadShelfLifeCache();
      ((shelfStore && shelfStore.items) || []).forEach((it) => {
        const info = computeShelfItemBridgeInfo(it, shelfStore, todayKey);
        if (info && info.effExp) {
          ensureDay(info.effExp).ddl++;
        }
      });
    }
    return dayMap;
  }

  function renderCalendar() {
    const dayMap = buildDayMap();
    const todayKey = S.formatDateKey(Date.now());
    $('clearDateBtn').classList.toggle('active', !timelineDate);
    if ($('calTodayBtn')) $('calTodayBtn').classList.toggle('active', timelineDate === todayKey);
    if ($('calFoldLabel')) {
      $('calFoldLabel').textContent = calCollapsed ? '下滑展开全月' : '上划收起本周';
    }

    let cells = [];
    if (calCollapsed) {
      const ref = new Date(calCursorDate.getFullYear(), calCursorDate.getMonth(), calCursorDate.getDate());
      const dow = (ref.getDay() + 6) % 7; // 周一为 0
      const monday = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - dow);
      const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
      $('calMonthTitle').textContent = `${pad2(monday.getMonth() + 1)}.${pad2(monday.getDate())} - ${pad2(sunday.getMonth() + 1)}.${pad2(sunday.getDate())}`;
      for (let i = 0; i < 7; i++) {
        cells.push(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i));
      }
    } else {
      $('calMonthTitle').textContent = calYear + '年 ' + pad2(calMonth + 1) + '月';
      const firstDay = new Date(calYear, calMonth, 1);
      const startOffset = (firstDay.getDay() + 6) % 7;
      const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
      const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
      for (let i = 0; i < totalCells; i++) {
        cells.push(new Date(calYear, calMonth, 1 - startOffset + i));
      }
    }

    let cellsHtml = '';
    for (let i = 0; i < cells.length; i++) {
      const cellDate = cells[i];
      const y = cellDate.getFullYear();
      const m = cellDate.getMonth();
      const d = cellDate.getDate();
      const dKey = y + '-' + pad2(m + 1) + '-' + pad2(d);
      const isOther = !calCollapsed && (m !== calMonth);
      const info = dayMap.get(dKey);
      const hasData = !!(info && (info.ddl || info.finish));

      let dots = '';
      if (info) {
        if (info.ddl > 0) dots += '<i class="cal-dot ddl" title="有日程提醒"></i>';
        if (info.finish > 0) dots += '<i class="cal-dot finish" title="有完成事项"></i>';
      }

      const cls = [
        'cal-cell',
        isOther ? 'other-month' : '',
        hasData ? 'has-data' : '',
        dKey === todayKey ? 'is-today' : '',
        dKey === timelineDate ? 'selected' : ''
      ].filter(Boolean).join(' ');

      cellsHtml += `<button type="button" class="${cls}" data-cal-date="${dKey}" data-cal-y="${y}" data-cal-m="${m}" data-cal-d="${d}">
        <span class="cal-day-num">${d}</span>
        <span class="cal-dots">${dots}</span>
      </button>`;
    }
    $('calGrid').innerHTML = cellsHtml;
  }

  function shiftCalendarPage(delta) {
    const grid = $('calGrid');
    if (grid) {
      grid.style.transform = delta > 0 ? 'translateX(-14px)' : 'translateX(14px)';
      grid.style.opacity = '0.45';
      setTimeout(() => { grid.style.transform = ''; grid.style.opacity = '1'; }, 150);
    }
    if (calCollapsed) {
      calCursorDate = new Date(calCursorDate.getFullYear(), calCursorDate.getMonth(), calCursorDate.getDate() + delta * 7);
      calYear = calCursorDate.getFullYear();
      calMonth = calCursorDate.getMonth();
    } else {
      const next = new Date(calYear, calMonth + delta, 1);
      calYear = next.getFullYear();
      calMonth = next.getMonth();
      calCursorDate = new Date(calYear, calMonth, Math.min(calCursorDate.getDate(), new Date(calYear, calMonth + 1, 0).getDate()));
    }
    renderCalendar();
  }

  function setCalendarCollapsed(collapsed) {
    if (calCollapsed === collapsed) return;
    calCollapsed = collapsed;
    const grid = $('calGrid');
    if (grid) {
      grid.style.transform = collapsed ? 'translateY(-8px)' : 'translateY(8px)';
      grid.style.opacity = '0.5';
      setTimeout(() => { grid.style.transform = ''; grid.style.opacity = '1'; }, 150);
    }
    renderCalendar();
  }

  const DEFAULT_DOCK_ORDER = ['todo', 'list', 'add', 'settings'];
  const NAV_TAB_META = {
    todo: {
      dockLabel: '日程',
      sideLabel: '日程提醒',
      outlineSvg: '<svg class="nav-ico-outline" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="3.5"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
      filledSvg: '<svg class="nav-ico-filled" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 2a1 1 0 0 1 1 1v1h8V3a1 1 0 1 1 2 0v1h1.5A3.5 3.5 0 0 1 23 7.5v12A3.5 3.5 0 0 1 19.5 23h-15A3.5 3.5 0 0 1 1 19.5v-12A3.5 3.5 0 0 1 4.5 4H6V3a1 1 0 0 1 1-1zm-3.8 8v9.5c0 .72.58 1.3 1.3 1.3h15c.72 0 1.3-.58 1.3-1.3V10H3.2zm4.8 3.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm4 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm4 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z"/></svg>'
    },
    list: {
      dockLabel: '清单',
      sideLabel: '待办清单',
      outlineSvg: '<svg class="nav-ico-outline" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="3.5"/><line x1="8.5" y1="8.5" x2="15.5" y2="8.5"/><line x1="8.5" y1="12.5" x2="15.5" y2="12.5"/><line x1="8.5" y1="16.5" x2="13" y2="16.5"/></svg>',
      filledSvg: '<svg class="nav-ico-filled" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 2h9A3.5 3.5 0 0 1 20 5.5v13a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 18.5v-13A3.5 3.5 0 0 1 7.5 2zm1 5.5a1 1 0 0 0 0 2h7a1 1 0 1 0 0-2h-7zm0 4a1 1 0 0 0 0 2h7a1 1 0 1 0 0-2h-7zm0 4a1 1 0 0 0 0 2h4.5a1 1 0 1 0 0-2H8.5z"/></svg>'
    },
    add: {
      dockLabel: '添加',
      sideLabel: '添加新事项',
      outlineSvg: '<svg class="nav-ico-outline" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>',
      filledSvg: '<svg class="nav-ico-filled" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 5a1.1 1.1 0 0 0-1.1 1.1v2.8H8.1a1.1 1.1 0 1 0 0 2.2h2.8v2.8a1.1 1.1 0 1 0 2.2 0v-2.8h2.8a1.1 1.1 0 1 0 0-2.2h-2.8V8.1A1.1 1.1 0 0 0 12 7z"/></svg>'
    },
    settings: {
      dockLabel: '我的',
      sideLabel: '我的',
      outlineSvg: '<svg class="nav-ico-outline" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
      filledSvg: '<svg class="nav-ico-filled" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="7.2" r="4.5"/><path d="M4 20.2C4 16.5 7.3 14 12 14s8 2.5 8 6.2a1.3 1.3 0 0 1-1.3 1.3H5.3A1.3 1.3 0 0 1 4 20.2z"/></svg>'
    }
  };

  function getDockOrder() {
    const raw = Array.isArray(cfg.dockOrder) ? cfg.dockOrder : [];
    const valid = raw.filter((k, idx) => NAV_TAB_META[k] && raw.indexOf(k) === idx);
    DEFAULT_DOCK_ORDER.forEach((k) => {
      if (!valid.includes(k)) valid.push(k);
    });
    return valid;
  }

  function renderNavBars() {
    const order = getDockOrder();
    const dockEl = $('bottomDock');
    if (dockEl) {
      dockEl.innerHTML = order.map((k) => {
        const m = NAV_TAB_META[k];
        const act = activeTab === k ? 'active' : '';
        return `<button type="button" class="dock-tab ${act}" data-tab="${k}">
          ${m.outlineSvg}${m.filledSvg}
          ${esc(m.dockLabel)}
        </button>`;
      }).join('');
    }
    const sideNavEl = $('sideNavTabs');
    if (sideNavEl) {
      sideNavEl.innerHTML = order.map((k) => {
        const m = NAV_TAB_META[k];
        const act = activeTab === k ? 'active' : '';
        return `<button type="button" class="side-nav-btn ${act}" data-tab="${k}">
          <span class="side-nav-left">
            ${m.outlineSvg}${m.filledSvg}
            ${esc(m.sideLabel)}
          </span>
        </button>`;
      }).join('');
    }
  }
  function renderSettings() {
    const tasks = activeTasks();
    const nowObj = new Date();
    const curPrefix = nowObj.getFullYear() + '-' + pad2(nowObj.getMonth() + 1) + '-';
    const dow = (nowObj.getDay() + 6) % 7; // 周一为 0
    const mondayStartMs = new Date(nowObj.getFullYear(), nowObj.getMonth(), nowObj.getDate() - dow, 0, 0, 0, 0).getTime();

    const doneTasks = tasks.filter((t) => !!t.completedAt);
    const unarchivedDoneTasks = doneTasks.filter((t) => !t.archivedAt);
    const archivedDoneCnt = doneTasks.length - unarchivedDoneTasks.length;
    const weekDone = doneTasks.filter((t) => t.completedAt >= mondayStartMs).length;
    const monthDone = doneTasks.filter((t) => S.formatDateKey(t.completedAt).startsWith(curPrefix)).length;

    // 清单消化率（仅统计真实清单事项：已完成 / (已完成 + 待办)，排除已失效与未来预生成的重复日程）
    const listTasksValid = tasks.filter((t) => isListTask(t) && !t.expiredAt);
    const listDoneCnt = listTasksValid.filter((t) => !!t.completedAt).length;
    const listOpenCnt = listTasksValid.filter((t) => !t.completedAt).length;
    const digestRate = listTasksValid.length > 0 ? Math.round((listDoneCnt / listTasksValid.length) * 100) : 0;

    if ($('statWeekDone')) $('statWeekDone').textContent = weekDone;
    if ($('statMonthDone')) $('statMonthDone').textContent = monthDone;
    if ($('statDigestRate')) $('statDigestRate').textContent = digestRate + '%';
    $('myStatsSub').textContent = `待办 ${listOpenCnt} 项 · 累计完成 ${doneTasks.length} 项（已归档 ${archivedDoneCnt} 项）`;

    if ($('exportUnarchivedXlsxBtn')) {
      $('exportUnarchivedXlsxBtn').textContent = unarchivedDoneTasks.length > 0
        ? `导出并归档未归档事项 (${unarchivedDoneTasks.length}条 .xlsx)`
        : '导出并归档未归档事项 (暂无新增)';
    }
    if ($('exportAllDoneXlsxBtn')) {
      $('exportAllDoneXlsxBtn').textContent = `导出全部已完成 (${doneTasks.length}条 .xlsx)`;
    }

    const orderEl = $('dockOrderConfigList');
    if (orderEl) {
      const order = getDockOrder();
      orderEl.innerHTML = order.map((k) => {
        const m = NAV_TAB_META[k];
        return `<div class="dock-drag-pill" data-drag-dock="${k}">
          <span class="dock-drag-grip">⋮⋮</span>${m.outlineSvg}<span>${esc(m.dockLabel)}</span>
        </div>`;
      }).join('');
    }
    const curStart = cfg.startPage || 'todo';
    document.querySelectorAll('#startPageChips [data-start-page]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.startPage === curStart);
    });
    const shelfStoreForAlert = typeof Sync.loadShelfLifeCache === 'function' ? Sync.loadShelfLifeCache() : null;
    const curTodoAlertDays = getTodoShelfAlertDays(shelfStoreForAlert);
    document.querySelectorAll('#todoShelfAlertChips [data-todo-shelf-days]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.todoShelfDays) === curTodoAlertDays);
    });

    $('syncModeSelect').value = cfg.mode || 'gitee';
    $('giteeBox').classList.toggle('hidden', cfg.mode === 'server');
    $('serverBox').classList.toggle('hidden', cfg.mode !== 'server');
    $('giteeTokenInput').value = cfg.giteeToken || '';
    $('gistIdInput').value = cfg.gistId || '';
    $('serverUrlInput').value = cfg.serverUrl || '';
    $('serverTokenInput').value = cfg.serverToken || '';
    const isBound = (cfg.mode === 'gitee' && cfg.giteeToken && cfg.gistId) || (cfg.mode === 'server' && cfg.serverUrl);
    if (isBound && !$('pairCodeInput').value) {
      try { $('pairCodeInput').value = Sync.encodePairCode(cfg); } catch (e) {}
    }
    if ($('lastSyncText')) {
      if (cfg.lastSyncError) {
        $('lastSyncText').style.color = 'var(--danger)';
        $('lastSyncText').textContent = '⚠ ' + cfg.lastSyncError;
      } else if (cfg.lastSyncAt) {
        $('lastSyncText').style.color = 'var(--primary)';
        const dt = new Date(cfg.lastSyncAt);
        const mdHms = pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) + ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes()) + ':' + pad2(dt.getSeconds());
        $('lastSyncText').textContent = '✓ ' + mdHms;
      } else {
        $('lastSyncText').style.color = 'var(--primary)';
        $('lastSyncText').textContent = isBound ? '待同步' : '尚未云同步';
      }
    }
    if ($('createVaultBtn')) {
      $('createVaultBtn').textContent = cfg.gistId ? '已创建同步库（无需再点）' : '首台设备：一键创建同步库';
    }
    const footEl = $('todoStorageFootprintLabel');
    if (footEl) {
      const bytes = JSON.stringify(store || {}).length;
      const kb = Math.max(1, Math.round(bytes / 1024));
      const mbText = kb >= 1024 ? (kb / 1024).toFixed(2) + ' MB' : kb + ' KB';
      footEl.textContent = `存储：${mbText}`;
    }

    const linksEl = $('quickLinksList');
    if (linksEl) {
      const p = 'https:/';
      const defaultLinks = [
        { name: '时光待办网页版（在线访问 / 添加到主屏幕）', url: [p, 'bibubibu1106.github.io', 'timetrace', ''].join('/'), builtin: true },
        { name: '时光待办 GitHub 开源项目仓库', url: [p, 'github.com', 'Bibubibu1106', 'timetrace'].join('/'), builtin: true },
        { name: '码云 Gitee 私人令牌管理页（各自登录管理自己的 Token）', url: [p, 'gitee.com', 'profile', 'personal_access_tokens'].join('/'), builtin: true },
        { name: '码云 Gitee 云端代码片段（各自查看自己的云同步数据）', url: [p, 'gitee.com', 'dashboard', 'codes'].join('/'), builtin: true }
      ];
      const userLinks = Array.isArray(cfg.customLinks) ? cfg.customLinks : [];
      const memoLinks = defaultLinks.concat(userLinks);
      linksEl.innerHTML = memoLinks.map((lk, idx) => `
        <div class="link-row">
          <div class="link-info">
            <div class="link-name">${esc(lk.name)}</div>
            <div class="link-url">${esc(lk.url)}</div>
          </div>
          <div class="link-actions">
            <button type="button" class="link-mini-btn" data-copy-url="${esc(lk.url)}">复制</button>
            <button type="button" class="link-mini-btn" data-open-url="${esc(lk.url)}">打开</button>
            ${!lk.builtin ? `<button type="button" class="link-mini-btn" style="color:var(--danger)" data-del-link="${idx - defaultLinks.length}">删除</button>` : ''}
          </div>
        </div>
      `).join('');
    }

    renderManageCats();

    if ($('catHueSlider')) $('catHueSlider').value = String(pickedCatHue);
    if ($('catColorPreviewDot')) $('catColorPreviewDot').style.background = pickedCatColor;
    if ($('startPageSelect')) $('startPageSelect').value = cfg.startPage || 'todo';
  }

  function formatSyncClockHm(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function updateSyncBadge(state, text) {
    let finalTxt = text;
    if (state === 'ok' && (text === '已同步' || text === '已绑定') && cfg.lastSyncAt) {
      finalTxt = '已同步 ' + formatSyncClockHm(cfg.lastSyncAt);
    }
    ['syncDot', 'sideSyncDot'].forEach((id) => { if ($(id)) $(id).className = 'sync-dot ' + (state || ''); });
    ['syncLabel', 'sideSyncLabel'].forEach((id) => { if ($(id)) $(id).textContent = finalTxt; });
  }

  async function triggerSync(silent) {
    if (isSyncing) return;
    const readyGitee = cfg.mode === 'gitee' && cfg.giteeToken && cfg.gistId;
    const readySrv = cfg.mode === 'server' && cfg.serverUrl;
    if (!readyGitee && !readySrv) {
      if (!silent) {
        switchTab('settings');
        showToast('请先在「我的」页面配置云同步或粘贴配对码');
      }
      return;
    }
    isSyncing = true;
    updateSyncBadge('busy', '同步中');
    try {
      const merged = cfg.mode === 'server'
        ? await Sync.syncCustomServer(cfg, store)
        : await Sync.syncGitee(cfg, store);
      store = merged;
      S.saveStore(store);
      cfg.lastSyncAt = Date.now();
      cfg.lastSyncError = '';
      S.saveConfig(cfg);
      updateSyncBadge('ok', '已同步');
      renderAll();
      if (!silent) showToast('多端数据同步成功');
    } catch (err) {
      const errMsg = (err && err.message) ? err.message : '同步失败';
      cfg.lastSyncError = errMsg;
      S.saveConfig(cfg);
      updateSyncBadge('err', '同步异常');
      renderSettings();
      if (!silent) {
        showToast(errMsg, '复制', () => {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(errMsg).then(() => showToast('已复制错误详情')).catch(() => {});
          }
        }, { duration: 7500 });
      }
    } finally {
      isSyncing = false;
    }
  }

  function saveSyncInputsQuietly() {
    if (!$('syncModeSelect')) return;
    cfg.mode = $('syncModeSelect').value;
    cfg.giteeToken = $('giteeTokenInput').value.trim();
    cfg.gistId = $('gistIdInput').value.trim();
    cfg.serverUrl = $('serverUrlInput').value.trim();
    cfg.serverToken = $('serverTokenInput').value.trim();
    S.saveConfig(cfg);
  }

  function switchTab(tab) {
    if (tab === 'timeline') tab = 'todo';
    if (tab === 'todo' || tab === 'list') {
      if (activeTab !== tab) {
        filterCat = 'all';
        filterStatus = 'open';
        if (tab === 'todo' && !timelineDate) {
          timelineDate = S.formatDateKey(Date.now());
        }
      }
      lastBrowseTab = tab;
    } else if (tab === 'add') {
      addMode = lastBrowseTab === 'list' ? 'list' : 'schedule';
      const defDate = timelineDate || S.formatDateKey(Date.now());
      if (!newDueDate) newDueDate = defDate;
      if (!intervalStartDate) intervalStartDate = defDate;
    }
    activeTab = tab;
    const isTaskView = (tab === 'todo' || tab === 'list');
    if ($('view-todo')) $('view-todo').classList.toggle('hidden', !isTaskView);
    if ($('calendarCard')) $('calendarCard').classList.toggle('hidden', tab !== 'todo');
    if ($('view-add')) $('view-add').classList.toggle('hidden', tab !== 'add');
    if ($('view-settings')) $('view-settings').classList.toggle('hidden', tab !== 'settings');
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll('[data-status]').forEach((b) => {
      b.classList.toggle('active', b.dataset.status === filterStatus);
    });
    renderAll();
  }

  function syncModalPickerState() {
    const hasDue = !!$('editDueDate').value;
    const hasDone = !!$('editCompletedAt').value;
    const kind = ($('editTaskKindSelect') && $('editTaskKindSelect').value) || 'schedule';
    if ($('editDueDateLbl')) {
      $('editDueDateLbl').textContent = kind === 'list' ? '截止DDL' : '提醒日期';
    }
    if ($('editDuePlaceholder')) {
      $('editDuePlaceholder').textContent = kind === 'list'
        ? '不设 DDL（点击可设日期）'
        : '点击设置提醒日期';
    }
    $('dueFieldWrap').classList.toggle('is-empty', !hasDue);
    $('clearEditDueBtn').classList.toggle('hidden', !hasDue);
    if ($('clearEditDueRow')) $('clearEditDueRow').classList.toggle('hidden', !hasDue);
    if ($('editClockTriggerBtn') && $('editClockTriggerText') && $('clearEditTimeBtn')) {
      $('editClockTriggerBtn').classList.toggle('is-empty', !editDueTime);
      $('editClockTriggerText').textContent = editDueTime ? ('提醒时间 ' + editDueTime) : '全天 · 时间随机（点击选时）';
      $('clearEditTimeBtn').classList.toggle('hidden', !editDueTime);
    }
    $('doneFieldWrap').classList.toggle('is-empty', !hasDone);
    $('clearEditDoneBtn').classList.toggle('hidden', !hasDone);
    if ($('toggleArchiveTaskBtn')) {
      const curTask = editingTaskId ? store.tasks.find((x) => x.id === editingTaskId) : null;
      $('toggleArchiveTaskBtn').classList.toggle('hidden', !hasDone);
      $('toggleArchiveTaskBtn').textContent = (curTask && curTask.archivedAt) ? '取消归档' : '设为已归档';
    }
  }

  function openTaskModal(taskId) {
    const t = activeTasks().find((x) => x.id === taskId);
    if (!t) return;
    editingTaskId = taskId;
    $('editTitle').value = t.title || '';
    $('editNote').value = t.note || '';
    $('editCompleteNote').value = t.completeNote || '';
    $('editCat').innerHTML = activeCategories().map((c) =>
      `<option value="${esc(c.id)}" ${c.id === t.categoryId ? 'selected' : ''}>${esc(c.name)}</option>`
    ).join('');
    $('editStatusSelect').value = t.completedAt ? 'done' : (t.expiredAt ? 'expired' : 'open');
    if ($('editTaskKindSelect')) {
      $('editTaskKindSelect').value = isListTask(t) ? 'list' : 'schedule';
    }
    $('editDueDate').value = t.dueDate || '';
    editDueTime = t.dueTime || '';
    $('editCreatedAt').value = S.toDatetimeLocal(t.createdAt);
    $('editCompletedAt').value = t.completedAt ? S.toDatetimeLocal(t.completedAt) : '';
    syncModalPickerState();

    const listFlag = isListTask(t);
    const ddlDesc = listFlag
      ? (t.dueDate
        ? ('🔥 待办清单（带 DDL 截止日 ' + esc(t.dueDate) + ' · 置顶倒计时并同步日历）')
        : '📋 待办清单（无固定日期 · 完成后记入当日日程）')
      : ('📅 日程提醒 · ' + esc(t.dueDate || '') + (t.dueTime ? (' ' + esc(t.dueTime)) : '（全天·时间随机）'));
    let lines = `<div class="detail-line"><span class="detail-k">创建记录</span><span class="detail-v">${esc(S.formatFullTime(t.createdAt))}</span></div>`;
    lines += `<div class="detail-line"><span class="detail-k">归属类型</span><span class="detail-v">${ddlDesc}</span></div>`;
    if (t.repeatTag) {
      lines += `<div class="detail-line"><span class="detail-k">周期标记</span><span class="detail-v">${esc(t.repeatTag)}</span></div>`;
    }
    if (t.completedAt) {
      lines += `<div class="detail-line"><span class="detail-k">完成记录</span><span class="detail-v">${esc(S.formatFullTime(t.completedAt))}（时隔 ${esc(S.formatTaskDuration(t))}）</span></div>`;
      lines += `<div class="detail-line"><span class="detail-k">归档状态</span><span class="detail-v">${t.archivedAt ? ('📦 已归档（' + esc(S.formatFullTime(t.archivedAt)) + '）') : '未归档（下次导出时将自动包含并归档）'}</span></div>`;
    } else if (t.expiredAt) {
      lines += `<div class="detail-line"><span class="detail-k">当前状态</span><span class="detail-v">已失效（${esc(S.formatFullTime(t.expiredAt))}）</span></div>`;
    }
    $('detailFullTime').innerHTML = lines;
    const delSeriesBtn = $('deleteSeriesBtn');
    const delSingleBtn = $('deleteTaskBtn');
    if (delSeriesBtn && delSingleBtn) {
      if (t.repeatSeriesId) {
        const sibCnt = activeTasks().filter((x) => x.repeatSeriesId === t.repeatSeriesId).length;
        if (sibCnt > 1) {
          delSingleBtn.textContent = '删本期';
          delSeriesBtn.textContent = `删整组(${sibCnt})`;
          delSeriesBtn.classList.remove('hidden');
        } else {
          delSingleBtn.textContent = '删除事项';
          delSeriesBtn.classList.add('hidden');
        }
      } else {
        delSingleBtn.textContent = '删除事项';
        delSeriesBtn.classList.add('hidden');
      }
    }
    $('taskModal').classList.add('open');
  }

  function closeTaskModal() {
    editingTaskId = null;
    $('taskModal').classList.remove('open');
  }

  function renderAll() {
    renderNavBars();
    renderComposerCats();
    renderNewDdlPill();
    renderRepeatControls();
    renderFilterCats();
    renderCalendar();
    renderTaskList();
    refreshGuardBadge();
    if (activeTab === 'settings') renderSettings();
  }

  function completeTaskFromWidget(taskId, completedAtMs) {
    if (!taskId) return;
    const t = store.tasks.find((x) => x && x.id === taskId);
    if (!t || t.deletedAt) return;
    const ts = Number(completedAtMs) || Date.now();
    t.completedAt = ts;
    t.expiredAt = null;
    t.updatedAt = ts;
    S.saveStore(store);
    renderAll();
    scheduleAutoSync();
  }

  function syncPendingFromAndroidWidget() {
    if (!window.AndroidBridge || typeof window.AndroidBridge.consumeWidgetCompletions !== 'function') return false;
    let changed = false;
    try {
      const raw = window.AndroidBridge.consumeWidgetCompletions();
      if (raw && raw !== '{}') {
        const map = JSON.parse(raw);
        Object.keys(map).forEach((taskId) => {
          const t = store.tasks.find((x) => x && x.id === taskId);
          if (t && !t.deletedAt && !t.completedAt) {
            const ts = Number(map[taskId]) || Date.now();
            t.completedAt = ts;
            t.expiredAt = null;
            t.updatedAt = ts;
            changed = true;
          }
        });
      }
    } catch (e) {}
    if (changed) {
      S.saveStore(store);
      renderAll();
      scheduleAutoSync();
    }
    return changed;
  }

  function openFromWidget(targetTab) {
    syncPendingFromAndroidWidget();
    closeClockPicker();
    closeTaskModal();
    const n = new Date();
    calYear = n.getFullYear();
    calMonth = n.getMonth();
    calCursorDate = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    timelineDate = S.formatDateKey(n.getTime());
    switchTab(targetTab || 'todo');
  }

  function handleBackGesture() {
    // 1. 优先关闭钟表时间选择器弹窗
    if ($('clockModal') && $('clockModal').classList.contains('open')) {
      closeClockPicker();
      return 'closed';
    }
    // 2. 关闭事项详情编辑弹窗
    if ($('taskModal') && $('taskModal').classList.contains('open')) {
      closeTaskModal();
      return 'closed';
    }
    // 3. 若处于「添加」页或「我的(设置)」页，退回上一次浏览的主视图（日程或清单）
    if (activeTab === 'add' || activeTab === 'settings') {
      switchTab(lastBrowseTab || 'todo');
      return 'closed';
    }
    // 4. 若当前正在搜索过滤，侧滑先清空搜索词
    if (searchQuery && searchQuery.trim()) {
      searchQuery = '';
      if ($('searchInput')) $('searchInput').value = '';
      renderAll();
      return 'closed';
    }
    // 5. 若日历正处于展开全月状态，侧滑可收起回紧凑周视图
    if (activeTab === 'todo' && !calCollapsed) {
      calCollapsed = true;
      renderCalendar();
      return 'closed';
    }
    return checkUnsavedOnExit ? checkUnsavedOnExit() : 'none';
  }

  function bindGlobalSwipeBackAndPullDismiss() {
    // A. 屏幕左右边缘向内划动返回（兼容 Android WebView / iOS Safari / 桌面触摸）
    let edgeActive = false;
    let edgeStartX = 0;
    let edgeStartY = 0;
    let edgeDirection = 0;

    document.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) {
        edgeActive = false;
        return;
      }
      const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'RANGE') {
        edgeActive = false;
        return;
      }
      const t = e.touches[0];
      const vw = window.innerWidth || document.documentElement.clientWidth || 360;
      if (t.clientX <= 34) {
        edgeActive = true;
        edgeDirection = 1;
        edgeStartX = t.clientX;
        edgeStartY = t.clientY;
      } else if (t.clientX >= vw - 28) {
        edgeActive = true;
        edgeDirection = -1;
        edgeStartX = t.clientX;
        edgeStartY = t.clientY;
      } else {
        edgeActive = false;
      }
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
      if (!edgeActive || !e.changedTouches || !e.changedTouches.length) return;
      const t = e.changedTouches[0];
      const dx = (t.clientX - edgeStartX) * edgeDirection;
      const dy = Math.abs(t.clientY - edgeStartY);
      edgeActive = false;
      if (dx >= 52 && dx > dy * 1.35) {
        handleBackGesture();
      }
    }, { passive: true });

    // B. 弹窗顶部横条点击关闭 & 向下拖拽丝滑收起弹窗
    if ($('taskModalGrabBar')) {
      $('taskModalGrabBar').addEventListener('click', closeTaskModal);
    }
    if ($('clockModalGrabBar')) {
      $('clockModalGrabBar').addEventListener('click', closeClockPicker);
    }

    const modalConfigs = [
      { id: 'taskModal', closeFn: closeTaskModal },
      { id: 'clockModal', closeFn: closeClockPicker }
    ];
    modalConfigs.forEach(({ id, closeFn }) => {
      const mask = $(id);
      if (!mask) return;
      const card = mask.querySelector('.modal-card');
      if (!card) return;

      let pullActive = false;
      let startY = 0;
      let startX = 0;
      let currentDY = 0;

      card.addEventListener('touchstart', (e) => {
        if (!mask.classList.contains('open') || e.touches.length !== 1) return;
        if (e.target.closest('#clockDial')) {
          pullActive = false;
          return;
        }
        const t = e.touches[0];
        const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
        const isHeaderOrGrab = Boolean(
          e.target.closest('.sheet-grab-bar') ||
          e.target.closest('.modal-head')
        );
        if (!isHeaderOrGrab && (card.scrollTop > 2 || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA')) {
          pullActive = false;
          return;
        }
        pullActive = true;
        startY = t.clientY;
        startX = t.clientX;
        currentDY = 0;
        card.style.transition = 'none';
      }, { passive: true });

      card.addEventListener('touchmove', (e) => {
        if (!pullActive || !e.touches.length) return;
        const t = e.touches[0];
        const dy = t.clientY - startY;
        const dx = Math.abs(t.clientX - startX);
        if (dy < 0 || dx > dy * 1.2) {
          if (currentDY === 0) {
            pullActive = false;
            card.style.transform = '';
            return;
          }
        }
        if (dy > 6) {
          currentDY = dy;
          if (e.cancelable) e.preventDefault();
          card.style.transform = `translateY(${Math.min(260, dy * 0.78)}px)`;
        }
      }, { passive: false });

      const finishPull = () => {
        if (!pullActive) return;
        pullActive = false;
        card.style.transition = 'transform 0.18s ease';
        if (currentDY > 68) {
          card.style.transform = '';
          card.style.transition = '';
          closeFn();
        } else {
          card.style.transform = '';
          setTimeout(() => {
            card.style.transition = '';
          }, 190);
        }
        currentDY = 0;
      };

      card.addEventListener('touchend', finishPull, { passive: true });
      card.addEventListener('touchcancel', finishPull, { passive: true });
    });
  }

  window.TimeTraceApp = {
    triggerSync,
    switchTab,
    showToast,
    openAddModal,
    closeAddModal,
    openClockPicker,
    closeClockPicker,
    openTaskModal,
    closeTaskModal,
    handleBackGesture,
    checkUnsavedOnExit,
    renderAll,
    finishShelfLifeItem,
    completeTaskFromWidget,
    syncPendingFromAndroidWidget,
    openFromWidget,
    applySystemTheme: applyTheme,
    getState: () => ({ store, cfg })
  };

  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    bindGlobalSwipeBackAndPullDismiss();
    if (window.matchMedia) {
      try {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        if (typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', (e) => applyTheme(e.matches));
        } else if (typeof mq.addListener === 'function') {
          mq.addListener((e) => applyTheme(e.matches));
        }
      } catch (e) {}
    }
    syncPendingFromAndroidWidget();

    let launchFromWidget = false;
    try {
      if (window.AndroidBridge && typeof window.AndroidBridge.consumeLaunchTab === 'function') {
        const lt = window.AndroidBridge.consumeLaunchTab();
        if (lt === 'todo') launchFromWidget = true;
      }
      if (location.search) {
        const sp = new URLSearchParams(location.search);
        if (sp.get('from') === 'widget') launchFromWidget = true;
        const completeId = sp.get('completeId');
        if (completeId) {
          completeTaskFromWidget(completeId, Date.now());
          if (window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState({}, '', location.pathname + '?from=widget');
          }
        }
      }
    } catch (e) {}

    renderSettings();
    if ((cfg.mode === 'gitee' && cfg.giteeToken && cfg.gistId) || (cfg.mode === 'server' && cfg.serverUrl)) {
      updateSyncBadge('ok', '已绑定');
      triggerSync(true);
    } else {
      updateSyncBadge('', '本地模式');
    }

    if (launchFromWidget) {
      timelineDate = S.formatDateKey(Date.now());
      switchTab('todo');
    } else if (cfg.startPage === 'add' || cfg.startPage === 'list') {
      switchTab(cfg.startPage);
    } else {
      switchTab('todo');
    }

    // 1. 软键盘弹起时自动隐藏底部胶囊栏，绝不随键盘上移遮挡输入视线
    const isTextInputEl = (el) => {
      if (!el || !el.tagName) return false;
      if (el.tagName === 'TEXTAREA') return true;
      if (el.tagName !== 'INPUT') return false;
      const tp = (el.type || 'text').toLowerCase();
      return ['text', 'search', 'password', 'url', 'tel', 'email', 'number'].includes(tp);
    };
    document.addEventListener('focusin', (e) => {
      if (isTextInputEl(e.target)) document.body.classList.add('kb-open');
    });
    document.addEventListener('focusout', () => {
      setTimeout(() => {
        if (!isTextInputEl(document.activeElement)) document.body.classList.remove('kb-open');
      }, 100);
    });
    if (window.visualViewport) {
      const baseH = window.visualViewport.height;
      window.visualViewport.addEventListener('resize', () => {
        const shrunk = (baseH - window.visualViewport.height) > 110;
        document.body.classList.toggle('kb-open', shrunk || isTextInputEl(document.activeElement));
      });
    }

    // 2. 专门的添加新事项界面控制（右下角星云水晶球按钮唤起）
    if ($('yearlyMonthSel') && $('yearlyDaySel')) {
      let mOpt = '', dOpt = '';
      for (let m = 1; m <= 12; m++) mOpt += `<option value="${pad2(m)}">${m}月</option>`;
      for (let d = 1; d <= 31; d++) dOpt += `<option value="${pad2(d)}">${d}日</option>`;
      $('yearlyMonthSel').innerHTML = mOpt;
      $('yearlyDaySel').innerHTML = dOpt;
      $('yearlyMonthSel').value = pad2(new Date().getMonth() + 1);
      $('yearlyDaySel').value = pad2(new Date().getDate());
    }

    if ($('cancelAddModalBtn')) $('cancelAddModalBtn').addEventListener('click', closeAddModal);

    // 顶部「📅 日程提醒 vs 📋 待办清单」模式切换
    document.querySelectorAll('[data-add-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        addMode = btn.dataset.addMode === 'list' ? 'list' : 'schedule';
        if (addMode === 'schedule' && !newDueDate) {
          newDueDate = timelineDate || S.formatDateKey(Date.now());
        }
        renderNewDdlPill();
        renderRepeatControls();
      });
    });

    $('newDueInput').addEventListener('change', (e) => {
      newDueDate = e.target.value || '';
      renderNewDdlPill();
    });
    $('newDueWrap').addEventListener('click', () => {
      const inp = $('newDueInput');
      if (inp && typeof inp.showPicker === 'function') {
        try { inp.showPicker(); } catch (err) {}
      }
    });
    if ($('quickTodayDueBtn')) {
      $('quickTodayDueBtn').addEventListener('click', () => {
        newDueDate = S.formatDateKey(Date.now());
        renderNewDdlPill();
      });
    }
    if ($('quickTmrDueBtn')) {
      $('quickTmrDueBtn').addEventListener('click', () => {
        newDueDate = S.formatDateKey(Date.now() + 86400000);
        renderNewDdlPill();
      });
    }
    $('clearNewDdlBtn').addEventListener('click', () => {
      newDueDate = '';
      renderNewDdlPill();
    });

    if ($('newListDdlInput')) {
      $('newListDdlInput').addEventListener('change', (e) => {
        newListDdl = e.target.value || '';
        renderNewDdlPill();
      });
    }
    if ($('newListDdlWrap')) {
      $('newListDdlWrap').addEventListener('click', () => {
        const inp = $('newListDdlInput');
        if (inp && typeof inp.showPicker === 'function') {
          try { inp.showPicker(); } catch (err) {}
        }
      });
    }
    if ($('clearNewListDdlBtn')) {
      $('clearNewListDdlBtn').addEventListener('click', () => {
        newListDdl = '';
        renderNewDdlPill();
      });
    }

    // 自定义间隔重复（每隔 N 个月 / 周 / 天，如每6个月驱虫）事件绑定
    if ($('intervalStepInput')) {
      $('intervalStepInput').addEventListener('input', (e) => {
        intervalStep = Math.max(1, Number(e.target.value) || 1);
        renderRepeatControls();
      });
    }
    if ($('intervalUnitSelect')) {
      $('intervalUnitSelect').addEventListener('change', (e) => {
        intervalUnit = e.target.value || 'months';
        renderRepeatControls();
      });
    }
    if ($('intervalStartDateInput')) {
      $('intervalStartDateInput').addEventListener('change', (e) => {
        intervalStartDate = e.target.value || S.formatDateKey(Date.now());
      });
    }
    document.querySelectorAll('.interval-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        intervalStep = Number(btn.dataset.intStep) || 6;
        intervalUnit = btn.dataset.intUnit || 'months';
        renderRepeatControls();
      });
    });

    $('newClockTriggerBtn').addEventListener('click', () => openClockPicker('new'));
    $('clearNewTimeBtn').addEventListener('click', () => {
      newDueTime = '';
      renderNewDdlPill();
    });
    $('editClockTriggerBtn').addEventListener('click', () => openClockPicker('edit'));
    $('clearEditTimeBtn').addEventListener('click', () => {
      editDueTime = '';
      syncModalPickerState();
    });

    // 钟表圆盘式时间选择器交互（支持点击数字或按住拖动表针）
    $('clockStepHourBtn').addEventListener('click', () => { clockStep = 'hour'; renderClockFace(); });
    $('clockStepMinBtn').addEventListener('click', () => { clockStep = 'min'; renderClockFace(); });
    $('clockCancelBtn').addEventListener('click', closeClockPicker);
    $('clockModal').addEventListener('click', (e) => { if (e.target === $('clockModal')) closeClockPicker(); });
    $('clockClearTimeBtn').addEventListener('click', () => {
      if (clockTarget === 'new') { newDueTime = ''; renderNewDdlPill(); }
      else { editDueTime = ''; syncModalPickerState(); }
      closeClockPicker();
    });
    $('clockConfirmBtn').addEventListener('click', () => {
      const val = pad2(clockHour) + ':' + pad2(clockMin);
      if (clockTarget === 'new') { newDueTime = val; renderNewDdlPill(); }
      else { editDueTime = val; syncModalPickerState(); }
      closeClockPicker();
    });

    (function setupClockDialDrag() {
      const dial = $('clockDial');
      let dragging = false;

      function pickFromPoint(clientX, clientY, isFinal) {
        const rect = dial.getBoundingClientRect();
        const dx = clientX - (rect.left + rect.width / 2);
        const dy = clientY - (rect.top + rect.height / 2);
        const dist = Math.hypot(dx, dy);
        let deg = Math.atan2(dy, dx) * 180 / Math.PI + 90;
        if (deg < 0) deg += 360;

        if (clockStep === 'hour') {
          let idx = Math.round(deg / 30) % 12;
          const innerRing = dist < rect.width * 0.30;
          if (innerRing) {
            clockHour = idx === 0 ? 0 : idx + 12;
          } else {
            clockHour = idx === 0 ? 12 : idx;
          }
          renderClockFace();
          if (isFinal) {
            setTimeout(() => { clockStep = 'min'; renderClockFace(); }, 160);
          }
        } else {
          let m = (Math.round(deg / 6) % 60);
          if (!dragging) m = (Math.round(deg / 30) * 5) % 60;
          clockMin = m;
          renderClockFace();
        }
      }

      dial.addEventListener('mousedown', (e) => {
        dragging = true;
        pickFromPoint(e.clientX, e.clientY, false);
      });
      window.addEventListener('mousemove', (e) => {
        if (dragging) pickFromPoint(e.clientX, e.clientY, false);
      });
      window.addEventListener('mouseup', (e) => {
        if (!dragging) return;
        dragging = false;
        pickFromPoint(e.clientX, e.clientY, true);
      });

      dial.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) {
          dragging = true;
          pickFromPoint(e.touches[0].clientX, e.touches[0].clientY, false);
        }
      }, { passive: true });
      dial.addEventListener('touchmove', (e) => {
        if (dragging && e.touches.length === 1) {
          if (e.cancelable) e.preventDefault();
          pickFromPoint(e.touches[0].clientX, e.touches[0].clientY, false);
        }
      }, { passive: false });
      dial.addEventListener('touchend', (e) => {
        if (!dragging) return;
        dragging = false;
        if (e.changedTouches && e.changedTouches[0]) {
          pickFromPoint(e.changedTouches[0].clientX, e.changedTouches[0].clientY, true);
        }
      });
    })();

    $('repeatFreqSelect').addEventListener('change', (e) => {
      newRepeatFreq = e.target.value || 'none';
      renderRepeatControls();
    });
    $('repeatRangeSelect').addEventListener('change', (e) => {
      newRepeatRange = e.target.value || 'long';
      renderRepeatControls();
    });
    $('repeatEndDateInput').addEventListener('change', (e) => {
      newRepeatEndDate = e.target.value || '';
    });

    $('weekdayPicker').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-wk]');
      if (!btn) return;
      const wk = Number(btn.dataset.wk);
      if (repeatWeekdays.includes(wk)) {
        if (repeatWeekdays.length > 1) repeatWeekdays = repeatWeekdays.filter((x) => x !== wk);
      } else {
        repeatWeekdays.push(wk);
      }
      renderRepeatControls();
    });

    $('monthdayPicker').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-md]');
      if (!btn) return;
      const md = Number(btn.dataset.md);
      if (repeatMonthdays.includes(md)) {
        if (repeatMonthdays.length > 1) repeatMonthdays = repeatMonthdays.filter((x) => x !== md);
      } else {
        repeatMonthdays.push(md);
      }
      renderRepeatControls();
    });

    $('addYearlyDateBtn').addEventListener('click', () => {
      const md = $('yearlyMonthSel').value + '-' + $('yearlyDaySel').value;
      if (!repeatYearDates.includes(md)) repeatYearDates.push(md);
      renderRepeatControls();
    });

    $('yearlyChipList').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-del-yd]');
      if (!delBtn) return;
      const md = delBtn.dataset.delYd;
      if (repeatYearDates.length > 1) {
        repeatYearDates = repeatYearDates.filter((x) => x !== md);
        renderRepeatControls();
      }
    });

    // 3. 添加事项（默认无时间·不重复·无DDL，支持创建备注、短期/长期重复与每天/每周多天/每月多天/每年多天）
    $('composerForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const title = $('newTaskInput').value.trim();
      if (!title) { showToast('请输入事项名称'); return; }
      const initNote = ($('newTaskNoteInput').value || '').trim();
      const now = Date.now();
      let targetJumpTab = 'todo';

      if (addMode === 'list') {
        // 模式 B：📋 待办清单（默认无DDL，可选填截止日DDL置顶倒计时并同步日历截止日）
        const listDdl = newListDdl || null;
        store.tasks.unshift({
          id: S.uid('task'),
          title,
          note: initNote,
          completeNote: '',
          categoryId: newCatId,
          taskKind: 'list',
          dueDate: listDdl,
          dueTime: null,
          repeatSeriesId: null,
          repeatTag: null,
          createdAt: now,
          completedAt: null,
          expiredAt: null,
          updatedAt: now,
          deletedAt: null
        });
        targetJumpTab = 'list';
        showToast(listDdl
          ? `已加入【待办清单】置顶 (DDL ${listDdl}) · 并同步至日历截止日`
          : '已加入【待办清单】· 完成后将自动记入当日日程');
      } else if (newRepeatFreq !== 'none') {
        // 模式 A1：📅 周期重复日程提醒（含每6个月驱虫等自定义间隔）
        const dates = generateRepeatDates();
        if (!dates.length) {
          showToast('所选结束日期范围内没有匹配的重复日期');
          return;
        }
        if (newRepeatRange === 'short' && dates.length > 30) {
          const ok = window.confirm(
            `即将一次性生成 ${dates.length} 期重复事项（截止至 ${newRepeatEndDate}）。\n\n请确认结束年份和日期没有选错，确定生成吗？`
          );
          if (!ok) return;
        }
        const seriesId = S.uid('rep');
        const summaryLbl = buildRepeatSummaryLabel();
        for (let i = dates.length - 1; i >= 0; i--) {
          store.tasks.unshift({
            id: S.uid('task'),
            title,
            note: initNote,
            completeNote: '',
            categoryId: newCatId,
            taskKind: 'schedule',
            dueDate: dates[i],
            dueTime: newDueTime || null,
            repeatSeriesId: seriesId,
            repeatTag: `${summaryLbl} (${i + 1}/${dates.length})`,
            createdAt: now,
            completedAt: null,
            expiredAt: null,
            updatedAt: now + i,
            deletedAt: null
          });
        }
        timelineDate = dates[0];
        const fp = dates[0].split('-').map(Number);
        calYear = fp[0]; calMonth = fp[1] - 1;
        calCursorDate = new Date(fp[0], fp[1] - 1, fp[2]);
        targetJumpTab = 'todo';
        showToast(`已生成 ${dates.length} 期「${summaryLbl}」日程提醒`);
      } else {
        // 模式 A2：📅 单次日程提醒（若未选日期则默认所选日历日期或今天）
        const finalDueDate = newDueDate || timelineDate || S.formatDateKey(now);
        store.tasks.unshift({
          id: S.uid('task'),
          title,
          note: initNote,
          completeNote: '',
          categoryId: newCatId,
          taskKind: 'schedule',
          dueDate: finalDueDate,
          dueTime: newDueTime || null,
          repeatSeriesId: null,
          repeatTag: null,
          createdAt: now,
          completedAt: null,
          expiredAt: null,
          updatedAt: now,
          deletedAt: null
        });
        timelineDate = finalDueDate;
        const fp = finalDueDate.split('-').map(Number);
        calYear = fp[0]; calMonth = fp[1] - 1;
        calCursorDate = new Date(fp[0], fp[1] - 1, fp[2]);
        targetJumpTab = 'todo';
        showToast('已添加日程提醒 · ' + finalDueDate + (newDueTime ? (' ' + newDueTime) : '（全天·时间随机）'));
      }

      $('newTaskInput').value = '';
      $('newTaskNoteInput').value = '';
      newDueDate = timelineDate || S.formatDateKey(Date.now());
      newListDdl = '';
      newDueTime = '';
      newRepeatFreq = 'none';
      newRepeatRange = 'long';
      newRepeatEndDate = '';
      S.saveStore(store);
      switchTab(targetJumpTab);
      scheduleAutoSync();
    });

    let swipeBlockedClickUntil = 0;

    function toggleTaskCompleteById(id) {
      const t = store.tasks.find((x) => x.id === id);
      if (!t) return;
      const now = Date.now();
      if (t.completedAt) {
        t.completedAt = null;
        t.archivedAt = null;
      } else {
        t.completedAt = now;
        t.expiredAt = null;
      }
      t.updatedAt = now;
      S.saveStore(store);
      renderAll();
      if (t.completedAt) {
        const extra = isListTask(t) ? ' · 已入日程' : '';
        showToast(
          '已完成 · 时隔 ' + S.formatTaskDuration(t) + extra,
          '+ 写备注',
          () => {
            openTaskModal(t.id);
            setTimeout(() => {
              const inp = $('editCompleteNote');
              if (inp) inp.focus();
            }, 90);
          },
          { primary: true }
        );
      } else {
        showToast('已恢复为待办');
      }
      scheduleAutoSync();
    }

    function toggleTaskExpiredById(id) {
      const t = store.tasks.find((x) => x.id === id);
      if (!t) return;
      const now = Date.now();
      if (t.expiredAt) {
        t.expiredAt = null;
      } else {
        t.expiredAt = now;
        t.completedAt = null;
      }
      t.updatedAt = now;
      S.saveStore(store);
      renderAll();
      if (t.expiredAt && t.repeatSeriesId) {
        const rem = activeTasks().filter((x) => x.repeatSeriesId === t.repeatSeriesId && !x.expiredAt && !x.completedAt);
        if (rem.length > 0) {
          showToast('已设为失效', `整组失效剩余${rem.length}期`, () => {
            const ts = Date.now();
            rem.forEach((x) => { x.expiredAt = ts; x.updatedAt = ts; });
            S.saveStore(store);
            renderAll();
            showToast(`已将整组剩余 ${rem.length} 期全部设为失效`);
            scheduleAutoSync();
          });
          scheduleAutoSync();
          return;
        }
      }
      showToast(t.expiredAt ? '已设为失效（变灰归档）' : '已从失效恢复为待办');
      scheduleAutoSync();
    }

    function quickDeleteTaskById(id) {
      const t = store.tasks.find((x) => x.id === id);
      if (!t) return;
      const now = Date.now();
      t.deletedAt = now;
      t.updatedAt = now;
      S.saveStore(store);
      renderAll();
      const undoSingle = () => {
        t.deletedAt = null;
        t.updatedAt = Date.now();
        S.saveStore(store);
        renderAll();
        showToast('已撤销删除，事项已恢复');
        scheduleAutoSync();
      };
      if (t.repeatSeriesId) {
        const rem = activeTasks().filter((x) => x.repeatSeriesId === t.repeatSeriesId);
        if (rem.length > 0) {
          showToast('已删本期', '撤销', undoSingle, {
            primary: true,
            secondLabel: `删整组(${rem.length})`,
            onSecond: () => {
              const ts = Date.now();
              rem.forEach((x) => { x.deletedAt = ts; x.updatedAt = ts; });
              S.saveStore(store);
              renderAll();
              showToast(`已清空整组 ${rem.length + 1} 期`, '撤销', () => {
                const uTs = Date.now();
                t.deletedAt = null;
                t.updatedAt = uTs;
                rem.forEach((x) => { x.deletedAt = null; x.updatedAt = uTs; });
                S.saveStore(store);
                renderAll();
                showToast('已恢复整组重复事项');
                scheduleAutoSync();
              }, { primary: true });
              scheduleAutoSync();
            }
          });
          scheduleAutoSync();
          return;
        }
      }
      showToast('已删除「' + (t.title || '').slice(0, 8) + '」', '撤销', undoSingle, { primary: true });
      scheduleAutoSync();
    }

    // 事项卡片双向渐进滑动手势：左拉一点提示删除、继续左拉快捷删除；右拉一点提示失效、继续右拉快捷变为失效状态
    (function setupTaskSwipeGesture() {
      const TRIGGER_PX = 104;
      const MAX_PULL_PX = 165;
      let wrap = null, card = null, bg = null, leftTxt = null, rightTxt = null, taskId = '';
      let isExpiredTask = false;
      let startX = 0, startY = 0, curDx = 0, lockedAxis = '';

      function onStart(clientX, clientY, target) {
        if (target.closest('.check-btn') || target.closest('.star-btn') || target.closest('.postpone-mini-btn')) return;
        const w = target.closest('.task-swipe-wrap');
        if (!w) return;
        wrap = w;
        taskId = w.dataset.swipeId || '';
        card = w.querySelector('.task-item');
        bg = w.querySelector('.swipe-bg');
        leftTxt = w.querySelector('.swipe-left-txt');
        rightTxt = w.querySelector('.swipe-right-txt');
        const tObj = store.tasks.find((x) => x.id === taskId);
        isExpiredTask = !!(tObj && tObj.expiredAt && !tObj.completedAt);
        startX = clientX;
        startY = clientY;
        curDx = 0;
        lockedAxis = '';
      }

      function onMove(clientX, clientY, ev) {
        if (!wrap || !card) return;
        const dx = clientX - startX;
        const dy = clientY - startY;
        if (!lockedAxis) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          lockedAxis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
          if (lockedAxis === 'x') card.classList.add('dragging');
        }
        if (lockedAxis !== 'x') return;
        if (ev && ev.cancelable) ev.preventDefault();

        const sign = dx >= 0 ? 1 : -1;
        const abs = Math.abs(dx);
        const damped = abs <= TRIGGER_PX ? abs : (TRIGGER_PX + (abs - TRIGGER_PX) * 0.42);
        curDx = sign * Math.min(MAX_PULL_PX, damped);
        card.style.transform = `translateX(${curDx.toFixed(1)}px)`;

        const armed = Math.abs(dx) >= TRIGGER_PX;
        if (dx > 6) {
          bg.className = 'swipe-bg show-right' + (armed ? ' armed' : '');
          if (leftTxt) leftTxt.textContent = armed ? (isExpiredTask ? '松手恢复待办' : '松手设为失效') : (isExpiredTask ? '继续右拉恢复' : '继续右拉失效');
        } else if (dx < -6) {
          bg.className = 'swipe-bg show-left' + (armed ? ' armed' : '');
          if (rightTxt) rightTxt.textContent = armed ? '松手删除' : '继续左拉删除';
        } else {
          bg.className = 'swipe-bg';
        }
      }

      function onEnd(clientX) {
        if (!wrap || !card) return;
        const totalDx = (typeof clientX === 'number') ? (clientX - startX) : curDx;
        const wasHorizontal = lockedAxis === 'x';
        const targetCard = card;
        const targetBg = bg;
        const targetId = taskId;
        wrap = null; card = null; bg = null; leftTxt = null; rightTxt = null; taskId = ''; lockedAxis = '';

        targetCard.classList.remove('dragging');
        if (!wasHorizontal) return;
        swipeBlockedClickUntil = Date.now() + 320;

        if (totalDx >= TRIGGER_PX) {
          targetCard.style.transform = 'translateX(120%)';
          setTimeout(() => toggleTaskExpiredById(targetId), 140);
        } else if (totalDx <= -TRIGGER_PX) {
          targetCard.style.transform = 'translateX(-120%)';
          targetCard.style.opacity = '0';
          setTimeout(() => quickDeleteTaskById(targetId), 150);
        } else {
          targetCard.style.transform = '';
          setTimeout(() => { if (targetBg) targetBg.className = 'swipe-bg'; }, 180);
        }
      }

      const listEl = $('taskList');
      listEl.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) onStart(e.touches[0].clientX, e.touches[0].clientY, e.target);
      }, { passive: true });
      listEl.addEventListener('touchmove', (e) => {
        if (e.touches.length === 1) onMove(e.touches[0].clientX, e.touches[0].clientY, e);
      }, { passive: false });
      listEl.addEventListener('touchend', (e) => {
        onEnd(e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : undefined);
      });
      listEl.addEventListener('touchcancel', () => onEnd(0));

      let mouseDown = false;
      listEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        mouseDown = true;
        onStart(e.clientX, e.clientY, e.target);
      });
      window.addEventListener('mousemove', (e) => {
        if (mouseDown) onMove(e.clientX, e.clientY, e);
      });
      window.addEventListener('mouseup', (e) => {
        if (!mouseDown) return;
        mouseDown = false;
        onEnd(e.clientX);
      });
    })();

    // 全局事件委托
    document.body.addEventListener('click', async (e) => {
      const pickBtn = e.target.closest('[data-pick-cat]');
      if (pickBtn) { newCatId = pickBtn.dataset.pickCat; renderComposerCats(); return; }

      const fCatBtn = e.target.closest('[data-filter-cat]');
      if (fCatBtn) {
        filterCat = fCatBtn.dataset.filterCat;
        if (activeTab !== 'todo' && activeTab !== 'list') switchTab(lastBrowseTab || 'todo');
        else { renderFilterCats(); renderTaskList(); }
        return;
      }

      const fStatBtn = e.target.closest('[data-status]');
      if (fStatBtn) {
        filterStatus = fStatBtn.dataset.status;
        document.querySelectorAll('[data-status]').forEach((b) => b.classList.toggle('active', b === fStatBtn));
        renderTaskList();
        return;
      }

      const toggleBtn = e.target.closest('[data-toggle-id]');
      if (toggleBtn) {
        e.stopPropagation();
        toggleTaskCompleteById(toggleBtn.dataset.toggleId);
        return;
      }

      const starBtn = e.target.closest('[data-star-id]');
      if (starBtn) {
        e.stopPropagation();
        const t = store.tasks.find((x) => x.id === starBtn.dataset.starId);
        if (t) {
          t.starred = !t.starred;
          t.updatedAt = Date.now();
          S.saveStore(store);
          renderAll();
          showToast(t.starred ? '⭐ 已设为星标置顶' : '已取消星标置顶');
          scheduleAutoSync();
        }
        return;
      }

      const postponeBtn = e.target.closest('[data-postpone-today]');
      if (postponeBtn) {
        e.stopPropagation();
        const t = store.tasks.find((x) => x.id === postponeBtn.dataset.postponeToday);
        if (t) {
          const todayKey = S.formatDateKey(Date.now());
          t.dueDate = todayKey;
          t.updatedAt = Date.now();
          S.saveStore(store);
          renderAll();
          showToast('已将该事项顺延至今天 (' + todayKey + ')');
          scheduleAutoSync();
        }
        return;
      }

      const card = e.target.closest('[data-task-id]');
      if (card) {
        if (Date.now() < swipeBlockedClickUntil) return;
        openTaskModal(card.dataset.taskId);
        return;
      }

      const calBtn = e.target.closest('[data-cal-date]');
      if (calBtn) {
        const dk = calBtn.dataset.calDate;
        calYear = Number(calBtn.dataset.calY);
        calMonth = Number(calBtn.dataset.calM);
        calCursorDate = new Date(calYear, calMonth, Number(calBtn.dataset.calD || 1));
        timelineDate = (timelineDate === dk) ? '' : dk;
        renderCalendar();
        renderTaskList();
        return;
      }

      const tabBtn = e.target.closest('[data-tab]');
      if (tabBtn) { switchTab(tabBtn.dataset.tab); return; }

      const delCatBtn = e.target.closest('[data-del-cat]');
      if (delCatBtn) {
        e.stopPropagation();
        const cid = delCatBtn.dataset.delCat;
        const c = store.categories.find((x) => x.id === cid);
        if (c) { c.deletedAt = Date.now(); c.updatedAt = Date.now(); S.saveStore(store); renderAll(); scheduleAutoSync(); }
        return;
      }

      const copyUrlBtn = e.target.closest('[data-copy-url]');
      if (copyUrlBtn) {
        const u = copyUrlBtn.dataset.copyUrl;
        try { await navigator.clipboard.writeText(u); showToast('网址已复制'); }
        catch (err) { showToast(u); }
        return;
      }

      const openUrlBtn = e.target.closest('[data-open-url]');
      if (openUrlBtn) {
        const u = openUrlBtn.dataset.openUrl;
        if (window.AndroidBridge && typeof window.AndroidBridge.openExternalUrl === 'function') {
          window.AndroidBridge.openExternalUrl(u);
        } else {
          window.open(u, '_blank', 'noopener,noreferrer');
        }
        return;
      }

      const delLinkBtn = e.target.closest('[data-del-link]');
      if (delLinkBtn) {
        const idx = Number(delLinkBtn.dataset.delLink);
        if (Array.isArray(cfg.customLinks) && idx >= 0 && idx < cfg.customLinks.length) {
          cfg.customLinks.splice(idx, 1);
          S.saveConfig(cfg);
          renderSettings();
          showToast('已删除该自定义网址');
        }
        return;
      }

      const recolorChip = e.target.closest('[data-recolor-cat]');
      if (recolorChip) {
        const c = store.categories.find((x) => x.id === recolorChip.dataset.recolorCat);
        if (c) {
          c.color = pickedCatColor;
          c.updatedAt = Date.now();
          S.saveStore(store);
          renderAll();
          showToast('已将「' + c.name + '」染成当前所选颜色');
          scheduleAutoSync();
        }
      }
    });

    $('searchInput').addEventListener('input', (e) => { searchQuery = e.target.value.trim(); renderTaskList(); });
    $('syncBtn').addEventListener('click', () => triggerSync(false));
    if ($('sideSyncBtn')) $('sideSyncBtn').addEventListener('click', () => triggerSync(false));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if ($('clockModal') && $('clockModal').classList.contains('open')) { closeClockPicker(); return; }
        if ($('taskModal') && $('taskModal').classList.contains('open')) { closeTaskModal(); return; }
        if (activeTab === 'add') { closeAddModal(); return; }
      }
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openAddModal(); }
      if (e.key === '/') {
        e.preventDefault();
        if (activeTab !== 'todo' && activeTab !== 'list') switchTab(lastBrowseTab || 'todo');
        $('searchInput').focus();
      }
    });
    $('calPrevBtn').addEventListener('click', () => shiftCalendarPage(-1));
    $('calNextBtn').addEventListener('click', () => shiftCalendarPage(1));
    $('calTodayBtn').addEventListener('click', () => {
      const n = new Date();
      calYear = n.getFullYear();
      calMonth = n.getMonth();
      calCursorDate = new Date(n.getFullYear(), n.getMonth(), n.getDate());
      timelineDate = S.formatDateKey(Date.now());
      renderCalendar();
      renderTaskList();
    });
    const clearDateFilter = () => {
      timelineDate = '';
      renderCalendar();
      renderTaskList();
    };
    $('clearDateBtn').addEventListener('click', clearDateFilter);
    if ($('exitDateFilterBtn')) {
      $('exitDateFilterBtn').addEventListener('click', () => {
        if (activeTab === 'list') {
          openAddModal('list');
        } else if (timelineDate) {
          clearDateFilter();
        } else {
          $('calTodayBtn').click();
        }
      });
    }
    if ($('calFoldBtn')) $('calFoldBtn').addEventListener('click', () => setCalendarCollapsed(!calCollapsed));

    // 日历卡片手势：上划收起只看本周、下滑展开全月；左右滑动切换上/下周或上/下月
    let swipeX = null, swipeY = null;
    const calCard = $('calendarCard');
    calCard.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) { swipeX = e.touches[0].clientX; swipeY = e.touches[0].clientY; }
    }, { passive: true });
    calCard.addEventListener('touchend', (e) => {
      if (swipeX === null || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - swipeX;
      const dy = e.changedTouches[0].clientY - swipeY;
      swipeX = null; swipeY = null;
      if (Math.abs(dy) > 28 && Math.abs(dy) > Math.abs(dx) * 1.1) {
        setCalendarCollapsed(dy < 0);
      } else if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.1) {
        shiftCalendarPage(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
    let mouseDragX = null, mouseDragY = null;
    calCard.addEventListener('mousedown', (e) => { mouseDragX = e.clientX; mouseDragY = e.clientY; });
    calCard.addEventListener('mouseup', (e) => {
      if (mouseDragX === null) return;
      const dx = e.clientX - mouseDragX;
      const dy = e.clientY - mouseDragY;
      mouseDragX = null; mouseDragY = null;
      if (Math.abs(dy) > 32 && Math.abs(dy) > Math.abs(dx) * 1.1) {
        setCalendarCollapsed(dy < 0);
      } else if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.1) {
        shiftCalendarPage(dx < 0 ? 1 : -1);
      }
    });

    // 弹窗保存与删除
    $('closeModalBtn').addEventListener('click', closeTaskModal);
    $('taskModal').addEventListener('click', (e) => { if (e.target === $('taskModal')) closeTaskModal(); });
    $('editStatusSelect').addEventListener('change', () => {
      const st = $('editStatusSelect').value;
      if (st === 'done' && !$('editCompletedAt').value) {
        $('editCompletedAt').value = S.toDatetimeLocal(Date.now());
      } else if (st !== 'done') {
        $('editCompletedAt').value = '';
      }
      syncModalPickerState();
    });
    if ($('editTaskKindSelect')) {
      $('editTaskKindSelect').addEventListener('change', syncModalPickerState);
    }
    $('editDueDate').addEventListener('change', syncModalPickerState);
    $('editCompletedAt').addEventListener('change', () => {
      if ($('editCompletedAt').value) $('editStatusSelect').value = 'done';
      else if ($('editStatusSelect').value === 'done') $('editStatusSelect').value = 'open';
      syncModalPickerState();
    });
    $('dueFieldWrap').addEventListener('click', () => {
      if (typeof $('editDueDate').showPicker === 'function') {
        try { $('editDueDate').showPicker(); } catch (e) {}
      }
    });
    $('doneFieldWrap').addEventListener('click', () => {
      if (typeof $('editCompletedAt').showPicker === 'function') {
        try { $('editCompletedAt').showPicker(); } catch (e) {}
      }
    });
    $('clearEditDueBtn').addEventListener('click', () => { $('editDueDate').value = ''; syncModalPickerState(); });
    $('clearEditDoneBtn').addEventListener('click', () => {
      $('editCompletedAt').value = '';
      if ($('editStatusSelect').value === 'done') $('editStatusSelect').value = 'open';
      syncModalPickerState();
    });
    if ($('toggleArchiveTaskBtn')) {
      $('toggleArchiveTaskBtn').addEventListener('click', () => {
        const t = store.tasks.find((x) => x.id === editingTaskId);
        if (!t) return;
        const now = Date.now();
        t.archivedAt = t.archivedAt ? null : now;
        t.updatedAt = now;
        S.saveStore(store);
        openTaskModal(t.id);
        renderAll();
        showToast(t.archivedAt ? '📦 已设为已归档（导出未归档事项时将自动跳过）' : '已取消归档（下次导出未归档事项时将包含本条）');
        scheduleAutoSync();
      });
    }
    $('saveTaskBtn').addEventListener('click', () => {
      const t = store.tasks.find((x) => x.id === editingTaskId);
      if (!t) return;
      const title = $('editTitle').value.trim();
      if (!title) { showToast('标题不能为空'); return; }
      t.title = title;
      t.note = $('editNote').value.trim();
      t.completeNote = ($('editCompleteNote').value || '').trim();
      t.categoryId = $('editCat').value;
      const pickedKind = ($('editTaskKindSelect') && $('editTaskKindSelect').value) || 'schedule';
      t.dueDate = $('editDueDate').value || null;
      if (pickedKind === 'schedule' && !t.dueDate) {
        t.taskKind = 'list';
      } else {
        t.taskKind = pickedKind;
      }
      t.dueTime = editDueTime || null;
      if ($('editCreatedAt').value) t.createdAt = new Date($('editCreatedAt').value).getTime();

      const st = $('editStatusSelect').value;
      if (st === 'done') {
        t.completedAt = $('editCompletedAt').value ? new Date($('editCompletedAt').value).getTime() : Date.now();
        t.expiredAt = null;
      } else if (st === 'expired') {
        t.completedAt = null;
        t.archivedAt = null;
        t.expiredAt = t.expiredAt || Date.now();
      } else {
        t.completedAt = null;
        t.archivedAt = null;
        t.expiredAt = null;
      }

      t.updatedAt = Date.now();
      S.saveStore(store);
      closeTaskModal();
      renderAll();
      showToast('修改已保存');
      scheduleAutoSync();
    });
    $('deleteTaskBtn').addEventListener('click', () => {
      const id = editingTaskId;
      closeTaskModal();
      if (id) quickDeleteTaskById(id);
    });
    if ($('deleteSeriesBtn')) {
      $('deleteSeriesBtn').addEventListener('click', () => {
        const t = store.tasks.find((x) => x.id === editingTaskId);
        if (!t || !t.repeatSeriesId) return;
        const sid = t.repeatSeriesId;
        const ts = Date.now();
        let cnt = 0;
        store.tasks.forEach((x) => {
          if (!x.deletedAt && x.repeatSeriesId === sid) {
            x.deletedAt = ts;
            x.updatedAt = ts;
            cnt++;
          }
        });
        S.saveStore(store);
        closeTaskModal();
        renderAll();
        showToast(`已一键删除整组共 ${cnt} 期重复事项`);
        scheduleAutoSync();
      });
    }

    // 设置页：启动默认首页、颜色条滑块、分类、云同步、配对码、备份导入导出
    if ($('startPageChips')) {
      $('startPageChips').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-start-page]');
        if (!btn) return;
        cfg.startPage = btn.dataset.startPage || 'todo';
        S.saveConfig(cfg);
        renderSettings();
        const lblMap = { todo: '【日程提醒】', list: '【待办清单】', add: '【添加新事项】' };
        showToast('已设置打开 App 默认进入' + (lblMap[cfg.startPage] || '【日程提醒】'));
      });
    }
    if ($('todoShelfAlertChips')) {
      $('todoShelfAlertChips').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-todo-shelf-days]');
        if (!btn) return;
        const days = Math.max(1, Math.min(365, parseInt(btn.dataset.todoShelfDays, 10) || 3));
        cfg.shelfTodoAlertDays = days;
        S.saveConfig(cfg);
        if (typeof Sync.loadShelfLifeCache === 'function') {
          const shelfStore = Sync.loadShelfLifeCache();
          const prevShelfDays = (shelfStore.alertConfig && Number(shelfStore.alertConfig.shelfDays) > 0)
            ? Number(shelfStore.alertConfig.shelfDays)
            : 7;
          shelfStore.alertConfig = {
            shelfDays: prevShelfDays,
            todoDays: days,
            updatedAt: Date.now() + 1000
          };
          Sync.updateShelfLifeItemInCloud(cfg, shelfStore);
        }
        renderSettings();
        renderTaskList();
        showToast(`✓ 已设置提前 ${days} 天在【今日日程】置顶提醒赏味志临期物品`);
      });
    }
    if ($('dockOrderConfigList')) {
      (function setupDockOrderDrag() {
        const track = $('dockOrderConfigList');
        let dragKey = '';
        let dragging = false;
        let changed = false;

        function onStart(clientX, target) {
          const pill = target.closest('[data-drag-dock]');
          if (!pill) return;
          dragKey = pill.dataset.dragDock || '';
          if (!dragKey) return;
          dragging = true;
          changed = false;
          pill.classList.add('dragging');
        }

        function onMove(clientX, ev) {
          if (!dragging || !dragKey) return;
          if (ev && ev.cancelable) ev.preventDefault();
          const rect = track.getBoundingClientRect();
          if (!rect.width) return;
          const order = getDockOrder();
          const curIdx = order.indexOf(dragKey);
          if (curIdx < 0) return;
          const slotW = rect.width / order.length;
          const targetIdx = Math.max(0, Math.min(order.length - 1, Math.floor((clientX - rect.left) / slotW)));
          if (targetIdx !== curIdx) {
            order.splice(curIdx, 1);
            order.splice(targetIdx, 0, dragKey);
            cfg.dockOrder = order;
            S.saveConfig(cfg);
            changed = true;
            renderNavBars();
            renderSettings();
            const activePill = track.querySelector(`[data-drag-dock="${dragKey}"]`);
            if (activePill) activePill.classList.add('dragging');
          }
        }

        function onEnd() {
          if (!dragging) return;
          dragging = false;
          dragKey = '';
          track.querySelectorAll('.dock-drag-pill').forEach((el) => el.classList.remove('dragging'));
          if (changed) {
            const order = getDockOrder();
            showToast('已更新胶囊栏顺序：' + order.map((k) => NAV_TAB_META[k].dockLabel).join(' · '));
          }
        }

        track.addEventListener('touchstart', (e) => {
          if (e.touches.length === 1) onStart(e.touches[0].clientX, e.target);
        }, { passive: true });
        track.addEventListener('touchmove', (e) => {
          if (e.touches.length === 1) onMove(e.touches[0].clientX, e);
        }, { passive: false });
        track.addEventListener('touchend', onEnd);
        track.addEventListener('touchcancel', onEnd);

        track.addEventListener('mousedown', (e) => {
          if (e.button === 0) onStart(e.clientX, e.target);
        });
        window.addEventListener('mousemove', (e) => {
          if (dragging) onMove(e.clientX, e);
        });
        window.addEventListener('mouseup', onEnd);
      })();
    }
    if ($('resetDockOrderBtn')) {
      $('resetDockOrderBtn').addEventListener('click', () => {
        cfg.dockOrder = DEFAULT_DOCK_ORDER.slice();
        S.saveConfig(cfg);
        renderNavBars();
        renderSettings();
        showToast('已恢复默认胶囊栏顺序：日程 · 清单 · 添加 · 我的');
      });
    }
    if ($('catHueSlider')) {
      $('catHueSlider').addEventListener('input', (e) => {
        pickedCatHue = Number(e.target.value) || 0;
        pickedCatColor = hslToHex(pickedCatHue, 78, 52);
        if ($('catColorPreviewDot')) $('catColorPreviewDot').style.background = pickedCatColor;
      });
    }

    if ($('toggleCatSortBtn')) {
      $('toggleCatSortBtn').addEventListener('click', () => {
        isCatSortMode = !isCatSortMode;
        renderManageCats();
      });
    }
    if ($('manageCatsList')) {
      (function setupCatOrderDrag() {
        const listEl = $('manageCatsList');
        let dragEl = null;
        let rows = [];
        let startY = 0;
        let step = 46;
        let startIdx = -1;
        let curIdx = -1;
        let dragging = false;
        let settling = false;

        function onStart(clientY, target) {
          if (!isCatSortMode || settling) return;
          const handle = target.closest('[data-drag-cat]');
          if (!handle) return;
          rows = Array.from(listEl.querySelectorAll('.cat-sort-row'));
          if (rows.length < 2) return;
          startIdx = rows.indexOf(handle);
          if (startIdx < 0) return;

          dragEl = handle;
          curIdx = startIdx;
          startY = clientY;
          dragging = true;

          const r0 = rows[0].getBoundingClientRect();
          const r1 = rows[1].getBoundingClientRect();
          step = Math.max(32, r1.top - r0.top);

          rows.forEach((r) => { r.style.transform = ''; });
          dragEl.classList.add('dragging');
          dragEl.style.transform = 'translate3d(0, 0, 0) scale(1.025)';
          if (navigator.vibrate) { try { navigator.vibrate(10); } catch (_) {} }
        }

        function onMove(clientY, ev) {
          if (!dragging || !dragEl || !isCatSortMode) return;
          if (ev && ev.cancelable) ev.preventDefault();

          const rawDy = clientY - startY;
          const minDy = -startIdx * step - 8;
          const maxDy = (rows.length - 1 - startIdx) * step + 8;
          const dy = Math.max(minDy, Math.min(maxDy, rawDy));
          dragEl.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0) scale(1.025)`;

          const nextIdx = Math.max(0, Math.min(rows.length - 1, startIdx + Math.round(dy / step)));
          if (nextIdx !== curIdx) {
            curIdx = nextIdx;
            for (let i = 0; i < rows.length; i++) {
              if (i === startIdx) continue;
              let shift = 0;
              if (startIdx < curIdx && i > startIdx && i <= curIdx) {
                shift = -step;
              } else if (startIdx > curIdx && i >= curIdx && i < startIdx) {
                shift = step;
              }
              rows[i].style.transform = shift ? `translate3d(0, ${shift}px, 0)` : '';
            }
            if (navigator.vibrate) { try { navigator.vibrate(6); } catch (_) {} }
          }
        }

        function onEnd() {
          if (!dragging || !dragEl) return;
          dragging = false;
          const movedEl = dragEl;
          const allRows = rows.slice();
          const from = startIdx;
          const to = curIdx;
          dragEl = null;
          rows = [];

          if (from < 0 || to < 0 || from === to) {
            movedEl.classList.remove('dragging');
            movedEl.classList.add('settling');
            movedEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
            setTimeout(() => {
              allRows.forEach((r) => {
                r.classList.remove('settling');
                r.style.transform = '';
              });
            }, 160);
            return;
          }

          settling = true;
          const settleY = (to - from) * step;
          movedEl.classList.remove('dragging');
          movedEl.classList.add('settling');
          movedEl.style.transform = `translate3d(0, ${settleY}px, 0) scale(1)`;

          const ids = allRows.map((r) => r.dataset.sortCat);
          const movedId = ids.splice(from, 1)[0];
          ids.splice(to, 0, movedId);

          setTimeout(() => {
            settling = false;
            applyCategoryOrder(ids, true);
            showToast('已同步更新分类标签顺序');
          }, 155);
        }

        listEl.addEventListener('touchstart', (e) => {
          if (e.touches.length === 1 && isCatSortMode && e.target.closest('[data-drag-cat]')) {
            if (e.cancelable) e.preventDefault();
            onStart(e.touches[0].clientY, e.target);
          }
        }, { passive: false });
        listEl.addEventListener('touchmove', (e) => {
          if (e.touches.length === 1) onMove(e.touches[0].clientY, e);
        }, { passive: false });
        listEl.addEventListener('touchend', onEnd);
        listEl.addEventListener('touchcancel', onEnd);

        listEl.addEventListener('mousedown', (e) => {
          if (e.button === 0) onStart(e.clientY, e.target);
        });
        window.addEventListener('mousemove', (e) => {
          if (dragging) onMove(e.clientY, e);
        });
        window.addEventListener('mouseup', onEnd);
      })();
    }

    $('addCatBtn').addEventListener('click', () => {
      const name = $('newCatInput').value.trim();
      if (!name) return;
      const color = pickedCatColor || hslToHex(pickedCatHue, 78, 52);
      const maxOrder = activeCategories().reduce((m, c, idx) => Math.max(m, typeof c.sortOrder === 'number' ? c.sortOrder : idx), -1);
      store.categories.push({ id: S.uid('cat'), name, color, sortOrder: maxOrder + 1, updatedAt: Date.now(), deletedAt: null });
      pickedCatHue = (pickedCatHue + 48) % 360;
      pickedCatColor = hslToHex(pickedCatHue, 78, 52);
      $('newCatInput').value = '';
      S.saveStore(store);
      renderAll();
      showToast('已添加分类「' + name + '」');
      scheduleAutoSync();
    });

    if ($('addCustomLinkBtn')) {
      $('addCustomLinkBtn').addEventListener('click', () => {
        const name = ($('customLinkNameInput') && $('customLinkNameInput').value || '').trim();
        let url = ($('customLinkUrlInput') && $('customLinkUrlInput').value || '').trim();
        if (!name || !url) {
          showToast('请填写网址名称与链接地址');
          return;
        }
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        if (!Array.isArray(cfg.customLinks)) cfg.customLinks = [];
        cfg.customLinks.push({ name, url });
        S.saveConfig(cfg);
        if ($('customLinkNameInput')) $('customLinkNameInput').value = '';
        if ($('customLinkUrlInput')) $('customLinkUrlInput').value = '';
        renderSettings();
        showToast('已保存常用网址「' + name + '」');
      });
    }

    if ($('clearExpiredTasksBtn')) {
      $('clearExpiredTasksBtn').addEventListener('click', () => {
        const expList = activeTasks().filter((t) => !t.completedAt && !!t.expiredAt);
        if (!expList.length) {
          showToast('当前没有已失效的事项记录');
          return;
        }
        const ts = Date.now();
        expList.forEach((t) => {
          t.deletedAt = ts;
          t.updatedAt = ts;
        });
        S.saveStore(store);
        renderAll();
        showToast(`✓ 已清理 ${expList.length} 条已失效事项并释放空间`);
        scheduleAutoSync();
      });
    }

    $('syncModeSelect').addEventListener('change', () => { saveSyncInputsQuietly(); renderSettings(); });
    $('createVaultBtn').addEventListener('click', async () => {
      try {
        const existingGist = ($('gistIdInput').value || cfg.gistId || '').trim();
        if (existingGist) {
          const ok = window.confirm(
            '当前已绑定云端同步库 ID（' + existingGist.slice(0, 8) + '...），无需重复创建！\n\n' +
            '如果继续新建，会产生另一个全新的同步库，其他设备需要重新粘贴新配对码才能互通。\n确定仍要新建吗？'
          );
          if (!ok) return;
        }
        saveSyncInputsQuietly();
        showToast('正在创建私有同步库...');
        const gistId = await Sync.createGiteeVault(cfg.giteeToken, store);
        cfg.gistId = gistId;
        cfg.lastSyncAt = Date.now();
        S.saveConfig(cfg);
        $('pairCodeInput').value = Sync.encodePairCode(cfg);
        renderSettings();
        updateSyncBadge('ok', '已同步');
        showToast('创建成功！已自动生成同步库 ID');
      } catch (err) { showToast(err.message); }
    });
    $('saveAndSyncBtn').addEventListener('click', () => {
      saveSyncInputsQuietly();
      triggerSync(false);
    });
    if ($('serverSyncBtn')) {
      $('serverSyncBtn').addEventListener('click', () => {
        saveSyncInputsQuietly();
        triggerSync(false);
      });
    }
    $('copyPairBtn').addEventListener('click', async () => {
      saveSyncInputsQuietly();
      const code = Sync.encodePairCode(cfg);
      $('pairCodeInput').value = code;
      try { await navigator.clipboard.writeText(code); showToast('云同步配对码已复制'); }
      catch (e) { showToast('已生成配对码，请长按复制'); }
    });
    if ($('copyIosWidgetScriptBtn')) {
      $('copyIosWidgetScriptBtn').addEventListener('click', async () => {
        saveSyncInputsQuietly();
        const scriptCode = buildIosScriptableWidgetCode(cfg.giteeToken, cfg.gistId);
        try {
          await navigator.clipboard.writeText(scriptCode);
          showToast('✓ 已复制 iPhone 小组件脚本（粘贴至 Scriptable 即可使用）');
        } catch (e) {
          Sync.exportFile('时光待办_iOS桌面小组件.js', scriptCode, 'text/javascript;charset=utf-8');
          showToast('已导出 iPhone 小组件脚本文件');
        }
      });
    }
    $('applyPairBtn').addEventListener('click', () => {
      try {
        const parsed = Sync.decodePairCode($('pairCodeInput').value);
        Object.assign(cfg, parsed);
        S.saveConfig(cfg);
        renderSettings();
        showToast('配对码已永久保存，正在同步...');
        triggerSync(false);
      } catch (err) { showToast(err.message); }
    });

    function buildDoneTasksXlsxRows(list) {
      const rows = [['标题', '内容', '日期']];
      list.forEach((t) => {
        const catName = getCat(t.categoryId).name;
        const kindTxt = isListTask(t)
          ? (t.dueDate ? `待办清单(DDL ${t.dueDate})` : '待办清单')
          : `日程提醒(${t.dueDate || ''}${t.dueTime ? (' ' + t.dueTime) : ' 全天'})`;
        const parts = [
          `事项：${t.title || ''}`,
          `分类：${catName} · ${kindTxt}`
        ];
        if (t.repeatTag) parts.push(`周期：${t.repeatTag}`);
        parts.push(`创建时间：${S.formatFullTime(t.createdAt)}`);
        if (t.note) parts.push(`创建备注：${t.note}`);
        parts.push(`完成时间：${S.formatFullTime(t.completedAt)}（时隔 ${S.formatTaskDuration(t)}）`);
        if (t.completeNote) parts.push(`完成备注：${t.completeNote}`);
        const contentStr = parts.join('\n');
        const dateStr = S.formatFullTime(t.completedAt); // yyyy-MM-dd HH:mm:ss
        rows.push(['', contentStr, dateStr]);
      });
      return rows;
    }

    if ($('exportUnarchivedXlsxBtn')) {
      $('exportUnarchivedXlsxBtn').addEventListener('click', () => {
        const unarchivedList = activeTasks()
          .filter((t) => !!t.completedAt && !t.archivedAt)
          .sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0));
        if (!unarchivedList.length) {
          const totalDone = activeTasks().filter((t) => !!t.completedAt).length;
          showToast(totalDone > 0
            ? '当前所有已完成事项均已归档，无新增待导出项（如需全量重导可点右侧「导出全部已完成」）'
            : '当前暂无「已完成」事项，完成事项打勾后即可导出并归档');
          return;
        }
        const rows = buildDoneTasksXlsxRows(unarchivedList);
        const fn = '未归档完成事项_时光待办_' + S.formatDateKey(Date.now()) + '.xlsx';
        const where = Sync.exportXlsxFile(fn, rows);
        const nowTs = Date.now();
        const archivedIds = unarchivedList.map((t) => t.id);
        unarchivedList.forEach((t) => {
          t.archivedAt = nowTs;
          t.updatedAt = nowTs;
        });
        S.saveStore(store);
        cfg.lastBackupAt = nowTs;
        S.saveConfig(cfg);
        renderAll();
        scheduleAutoSync();

        const msg = where === 'android_downloads'
          ? `📦 已导出并归档 ${unarchivedList.length} 条至 Download/${fn}`
          : `📦 已导出并归档 ${unarchivedList.length} 条新增完成事项`;
        showToast(msg, '撤销归档', () => {
          const uTs = Date.now();
          archivedIds.forEach((id) => {
            const item = store.tasks.find((x) => x && x.id === id);
            if (item) {
              item.archivedAt = null;
              item.updatedAt = uTs;
            }
          });
          S.saveStore(store);
          renderAll();
          showToast(`已撤销本次 ${archivedIds.length} 条事项的归档标记`);
          scheduleAutoSync();
        }, { primary: true });
      });
    }

    if ($('exportAllDoneXlsxBtn')) {
      $('exportAllDoneXlsxBtn').addEventListener('click', () => {
        const doneList = activeTasks()
          .filter((t) => !!t.completedAt)
          .sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0));
        if (!doneList.length) {
          showToast('当前暂无「已完成」事项');
          return;
        }
        const rows = buildDoneTasksXlsxRows(doneList);
        const fn = '全部已完成事项_时光待办_' + S.formatDateKey(Date.now()) + '.xlsx';
        const where = Sync.exportXlsxFile(fn, rows);
        const nowTs = Date.now();
        const newlyArchivedIds = [];
        doneList.forEach((t) => {
          if (!t.archivedAt) {
            t.archivedAt = nowTs;
            t.updatedAt = nowTs;
            newlyArchivedIds.push(t.id);
          }
        });
        if (newlyArchivedIds.length > 0) {
          S.saveStore(store);
          scheduleAutoSync();
        }
        cfg.lastBackupAt = nowTs;
        S.saveConfig(cfg);
        renderAll();
        showToast(where === 'android_downloads'
          ? (`已导出全部 ${doneList.length} 条已完成记录至 Download/${fn}`)
          : (`已导出全部已完成 Excel (${doneList.length} 条记录)`));
      });
    }

    $('exportJsonBtn').addEventListener('click', () => {
      const fn = '时光待办备份_' + S.formatDateKey(Date.now()) + '.json';
      const where = Sync.exportFile(fn, JSON.stringify(store, null, 2), 'application/json;charset=utf-8');
      cfg.lastBackupAt = Date.now();
      S.saveConfig(cfg);
      refreshGuardBadge();
      showToast(where === 'android_downloads' ? ('已保存至手机 Download/' + fn) : '备份文件已导出');
    });
    $('exportCsvBtn').addEventListener('click', () => {
      const rows = [['事项名称', '分类', '状态', '是否已归档', '截止日期(DDL)', '创建时间', '完成时间', '时隔跨度', '创建备注', '完成备注']];
      activeTasks().forEach((t) => {
        const stText = t.completedAt ? '已完成' : (t.expiredAt ? '已失效' : '待完成');
        const archText = (t.completedAt && t.archivedAt) ? '已归档' : '';
        rows.push([
          t.title, getCat(t.categoryId).name, stText, archText,
          t.dueDate || '无时间',
          S.formatFullTime(t.createdAt), t.completedAt ? S.formatFullTime(t.completedAt) : '',
          t.completedAt ? S.formatTaskDuration(t) : '',
          t.note || '', t.completeNote || ''
        ]);
      });
      const csv = '\uFEFF' + rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
      const fn = '时光待办清单_' + S.formatDateKey(Date.now()) + '.csv';
      const where = Sync.exportFile(fn, csv, 'text/csv;charset=utf-8');
      cfg.lastBackupAt = Date.now();
      S.saveConfig(cfg);
      refreshGuardBadge();
      showToast(where === 'android_downloads' ? ('表格已保存至 Download/' + fn) : 'CSV 表格已导出');
    });
    $('importJsonBtn').addEventListener('click', () => $('importFileInput').click());
    $('importFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = JSON.parse(String(reader.result || '{}'));
          if (!Array.isArray(imported.tasks)) throw new Error('备份文件格式不正确');
          store = Sync.mergeStores(store, imported);
          S.saveStore(store);
          renderAll();
          showToast('备份已合并导入（共 ' + activeTasks().length + ' 条事项）');
          scheduleAutoSync();
        } catch (err) { showToast(err.message || '导入失败'); }
        e.target.value = '';
      };
      reader.readAsText(file);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        triggerSync(true);
      } else if (getUnsavedTasksCount() > 0) {
        triggerSync(true);
      }
    });
    window.addEventListener('beforeunload', (e) => {
      if (getUnsavedTasksCount() > 0) {
        triggerSync(true);
        e.preventDefault();
        e.returnValue = '检测到尚未云同步或备份的事项，确定离开吗？';
      }
    });
  });
})();
