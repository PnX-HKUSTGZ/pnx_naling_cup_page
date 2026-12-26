/* ============================================================================
 * 文件：scripts/admin/dashboard.js
 * 用途：后台「工作台」面板渲染与重算交互。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};
  const { api } = window.AdminApp;

  const STATUS_TEXT = {
    upcoming: '未开始',
    live: '进行中',
    pending_review: '待复核',
    finished: '已结束'
  };

  function esc(v) {
    return window.AdminApp.esc(v);
  }

  function renderLogo(team) {
    const tc = window.ScheduleApp && window.ScheduleApp.teamCard;
    if (tc && tc.renderTeamLogo) {
      return tc.renderTeamLogo({ name: team.name, code: team.code, logo: team.logo || team.logoUrl || '' }, { className: 'team-card-logo stats-team-logo' });
    }
    return '';
  }

  async function render(ctx) {
    const container = document.getElementById('admin-panel-dashboard');
    if (!container || !ctx.eventId) return;

    container.innerHTML = `<div class="admin-card p-8 text-center text-sm text-[#9bb2cd]">正在加载工作台数据...</div>`;
    try {
      const dash = await api.getDashboard(ctx.eventId);
      const s = dash.summary || {};
      const stageProgress = Array.isArray(dash.stageProgress) ? dash.stageProgress : [];
      const liveList = Array.isArray(dash.liveAndReviewMatches) ? dash.liveAndReviewMatches : [];
      const top = Array.isArray(dash.topStandings) ? dash.topStandings : [];
      const audits = Array.isArray(dash.recentAudits) ? dash.recentAudits : [];

      container.innerHTML = `
        <div class="stats-heading">
          <div class="stats-heading-main">
            <div class="stats-heading-line">
              <span class="stats-heading-accent" aria-hidden="true"></span>
              <h2>赛事工作台</h2>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs text-[#9bb2cd] admin-mono">版本：${esc((dash.version || '').slice(0, 10) || '-')}</span>
            <button type="button" id="dash-recompute-btn" class="admin-btn admin-btn--primary admin-btn--sm">立即重算缓存</button>
            <button type="button" id="dash-refresh-btn" class="admin-btn admin-btn--sm">刷新</button>
          </div>
        </div>

        <div class="admin-kpi-grid mb-4">
          <div class="admin-card admin-kpi">
            <div class="admin-kpi-label">总场次 / 已完成</div>
            <div class="admin-kpi-value">${s.finishedMatches ?? 0} <span class="text-base font-semibold text-[#7e98b8]">/ ${s.totalMatches ?? 0}</span></div>
            <div class="admin-kpi-sub">未开始 ${s.upcomingMatches ?? 0} 场</div>
          </div>
          <div class="admin-card admin-kpi is-live">
            <div class="admin-kpi-label">正在进行</div>
            <div class="admin-kpi-value text-[#4ade80]">${s.liveMatches ?? 0}</div>
            <div class="admin-kpi-sub">仅预览比分，不计正式积分</div>
          </div>
          <div class="admin-card admin-kpi is-gold">
            <div class="admin-kpi-label">待复核</div>
            <div class="admin-kpi-value text-[#fbbf24]">${s.pendingReviewMatches ?? 0}</div>
            <div class="admin-kpi-sub">确认后转为 official 计分</div>
          </div>
          <div class="admin-card admin-kpi">
            <div class="admin-kpi-label">参赛队伍</div>
            <div class="admin-kpi-value">${s.totalTeams ?? 0}</div>
            <div class="admin-kpi-sub">规则版本 ${esc(dash.event?.ruleVersion || 'swiss-v1')}</div>
          </div>
          <div class="admin-card admin-kpi is-red">
            <div class="admin-kpi-label">生效覆盖</div>
            <div class="admin-kpi-value text-[#fca5a5]">${s.activeOverrides ?? 0}</div>
            <div class="admin-kpi-sub">撤销后自动恢复原始计算</div>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
          <!-- 各赛段进度 -->
          <div class="admin-card p-4 space-y-3.5">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-bold text-white">赛段进度</h3>
              <button type="button" class="admin-btn admin-btn--sm" data-goto-tab="scoring">进入录分</button>
            </div>
            ${stageProgress.length ? stageProgress.map(st => {
              const pct = st.total ? Math.round((st.finished / st.total) * 100) : 0;
              return `
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-semibold text-[#e2e8f0]">${esc(st.name || st.stageCode)}</span>
                    <span class="text-[#9bb2cd] admin-mono">${st.finished}/${st.total} (${pct}%)</span>
                  </div>
                  <div class="admin-progress-track">
                    <div class="admin-progress-fill" style="width:${pct}%"></div>
                  </div>
                  <div class="text-[11px] text-[#7e98b8]">进行中 ${st.live ?? 0} · 待复核 ${st.pendingReview ?? 0}</div>
                </div>
              `;
            }).join('') : `<div class="text-xs text-[#7e98b8]">暂无赛段数据</div>`}
          </div>

          <!-- 进行中与待复核 -->
          <div class="admin-card p-4 space-y-3 lg:col-span-2">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-bold text-white">进行中 / 待复核场次</h3>
              <button type="button" class="admin-btn admin-btn--sm" data-goto-tab="scoring">查看全部场次</button>
            </div>
            ${liveList.length ? `
              <div class="space-y-2">
                ${liveList.map(m => `
                  <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-white/[0.04] border border-white/10">
                    <div class="flex items-center gap-2.5 min-w-0">
                      <span class="admin-badge is-${esc(m.status)}">${esc(STATUS_TEXT[m.status] || m.status)}</span>
                      <span class="text-xs font-mono text-[#fbbf24]">${esc(m.matchCode || m.id)}</span>
                      <span class="text-sm font-semibold text-white truncate">
                        <span class="text-[#fca5a5]">${esc(m.redName || '待定')}</span>
                        <span class="mx-1.5 text-[#9bb2cd] font-mono">${(m.result && m.result.redScore !== null && m.result.redScore !== undefined) ? m.result.redScore : (m.redScore ?? '-')} : ${(m.result && m.result.blueScore !== null && m.result.blueScore !== undefined) ? m.result.blueScore : (m.blueScore ?? '-')}</span>
                        <span class="text-[#93c5fd]">${esc(m.blueName || '待定')}</span>
                      </span>
                    </div>
                    <button type="button" class="admin-btn admin-btn--primary admin-btn--sm" data-quick-score="${esc(m.dbId || m.id)}">立即录分</button>
                  </div>
                `).join('')}
              </div>
            ` : `<div class="py-6 text-center text-xs text-[#7e98b8]">当前没有进行中或待复核的比赛</div>`}
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <!-- 当前积分榜前 5 -->
          <div class="admin-card p-4">
            <div class="flex items-center justify-between mb-3">
              <h3 class="text-sm font-bold text-white">瑞士轮积分榜前 5</h3>
              <a href="/" class="text-xs text-[#60a5fa] hover:underline">查看完整榜单 ↗</a>
            </div>
            <div class="admin-table-wrap">
              <table class="admin-table">
                <thead>
                  <tr>
                    <th style="width:52px">排名</th>
                    <th>队伍</th>
                    <th class="text-center">胜/负/空</th>
                    <th class="text-center">对手分</th>
                    <th class="text-center">净胜</th>
                    <th class="text-center">积分</th>
                  </tr>
                </thead>
                <tbody>
                  ${top.map(t => `
                    <tr>
                      <td class="admin-mono font-bold text-[#fef08a]">#${esc(t.seed)}</td>
                      <td>
                        <span class="stats-team">
                          ${renderLogo(t)}
                          <span class="stats-team-name text-sm">${esc(t.name)}</span>
                        </span>
                      </td>
                      <td class="text-center admin-mono">${t.w ?? 0}/${t.l ?? 0}/${t.bye ?? 0}</td>
                      <td class="text-center admin-mono text-[#60a5fa]">${t.opponentScore ?? 0}</td>
                      <td class="text-center admin-mono">${(t.diff ?? 0) > 0 ? '+' + t.diff : (t.diff ?? 0)}</td>
                      <td class="text-center admin-mono font-bold text-white">${t.points ?? 0}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <!-- 最近审计动态 -->
          <div class="admin-card p-4">
            <div class="flex items-center justify-between mb-3">
              <h3 class="text-sm font-bold text-white">最近审计动态</h3>
              <button type="button" class="admin-btn admin-btn--sm" data-goto-tab="audit">全部日志</button>
            </div>
            <div class="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              ${audits.length ? audits.map(a => `
                <div class="px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.07] flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <div class="text-xs font-semibold text-[#e2e8f0]">
                      <span class="text-[#60a5fa]">${esc(a.action)}</span>
                      <span class="mx-1 text-[#64748b]">·</span>
                      <span>${esc(a.entity_type)}${a.entity_id ? ` #${esc(a.entity_id)}` : ''}</span>
                    </div>
                    <div class="text-[11px] text-[#9bb2cd] mt-0.5 truncate">操作人：${esc(a.operator || 'admin')}${a.reason ? ` · ${esc(a.reason)}` : ''}</div>
                  </div>
                  <span class="text-[10.5px] text-[#7e98b8] admin-mono shrink-0">${esc(window.AdminApp.fmtTime(a.created_at))}</span>
                </div>
              `).join('') : `<div class="py-6 text-center text-xs text-[#7e98b8]">暂无审计记录</div>`}
            </div>
          </div>
        </div>
      `;

      container.querySelector('#dash-refresh-btn')?.addEventListener('click', () => render(ctx));
      container.querySelector('#dash-recompute-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const res = await api.recompute(ctx.eventId);
          window.AdminApp.toast(`重算完成 · 哈希 ${(res.inputHash || res.version || '').slice(0, 8)}`, 'success');
          await render(ctx);
        } catch (err) {
          window.AdminApp.toast(`重算失败：${err.message}`, 'error');
        } finally {
          btn.disabled = false;
        }
      });

      container.querySelectorAll('[data-goto-tab]').forEach(btn => {
        btn.addEventListener('click', () => window.AdminApp.switchTab(btn.dataset.gotoTab));
      });
      container.querySelectorAll('[data-quick-score]').forEach(btn => {
        btn.addEventListener('click', () => {
          const matchDbId = Number(btn.dataset.quickScore);
          window.AdminApp.switchTab('scoring', { openMatchId: matchDbId });
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="admin-card p-6 admin-form-error">加载工作台失败：${esc(err.message)}</div>`;
    }
  }

  window.AdminApp.dashboard = { render };
})();
