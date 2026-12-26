/* ============================================================================
 * 文件：scripts/app.js
 * 用途：应用总控入口，负责顶部 Season/Zone 下拉菜单、主导航 Tab 与赛段胶囊（适应性训练/瑞士轮/淘汰赛）切换、
 *       窗口 resize/load 调度以及各模块的首次初始化渲染。
 *       跨页队伍高亮、点击队伍锁定、底部队伍浮窗及比赛分析弹窗均已移除（赛程表日期切换栏已恢复）。
 * 启用时机：作为页面底部最后一个脚本加载（第 9 个），加载完毕后立即执行 init()。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};
  const { state, bracket, schedule, standings, stats, modals } = window.ScheduleApp;

  /**
   * 在下拉选项点击坐标处注入 Material 风格圆形水波纹动画元素，动画结束后自动移除。
   * 启用时机：用户点击 Season / Zone 下拉列表中的任意选项按钮时调用。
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
   * 启用时机：点击页面空白处、打开另一选择器或按下 Escape 键时调用。
   */
  function closeAllDropdowns(exceptWrap = null) {
    document.querySelectorAll('.scut-select.is-open').forEach(wrap => {
      if (wrap === exceptWrap) return;
      wrap.classList.remove('is-open');
      const btn = wrap.querySelector('.scut-select-field');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    });
  }

  /**
   * 绑定顶部 Season / Zone 选择器的展开互斥、箭头旋转、底线动画及选项水波纹回填逻辑。
   * 启用时机：bindGlobalInteractions() 初始化时分别为 season 与 zone 调用。
   */
  function bindDropdown(wrapId, btnId, menuId, valId, optClass) {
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

    menu.querySelectorAll(optClass).forEach(opt => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        spawnRipple(opt, e);
        menu.querySelectorAll(optClass).forEach(item => {
          const active = item === opt;
          item.classList.toggle('is-selected', active);
          item.setAttribute('aria-selected', String(active));
        });
        if (val) val.textContent = opt.textContent.trim();
        // 短暂延迟后平滑收起，确保用户能完整看到点击水波纹反馈
        setTimeout(() => {
          wrap.classList.remove('is-open');
          btn.setAttribute('aria-expanded', 'false');
        }, 140);
      });
    });
  }

  /**
   * 切换主视图面板，同步更新导航高亮、背景深度模糊类（view-data-blur）、
   * 赛段胶囊显隐，并在切入树状赛程表/赛程表后触发自适应布局或滚动条同步。
   * 启用时机：点击顶部 #main-tabs 或在其他视图点击赛段胶囊时调用。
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

  /**
   * 绑定所有跨模块全局交互事件（Season/Zone 下拉菜单、主导航、赛段胶囊、窗口 resize / load）。
   * 原赛程行点击打开比赛分析弹窗的全局委托已随弹窗一起移除。
   * 启用时机：init() 初始化阶段执行一次。
   */
  function bindGlobalInteractions() {
    bindDropdown('season-dropdown-wrap', 'season-btn', 'season-menu', 'season-value', '.season-opt');
    bindDropdown('zone-dropdown-wrap', 'zone-btn', 'zone-menu', 'zone-value', '.zone-opt');
    document.addEventListener('click', () => closeAllDropdowns());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllDropdowns();
    });

    document.getElementById('main-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-tab[data-tab]');
      if (!btn) return;
      switchTab(btn.dataset.tab);
    });

    // 赛段胶囊（适应性训练 / 瑞士轮 / 淘汰赛阶段）统一走 data-stage → state.activeStage → renderBracket()，
    // 新增的 TRAINING 与既有赛段复用同一套切换、清理高亮与自适应画布逻辑。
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

    // 原赛程表行点击委托（调用 modals.openMatchModal 打开比赛分析弹窗）已删除；
    // 启用时机：不再启用，点击赛程表行及其中的队伍卡片不会触发任何二级弹窗。

    // 统一分发窗口 resize 事件至当前激活视图，降低子模块间耦合
    window.addEventListener('resize', () => {
      if (state.activeTab === 'bracket') {
        bracket.fitBracketToViewport();
      } else if (state.activeTab === 'schedule') {
        schedule.syncScheduleScrollbar();
      } else if (state.activeTab === 'stats') {
        stats.syncStatsScrollState();
      }
    });

    // 资源加载完毕后二次校准树状流程图尺寸或赛程表自定义滚动条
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

  /**
   * 执行页面全部模块初始化渲染与事件绑定。
   * 启用时机：app.js 脚本加载完成时立即调用。
   */
  function init() {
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
  }

  window.ScheduleApp.controller = {
    bindDropdown,
    switchTab,
    bindGlobalInteractions,
    init
  };

  init();
})();
