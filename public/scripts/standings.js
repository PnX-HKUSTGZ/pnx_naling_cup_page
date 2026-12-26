/* ============================================================================
 * 文件：scripts/standings.js
 * 用途：负责 Tab 3「队伍积分榜」的数据排序渲染、晋级八强状态标识与表头排序交互。
 *       「对手分」列展示后端计算的真实 Buchholz 对手分（交手对手瑞士轮总积分之和）；
 *       默认排序：积分 → 对手分 → 净胜分 → 累计得分 → 视觉最高等级 → 队名。
 * 启用时机：在 schedule.js 之后第 6 个加载，挂载到 window.ScheduleApp.standings；
 *           页面初始化渲染及用户点击可排序表头时启用。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};
  const { data, state, teamCard } = window.ScheduleApp;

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
   * 按 state.sortKey 与 state.sortDir 排序并渲染 #standings-body 表格行，
   * 同步更新各表头排序箭头指示符。
   */
  function renderStandings() {
    const body = document.getElementById('standings-body');
    if (!body) return;

    const rows = data.TEAMS.map(t => ({
      ...t,
      opponentScore: Number(t.opponentScore ?? 0),
      diff: Number(t.diff ?? 0),
      scoreFor: Number(t.scoreFor ?? 0),
      visionMaxLevel: Number(t.visionMaxLevel ?? 0)
    }));

    const dir = state.sortDir === 'asc' ? 1 : -1;
    const compareTieBreak = (a, b) => (
      (a.points - b.points)
      || (a.opponentScore - b.opponentScore)
      || (a.diff - b.diff)
      || (a.scoreFor - b.scoreFor)
      || (a.visionMaxLevel - b.visionMaxLevel)
      || String(b.name || '').localeCompare(String(a.name || ''), 'zh-Hans-CN')
    );

    rows.sort((a, b) => {
      if (state.sortKey === 'w') {
        return dir * ((a.w - b.w) || (b.l - a.l) || compareTieBreak(a, b));
      }
      if (state.sortKey === 'opponentScore' || state.sortKey === 'diff') {
        return dir * ((a.opponentScore - b.opponentScore) || compareTieBreak(a, b));
      }
      return dir * compareTieBreak(a, b);
    });

    const hasAnySwissProgress = rows.some(t => (t.w > 0 || t.l > 0 || t.bye > 0 || t.points > 0));

    body.innerHTML = rows.map((t, index) => {
      const rank = Number.isFinite(Number(t.seed)) && Number(t.seed) > 0 ? Number(t.seed) : (index + 1);
      const isTop8 = rank <= 8;
      const statusHtml = hasAnySwissProgress
        ? `<span class="standings-status ${isTop8 ? 'is-advanced' : 'is-out'}">${isTop8 ? '晋级八强' : '未晋级'}</span>`
        : `<span class="standings-status is-out">待开赛</span>`;
      const oppText = String(t.opponentScore);
      const diffText = t.diff > 0 ? `+${t.diff}` : String(t.diff);
      const overrideMark = t.isOverridden ? '<span title="包含手动覆盖修正" style="margin-left:6px;font-size:10px;padding:1px 5px;border-radius:9999px;border:1px solid rgba(245,158,11,0.55);color:#fbbf24;background:rgba(245,158,11,0.12);vertical-align:middle;">覆盖</span>' : '';
      const leaderCls = hasAnySwissProgress && index === 0 ? ' is-leader' : '';
      const oppTitle = `对手分(Buchholz)：${oppText} · 净胜分：${diffText} · 总得分：${t.scoreFor}`;

      return `
        <tr class="standings-row${leaderCls}" data-team-id="${escapeHtml(t.id)}">
          <td class="standings-td standings-td--rank" aria-label="第 ${rank} 名">
            <span class="standings-rank">${rank}</span>
          </td>
          <td class="standings-td standings-td--team">
            <span class="stats-team">
              ${teamCard.renderTeamLogo(t, { className: 'team-card-logo stats-team-logo' })}
              <span class="stats-team-copy">
                <span class="stats-team-name">${escapeHtml(t.name || '待定')}${overrideMark}</span>
              </span>
            </span>
          </td>
          <td class="standings-td standings-td--record">
            ${t.w} / ${t.l} / ${t.bye}
          </td>
          <td class="standings-td standings-td--diff is-zero" title="${escapeHtml(oppTitle)}">
            ${oppText}
          </td>
          <td class="standings-td standings-td--points">
            ${t.points}
          </td>
          <td class="standings-td standings-td--status">
            ${statusHtml}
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
