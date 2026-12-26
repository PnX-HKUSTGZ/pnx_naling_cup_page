/* ============================================================================
 * 文件：scripts/schedule.js
 * 用途：负责 Tab 2「赛程表」视图的日期切换栏渲染、按选中日期筛选/排序图四风格赛程条
 *       （进行中 → 未开始 → 已结束），以及右侧自定义垂直滚动条同步与拖拽控制。
 *       赛程条只展示队徽、队名、比分、场次与状态，不展示胜率；比赛分析二级弹窗已移除，
 *       赛程行只做静态展示，不再可点击打开详情。
 * 启用时机：在 bracket.js 之后第 5 个加载，挂载到 window.ScheduleApp.schedule；
 *           页面初始化渲染及用户切换到「赛程表」Tab、点击日期标签或滚动列表时启用。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};
  const { data, state, teamCard } = window.ScheduleApp;

  /**
   * 渲染顶部水平日期切换栏（#date-switcher，三个比赛日等分）并绑定日期点击切换事件。
   * - 标签来自 data.SCHEDULE_DATES（12-27 适应性训练 13 场 BO1 / 12-28 瑞士轮积分赛 / 12-29 八强淘汰赛）。
   * - 列数按 SCHEDULE_DATES.length 动态写入 gridTemplateColumns，保证三天等宽。
   * 启用时机：app.js init() 初始化时调用；点击日期标签时先更新 state.activeDateKey 再重绘本栏以更新激活态。
   */
  function renderDateSwitcher() {
    const wrap = document.getElementById('date-switcher');
    if (!wrap) return;
    // 日期栏等分列：按配置中的比赛日数量生成 repeat(N, minmax(0,1fr))；启用时机：每次 renderDateSwitcher() 执行时。
    wrap.style.gridTemplateColumns = `repeat(${data.SCHEDULE_DATES.length}, minmax(0, 1fr))`;

    wrap.innerHTML = data.SCHEDULE_DATES.map(d => `
      <button type="button"
              role="tab"
              aria-selected="${d.key === state.activeDateKey}"
              data-date="${d.key}"
              class="date-tab py-2.5 sm:py-3 px-3 text-center cursor-pointer ${d.key === state.activeDateKey ? 'is-active' : ''}">
        <div class="text-sm sm:text-base font-mono tabular-nums tracking-wide leading-tight">${d.short}</div>
        <div class="text-[11px] opacity-80 mt-0.5">${d.sub} · ${d.week}</div>
      </button>
    `).join('');

    wrap.querySelectorAll('.date-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeDateKey = btn.dataset.date;
        renderDateSwitcher();
        renderSchedule();
        const scroller = document.getElementById('schedule-scroll-area');
        if (scroller) scroller.scrollTop = 0;
        syncScheduleScrollbar();
      });
    });
  }

  /**
   * 渲染当前选中日期（state.activeDateKey）下的赛程列表：
   * 按进行中 → 未开始 → 已结束及当日内原始序号排序，并刷新右上角统计计数（队伍高亮已移除）。
   * 12-27 适应性训练日为 13 场 BO1，数据来自 data.TRAINING_MATCHES（经 MATCHES 合并）；
   * 当日无任何场次时（例如未来新增的待排期日期）仍显示空态占位。
   * 启用时机：页面初始化及点击日期切换标签时调用。
   */
  function renderSchedule() {
    const container = document.getElementById('schedule-container');
    const countEl = document.getElementById('schedule-meta-count');
    if (!container) return;

    // 日期筛选：仅取 date === state.activeDateKey 的当日场次（12-27 为 13 场适应性训练）；
    // seq 按当日内顺序从 1 编号；启用时机：初始化及每次点击日期标签调用 renderSchedule() 时重建。
    const dayMatches = data.MATCHES
      .filter(m => m.date === state.activeDateKey)
      .map((m, idx) => ({ ...m, seq: idx + 1 }));

    const priorityMap = { live: 0, upcoming: 1, finished: 2 };
    const sorted = [...dayMatches].sort((a, b) => {
      const pa = priorityMap[a.status] ?? 9;
      const pb = priorityMap[b.status] ?? 9;
      return pa !== pb ? pa - pb : a.seq - b.seq;
    });

    const liveCount = dayMatches.filter(m => m.status === 'live').length;
    const upcomingCount = dayMatches.filter(m => m.status === 'upcoming').length;
    const finishedCount = dayMatches.filter(m => m.status === 'finished').length;
    if (countEl) {
      countEl.textContent = `共 ${dayMatches.length} 场 · 进行中 ${liveCount} · 未开始 ${upcomingCount} · 已结束 ${finishedCount}`;
    }

    if (!sorted.length) {
      // 空态占位：用于当前暂无对阵的日期（如后续新增的待排期日期）；启用时机：当日 dayMatches 为空时替换赛程列表。
      const dayMeta = data.SCHEDULE_DATES.find(d => d.key === state.activeDateKey);
      container.innerHTML = `
        <div class="rm-empty-state">
          <div class="rm-empty-title">${dayMeta ? `${dayMeta.label} · ${dayMeta.sub}` : '该日期'}</div>
          <div class="rm-empty-desc">当天暂无对阵赛程，场次待补充</div>
        </div>`;
      requestAnimationFrame(() => syncScheduleScrollbar());
      return;
    }

    container.innerHTML = sorted.map(m => {
      const red = data.teamMap[m.red] || { id: m.red, name: '待定', code: 'TBD', color: '#ef4444' };
      const blue = data.teamMap[m.blue] || { id: m.blue, name: '待定', code: 'TBD', color: '#3b82f6' };
      const isLive = m.status === 'live';
      const isFinished = m.status === 'finished';
      const hasRedScore = m.redScore !== null && m.redScore !== undefined;
      const hasBlueScore = m.blueScore !== null && m.blueScore !== undefined;
      const redScoreText = hasRedScore ? m.redScore : '–';
      const blueScoreText = hasBlueScore ? m.blueScore : '–';

      const rowClass = isLive
        ? 'is-live-row'
        : isFinished
          ? 'is-finished-row'
          : '';

      const statusBadge = isLive
        ? `<span class="match-status is-live"><span class="match-status-dot" aria-hidden="true"></span>进行中</span>`
        : isFinished
          ? `<span class="match-status is-finished">已结束</span>`
          : `<span class="match-status is-upcoming">未开始</span>`;

      // 队伍标识统一走 renderTeamLogo()：左右两侧仅保留队徽与队名，不再渲染胜率、积分块或队伍卡片边框。
      const redLogo = teamCard.renderTeamLogo(red, { className: 'team-card-logo match-team-logo' });
      const blueLogo = teamCard.renderTeamLogo(blue, { className: 'team-card-logo match-team-logo' });

      return `
        <!-- 图四风格赛程条：整幅渐变、无外边框；左右为队徽+队名，中部为比分/场次/时间/状态。data-match-id 仅保留作行标识，不绑定点击事件。 -->
        <div class="match-row-card ${rowClass}" data-match-id="${m.id}" data-status="${m.status}">
          <!-- 红方：队徽在左，队名紧随其后。 -->
          <div class="match-team match-team--red">
            ${redLogo}
            <span class="match-team-name">${red.name || '待定'}</span>
          </div>

          <!-- 中央记分区：红方比分 — 场次 / 时间 / 状态 — 蓝方比分。 -->
          <div class="match-center">
            <span class="match-score match-score--red${hasRedScore ? '' : ' is-placeholder'}" aria-label="红方比分">${redScoreText}</span>
            <div class="match-meta">
              <div class="match-round">第${m.seq}场 · ${m.bo}</div>
              <div class="match-time">${m.time}</div>
              <div class="match-status-row">
                ${statusBadge}
              </div>
            </div>
            <span class="match-score match-score--blue${hasBlueScore ? '' : ' is-placeholder'}" aria-label="蓝方比分">${blueScoreText}</span>
          </div>

          <!-- 蓝方：队名在左，队徽靠右。 -->
          <div class="match-team match-team--blue">
            <span class="match-team-name">${blue.name || '待定'}</span>
            ${blueLogo}
          </div>
        </div>
      `;
    }).join('');

    requestAnimationFrame(() => syncScheduleScrollbar());
  }

  /**
   * 根据列表容器滚动高度与偏移量，同步右侧自定义滑块的高度、位置与透明度。
   * 启用时机：列表滚动、赛程重绘、切入赛程表 Tab 或窗口 resize 时调用。
   */
  function syncScheduleScrollbar() {
    const scroller = document.getElementById('schedule-scroll-area');
    const track = document.getElementById('rm-scrollbar-track');
    const thumb = document.getElementById('rm-scrollbar-thumb');
    if (!scroller || !track || !thumb) return;

    const trackH = track.clientHeight;
    if (!trackH) return;

    const scrollH = scroller.scrollHeight;
    const clientH = scroller.clientHeight;
    const maxScroll = Math.max(0, scrollH - clientH);

    if (maxScroll <= 1) {
      thumb.style.height = `${trackH}px`;
      thumb.style.top = '0px';
      thumb.style.opacity = '0.45';
      return;
    }

    thumb.style.opacity = '1';
    const thumbH = Math.max(36, Math.round((clientH / scrollH) * trackH));
    const maxThumbTop = Math.max(0, trackH - thumbH);
    const ratio = scroller.scrollTop / maxScroll;
    thumb.style.height = `${thumbH}px`;
    thumb.style.top = `${Math.round(ratio * maxThumbTop)}px`;
  }

  /**
   * 绑定自定义右侧滚动条的滚动同步、上下箭头点击、轨道跳转及鼠标/触控拖拽滑块逻辑。
   * 启用时机：app.js init() 初始化时调用一次。
   */
  function bindScheduleScrollbar() {
    const scroller = document.getElementById('schedule-scroll-area');
    const track = document.getElementById('rm-scrollbar-track');
    const thumb = document.getElementById('rm-scrollbar-thumb');
    const upBtn = document.getElementById('rm-scroll-up');
    const downBtn = document.getElementById('rm-scroll-down');
    if (!scroller || !track || !thumb) return;

    scroller.addEventListener('scroll', syncScheduleScrollbar, { passive: true });
    upBtn?.addEventListener('click', () => scroller.scrollBy({ top: -160, behavior: 'smooth' }));
    downBtn?.addEventListener('click', () => scroller.scrollBy({ top: 160, behavior: 'smooth' }));

    // 点击轨道直接跳转到对应比例位置
    track.addEventListener('click', (e) => {
      if (e.target === thumb) return;
      const rect = track.getBoundingClientRect();
      const clickY = e.clientY - rect.top;
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      if (!maxScroll) return;
      const thumbH = thumb.offsetHeight || 48;
      const usable = Math.max(1, rect.height - thumbH);
      const ratio = Math.max(0, Math.min(1, (clickY - thumbH / 2) / usable));
      scroller.scrollTop = ratio * maxScroll;
    });

    // 支持鼠标和触控拖拽滑块
    let dragging = false;
    let startY = 0;
    let startScrollTop = 0;

    const onMove = (clientY) => {
      if (!dragging) return;
      const rect = track.getBoundingClientRect();
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const usable = Math.max(1, rect.height - (thumb.offsetHeight || 48));
      const deltaRatio = (clientY - startY) / usable;
      scroller.scrollTop = Math.max(0, Math.min(maxScroll, startScrollTop + deltaRatio * maxScroll));
    };

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      thumb.classList.remove('is-dragging');
    };

    thumb.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      startY = e.clientY;
      startScrollTop = scroller.scrollTop;
      thumb.classList.add('is-dragging');
    });
    window.addEventListener('mousemove', (e) => onMove(e.clientY));
    window.addEventListener('mouseup', endDrag);

    thumb.addEventListener('touchstart', (e) => {
      if (!e.touches.length) return;
      dragging = true;
      startY = e.touches[0].clientY;
      startScrollTop = scroller.scrollTop;
      thumb.classList.add('is-dragging');
    }, { passive: true });
    window.addEventListener('touchmove', (e) => {
      if (!dragging || !e.touches.length) return;
      e.preventDefault();
      onMove(e.touches[0].clientY);
    }, { passive: false });
    window.addEventListener('touchend', endDrag, { passive: true });
  }

  window.ScheduleApp.schedule = {
    renderDateSwitcher,
    renderSchedule,
    syncScheduleScrollbar,
    bindScheduleScrollbar
  };
})();
