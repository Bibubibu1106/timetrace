// 时光待办 · 视图交互主控制器
(function () {
  const S = window.TimeTraceStore;
  const Sync = window.TimeTraceSync;

  let store = S.loadStore();
  let cfg = S.loadConfig();

  let activeTab = 'todo';          // 'todo' | 'settings'
  let filterCat = 'all';           // 'all' | categoryId
  let filterStatus = 'all';        // 'all' | 'open' | 'done'
  let searchQuery = '';
  let newCatId = 'cat_work';
  let newDueDate = '';             // '' (默认无DDL) or 'YYYY-MM-DD'
  let newDueTime = '';             // '' (默认无时间) or 'HH:mm'
  let newRepeatFreq = 'none';      // 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  let newRepeatRange = 'long';     // 'long' (长期重复·无结束日期) | 'short' (短期重复·有结束日期)
  let newRepeatEndDate = '';       // 'YYYY-MM-DD' when short
  let repeatWeekdays = [new Date().getDay()]; // [0..6]
  let repeatMonthdays = [new Date().getDate()]; // [1..31]
  let repeatYearDates = [pad2(new Date().getMonth() + 1) + '-' + pad2(new Date().getDate())]; // ['MM-DD']
  let pickedCatHue = 215;
  let pickedCatColor = '#3b82f6';

  function hslToHex(h, s, l) {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    const toHex = (x) => Math.round(255 * x).toString(16).padStart(2, '0');
    return '#' + toHex(f(0)) + toHex(f(8)) + toHex(f(4));
  }
  const initNow = new Date();
  let timelineDate = S.formatDateKey(initNow.getTime()); // 默认展示今天的事项；'' 为全部事项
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

  function showToast(msg, actionLabel, onAction) {
    const el = $('toast');
    if (!el) return;
    if (actionLabel && typeof onAction === 'function') {
      el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="toast-act-btn">${esc(actionLabel)}</button>`;
      const btn = el.querySelector('.toast-act-btn');
      if (btn) {
        btn.addEventListener('click', () => {
          el.classList.remove('show');
          onAction();
        });
      }
      el.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 4600);
    } else {
      el.textContent = msg;
      el.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 2000);
    }
  }

  function applyTheme() {
    const isDark = cfg.theme === 'dark';
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0b091e' : '#2b1e54');
    if (window.AndroidBridge && typeof window.AndroidBridge.setStatusBarDark === 'function') {
      window.AndroidBridge.setStatusBarDark(isDark);
    }
  }

  function activeCategories() {
    return (store.categories || []).filter((c) => !c.deletedAt);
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

  function renderFilterCats() {
    const cats = activeCategories();
    const allCount = activeTasks().filter((t) => !t.completedAt && !t.expiredAt).length;
    let html = `<button type="button" class="chip ${filterCat === 'all' ? 'active' : ''}" data-filter-cat="all">全部 (${allCount})</button>`;
    html += cats.map((c) => {
      const cnt = activeTasks().filter((t) => t.categoryId === c.id && !t.completedAt && !t.expiredAt).length;
      return `<button type="button" class="chip ${filterCat === c.id ? 'active' : ''}" data-filter-cat="${esc(c.id)}">
        <span class="cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)} (${cnt})
      </button>`;
    }).join('');
    $('filterCats').innerHTML = html;

    const sideEl = $('sidebarCats');
    if (sideEl) {
      let sHtml = `<button type="button" class="side-nav-btn ${activeTab === 'todo' && filterCat === 'all' ? 'active' : ''}" data-filter-cat="all">
        <span class="side-nav-left"><span class="cat-dot" style="background:var(--primary)"></span>全部事项</span>
        <span class="side-cnt">${allCount}</span>
      </button>`;
      sHtml += cats.map((c) => {
        const cnt = activeTasks().filter((t) => t.categoryId === c.id && !t.completedAt && !t.expiredAt).length;
        return `<button type="button" class="side-nav-btn ${activeTab === 'todo' && filterCat === c.id ? 'active' : ''}" data-filter-cat="${esc(c.id)}">
          <span class="side-nav-left"><span class="cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</span>
          <span class="side-cnt">${cnt}</span>
        </button>`;
      }).join('');
      sideEl.innerHTML = sHtml;
    }
  }

  function formatDdlBadge(t, todayKey) {
    const timePart = t.dueTime ? (' ' + t.dueTime) : '';
    if (!t.dueDate) {
      return t.dueTime ? `<span class="meta-badge badge-ddl">时间 ${esc(t.dueTime)}</span>` : '';
    }
    const nowYear = String(new Date().getFullYear());
    const shortDue = (t.dueDate.startsWith(nowYear + '-') ? t.dueDate.slice(5) : t.dueDate) + timePart;
    if (t.completedAt || t.expiredAt) {
      return `<span class="meta-badge badge-cat">DDL ${esc(shortDue)}</span>`;
    }
    const tMs = new Date(todayKey.replace(/-/g, '/') + ' 00:00:00').getTime();
    const dMs = new Date(t.dueDate.replace(/-/g, '/') + ' 00:00:00').getTime();
    const diffDays = Math.round((dMs - tMs) / 86400000);
    if (diffDays < 0) return `<span class="meta-badge badge-ddl-overdue">DDL ${esc(shortDue)} · 超期${Math.abs(diffDays)}天</span>`;
    if (diffDays === 0) return `<span class="meta-badge badge-ddl-soon">DDL 今天${esc(timePart)}截止</span>`;
    if (diffDays <= 3) return `<span class="meta-badge badge-ddl-soon">DDL ${esc(shortDue)} · 剩${diffDays}天</span>`;
    return `<span class="meta-badge badge-ddl">DDL ${esc(shortDue)} · 剩${diffDays}天</span>`;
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
    const cBtn = $('newClockTriggerBtn');
    const cTxt = $('newClockTriggerText');
    const cClr = $('clearNewTimeBtn');
    if (cBtn && cTxt && cClr) {
      cBtn.classList.toggle('is-empty', !newDueTime);
      cTxt.textContent = newDueTime ? newDueTime : '无时间（点击打开钟表选时）';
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
    const freqSel = $('repeatFreqSelect');
    const detailPanel = $('repeatDetailPanel');
    const singleDdlRow = $('singleDdlRow');
    if (!freqSel || !detailPanel) return;
    freqSel.value = newRepeatFreq;
    const isRepeat = newRepeatFreq !== 'none';
    detailPanel.classList.toggle('hidden', !isRepeat);
    if (singleDdlRow) singleDdlRow.classList.toggle('hidden', isRepeat);

    $('repeatWeeklyBox').classList.toggle('hidden', newRepeatFreq !== 'weekly');
    $('repeatMonthlyBox').classList.toggle('hidden', newRepeatFreq !== 'monthly');
    $('repeatYearlyBox').classList.toggle('hidden', newRepeatFreq !== 'yearly');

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

  function generateRepeatDates() {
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

  function openAddModal() {
    if (filterCat !== 'all') newCatId = filterCat;
    switchTab('add');
  }

  function closeAddModal() {
    switchTab('todo');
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

  function taskMatchesDate(t, dKey) {
    if (!dKey) return true;
    if (t.dueDate === dKey) return true;
    if (t.createdAt && S.formatDateKey(t.createdAt) === dKey) return true;
    if (t.completedAt && S.formatDateKey(t.completedAt) === dKey) return true;
    return false;
  }

  function renderTaskList() {
    let list = activeTasks();
    if (timelineDate) {
      list = list.filter((t) => taskMatchesDate(t, timelineDate));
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

    const banner = $('selectedDateBanner');
    if (banner) {
      const todayKey = S.formatDateKey(Date.now());
      banner.classList.remove('hidden');
      if (timelineDate) {
        const isToday = timelineDate === todayKey;
        const curY = String(new Date().getFullYear()) + '-';
        const shortD = timelineDate.startsWith(curY) ? timelineDate.slice(5) : timelineDate;
        $('selectedDateText').textContent = `${isToday ? '今日日程' : '已选日期'} ${shortD} · 共 ${list.length} 项`;
        $('exitDateFilterBtn').textContent = '全部事项';
      } else {
        $('selectedDateText').textContent = `全部事项 · 共 ${list.length} 项`;
        $('exitDateFilterBtn').textContent = '回到今天';
      }
    }

    list.sort((a, b) => {
      const rank = (x) => (x.completedAt ? 1 : (x.expiredAt ? 2 : 0));
      const rA = rank(a), rB = rank(b);
      if (rA !== rB) return rA - rB;
      if (rA === 0) {
        const aHasDue = !!a.dueDate;
        const bHasDue = !!b.dueDate;
        if (aHasDue !== bHasDue) return aHasDue ? -1 : 1;
        if (aHasDue && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      }
      if (rA === 1) return (b.completedAt || 0) - (a.completedAt || 0);
      return (b.expiredAt || 0) - (a.expiredAt || 0);
    });

    const box = $('taskList');
    if (!list.length) {
      const emptyTip = timelineDate
        ? `${timelineDate} 当天暂无事项，点上方「查看全部事项」或下方「+ 添加」记一笔吧`
        : '当前筛选下暂无事项，点击下方胶囊栏「+ 添加」记下一件事吧';
      box.innerHTML = `<div class="glass-card empty-box">
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" style="opacity:0.48">
          <circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/>
        </svg>
        <p>${esc(emptyTip)}</p>
      </div>`;
      return;
    }

    const todayKey = S.formatDateKey(Date.now());
    const nowMs = Date.now();
    box.innerHTML = list.map((t) => {
      const done = !!t.completedAt;
      const expired = !done && !!t.expiredAt;
      const cat = getCat(t.categoryId);
      const dur = done ? S.formatDuration(t.createdAt, t.completedAt) : '';
      const waitDays = (!done && !expired && t.createdAt) ? Math.floor((nowMs - t.createdAt) / 86400000) : 0;
      const ddlBadge = formatDdlBadge(t, todayKey);
      const stateCls = done ? 'done' : (expired ? 'expired' : '');
      const checkSvg = expired
        ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>`
        : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;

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
            </div>
            ${t.note ? `<div class="task-note"><span class="task-note-tag">创建备注:</span>${esc(t.note)}</div>` : ''}
            ${t.completeNote ? `<div class="task-note"><span class="task-note-tag">完成备注:</span>${esc(t.completeNote)}</div>` : ''}
            <div class="time-meta-row">
              <span class="meta-badge badge-cat"><span class="cat-dot" style="background:${esc(cat.color)}"></span>${esc(cat.name)}</span>
              ${t.repeatTag ? `<span class="meta-badge badge-created">${esc(t.repeatTag)}</span>` : ''}
              ${ddlBadge}
              <span class="meta-badge badge-created">创建 ${esc(S.formatShortTime(t.createdAt))}</span>
              ${(!done && !expired && !t.dueDate && waitDays >= 1) ? `<span class="meta-badge badge-cat">已记下 ${waitDays}天</span>` : ''}
              ${expired ? `<span class="meta-badge badge-expired">已失效 ${esc(S.formatShortTime(t.expiredAt))}</span>` : ''}
              ${done ? `<span class="meta-badge badge-completed">完成 ${esc(S.formatShortTime(t.completedAt))}</span>` : ''}
              ${dur ? `<span class="meta-badge badge-duration">时隔 ${esc(dur)}</span>` : ''}
            </div>
          </div>
        </div>
      </div>`;
    }).join('');
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function buildDayMap() {
    const dayMap = new Map();
    const ensureDay = (k) => {
      if (!dayMap.has(k)) dayMap.set(k, { ddl: 0, create: 0, finish: 0 });
      return dayMap.get(k);
    };
    activeTasks().forEach((t) => {
      if (t.createdAt) ensureDay(S.formatDateKey(t.createdAt)).create++;
      if (t.completedAt) ensureDay(S.formatDateKey(t.completedAt)).finish++;
      if (t.dueDate && !t.completedAt && !t.expiredAt) ensureDay(t.dueDate).ddl++;
    });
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
      const hasData = !!(info && (info.ddl || info.create || info.finish));

      let dots = '';
      if (info) {
        if (info.ddl > 0) dots += '<i class="cal-dot ddl" title="有待办DDL"></i>';
        if (info.create > 0) dots += '<i class="cal-dot create" title="有新建记录"></i>';
        if (info.finish > 0) dots += '<i class="cal-dot finish" title="有完成记录"></i>';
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

  function renderSettings() {
    const tasks = activeTasks();
    const nowObj = new Date();
    const curPrefix = nowObj.getFullYear() + '-' + pad2(nowObj.getMonth() + 1) + '-';
    const doneTasks = tasks.filter((t) => !!t.completedAt);
    const openCnt = tasks.length - doneTasks.length;
    const monthCreate = tasks.filter((t) => t.createdAt && S.formatDateKey(t.createdAt).startsWith(curPrefix)).length;
    const monthDone = doneTasks.filter((t) => S.formatDateKey(t.completedAt).startsWith(curPrefix)).length;

    $('statMonthCreate').textContent = monthCreate;
    $('statMonthDone').textContent = monthDone;
    $('statTotalAll').textContent = tasks.length;
    $('myStatsSub').textContent = `当前待办 ${openCnt} 项 · 累计已完成 ${doneTasks.length} 项`;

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
    $('lastSyncText').textContent = isBound
      ? ('已永久绑定本机 · ' + (cfg.lastSyncAt ? ('上次同步：' + S.formatFullTime(cfg.lastSyncAt)) : '改动后自动静默同步'))
      : '尚未绑定云同步（绑定一次即可永久自动同步）';
    if ($('createVaultBtn')) {
      $('createVaultBtn').textContent = cfg.gistId ? '已创建同步库（无需再点）' : '首台设备：一键创建同步库';
    }

    const linksEl = $('quickLinksList');
    if (linksEl) {
      const p = 'https:/';
      const memoLinks = [
        { name: '时光待办网页版（新设备打开 / 添加到主屏幕）', url: [p, 'bibubibu1106.github.io', 'timetrace', ''].join('/') },
        { name: 'GitHub 界面代码仓库', url: [p, 'github.com', 'Bibubibu1106', 'timetrace'].join('/') },
        { name: '码云 Gitee 私人令牌管理页', url: [p, 'gitee.com', 'profile', 'personal_access_tokens'].join('/') },
        { name: '码云 Gitee 我的云端代码片段', url: [p, 'gitee.com', 'dashboard', 'codes'].join('/') }
      ];
      linksEl.innerHTML = memoLinks.map((lk) => `
        <div class="link-row">
          <div class="link-info">
            <div class="link-name">${esc(lk.name)}</div>
            <div class="link-url">${esc(lk.url)}</div>
          </div>
          <div class="link-actions">
            <button type="button" class="link-mini-btn" data-copy-url="${esc(lk.url)}">复制</button>
            <button type="button" class="link-mini-btn" data-open-url="${esc(lk.url)}">打开</button>
          </div>
        </div>
      `).join('');
    }

    const cats = activeCategories();
    $('manageCatsList').innerHTML = cats.map((c) => `
      <span class="chip" data-recolor-cat="${esc(c.id)}" title="点击将该标签圆点染成下方颜色条所选颜色">
        <span class="cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}
        ${cats.length > 1 ? `<button type="button" data-del-cat="${esc(c.id)}" style="border:none;background:none;color:var(--danger);cursor:pointer;padding:0 0 0 4px;font-size:14px">×</button>` : ''}
      </span>
    `).join('');

    if ($('catHueSlider')) $('catHueSlider').value = String(pickedCatHue);
    if ($('catColorPreviewDot')) $('catColorPreviewDot').style.background = pickedCatColor;
    if ($('startPageSelect')) $('startPageSelect').value = cfg.startPage || 'todo';
  }

  function updateSyncBadge(state, text) {
    ['syncDot', 'sideSyncDot'].forEach((id) => { if ($(id)) $(id).className = 'sync-dot ' + (state || ''); });
    ['syncLabel', 'sideSyncLabel'].forEach((id) => { if ($(id)) $(id).textContent = text; });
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
      S.saveConfig(cfg);
      updateSyncBadge('ok', '已同步');
      renderAll();
      if (!silent) showToast('多端数据同步成功');
    } catch (err) {
      updateSyncBadge('err', '同步异常');
      if (!silent) showToast(err.message || '同步失败');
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
    activeTab = tab;
    ['todo', 'add', 'settings'].forEach((k) => {
      if ($('view-' + k)) $('view-' + k).classList.toggle('hidden', k !== tab);
      document.querySelectorAll(`[data-tab="${k}"]`).forEach((btn) => btn.classList.toggle('active', k === tab));
    });
    renderAll();
  }

  function syncModalPickerState() {
    const hasDue = !!$('editDueDate').value;
    const hasDone = !!$('editCompletedAt').value;
    $('dueFieldWrap').classList.toggle('is-empty', !hasDue);
    $('clearEditDueBtn').classList.toggle('hidden', !hasDue);
    if ($('editClockTriggerBtn') && $('editClockTriggerText') && $('clearEditTimeBtn')) {
      $('editClockTriggerBtn').classList.toggle('is-empty', !editDueTime);
      $('editClockTriggerText').textContent = editDueTime ? editDueTime : '无时间（点击打开钟表选时）';
      $('clearEditTimeBtn').classList.toggle('hidden', !editDueTime);
    }
    $('doneFieldWrap').classList.toggle('is-empty', !hasDone);
    $('clearEditDoneBtn').classList.toggle('hidden', !hasDone);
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
    $('editDueDate').value = t.dueDate || '';
    editDueTime = t.dueTime || '';
    $('editCreatedAt').value = S.toDatetimeLocal(t.createdAt);
    $('editCompletedAt').value = t.completedAt ? S.toDatetimeLocal(t.completedAt) : '';
    syncModalPickerState();

    const ddlDesc = t.dueDate
      ? ('DDL ' + esc(t.dueDate) + (t.dueTime ? (' ' + esc(t.dueTime)) : ''))
      : (t.dueTime ? ('每日时刻 ' + esc(t.dueTime)) : '无时间 · 无DDL');
    let lines = `<div class="detail-line"><span class="detail-k">创建记录</span><span class="detail-v">${esc(S.formatFullTime(t.createdAt))}</span></div>`;
    lines += `<div class="detail-line"><span class="detail-k">时间设置</span><span class="detail-v">${ddlDesc}</span></div>`;
    if (t.repeatTag) {
      lines += `<div class="detail-line"><span class="detail-k">周期标记</span><span class="detail-v">${esc(t.repeatTag)}</span></div>`;
    }
    if (t.completedAt) {
      lines += `<div class="detail-line"><span class="detail-k">完成记录</span><span class="detail-v">${esc(S.formatFullTime(t.completedAt))}（时隔 ${esc(S.formatDuration(t.createdAt, t.completedAt))}）</span></div>`;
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
          delSingleBtn.textContent = '仅删本期';
          delSeriesBtn.textContent = `删除整组 (${sibCnt}期)`;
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
    const openCnt = activeTasks().filter((t) => !t.completedAt && !t.expiredAt).length;
    const doneCnt = activeTasks().filter((t) => !!t.completedAt).length;
    const subText = `待办 ${openCnt} 项 · 已完成 ${doneCnt} 项`;
    $('brandSubtitle').textContent = subText;
    if ($('sideBrandSub')) $('sideBrandSub').textContent = subText;
    renderComposerCats();
    renderNewDdlPill();
    renderRepeatControls();
    renderFilterCats();
    renderCalendar();
    renderTaskList();
    refreshGuardBadge();
    if (activeTab === 'settings') renderSettings();
  }

  window.TimeTraceApp = { triggerSync, switchTab, showToast, openAddModal, closeAddModal, openClockPicker, closeClockPicker, openTaskModal, closeTaskModal, checkUnsavedOnExit, renderAll, getState: () => ({ store, cfg }) };

  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    renderSettings();
    if ((cfg.mode === 'gitee' && cfg.giteeToken && cfg.gistId) || (cfg.mode === 'server' && cfg.serverUrl)) {
      updateSyncBadge('ok', '已绑定');
      triggerSync(true);
    } else {
      updateSyncBadge('', '本地模式');
    }
    if (cfg.startPage === 'add') {
      switchTab('add');
    } else {
      renderAll();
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
    $('clearNewDdlBtn').addEventListener('click', () => {
      newDueDate = '';
      renderNewDdlPill();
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

      if (newRepeatFreq !== 'none') {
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
        showToast(`已生成 ${dates.length} 期「${summaryLbl}」待办`);
      } else {
        store.tasks.unshift({
          id: S.uid('task'),
          title,
          note: initNote,
          completeNote: '',
          categoryId: newCatId,
          dueDate: newDueDate || null,
          dueTime: newDueTime || null,
          repeatSeriesId: null,
          repeatTag: null,
          createdAt: now,
          completedAt: null,
          expiredAt: null,
          updatedAt: now,
          deletedAt: null
        });
        showToast('已记下事项 · ' + (newDueDate ? ('DDL ' + newDueDate) : '无时间 · 不重复'));
      }

      $('newTaskInput').value = '';
      $('newTaskNoteInput').value = '';
      newDueDate = '';
      newDueTime = '';
      newRepeatFreq = 'none';
      newRepeatRange = 'long';
      newRepeatEndDate = '';
      closeAddModal();
      S.saveStore(store);
      renderAll();
      scheduleAutoSync();
    });

    let swipeBlockedClickUntil = 0;

    function toggleTaskCompleteById(id) {
      const t = store.tasks.find((x) => x.id === id);
      if (!t) return;
      const now = Date.now();
      if (t.completedAt) {
        t.completedAt = null;
      } else {
        t.completedAt = now;
        t.expiredAt = null;
      }
      t.updatedAt = now;
      S.saveStore(store);
      renderAll();
      showToast(t.completedAt ? ('已完成 · 时隔 ' + S.formatDuration(t.createdAt, t.completedAt)) : '已恢复为待办');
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
      if (t.repeatSeriesId) {
        const rem = activeTasks().filter((x) => x.repeatSeriesId === t.repeatSeriesId);
        if (rem.length > 0) {
          showToast('已删本期', `一键删整组剩余${rem.length}期`, () => {
            const ts = Date.now();
            rem.forEach((x) => { x.deletedAt = ts; x.updatedAt = ts; });
            S.saveStore(store);
            renderAll();
            showToast(`已一键清空整组剩余 ${rem.length} 期事项`);
            scheduleAutoSync();
          });
          scheduleAutoSync();
          return;
        }
      }
      showToast('已删除「' + (t.title || '').slice(0, 10) + '」');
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
        if (target.closest('.check-btn')) return;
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
        if (activeTab !== 'todo') switchTab('todo');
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
    const toggleTheme = () => { cfg.theme = cfg.theme === 'dark' ? 'light' : 'dark'; S.saveConfig(cfg); applyTheme(); };
    $('themeBtn').addEventListener('click', toggleTheme);
    if ($('sideThemeBtn')) $('sideThemeBtn').addEventListener('click', toggleTheme);
    $('syncBtn').addEventListener('click', () => triggerSync(false));
    if ($('sideSyncBtn')) $('sideSyncBtn').addEventListener('click', () => triggerSync(false));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if ($('clockModal') && $('clockModal').classList.contains('open')) { closeClockPicker(); return; }
        if ($('taskModal') && $('taskModal').classList.contains('open')) { closeTaskModal(); return; }
        if (activeTab === 'add') { switchTab('todo'); return; }
      }
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openAddModal(); }
      if (e.key === '/') { e.preventDefault(); switchTab('todo'); $('searchInput').focus(); }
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
        if (timelineDate) {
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
    $('saveTaskBtn').addEventListener('click', () => {
      const t = store.tasks.find((x) => x.id === editingTaskId);
      if (!t) return;
      const title = $('editTitle').value.trim();
      if (!title) { showToast('标题不能为空'); return; }
      t.title = title;
      t.note = $('editNote').value.trim();
      t.completeNote = ($('editCompleteNote').value || '').trim();
      t.categoryId = $('editCat').value;
      t.dueDate = $('editDueDate').value || null;
      t.dueTime = editDueTime || null;
      if ($('editCreatedAt').value) t.createdAt = new Date($('editCreatedAt').value).getTime();

      const st = $('editStatusSelect').value;
      if (st === 'done') {
        t.completedAt = $('editCompletedAt').value ? new Date($('editCompletedAt').value).getTime() : Date.now();
        t.expiredAt = null;
      } else if (st === 'expired') {
        t.completedAt = null;
        t.expiredAt = t.expiredAt || Date.now();
      } else {
        t.completedAt = null;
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
    if ($('startPageSelect')) {
      $('startPageSelect').addEventListener('change', (e) => {
        cfg.startPage = e.target.value || 'todo';
        S.saveConfig(cfg);
        showToast('已设置打开 App 默认进入' + (cfg.startPage === 'add' ? '【添加】' : '【待办日程】'));
      });
    }
    if ($('catHueSlider')) {
      $('catHueSlider').addEventListener('input', (e) => {
        pickedCatHue = Number(e.target.value) || 0;
        pickedCatColor = hslToHex(pickedCatHue, 78, 52);
        if ($('catColorPreviewDot')) $('catColorPreviewDot').style.background = pickedCatColor;
      });
    }

    $('addCatBtn').addEventListener('click', () => {
      const name = $('newCatInput').value.trim();
      if (!name) return;
      const color = pickedCatColor || hslToHex(pickedCatHue, 78, 52);
      store.categories.push({ id: S.uid('cat'), name, color, updatedAt: Date.now(), deletedAt: null });
      pickedCatHue = (pickedCatHue + 48) % 360;
      pickedCatColor = hslToHex(pickedCatHue, 78, 52);
      $('newCatInput').value = '';
      S.saveStore(store);
      renderAll();
      showToast('已添加分类「' + name + '」');
      scheduleAutoSync();
    });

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

    $('exportJsonBtn').addEventListener('click', () => {
      const fn = '时光待办备份_' + S.formatDateKey(Date.now()) + '.json';
      const where = Sync.exportFile(fn, JSON.stringify(store, null, 2), 'application/json;charset=utf-8');
      cfg.lastBackupAt = Date.now();
      S.saveConfig(cfg);
      refreshGuardBadge();
      showToast(where === 'android_downloads' ? ('已保存至手机 Download/' + fn) : '备份文件已导出');
    });
    $('exportCsvBtn').addEventListener('click', () => {
      const rows = [['事项名称', '分类', '状态', '截止日期(DDL)', '创建时间', '完成时间', '时隔跨度', '创建备注', '完成备注']];
      activeTasks().forEach((t) => {
        const stText = t.completedAt ? '已完成' : (t.expiredAt ? '已失效' : '待完成');
        rows.push([
          t.title, getCat(t.categoryId).name, stText,
          t.dueDate || '无时间',
          S.formatFullTime(t.createdAt), t.completedAt ? S.formatFullTime(t.completedAt) : '',
          t.completedAt ? S.formatDuration(t.createdAt, t.completedAt) : '',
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
