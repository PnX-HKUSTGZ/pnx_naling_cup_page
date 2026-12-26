/* ============================================================================
 * 文件：scripts/admin/scoring.js
 * 用途：后台「比赛录分」面板，支持按赛段/日期/状态筛选，并在双栏弹窗中原子保存：
 *       状态流转、红蓝比分、小局记录及双方 18 项关键指标源数据（四区得分/视觉等级/三类道具）。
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

  const RESULT_STATUS_TEXT = {
    draft: '草稿 (draft)',
    live_preview: '实时预览 (live_preview)',
    pending_review: '待复核 (pending_review)',
    official: '正式计分 (official)'
  };

  let filters = { stage: '', date: '', status: '' };
  let lastMatches = [];

  function esc(v) {
    return window.AdminApp.esc(v);
  }

  function renderLogo(name, code, logo) {
    const tc = window.ScheduleApp && window.ScheduleApp.teamCard;
    if (tc && tc.renderTeamLogo) {
      return tc.renderTeamLogo({ name, code, logo: logo || '' }, { className: 'team-card-logo stats-team-logo' });
    }
    return '';
  }

  function sideStatsFields(prefix, stats) {
    const s = stats || {};
    const num = (key) => (s[key] === null || s[key] === undefined ? 0 : s[key]);
    return `
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mt-3">
        <div>
          <label class="admin-label">简单区得分</label>
          <input type="number" step="1" min="0" class="admin-input admin-mono" data-stat="${prefix}.simple_score" value="${num('simple_score')}" />
        </div>
        <div>
          <label class="admin-label">插杆区得分</label>
          <input type="number" step="1" min="0" class="admin-input admin-mono" data-stat="${prefix}.peg_score" value="${num('peg_score')}" />
        </div>
        <div>
          <label class="admin-label">台阶区得分</label>
          <input type="number" step="1" min="0" class="admin-input admin-mono" data-stat="${prefix}.step_score" value="${num('step_score')}" />
        </div>
        <div>
          <label class="admin-label">视觉兑换区得分</label>
          <input type="number" step="1" min="0" class="admin-input admin-mono" data-stat="${prefix}.vision_score" value="${num('vision_score')}" />
        </div>
        <div>
          <label class="admin-label">视觉最高等级 (0-5)</label>
          <input type="number" step="1" min="0" max="5" class="admin-input admin-mono" data-stat="${prefix}.vision_level" value="${num('vision_level')}" />
        </div>
        <div>
          <label class="admin-label">奖励 / 扣分</label>
          <div class="flex gap-1">
            <input type="number" step="1" min="0" class="admin-input admin-mono" title="奖励分" placeholder="奖" data-stat="${prefix}.bonus_score" value="${num('bonus_score')}" />
            <input type="number" step="1" min="0" class="admin-input admin-mono" title="扣分" placeholder="扣" data-stat="${prefix}.penalty_score" value="${num('penalty_score')}" />
          </div>
        </div>
        <div>
          <label class="admin-label">高尔夫球次数</label>
          <input type="number" step="1" min="0" class="admin-input admin-mono" data-stat="${prefix}.golf_count" value="${num('golf_count')}" />
        </div>
        <div>
          <label class="admin-label">沙包次数</label>
          <input type="number" step="1" min="0" class="admin-input admin-mono" data-stat="${prefix}.sandbag_count" value="${num('sandbag_count')}" />
        </div>
        <div>
          <label class="admin-label">能量单元次数</label>
          <input type="number" step="1" min="0" class="admin-input admin-mono" data-stat="${prefix}.energy_count" value="${num('energy_count')}" />
        </div>
      </div>
      <div class="mt-2.5 flex items-center justify-between px-3 py-2 rounded-lg bg-black/25 border border-white/10 text-xs">
        <span class="text-[#9bb2cd]">明细自动合计</span>
        <span class="font-bold text-sm admin-mono text-white" data-stat-sum="${prefix}">0</span>
      </div>
    `;
  }

  function readSideStats(modalBody, prefix) {
    const val = (key) => {
      const el = modalBody.querySelector(`[data-stat="${prefix}.${key}"]`);
      const n = Number(el ? el.value : 0);
      return Number.isFinite(n) ? n : 0;
    };
    const simple_score = val('simple_score');
    const peg_score = val('peg_score');
    const step_score = val('step_score');
    const vision_score = val('vision_score');
    const bonus_score = val('bonus_score');
    const penalty_score = val('penalty_score');
    const total_score = simple_score + peg_score + step_score + vision_score + bonus_score - penalty_score;
    return {
      simple_score,
      peg_score,
      step_score,
      vision_score,
      vision_level: Math.max(0, Math.min(5, Math.round(val('vision_level')))),
      golf_count: val('golf_count'),
      sandbag_count: val('sandbag_count'),
      energy_count: val('energy_count'),
      bonus_score,
      penalty_score,
      total_score
    };
  }

  function openScoreModal(match, ctx, onSaved) {
    const res = match.result || {};
    const redScoreVal = res.redScore !== undefined && res.redScore !== null ? res.redScore : 0;
    const blueScoreVal = res.blueScore !== undefined && res.blueScore !== null ? res.blueScore : 0;
    const gamesText = Array.isArray(res.games) ? res.games.join(', ') : '';
    const defaultResultStatus = res.resultStatus || (match.status === 'live' ? 'live_preview' : match.status === 'pending_review' ? 'pending_review' : 'official');

    const bodyHtml = `
      <form id="score-form" class="space-y-4">
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-white/[0.04] border border-white/10">
          <div>
            <label class="admin-label">比赛状态</label>
            <select id="sf-status" class="admin-select">
              ${Object.entries(STATUS_TEXT).map(([k, label]) => `<option value="${k}" ${match.status === k ? 'selected' : ''}>${label}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="admin-label">结果正式性</label>
            <select id="sf-result-status" class="admin-select">
              ${Object.entries(RESULT_STATUS_TEXT).map(([k, label]) => `<option value="${k}" ${defaultResultStatus === k ? 'selected' : ''}>${label}</option>`).join('')}
            </select>
          </div>
          <div class="sm:col-span-2">
            <label class="admin-label">小局记录（逗号分隔，如 98:62 或 2:1）</label>
            <input id="sf-games" type="text" class="admin-input admin-mono" value="${esc(gamesText)}" placeholder="留空自动生成 红方比分:蓝方比分" />
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          <!-- 红方 -->
          <div class="score-side-card is-red">
            <div class="flex items-center justify-between gap-3 pb-2.5 border-b border-red-400/20">
              <div class="flex items-center gap-2 min-w-0">
                <span class="px-2 py-0.5 rounded text-[11px] font-bold bg-red-500/25 text-red-300 border border-red-400/40">红方</span>
                ${renderLogo(match.redName || '待定', match.redTeamKey || 'R', match.redLogo)}
                <span class="font-bold text-white truncate">${esc(match.redName || match.redPlaceholder || '待定')}</span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <label class="text-xs text-[#fca5a5]">总分</label>
                <input id="sf-red-score" type="number" step="1" class="admin-input admin-mono text-center font-extrabold text-lg" style="width:92px" value="${esc(redScoreVal)}" />
              </div>
            </div>
            ${sideStatsFields('red', match.redStats)}
          </div>

          <!-- 蓝方 -->
          <div class="score-side-card is-blue">
            <div class="flex items-center justify-between gap-3 pb-2.5 border-b border-blue-400/20">
              <div class="flex items-center gap-2 min-w-0">
                <span class="px-2 py-0.5 rounded text-[11px] font-bold bg-blue-500/25 text-blue-300 border border-blue-400/40">蓝方</span>
                ${renderLogo(match.blueName || '待定', match.blueTeamKey || 'B', match.blueLogo)}
                <span class="font-bold text-white truncate">${esc(match.blueName || match.bluePlaceholder || '待定')}</span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <label class="text-xs text-[#93c5fd]">总分</label>
                <input id="sf-blue-score" type="number" step="1" class="admin-input admin-mono text-center font-extrabold text-lg" style="width:92px" value="${esc(blueScoreVal)}" />
              </div>
            </div>
            ${sideStatsFields('blue', match.blueStats)}
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div class="sm:col-span-2">
            <label class="admin-label">修订说明 / 原因（可选，写入审计日志）</label>
            <input id="sf-reason" type="text" class="admin-input" placeholder="例如：裁判现场确认结算单" />
          </div>
          <label class="flex items-center gap-2 text-xs text-[#b8cce3] pb-2.5 cursor-pointer select-none">
            <input id="sf-sync-total" type="checkbox" class="accent-[#409eff]" checked />
            修改四区明细时自动同步总分
          </label>
        </div>

        <div id="sf-error" class="admin-form-error hidden"></div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
          ${match.stageCode === 'TRAINING'
            ? `<span class="text-[11.5px] font-semibold text-[#fbbf24]">⚠ 适应性训练仅作赛程展示，不计入瑞士轮积分榜及任何 18 项关键数据指标。</span>`
            : `<span class="text-[11.5px] text-[#7e98b8]">提示：仅 official 结果会进入瑞士轮正式积分榜与 18 项关键数据榜单。</span>`}
          <div class="flex items-center gap-2">
            <button type="button" class="admin-btn" id="sf-cancel-btn">取消</button>
            <button type="submit" class="admin-btn admin-btn--primary px-5" id="sf-save-btn">保存结果与明细</button>
          </div>
        </div>
      </form>
    `;

    const modalBody = window.AdminApp.openModal({
      title: `${match.matchCode || match.id} · ${match.stageCode || ''} · ${match.boFormat || 'BO1'}`,
      badge: STATUS_TEXT[match.status] || match.status,
      badgeClass: `admin-badge is-${match.status}`,
      maxWidth: 'max-w-5xl',
      html: bodyHtml
    });

    const syncTotalEl = modalBody.querySelector('#sf-sync-total');
    const redScoreEl = modalBody.querySelector('#sf-red-score');
    const blueScoreEl = modalBody.querySelector('#sf-blue-score');
    const statusEl = modalBody.querySelector('#sf-status');
    const resStatusEl = modalBody.querySelector('#sf-result-status');

    function refreshSums(syncInputs = false) {
      const rStats = readSideStats(modalBody, 'red');
      const bStats = readSideStats(modalBody, 'blue');
      const rSumEl = modalBody.querySelector('[data-stat-sum="red"]');
      const bSumEl = modalBody.querySelector('[data-stat-sum="blue"]');
      if (rSumEl) rSumEl.textContent = String(rStats.total_score);
      if (bSumEl) bSumEl.textContent = String(bStats.total_score);
      if (syncInputs && syncTotalEl && syncTotalEl.checked) {
        redScoreEl.value = String(rStats.total_score);
        blueScoreEl.value = String(bStats.total_score);
      }
    }

    refreshSums(false);
    modalBody.querySelectorAll('[data-stat]').forEach(input => {
      input.addEventListener('input', () => refreshSums(true));
    });

    statusEl?.addEventListener('change', () => {
      if (statusEl.value === 'live') resStatusEl.value = 'live_preview';
      else if (statusEl.value === 'pending_review') resStatusEl.value = 'pending_review';
      else if (statusEl.value === 'finished') resStatusEl.value = 'official';
    });

    modalBody.querySelector('#sf-cancel-btn')?.addEventListener('click', window.AdminApp.closeModal);
    modalBody.querySelector('#score-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = modalBody.querySelector('#sf-error');
      const saveBtn = modalBody.querySelector('#sf-save-btn');
      errBox.classList.add('hidden');
      saveBtn.disabled = true;

      try {
        const redScore = Number(redScoreEl.value || 0);
        const blueScore = Number(blueScoreEl.value || 0);
        const rawGames = modalBody.querySelector('#sf-games').value.trim();
        const games = rawGames
          ? rawGames.split(/[,，]/).map(s => s.trim()).filter(Boolean)
          : [`${redScore}:${blueScore}`];

        const payload = {
          redScore,
          blueScore,
          status: statusEl.value,
          resultStatus: resStatusEl.value,
          games,
          redStats: match.redTeamDbId ? readSideStats(modalBody, 'red') : undefined,
          blueStats: match.blueTeamDbId ? readSideStats(modalBody, 'blue') : undefined,
          sourceRef: 'admin',
          reason: modalBody.querySelector('#sf-reason').value.trim()
        };

        const saveRes = await api.saveMatchResult(match.dbId, payload);
        if (match.stageCode === 'KO' && payload.status === 'finished' && payload.resultStatus === 'official') {
          const advText = Array.isArray(saveRes && saveRes.advancedMatches) && saveRes.advancedMatches.length
            ? `（已推进 ${saveRes.advancedMatches.join(', ')}）`
            : '';
          window.AdminApp.toast(`已保存成绩并自动推进淘汰赛下一轮对阵${advText}`, 'success');
        } else {
          window.AdminApp.toast(`已保存 ${match.matchCode} 的比赛结果与统计明细`, 'success');
        }
        window.AdminApp.closeModal();
        if (typeof onSaved === 'function') onSaved();
      } catch (err) {
        errBox.textContent = err.message || '保存失败';
        errBox.classList.remove('hidden');
      } finally {
        saveBtn.disabled = false;
      }
    });
  }

  async function render(ctx, opts = {}) {
    const container = document.getElementById('admin-panel-scoring');
    if (!container || !ctx.eventId) return;

    container.innerHTML = `<div class="admin-card p-8 text-center text-sm text-[#9bb2cd]">正在加载赛程列表...</div>`;
    try {
      const resp = await api.getMatches(ctx.eventId, filters);
      const matches = Array.isArray(resp.matches) ? resp.matches : (Array.isArray(resp) ? resp : []);
      lastMatches = matches;

      container.innerHTML = `
        <div class="stats-heading">
          <div class="stats-heading-main">
            <div class="stats-heading-line">
              <span class="stats-heading-accent" aria-hidden="true"></span>
              <h2>比赛录分与关键数据录入</h2>
            </div>
          </div>
          <div class="stats-heading-meta admin-mono">共 ${matches.length} 场 · 点击任意场次录分与 18 项明细</div>
        </div>

        <div class="admin-toolbar">
          <button type="button" class="admin-filter-pill ${filters.stage === '' ? 'is-active' : ''}" data-stage="">全部赛段</button>
          <button type="button" class="admin-filter-pill ${filters.stage === 'TRAINING' ? 'is-active' : ''}" data-stage="TRAINING">适应性训练</button>
          <button type="button" class="admin-filter-pill ${filters.stage === 'SWISS' ? 'is-active' : ''}" data-stage="SWISS">瑞士轮</button>
          <button type="button" class="admin-filter-pill ${filters.stage === 'KO' ? 'is-active' : ''}" data-stage="KO">淘汰赛</button>
          <span class="w-px h-5 bg-white/15 mx-1"></span>
          <select id="scoring-date-filter" class="admin-select" style="width:140px;min-height:30px;padding:4px 8px;">
            <option value="" ${filters.date === '' ? 'selected' : ''}>全部日期</option>
            <option value="12-27" ${filters.date === '12-27' ? 'selected' : ''}>12-27 训练</option>
            <option value="12-28" ${filters.date === '12-28' ? 'selected' : ''}>12-28 瑞士轮</option>
            <option value="12-29" ${filters.date === '12-29' ? 'selected' : ''}>12-29 淘汰赛</option>
          </select>
          <select id="scoring-status-filter" class="admin-select" style="width:140px;min-height:30px;padding:4px 8px;">
            <option value="" ${filters.status === '' ? 'selected' : ''}>全部状态</option>
            <option value="upcoming" ${filters.status === 'upcoming' ? 'selected' : ''}>未开始</option>
            <option value="live" ${filters.status === 'live' ? 'selected' : ''}>进行中</option>
            <option value="pending_review" ${filters.status === 'pending_review' ? 'selected' : ''}>待复核</option>
            <option value="finished" ${filters.status === 'finished' ? 'selected' : ''}>已结束</option>
          </select>
          <button type="button" id="scoring-refresh-btn" class="admin-btn admin-btn--sm ml-auto">刷新列表</button>
        </div>

        <div class="stats-board">
          <div class="admin-table-wrap" style="max-height:calc(100vh - 260px);overflow:auto;">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th>日期 / 时间</th>
                  <th>赛段 / 赛制</th>
                  <th>红方</th>
                  <th class="text-center">比分</th>
                  <th>蓝方</th>
                  <th class="text-center">状态 / 正式性</th>
                  <th class="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                ${matches.length ? matches.map(m => {
                  const res = m.result;
                  const rowCls = m.status === 'live' ? 'is-live-tr' : m.status === 'pending_review' ? 'is-review-tr' : '';
                  const hasOverride = Array.isArray(m.overrides) && m.overrides.length > 0;
                  return `
                    <tr class="${rowCls}">
                      <td class="admin-mono font-bold text-[#fbbf24]">
                        ${esc(m.matchCode)}
                        ${hasOverride ? `<span class="admin-badge is-override ml-1">覆盖</span>` : ''}
                      </td>
                      <td class="admin-mono text-xs text-[#b8cce3]">
                        <div>${esc(m.dateKey || '-')}</div>
                        <div class="text-[#7e98b8]">${esc(m.timeSlot || '时间待定')}</div>
                      </td>
                      <td class="text-xs">
                        <span class="font-semibold text-white">${esc(m.stageCode)}</span>
                        <span class="text-[#7e98b8] ml-1">${esc(m.boFormat)}</span>
                      </td>
                      <td>
                        <span class="stats-team">
                          ${renderLogo(m.redName || 'TBD', m.redTeamKey || 'R', m.redLogo)}
                          <span class="text-[#fecaca] font-semibold">${esc(m.redName || m.redPlaceholder || '待定')}</span>
                        </span>
                      </td>
                      <td class="text-center admin-mono font-extrabold text-base whitespace-nowrap">
                        <span class="text-[#f87171]">${res ? res.redScore : '–'}</span>
                        <span class="text-[#64748b] mx-1">:</span>
                        <span class="text-[#60a5fa]">${res ? res.blueScore : '–'}</span>
                      </td>
                      <td>
                        <span class="stats-team">
                          ${renderLogo(m.blueName || 'TBD', m.blueTeamKey || 'B', m.blueLogo)}
                          <span class="text-[#bfdbfe] font-semibold">${esc(m.blueName || m.bluePlaceholder || '待定')}</span>
                        </span>
                      </td>
                      <td class="text-center">
                        <div class="flex flex-col items-center gap-1">
                          <span class="admin-badge is-${esc(m.status)}">${esc(STATUS_TEXT[m.status] || m.status)}</span>
                          ${res ? `<span class="text-[10.5px] text-[#7e98b8] admin-mono">${esc(res.resultStatus)}</span>` : ''}
                        </div>
                      </td>
                      <td class="text-right whitespace-nowrap">
                        <div class="inline-flex items-center gap-1.5">
                          ${m.status !== 'live' && m.status !== 'finished' ? `<button type="button" class="admin-btn admin-btn--sm" data-set-live="${esc(m.dbId)}">开赛</button>` : ''}
                          <button type="button" class="admin-btn admin-btn--primary admin-btn--sm" data-open-score="${esc(m.dbId)}">录分/明细</button>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('') : `<tr><td colspan="8" class="text-center py-8 text-xs text-[#7e98b8]">当前筛选条件下没有比赛</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;

      container.querySelectorAll('[data-stage]').forEach(btn => {
        btn.addEventListener('click', () => {
          filters.stage = btn.dataset.stage;
          render(ctx);
        });
      });
      container.querySelector('#scoring-date-filter')?.addEventListener('change', (e) => {
        filters.date = e.target.value;
        render(ctx);
      });
      container.querySelector('#scoring-status-filter')?.addEventListener('change', (e) => {
        filters.status = e.target.value;
        render(ctx);
      });
      container.querySelector('#scoring-refresh-btn')?.addEventListener('click', () => render(ctx));

      container.querySelectorAll('[data-set-live]').forEach(btn => {
        btn.addEventListener('click', async () => {
          try {
            await api.updateMatchStatus(Number(btn.dataset.setLive), 'live');
            window.AdminApp.toast('已切换为进行中状态', 'success');
            render(ctx);
          } catch (err) {
            window.AdminApp.toast(err.message, 'error');
          }
        });
      });

      container.querySelectorAll('[data-open-score]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = Number(btn.dataset.openScore);
          const match = lastMatches.find(item => Number(item.dbId) === id);
          if (match) openScoreModal(match, ctx, () => render(ctx));
        });
      });

      if (opts && opts.openMatchId) {
        const target = lastMatches.find(item => Number(item.dbId) === Number(opts.openMatchId));
        if (target) openScoreModal(target, ctx, () => render(ctx));
      }
    } catch (err) {
      container.innerHTML = `<div class="admin-card p-6 admin-form-error">加载赛程失败：${esc(err.message)}</div>`;
    }
  }

  window.AdminApp.scoring = { render, openScoreModal };
})();
