/* ============================================================================
 * 文件：scripts/stats.js
 * 用途：负责 Tab 4「队伍关键数据榜单」的横向多指标对比表渲染。
 *       版式参考 RoboMaster 直播页「机器人关键数据」：排名 + 战队信息 + 多列指标，
 *       点击任意指标表头即可按该指标降序排名；不设兵种筛选、不设搜索。
 * 启用时机：在 standings.js 之后第 7 个加载，挂载到 window.ScheduleApp.stats；
 *           页面初始化渲染及点击指标表头切换排序列时启用。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};
  const { data, state, teamCard } = window.ScheduleApp;

  const HOST_ID = 'stats-table-host';

  /**
   * 转义静态队伍字段中的 HTML 特殊字符，避免队名/代码破坏表格模板。
   */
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
   * 把所有分组中的指标列扁平化，并附带所属分组 key/label，便于排序与表头联动。
   */
  function getColumns() {
    const groups = Array.isArray(data.STATS_GROUPS) ? data.STATS_GROUPS : [];
    return groups.flatMap((group) => group.columns.map((column) => ({
      ...column,
      groupKey: group.key,
      groupLabel: group.label
    })));
  }

  /**
   * 读取并校验当前排序列；若状态中的 key 失效则回退到第一项指标。
   */
  function normalizeActiveMetric() {
    const columns = getColumns();
    if (!columns.some((column) => column.key === state.activeMetric)) {
      state.activeMetric = columns[0] ? columns[0].key : '';
    }
    return state.activeMetric;
  }

  /**
   * 将某支战队的占位指标取出；缺失时返回空对象，渲染层会显示破折号占位。
   */
  function getMetrics(teamId) {
    return (data.TEAM_STATS && data.TEAM_STATS[teamId]) || {};
  }

  /**
   * 按当前指标降序排序；主指标相同则按局均得分降序，再按队名稳定排序。
   */
  function getSortedTeams() {
    const metric = normalizeActiveMetric();
    return [...data.TEAMS].sort((a, b) => {
      const aMetrics = getMetrics(a.id);
      const bMetrics = getMetrics(b.id);
      const primaryDelta = (Number(bMetrics[metric]) || 0) - (Number(aMetrics[metric]) || 0);
      if (primaryDelta !== 0) return primaryDelta;
      const avgDelta = (Number(bMetrics.avgScore) || 0) - (Number(aMetrics.avgScore) || 0);
      if (avgDelta !== 0) return avgDelta;
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
    });
  }

  /**
   * 按各指标定义的小数位格式化占位数值；整数指标不显示小数位，平均值统一保留 1 位小数。
   */
  function formatValue(column, value) {
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—';
    const decimals = Number.isInteger(column.decimals) ? column.decimals : 0;
    return Number(value).toFixed(decimals);
  }

  /**
   * 生成与表头列宽一一对应的 <colgroup>，供固定列宽与横向滚动使用。
   */
  function buildColgroup(columns) {
    return [
      '<colgroup>',
      '  <col class="stats-col stats-col--rank" />',
      '  <col class="stats-col stats-col--team" />',
      columns.map(() => '  <col class="stats-col stats-col--metric" />').join('\n'),
      '</colgroup>'
    ].join('\n');
  }

  /**
   * 生成两级表头：
   * - 第一行：排名、战队信息（各跨两行）与 6 个指标分组标题；
   * - 第二行：18 个可点击的指标列，按钮供鼠标与键盘切换排序列。
   */
  function buildTableHead(columns) {
    const groups = Array.isArray(data.STATS_GROUPS) ? data.STATS_GROUPS : [];
    const groupCells = groups.map((group) => {
      return `  <th scope="colgroup" colspan="${group.columns.length}" class="stats-group-head" data-group="${escapeHtml(group.key)}">${escapeHtml(group.label)}</th>`;
    }).join('\n');

    const metricCells = columns.map((column) => {
      const fullLabel = escapeHtml(column.fullLabel || column.label);
      return [
        `  <th scope="col" class="stats-th stats-th--metric" data-metric="${escapeHtml(column.key)}" data-group="${escapeHtml(column.groupKey || '')}" aria-sort="none">`,
        `    <button type="button" class="stats-sort-btn" data-sort-metric="${escapeHtml(column.key)}" aria-label="按${fullLabel}降序排名" title="按「${fullLabel}」降序排名">`,
        `      <span class="stats-sort-label">${escapeHtml(column.label)}</span>`,
        '      <svg class="stats-sort-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.25 6 7.75l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>',
        '    </button>',
        '  </th>'
      ].join('\n');
    }).join('\n');

    return [
      '<thead>',
      '  <tr class="stats-head-row stats-head-row--groups">',
      '    <th scope="col" rowspan="2" class="stats-th stats-th--rank">排名</th>',
      '    <th scope="col" rowspan="2" class="stats-th stats-th--team">战队信息</th>',
      groupCells,
      '  </tr>',
      '  <tr class="stats-head-row stats-head-row--metrics">',
      metricCells,
      '  </tr>',
      '</thead>'
    ].join('\n');
  }

  /**
   * 首次渲染时创建滚动容器与表格骨架；后续切换排序列仅更新表头状态和 tbody，
   * 因此横向/纵向滚动位置与已绑定的事件监听不会被重建破坏。
   */
  function ensureTable() {
    const host = document.getElementById(HOST_ID);
    if (!host) return null;

    const existingScroll = host.querySelector('.stats-table-scroll');
    if (existingScroll) return existingScroll;

    const columns = getColumns();
    host.innerHTML = [
      '<div class="stats-scroll-shell">',
      '  <div class="stats-table-scroll" tabindex="0" role="region" aria-label="队伍关键数据表">',
      '    <table class="stats-table" id="stats-table">',
      buildColgroup(columns),
      buildTableHead(columns),
      '      <tbody id="stats-table-body"></tbody>',
      '    </table>',
      '  </div>',
      '</div>'
    ].join('\n');

    const scrollEl = host.querySelector('.stats-table-scroll');
    if (!scrollEl) return null;

    scrollEl.addEventListener('scroll', syncStatsScrollState, { passive: true });
    window.addEventListener('resize', syncStatsScrollState, { passive: true });

    // 面板由 display:none 切换为展示时，尺寸变化会触发同步，及时更新右侧渐隐提示。
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(syncStatsScrollState);
      observer.observe(scrollEl);
    }

    return scrollEl;
  }

  /**
   * 同步右侧渐隐遮罩：滚动到最右端（或无需横向滚动）时淡出，提示用户已看完全部指标。
   */
  function syncStatsScrollState() {
    const host = document.getElementById(HOST_ID);
    if (!host) return;
    const shell = host.querySelector('.stats-scroll-shell');
    const scrollEl = host.querySelector('.stats-table-scroll');
    if (!shell || !scrollEl) return;

    const noOverflow = scrollEl.scrollWidth <= scrollEl.clientWidth + 1;
    const atEnd = noOverflow || scrollEl.scrollLeft + scrollEl.clientWidth >= scrollEl.scrollWidth - 2;
    shell.classList.toggle('is-at-end', atEnd);
  }

  /**
   * 同步表头激活态、分组高亮与无障碍排序状态，使当前排序列在两级表头中同时可见。
   */
  function updateHeaderState(columns) {
    const host = document.getElementById(HOST_ID);
    if (!host) return;

    const activeMetric = normalizeActiveMetric();
    const activeColumn = columns.find((column) => column.key === activeMetric);

    host.querySelectorAll('.stats-th--metric').forEach((th) => {
      const isActive = th.dataset.metric === activeMetric;
      th.classList.toggle('is-sorted', isActive);
      th.setAttribute('aria-sort', isActive ? 'descending' : 'none');

      const button = th.querySelector('.stats-sort-btn');
      const column = columns.find((item) => item.key === th.dataset.metric);
      if (button && column) {
        const fullLabel = column.fullLabel || column.label;
        button.title = isActive ? `当前按「${fullLabel}」降序排名` : `按「${fullLabel}」降序排名`;
        button.setAttribute('aria-label', isActive ? `当前按${fullLabel}降序排名` : `按${fullLabel}降序排名`);
      }
    });

    host.querySelectorAll('.stats-group-head').forEach((groupHead) => {
      groupHead.classList.toggle('is-sorted-group', Boolean(activeColumn) && groupHead.dataset.group === activeColumn.groupKey);
    });
  }

  /**
   * 根据当前指标生成降序排列的队伍行；第一名整行使用金色渐变强调，其余行使用深蓝底。
   */
  function renderRows(columns) {
    const tbody = document.getElementById('stats-table-body');
    if (!tbody) return;

    const sorted = getSortedTeams();
    tbody.innerHTML = sorted.map((team, index) => {
      const metrics = getMetrics(team.id);
      const isLeader = index === 0;
      const logo = teamCard && typeof teamCard.renderTeamLogo === 'function'
        ? teamCard.renderTeamLogo(team, { className: 'team-card-logo stats-team-logo' })
        : `<span class="stats-team-logo-fallback" aria-hidden="true">${escapeHtml(String(team.code || team.name || '').slice(0, 2))}</span>`;

      const metricCells = columns.map((column) => {
        const value = formatValue(column, metrics[column.key]);
        return `        <td class="stats-td stats-td--metric" data-metric="${escapeHtml(column.key)}"><span class="stats-value">${value}</span></td>`;
      }).join('\n');

      return [
        `      <tr class="stats-row${isLeader ? ' stats-row--leader' : ''}" data-team-id="${escapeHtml(team.id)}" data-rank="${index + 1}">`,
        `        <td class="stats-td stats-td--rank" aria-label="第 ${index + 1} 名">${index + 1}</td>`,
        `        <th scope="row" class="stats-td stats-td--team">`,
        '          <span class="stats-team">',
        `            ${logo}`,
        '            <span class="stats-team-copy">',
        `              <span class="stats-team-name">${escapeHtml(team.name || '待定')}</span>`,
        `              <span class="stats-team-code">${escapeHtml(team.code || '')}</span>`,
        '            </span>',
        '          </span>',
        '        </th>',
        metricCells,
        '      </tr>'
      ].join('\n');
    }).join('\n');
  }

  /**
   * 渲染完整关键数据榜单：校验列状态 → 建表骨架 → 更新表头 → 重绘排行行。
   * 启用时机：初始化与点击指标表头切换排序列时调用。
   */
  function renderStats() {
    const host = document.getElementById(HOST_ID);
    if (!host) return;
    const columns = getColumns();
    if (!columns.length) return;

    ensureTable();
    normalizeActiveMetric();
    updateHeaderState(columns);
    renderRows(columns);
    syncStatsScrollState();
  }

  /**
   * 点击指标表头时切换当前排序列：保持横向滚动位置、回到榜单顶部，并更新无障碍播报。
   */
  function handleSortClick(event) {
    const button = event.target.closest('.stats-sort-btn[data-sort-metric]');
    if (!button) return;

    const metric = button.dataset.sortMetric;
    const columns = getColumns();
    const column = columns.find((item) => item.key === metric);
    if (!column) return;

    const status = document.getElementById('stats-sort-status');
    if (state.activeMetric === metric) {
      if (status) status.textContent = `当前已按${column.fullLabel}降序排列。`;
      return;
    }

    state.activeMetric = metric;
    const scrollBefore = document.querySelector(`#${HOST_ID} .stats-table-scroll`);
    const leftBefore = scrollBefore ? scrollBefore.scrollLeft : 0;

    renderStats();

    const scrollAfter = document.querySelector(`#${HOST_ID} .stats-table-scroll`);
    if (scrollAfter) {
      scrollAfter.scrollLeft = leftBefore;
      scrollAfter.scrollTop = 0;
    }
    if (status) status.textContent = `已按${column.fullLabel}降序排列。`;
  }

  /**
   * 绑定指标表头排序事件（事件委托，仅需在 app.js init() 时调用一次）。
   * 启用时机：页面初始化时调用。
   */
  function bindStatsSorting() {
    const host = document.getElementById(HOST_ID);
    if (!host || host.dataset.statsSortingBound === '1') return;
    host.dataset.statsSortingBound = '1';
    host.addEventListener('click', handleSortClick);
  }

  window.ScheduleApp.stats = {
    renderStats,
    bindStatsSorting,
    syncStatsScrollState
  };
})();
