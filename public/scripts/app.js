/* ============================================================================
 * 文件：scripts/app.js
 * 用途：应用总控入口，负责顶部 Season/Zone 下拉菜单（联动后端赛事切换）、
 *       主导航 Tab 与赛段胶囊切换、首次从后端拉取真实快照、轻量版本号轮询热更新
 *       以及窗口 resize/load 调度。
 * 启用时机：作为页面底部最后一个脚本加载，加载完毕后立即执行 init()。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};
  const { api, data, state, bracket, schedule, standings, stats, modals } = window.ScheduleApp;

  const POLL_INTERVAL_MS = 10000;
  let bootstrapEvents = [];
  let currentEventId = null;
  let currentVersion = null;
  let pollTimer = null;
  let isSyncing = false;

  /**
   * 在下拉选项点击坐标处注入 Material 风格圆形水波纹动画元素，动画结束后自动移除。
   */
  function spawnRipple(target, event) {
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.2;
    const x = (event && typeof event.clientX === 'number' && event.clientX !== 0)
      ? event.clientX - rect.left - size / 2
      : rect.width / 2 - size / 2;
    const y = (event && typeof event.clientY === 'number' && event.clientY !== 0)
      ? event.clientY - rect.top - size / 2
      : rect.height / 2 - size / 2;

    const ripple = document.createElement('span');
    ripple.className = 'scut-ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    target.appendChild(ripple);
    setTimeout(() => ripple.remove(), 480);
  }

  /**
   * 关闭顶部全部展开的 Season / Zone 下拉选择器并重置无障碍属性。
   */
  function closeAllDropdowns(exceptWrap = null) {
    document.querySelectorAll('.scut-select.is-open').forEach(wrap => {
      if (wrap === exceptWrap) return;
      wrap.classList.remove('is-open');
      const btn = wrap.querySelector('.scut-select-field');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    });
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  /**
   * 绑定顶部 Season / Zone 选择器的展开互斥、箭头旋转、底线动画及选项水波纹回填逻辑。
   */
  function bindDropdown(wrapId, btnId, menuId, valId, optClass, onSelect) {
    const wrap = document.getElementById(wrapId);
    const btn = document.getElementById(btnId);
    const menu = document.getElementById(menuId);
    const val = document.getElementById(valId);
    if (!wrap || !btn || !menu) return;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !wrap.classList.contains('is-open');
      closeAllDropdowns(willOpen ? wrap : null);
      wrap.classList.toggle('is-open', willOpen);
      btn.setAttribute('aria-expanded', String(willOpen));
    });

    menu.addEventListener('click', (e) => {
      const opt = e.target.closest(optClass);
      if (!opt) return;
      e.stopPropagation();
      spawnRipple(opt, e);
      menu.querySelectorAll(optClass).forEach(item => {
        const active = item === opt;
        item.classList.toggle('is-selected', active);
        item.setAttribute('aria-selected', String(active));
      });
      const text = opt.textContent.trim();
      if (val) val.textContent = text;
      setTimeout(() => {
        wrap.classList.remove('is-open');
        btn.setAttribute('aria-expanded', 'false');
      }, 140);
      if (typeof onSelect === 'function') onSelect(opt);
    });
  }

  function renderEventSelectors() {
    if (!bootstrapEvents.length) return;
    const activeEvent = bootstrapEvents.find(ev => Number(ev.id) === Number(currentEventId)) || bootstrapEvents[0];
    currentEventId = activeEvent.id;

    const seasons = [...new Set(bootstrapEvents.map(ev => String(ev.season || '2027')))];
    const seasonMenu = document.getElementById('season-menu');
    const seasonVal = document.getElementById('season-value');
    if (seasonVal) seasonVal.textContent = String(activeEvent.season || '2027');
    if (seasonMenu) {
      seasonMenu.innerHTML = seasons.map(season => {
        const selected = String(activeEvent.season) === season;
        return `
          <button type="button"
                  data-season="${escapeHtml(season)}"
                  role="option"
                  aria-selected="${selected}"
                  class="season-opt scut-select-option${selected ? ' is-selected' : ''}">
            <span class="scut-option-overlay" aria-hidden="true"></span>
            <span class="relative z-[1]">${escapeHtml(season)}</span>
          </button>
        `;
      }).join('');
    }

    const zoneEvents = bootstrapEvents.filter(ev => String(ev.season) === String(activeEvent.season));
    const zoneMenu = document.getElementById('zone-menu');
    const zoneVal = document.getElementById('zone-value');
    if (zoneVal) zoneVal.textContent = String(activeEvent.zone || activeEvent.name || '校内赛');
    if (zoneMenu) {
      zoneMenu.innerHTML = zoneEvents.map(ev => {
        const selected = Number(ev.id) === Number(activeEvent.id);
        return `
          <button type="button"
                  data-zone="${escapeHtml(ev.zone || ev.name)}"
                  data-event-id="${escapeHtml(ev.id)}"
                  role="option"
                  aria-selected="${selected}"
                  class="zone-opt scut-select-option${selected ? ' is-selected' : ''}">
            <span class="scut-option-overlay" aria-hidden="true"></span>
            <span class="relative z-[1]">${escapeHtml(ev.zone || ev.name)}</span>
          </button>
        `;
      }).join('');
    }

    if (activeEvent.name) {
      document.title = activeEvent.name.includes('赛程系统')
        ? activeEvent.name
        : `${activeEvent.name}赛程系统`;
    }
  }

  /**
   * 静默重绘 4 个视图，同时保留当前 Tab、赛段、日期、画布平移缩放和滚动位置。
   */
  function rerenderAllViews(options = {}) {
    const preserveScroll = options.preserveScroll !== false;
    const scheduleScroller = document.getElementById('schedule-scroll-area');
    const standingsScroller = document.querySelector('#panel-standings .standings-table-scroll');
    const statsScroller = document.querySelector('#stats-table-host .stats-table-scroll');

    const scheduleTop = preserveScroll && scheduleScroller ? scheduleScroller.scrollTop : 0;
    const standingsTop = preserveScroll && standingsScroller ? standingsScroller.scrollTop : 0;
    const statsTop = preserveScroll && statsScroller ? statsScroller.scrollTop : 0;
    const statsLeft = preserveScroll && statsScroller ? statsScroller.scrollLeft : 0;

    // 如果当前 activeDateKey 不在新数据的日期列表里，安全回退到首个日期
    if (Array.isArray(data.SCHEDULE_DATES) && data.SCHEDULE_DATES.length > 0) {
      if (!data.SCHEDULE_DATES.some(d => d.key === state.activeDateKey)) {
        state.activeDateKey = data.SCHEDULE_DATES[0].key;
      }
    }

    bracket.renderBracket();
    schedule.renderDateSwitcher();
    schedule.renderSchedule();
    standings.renderStandings();
    stats.renderStats();

    if (preserveScroll) {
      if (scheduleScroller) scheduleScroller.scrollTop = scheduleTop;
      if (standingsScroller) standingsScroller.scrollTop = standingsTop;
      if (statsScroller) {
        statsScroller.scrollTop = statsTop;
        statsScroller.scrollLeft = statsLeft;
      }
      bracket.updateBracketTransform();
    } else if (state.activeTab === 'bracket') {
      requestAnimationFrame(() => bracket.fitBracketToViewport());
    }

    schedule.syncScheduleScrollbar();
    stats.syncStatsScrollState();
  }

  async function loadEventSnapshot(eventId, options = {}) {
    if (!api || !eventId) return false;
    try {
      const snapshot = await api.fetchSnapshot(eventId);
      if (typeof data.hydrateFromSnapshot === 'function') {
        data.hydrateFromSnapshot(snapshot);
      }
      currentEventId = eventId;
      currentVersion = snapshot.version || null;
      rerenderAllViews({ preserveScroll: options.preserveScroll !== false });
      return true;
    } catch (err) {
      console.warn('[PnX] 拉取赛事快照失败，保留当前视图数据：', err.message || err);
      return false;
    }
  }

  async function syncLatestIfChanged() {
    if (!api || isSyncing || !currentEventId) return;
    if (document.hidden) return;
    isSyncing = true;
    try {
      const boot = await api.fetchBootstrap(currentEventId);
      if (boot && Array.isArray(boot.events) && boot.events.length) {
        bootstrapEvents = boot.events;
        const matched = bootstrapEvents.find(ev => Number(ev.id) === Number(currentEventId));
        if (matched && matched.dataVersion && matched.dataVersion !== currentVersion) {
          await loadEventSnapshot(currentEventId, { preserveScroll: true });
        }
      }
    } catch (_) {
      // 网络波动时静默跳过，下个轮询周期重试
    } finally {
      isSyncing = false;
    }
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(syncLatestIfChanged, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncLatestIfChanged();
    });
  }

  /**
   * 切换主视图面板，同步更新导航高亮、背景深度模糊类（view-data-blur）、赛段胶囊显隐。
   */
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('#main-tabs .nav-tab').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.view-panel').forEach(panel => {
      panel.classList.toggle('is-active', panel.id === `panel-${tabName}`);
    });
    document.body.classList.toggle('view-data-blur', tabName !== 'bracket');
    document.getElementById('stage-pills').classList.toggle('hidden', tabName !== 'bracket');

    if (tabName === 'bracket') {
      requestAnimationFrame(() => bracket.fitBracketToViewport());
    } else if (tabName === 'schedule') {
      requestAnimationFrame(() => schedule.syncScheduleScrollbar());
    } else if (tabName === 'stats') {
      requestAnimationFrame(() => stats.syncStatsScrollState());
    }
  }

  function bindGlobalInteractions() {
    bindDropdown('season-dropdown-wrap', 'season-btn', 'season-menu', 'season-value', '.season-opt', (opt) => {
      const season = opt.dataset.season;
      const candidate = bootstrapEvents.find(ev => String(ev.season) === String(season));
      if (candidate && Number(candidate.id) !== Number(currentEventId)) {
        currentEventId = candidate.id;
        renderEventSelectors();
        loadEventSnapshot(currentEventId, { preserveScroll: false });
      }
    });

    bindDropdown('zone-dropdown-wrap', 'zone-btn', 'zone-menu', 'zone-value', '.zone-opt', (opt) => {
      const evId = opt.dataset.eventId ? Number(opt.dataset.eventId) : null;
      if (evId && evId !== Number(currentEventId)) {
        currentEventId = evId;
        renderEventSelectors();
        loadEventSnapshot(currentEventId, { preserveScroll: false });
      }
    });

    document.addEventListener('click', () => closeAllDropdowns());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllDropdowns();
    });

    document.getElementById('main-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-tab[data-tab]');
      if (!btn) return;
      switchTab(btn.dataset.tab);
    });

    document.getElementById('stage-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('.stage-pill[data-stage]');
      if (!btn) return;
      state.activeStage = btn.dataset.stage;
      state.lockedFlowId = null;
      state.hoverFlowId = null;
      state.lockedBracketTarget = null;
      state.hoverBracketTarget = null;
      document.querySelectorAll('#stage-pills .stage-pill').forEach(b => {
        b.classList.toggle('is-active', b.dataset.stage === state.activeStage);
      });
      if (state.activeTab !== 'bracket') {
        switchTab('bracket');
      }
      bracket.renderBracket();
      requestAnimationFrame(() => bracket.fitBracketToViewport());
    });

    window.addEventListener('resize', () => {
      if (state.activeTab === 'bracket') {
        bracket.fitBracketToViewport();
      } else if (state.activeTab === 'schedule') {
        schedule.syncScheduleScrollbar();
      } else if (state.activeTab === 'stats') {
        stats.syncStatsScrollState();
      }
    });

    window.addEventListener('load', () => {
      if (state.activeTab === 'bracket') {
        bracket.renderBracket();
        bracket.fitBracketToViewport();
      }
      if (state.activeTab === 'schedule') {
        schedule.syncScheduleScrollbar();
      }
    });
  }

  async function init() {
    bracket.renderBracket();
    schedule.renderDateSwitcher();
    schedule.renderSchedule();
    standings.renderStandings();
    stats.renderStats();
    bracket.bindBracketControls();
    schedule.bindScheduleScrollbar();
    standings.bindStandingsSort();
    stats.bindStatsSorting();
    modals.bindModals();
    bindGlobalInteractions();
    requestAnimationFrame(() => bracket.fitBracketToViewport());

    if (api) {
      try {
        const boot = await api.fetchBootstrap();
        if (boot && Array.isArray(boot.events) && boot.events.length) {
          bootstrapEvents = boot.events;
          currentEventId = boot.defaultEventId || boot.events[0].id;
          renderEventSelectors();
          await loadEventSnapshot(currentEventId, { preserveScroll: false });
          startPolling();
        }
      } catch (err) {
        console.warn('[PnX] 无法连接后端 bootstrap 接口，当前以本地兜底数据渲染：', err.message || err);
      }
    }
  }

  window.ScheduleApp.controller = {
    bindDropdown,
    switchTab,
    bindGlobalInteractions,
    loadEventSnapshot,
    syncLatestIfChanged,
    init
  };

  init();
})();
