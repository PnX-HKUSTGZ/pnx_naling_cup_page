/* ============================================================================
 * 文件：scripts/modals.js
 * 用途：仅负责保留的「战队分析弹窗（#team-modal）」数据渲染与打开/关闭绑定。
 *       原「比赛分析二级弹窗（#match-modal）」已整体移除：红蓝比分、小局记录、
 *       关键数据对比条及赛程行点击打开逻辑均不再存在。
 * 启用时机：在 stats.js 之后第 8 个加载，挂载到 window.ScheduleApp.modals；
 *           当前页面无自动入口（原底部浮窗「分析队伍」入口已移除），
 *           仅在外部显式调用 openTeamModal(teamId) 时显示，并在 init() 中绑定关闭事件。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};
  const { data, teamCard } = window.ScheduleApp;

  /**
   * 打开并填充指定队伍的战队分析弹窗（仅含统计卡片；原相关赛程跳转列表依赖已移除的比赛弹窗，故一并删除）。
   * 启用时机：保留的显式入口；底部队伍浮窗已移除后页面当前没有自动调用入口，
   *           仅在外部显式调用 openTeamModal(teamId) 时显示。
   */
  function openTeamModal(teamId) {
    const t = data.teamMap[teamId];
    const modal = document.getElementById('team-modal');
    const title = document.getElementById('team-modal-title');
    const rankEl = document.getElementById('team-modal-rank');
    const body = document.getElementById('team-modal-body');
    if (!t || !modal || !body) return;

    if (title) title.textContent = `${t.name} (${t.code})`;
    if (rankEl) rankEl.textContent = `当前排名 #${t.seed}`;

    body.innerHTML = `
      <!-- 战队弹窗队伍标识：只展示队徽与队名，积分、战绩等数据在下方统计区呈现。 -->
      <div class="p-3.5 rounded-xl bg-white/[0.04]">
        ${teamCard.renderTeamCard(t)}
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-center">
        <div class="p-2.5 rounded-lg bg-white/[0.04] border border-white/10">
          <div class="text-[11px] text-[#94a3b8]">总积分</div>
          <div class="text-lg font-extrabold font-mono text-[#fef08a] mt-0.5">${t.points}</div>
        </div>
        <div class="p-2.5 rounded-lg bg-white/[0.04] border border-white/10">
          <div class="text-[11px] text-[#94a3b8]">胜 / 负 / 空</div>
          <div class="text-lg font-extrabold font-mono text-white mt-0.5">${t.w}/${t.l}/${t.bye}</div>
        </div>
        <div class="p-2.5 rounded-lg bg-white/[0.04] border border-white/10">
          <div class="text-[11px] text-[#94a3b8]">对手分</div>
          <div class="text-lg font-extrabold font-mono text-[#60a5fa] mt-0.5">${t.opponentScore ?? 0}</div>
        </div>
        <div class="p-2.5 rounded-lg bg-white/[0.04] border border-white/10">
          <div class="text-[11px] text-[#94a3b8]">净胜分</div>
          <div class="text-base font-bold font-mono mt-0.5 ${(t.diff ?? 0) >= 0 ? 'text-[#4ade80]' : 'text-[#f87171]'}">${(t.diff ?? 0) > 0 ? '+' + t.diff : (t.diff ?? 0)}</div>
        </div>
        <div class="p-2.5 rounded-lg bg-white/[0.04] border border-white/10">
          <div class="text-[11px] text-[#94a3b8]">得 / 失分</div>
          <div class="text-base font-bold font-mono text-white mt-0.5">${t.scoreFor ?? 0} / ${t.scoreAgainst ?? 0}</div>
        </div>
        <div class="p-2.5 rounded-lg bg-white/[0.04] border border-white/10">
          <div class="text-[11px] text-[#94a3b8]">视觉最高等级</div>
          <div class="text-base font-bold font-mono text-white mt-0.5">${t.visionMaxLevel ?? 0}</div>
        </div>
      </div>

    `;

    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  /**
   * 关闭战队分析弹窗。
   * 启用时机：点击关闭按钮、点击遮罩背景或按下 Escape 键时调用。
   */
  function closeTeamModal() {
    const modal = document.getElementById('team-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  /**
   * 绑定保留的战队分析弹窗关闭按钮、遮罩层点击及全局 Escape 键监听（原比赛分析弹窗绑定已移除）。
   * 启用时机：app.js init() 初始化时调用一次。
   */
  function bindModals() {
    document.getElementById('team-modal-close')?.addEventListener('click', closeTeamModal);
    document.getElementById('team-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'team-modal') closeTeamModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeTeamModal();
      }
    });
  }

  window.ScheduleApp.modals = {
    openTeamModal,
    closeTeamModal,
    bindModals
  };
})();
