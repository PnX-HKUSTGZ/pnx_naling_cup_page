/* ============================================================================
 * 文件：scripts/admin/schedule.js
 * 用途：后台「赛程拓扑」面板，管理比赛排期增删改、瑞士轮轮空配置及一键推进八强淘汰赛。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};
  const { api } = window.AdminApp;

  function esc(v) {
    return window.AdminApp.esc(v);
  }

  function openMatchEditor(match, teams, ctx, onSaved) {
    const isEdit = Boolean(match);
    const m = match || {
      stageCode: 'SWISS',
      dateKey: '12-28',
      timeSlot: '09:00-09:12',
      roundNo: 1,
      matchNo: 1,
      boFormat: 'BO1',
      redTeamDbId: '',
      blueTeamDbId: '',
      redPlaceholder: '',
      bluePlaceholder: '',
      bracketNodeId: ''
    };

    const teamOpts = (selectedId) => [
      `<option value="">— 待定 (TBD) —</option>`,
      ...teams.map(t => `<option value="${esc(t.id)}" ${Number(selectedId) === Number(t.id) ? 'selected' : ''}>${esc(t.name)} (${esc(t.teamKey || t.team_key || t.code)})</option>`)
    ].join('');

    const body = window.AdminApp.openModal({
      title: isEdit ? `编辑比赛 · ${m.matchCode}` : '新建比赛',
      maxWidth: 'max-w-2xl',
      html: `
        <form id="match-edit-form" class="space-y-3.5">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="admin-label">比赛编号</label>
              <input id="me-code" class="admin-input admin-mono" value="${esc(m.matchCode || '')}" placeholder="如 R1-M7" ${isEdit ? '' : 'required'} />
            </div>
            <div>
              <label class="admin-label">所属赛段</label>
              <select id="me-stage" class="admin-select">
                <option value="TRAINING" ${m.stageCode === 'TRAINING' ? 'selected' : ''}>TRAINING（适应性训练）</option>
                <option value="SWISS" ${m.stageCode === 'SWISS' ? 'selected' : ''}>SWISS（瑞士轮）</option>
                <option value="KO" ${m.stageCode === 'KO' ? 'selected' : ''}>KO（淘汰赛）</option>
              </select>
            </div>
            <div>
              <label class="admin-label">日期键</label>
              <select id="me-date" class="admin-select">
                <option value="12-27" ${m.dateKey === '12-27' ? 'selected' : ''}>12-27</option>
                <option value="12-28" ${m.dateKey === '12-28' ? 'selected' : ''}>12-28</option>
                <option value="12-29" ${m.dateKey === '12-29' ? 'selected' : ''}>12-29</option>
              </select>
            </div>
            <div>
              <label class="admin-label">时间段</label>
              <input id="me-time" class="admin-input admin-mono" value="${esc(m.timeSlot || '')}" placeholder="09:00-09:12" />
            </div>
            <div>
              <label class="admin-label">赛制</label>
              <select id="me-bo" class="admin-select">
                <option value="BO1" ${m.boFormat === 'BO1' ? 'selected' : ''}>BO1</option>
                <option value="BO2" ${m.boFormat === 'BO2' ? 'selected' : ''}>BO2</option>
                <option value="BO3" ${m.boFormat === 'BO3' ? 'selected' : ''}>BO3</option>
                <option value="BO4" ${m.boFormat === 'BO4' ? 'selected' : ''}>BO4</option>
                <option value="BO5" ${m.boFormat === 'BO5' ? 'selected' : ''}>BO5</option>
              </select>
            </div>
            <div>
              <label class="admin-label">轮次 (roundNo)</label>
              <input id="me-round" type="number" class="admin-input admin-mono" value="${esc(m.roundNo ?? 1)}" />
            </div>
            <div>
              <label class="admin-label">场序 (matchNo)</label>
              <input id="me-no" type="number" class="admin-input admin-mono" value="${esc(m.matchNo ?? 1)}" />
            </div>
            <div>
              <label class="admin-label">树状节点 ID</label>
              <input id="me-node" class="admin-input admin-mono" value="${esc(m.bracketNodeId || '')}" placeholder="如 r1-00 / ko-qf1" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div class="p-3 rounded-lg bg-red-950/20 border border-red-400/25 space-y-2">
              <label class="admin-label text-[#fca5a5]">红方队伍</label>
              <select id="me-red" class="admin-select">${teamOpts(m.redTeamDbId)}</select>
              <input id="me-red-ph" class="admin-input text-xs" value="${esc(m.redPlaceholder || '')}" placeholder="待定占位文案（可选）" />
            </div>
            <div class="p-3 rounded-lg bg-blue-950/20 border border-blue-400/25 space-y-2">
              <label class="admin-label text-[#93c5fd]">蓝方队伍</label>
              <select id="me-blue" class="admin-select">${teamOpts(m.blueTeamDbId)}</select>
              <input id="me-blue-ph" class="admin-input text-xs" value="${esc(m.bluePlaceholder || '')}" placeholder="待定占位文案（可选）" />
            </div>
          </div>

          <div id="me-error" class="admin-form-error hidden"></div>
          <div class="flex justify-end gap-2 pt-2 border-t border-white/10">
            <button type="button" class="admin-btn" id="me-cancel">取消</button>
            <button type="submit" class="admin-btn admin-btn--primary">保存排期</button>
          </div>
        </form>
      `
    });

    const meRed = body.querySelector('#me-red');
    const meBlue = body.querySelector('#me-blue');
    const syncModalDisables = () => {
      const redVal = meRed ? meRed.value : '';
      const blueVal = meBlue ? meBlue.value : '';
      if (meRed) meRed.querySelectorAll('option').forEach(opt => { opt.disabled = Boolean(opt.value && opt.value === blueVal); });
      if (meBlue) meBlue.querySelectorAll('option').forEach(opt => { opt.disabled = Boolean(opt.value && opt.value === redVal); });
    };
    syncModalDisables();
    meRed?.addEventListener('change', syncModalDisables);
    meBlue?.addEventListener('change', syncModalDisables);

    body.querySelector('#me-cancel')?.addEventListener('click', window.AdminApp.closeModal);
    body.querySelector('#match-edit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = body.querySelector('#me-error');
      errEl.classList.add('hidden');
      const redTeamId = body.querySelector('#me-red').value ? Number(body.querySelector('#me-red').value) : null;
      const blueTeamId = body.querySelector('#me-blue').value ? Number(body.querySelector('#me-blue').value) : null;
      if (redTeamId && blueTeamId && redTeamId === blueTeamId) {
        errEl.textContent = '红方和蓝方不能选择同一支队伍';
        errEl.classList.remove('hidden');
        return;
      }
      const payload = {
        eventId: ctx.eventId,
        matchCode: body.querySelector('#me-code').value.trim(),
        stageCode: body.querySelector('#me-stage').value,
        dateKey: body.querySelector('#me-date').value,
        timeSlot: body.querySelector('#me-time').value.trim(),
        boFormat: body.querySelector('#me-bo').value,
        roundNo: Number(body.querySelector('#me-round').value || 1),
        matchNo: Number(body.querySelector('#me-no').value || 1),
        bracketNodeId: body.querySelector('#me-node').value.trim() || null,
        redTeamId,
        blueTeamId,
        redPlaceholder: body.querySelector('#me-red-ph').value.trim() || null,
        bluePlaceholder: body.querySelector('#me-blue-ph').value.trim() || null
      };

      try {
        if (isEdit) await api.updateMatch(m.dbId, payload);
        else await api.createMatch(payload);
        window.AdminApp.toast(isEdit ? '比赛排期已更新' : '已创建新比赛', 'success');
        window.AdminApp.closeModal();
        if (onSaved) onSaved();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });
  }

  async function render(ctx) {
    const container = document.getElementById('admin-panel-schedule');
    if (!container || !ctx.eventId) return;

    container.innerHTML = `<div class="admin-card p-8 text-center text-sm text-[#9bb2cd]">正在加载赛程与拓扑配置...</div>`;
    try {
      const [matchResp, teamResp, byeResp] = await Promise.all([
        api.getMatches(ctx.eventId),
        api.getTeams(ctx.eventId),
        api.getSwissByes(ctx.eventId)
      ]);
      const matches = Array.isArray(matchResp.matches) ? matchResp.matches : (Array.isArray(matchResp) ? matchResp : []);
      const teams = Array.isArray(teamResp.teams) ? teamResp.teams : (Array.isArray(teamResp) ? teamResp : []);
      const byes = Array.isArray(byeResp.byes) ? byeResp.byes : (Array.isArray(byeResp) ? byeResp : []);
      const byeByRound = new Map(byes.map(b => [Number(b.roundNo ?? b.round_no), b.teamId ?? b.team_id]));

      container.innerHTML = `
        <div class="stats-heading">
          <div class="stats-heading-main">
            <div class="stats-heading-line">
              <span class="stats-heading-accent" aria-hidden="true"></span>
              <h2>赛程与树状拓扑管理</h2>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="sch-create-btn" class="admin-btn admin-btn--primary admin-btn--sm">+ 新建比赛</button>
          </div>
        </div>

        <!-- 瑞士轮轮空配置 -->
        <div class="admin-card p-4 mb-4">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 class="text-sm font-bold text-white">瑞士轮每轮轮空队伍配置</h3>
              <p class="text-[11.5px] text-[#7e98b8] mt-0.5">当该轮至少存在 1 场 official 完赛记录时，轮空队伍自动计 1 分（不计净胜分）；下方所有比赛的红蓝队伍均可直接下拉修改。</p>
            </div>
            <button type="button" id="sch-save-byes-btn" class="admin-btn admin-btn--primary admin-btn--sm">保存轮空配置</button>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-5 gap-3">
            ${[1, 2, 3, 4, 5].map(r => {
              const cur = byeByRound.get(r);
              return `
                <div>
                  <label class="admin-label">第 ${r} 轮轮空</label>
                  <select class="admin-select" data-bye-round="${r}">
                    <option value="">无轮空</option>
                    ${teams.map(t => `<option value="${esc(t.id)}" ${Number(cur) === Number(t.id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
                  </select>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- 赛程总表 -->
        <div class="stats-board">
          <div class="admin-table-wrap" style="max-height:calc(100vh - 330px);overflow:auto;">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th>赛段</th>
                  <th>日期 / 时间</th>
                  <th>节点 ID</th>
                  <th>红方</th>
                  <th>蓝方</th>
                  <th>赛制</th>
                  <th class="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                ${matches.map(m => {
                  const inlineTeamSelect = (side, selectedId, otherId) => `
                      <select class="admin-select admin-inline-team" data-inline-match="${esc(m.dbId)}" data-inline-side="${side}" data-prev="${esc(selectedId || '')}" style="min-width:128px;min-height:28px;padding:3px 6px;font-size:12px;">
                        <option value="">待定 (TBD)</option>
                        ${teams.map(t => `<option value="${esc(t.id)}" ${Number(selectedId) === Number(t.id) ? 'selected' : ''} ${otherId && Number(otherId) === Number(t.id) ? 'disabled' : ''}>${esc(t.name)}</option>`).join('')}
                      </select>
                    `;
                  return `
                  <tr>
                    <td class="admin-mono font-bold text-[#fbbf24]">${esc(m.matchCode)}</td>
                    <td class="text-xs font-semibold">${esc(m.stageCode)} · R${esc(m.roundNo)}</td>
                    <td class="admin-mono text-xs text-[#b8cce3]">${esc(m.dateKey)} ${esc(m.timeSlot || '')}</td>
                    <td class="admin-mono text-xs text-[#60a5fa]">${esc(m.bracketNodeId || '-')}</td>
                    <td>${inlineTeamSelect('red', m.redTeamDbId, m.blueTeamDbId)}</td>
                    <td>${inlineTeamSelect('blue', m.blueTeamDbId, m.redTeamDbId)}</td>
                    <td class="text-xs text-[#9bb2cd]">${esc(m.boFormat)}</td>
                    <td class="text-right whitespace-nowrap">
                      <button type="button" class="admin-btn admin-btn--sm" data-edit-match="${esc(m.dbId)}">编辑</button>
                      <button type="button" class="admin-btn admin-btn--danger admin-btn--sm ml-1" data-del-match="${esc(m.dbId)}" title="删除" aria-label="删除"><svg class="w-3.5 h-3.5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button>
                    </td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      container.querySelector('#sch-create-btn')?.addEventListener('click', () => {
        openMatchEditor(null, teams, ctx, () => render(ctx));
      });

      container.querySelector('#sch-save-byes-btn')?.addEventListener('click', async () => {
        const list = [];
        container.querySelectorAll('[data-bye-round]').forEach(sel => {
          if (sel.value) {
            list.push({ roundNo: Number(sel.dataset.byeRound), teamId: Number(sel.value) });
          }
        });
        try {
          await api.saveSwissByes(ctx.eventId, list);
          window.AdminApp.toast('轮空配置已保存并触发积分重算', 'success');
          render(ctx);
        } catch (err) {
          window.AdminApp.toast(`保存失败：${err.message}`, 'error');
        }
      });

      container.querySelectorAll('.admin-inline-team').forEach(sel => {
        sel.addEventListener('change', async () => {
          const matchDbId = Number(sel.dataset.inlineMatch);
          const side = sel.dataset.inlineSide;
          const otherSide = side === 'red' ? 'blue' : 'red';
          const otherSel = container.querySelector(`.admin-inline-team[data-inline-match="${matchDbId}"][data-inline-side="${otherSide}"]`);
          const teamId = sel.value ? Number(sel.value) : null;
          const otherId = otherSel && otherSel.value ? Number(otherSel.value) : null;
          if (teamId && otherId && teamId === otherId) {
            window.AdminApp.toast('红方和蓝方不能选择同一支队伍', 'error');
            sel.value = sel.dataset.prev || '';
            return;
          }
          const payload = side === 'red' ? { redTeamId: teamId } : { blueTeamId: teamId };
          sel.disabled = true;
          try {
            await api.updateMatch(matchDbId, payload);
            sel.dataset.prev = sel.value;
            if (otherSel) {
              otherSel.querySelectorAll('option').forEach(opt => {
                opt.disabled = Boolean(opt.value && sel.value && opt.value === sel.value);
              });
            }
            window.AdminApp.toast(`已手动更新${side === 'red' ? '红方' : '蓝方'}队伍`, 'success');
          } catch (err) {
            window.AdminApp.toast(`更新队伍失败：${err.message}`, 'error');
            render(ctx);
          } finally {
            sel.disabled = false;
          }
        });
      });

      container.querySelectorAll('[data-edit-match]').forEach(btn => {
        btn.addEventListener('click', () => {
          const match = matches.find(m => Number(m.dbId) === Number(btn.dataset.editMatch));
          if (match) openMatchEditor(match, teams, ctx, () => render(ctx));
        });
      });

      container.querySelectorAll('[data-del-match]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const match = matches.find(m => Number(m.dbId) === Number(btn.dataset.delMatch));
          if (!match) return;
          if (!window.confirm(`确认删除比赛 ${match.matchCode} 吗？`)) return;
          try {
            await api.deleteMatch(match.dbId);
            window.AdminApp.toast(`已删除 ${match.matchCode}`, 'success');
            render(ctx);
          } catch (err) {
            window.AdminApp.toast(`删除失败：${err.message}`, 'error');
          }
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="admin-card p-6 admin-form-error">加载赛程拓扑失败：${esc(err.message)}</div>`;
    }
  }

  window.AdminApp.schedule = { render };
})();
