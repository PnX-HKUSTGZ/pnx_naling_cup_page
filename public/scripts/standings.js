/* ============================================================================
 * 文件：scripts/standings.js
 * 用途：负责 Tab 3「队伍积分榜」的数据排序渲染、晋级八强状态标识与表头排序交互。
 *       表格沿用「关键数据榜单」的深蓝数据带与金色榜首行；队伍列只展示队徽与队名，
 *       不再渲染胜率列、胜率条或带边框的队伍卡片。
 * 启用时机：在 schedule.js 之后第 6 个加载，挂载到 window.ScheduleApp.standings；
 *           页面初始化渲染及用户点击可排序表头时启用。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};
  const { data, state, teamCard } = window.ScheduleApp;

  /**
   * 按 state.sortKey 与 state.sortDir 排序并渲染 #standings-body 表格行，
   * 同步更新各表头排序箭头指示符（队伍高亮已移除）。
   * 启用时机：页面初始化与每次点击表头排序时调用。
   */
  function renderStandings() {
    const body = document.getElementById('standings-body');
    if (!body) return;

    const rows = data.TEAMS.map(t => ({ ...t }));

    const dir = state.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (state.sortKey === 'w') return dir * ((a.w - b.w) || (b.l - a.l) || (a.points - b.points));
      if (state.sortKey === 'diff') return dir * ((a.diff - b.diff) || (a.points - b.points));
      return dir * ((a.points - b.points) || (a.diff - b.diff) || (a.totalDamage - b.totalDamage));
    });

    body.innerHTML = rows.map((t, index) => {
      const isTop8 = t.seed <= 8;
      const diffText = t.diff > 0 ? `+${t.diff}` : String(t.diff);
      const diffTone = t.diff > 0 ? 'is-positive' : t.diff < 0 ? 'is-negative' : 'is-zero';
      const leaderCls = index === 0 ? ' is-leader' : '';

      return `
        <!-- 积分榜数据行：排名直接以数字呈现，队伍列为「队徽 + 队名」，榜首行与关键数据榜一致使用整行金色渐变。 -->
        <tr class="standings-row${leaderCls}" data-team-id="${t.id}">
          <td class="standings-td standings-td--rank" aria-label="第 ${t.seed} 名">
            <span class="standings-rank">${t.seed}</span>
          </td>
          <td class="standings-td standings-td--team">
            <!-- 队伍信息只显示队徽与队名，不添加卡片底板或边框。 -->
            <span class="stats-team">
              ${teamCard.renderTeamLogo(t, { className: 'team-card-logo stats-team-logo' })}
              <span class="stats-team-copy">
                <span class="stats-team-name">${t.name || '待定'}</span>
              </span>
            </span>
          </td>
          <td class="standings-td standings-td--record">
            ${t.w} / ${t.l} / ${t.bye}
          </td>
          <td class="standings-td standings-td--diff ${diffTone}">
            ${diffText}
          </td>
          <td class="standings-td standings-td--points">
            ${t.points}
          </td>
          <td class="standings-td standings-td--status">
            <span class="standings-status ${isTop8 ? 'is-advanced' : 'is-out'}">
              ${isTop8 ? '晋级八强' : '未晋级'}
            </span>
          </td>
        </tr>
      `;
    }).join('');

    document.querySelectorAll('#panel-standings .standings-sort-indicator').forEach(el => {
      const key = el.dataset.for;
      const th = el.closest('th');
      if (key === state.sortKey) {
        el.textContent = state.sortDir === 'asc' ? '↑' : '↓';
        th?.classList.add('is-sorted');
        th?.setAttribute('aria-sort', state.sortDir === 'asc' ? 'ascending' : 'descending');
      } else {
        el.textContent = '↕';
        th?.classList.remove('is-sorted');
        th?.setAttribute('aria-sort', 'none');
      }
    });

  }

  /**
   * 为积分榜所有带 data-sort 属性的表头绑定点击升降序切换事件。
   * 启用时机：app.js init() 初始化时调用一次。
   */
  function bindStandingsSort() {
    document.querySelectorAll('#panel-standings th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (!key) return;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
        } else {
          state.sortKey = key;
          state.sortDir = 'desc';
        }
        renderStandings();
      });
    });
  }

  window.ScheduleApp.standings = {
    renderStandings,
    bindStandingsSort
  };
})();
