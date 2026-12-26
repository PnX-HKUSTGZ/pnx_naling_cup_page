/* ============================================================================
 * 文件：scripts/admin/teams.js
 * 用途：后台「队伍与队徽」面板，支持新增/编辑队伍、上传队徽图片（Base64）并即时预览。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};
  const { api } = window.AdminApp;

  function esc(v) {
    return window.AdminApp.esc(v);
  }

  function renderLogo(team) {
    const tc = window.ScheduleApp && window.ScheduleApp.teamCard;
    if (tc && tc.renderTeamLogo) {
      return tc.renderTeamLogo({
        name: team.name,
        code: team.code,
        logo: team.logoUrl || team.logo || ''
      }, { className: 'team-card-logo' });
    }
    return '';
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
  }

  function openTeamEditor(team, ctx, onSaved) {
    const isEdit = Boolean(team);
    const t = team || { name: '', code: '', school: 'PnX 校内队', color: '#3b82f6', seed: 14, status: 'active', logoUrl: '' };

    const body = window.AdminApp.openModal({
      title: isEdit ? `编辑队伍 · ${t.name}` : '新增参赛队伍',
      maxWidth: 'max-w-lg',
      html: `
        <form id="team-edit-form" class="space-y-3.5">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="admin-label">队名</label>
              <input id="te-name" class="admin-input" value="${esc(t.name)}" required />
            </div>
            <div>
              <label class="admin-label">短代码 (code)</label>
              <input id="te-code" class="admin-input admin-mono" value="${esc(t.code)}" required />
            </div>
            <div>
              <label class="admin-label">所属学校/学院</label>
              <input id="te-school" class="admin-input" value="${esc(t.school || '')}" />
            </div>
            <div>
              <label class="admin-label">代表色</label>
              <input id="te-color" type="color" class="admin-input" style="padding:3px;height:38px;" value="${esc(t.color || '#3b82f6')}" />
            </div>
            <div>
              <label class="admin-label">初始种子号</label>
              <input id="te-seed" type="number" class="admin-input admin-mono" value="${esc(t.seed ?? 1)}" />
            </div>
            <div>
              <label class="admin-label">状态</label>
              <select id="te-status" class="admin-select">
                <option value="active" ${t.status !== 'inactive' ? 'selected' : ''}>active（参赛中）</option>
                <option value="inactive" ${t.status === 'inactive' ? 'selected' : ''}>inactive（停用）</option>
              </select>
            </div>
          </div>
          <div>
            <label class="admin-label">队徽图片 URL（留空使用缩写占位，也可在卡片点击上传）</label>
            <input id="te-logo" class="admin-input admin-mono text-xs" value="${esc(t.logoUrl || t.logo || '')}" placeholder="/uploads/logos/..." />
          </div>
          <div id="te-error" class="admin-form-error hidden"></div>
          <div class="flex justify-end gap-2 pt-2 border-t border-white/10">
            <button type="button" class="admin-btn" id="te-cancel">取消</button>
            <button type="submit" class="admin-btn admin-btn--primary">保存队伍</button>
          </div>
        </form>
      `
    });

    body.querySelector('#te-cancel')?.addEventListener('click', window.AdminApp.closeModal);
    body.querySelector('#team-edit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = body.querySelector('#te-error');
      errEl.classList.add('hidden');
      const payload = {
        eventId: ctx.eventId,
        name: body.querySelector('#te-name').value.trim(),
        code: body.querySelector('#te-code').value.trim(),
        school: body.querySelector('#te-school').value.trim(),
        color: body.querySelector('#te-color').value,
        seed: Number(body.querySelector('#te-seed').value || 1),
        status: body.querySelector('#te-status').value,
        logoUrl: body.querySelector('#te-logo').value.trim() || ''
      };
      try {
        if (isEdit) await api.updateTeam(t.id, payload);
        else await api.createTeam(payload);
        window.AdminApp.toast(isEdit ? '队伍信息已更新' : '已新增队伍', 'success');
        window.AdminApp.closeModal();
        if (onSaved) onSaved();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });
  }

  async function render(ctx) {
    const container = document.getElementById('admin-panel-teams');
    if (!container || !ctx.eventId) return;

    container.innerHTML = `<div class="admin-card p-8 text-center text-sm text-[#9bb2cd]">正在加载参赛队伍...</div>`;
    try {
      const resp = await api.getTeams(ctx.eventId);
      const teams = Array.isArray(resp.teams) ? resp.teams : (Array.isArray(resp) ? resp : []);

      container.innerHTML = `
        <div class="stats-heading">
          <div class="stats-heading-main">
            <div class="stats-heading-line">
              <span class="stats-heading-accent" aria-hidden="true"></span>
              <h2>队伍与队徽管理</h2>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <span class="text-xs text-[#9bb2cd] admin-mono">共 ${teams.length} 队 · 支持 PNG/JPEG/WebP/SVG/GIF（≤ 2MB）</span>
            <button type="button" id="team-create-btn" class="admin-btn admin-btn--primary admin-btn--sm">+ 新增队伍</button>
          </div>
        </div>

        <div class="admin-team-grid">
          ${teams.map(t => `
            <div class="admin-card admin-team-card">
              <div class="flex items-center gap-3 min-w-0">
                <div class="admin-logo-preview">${renderLogo(t)}</div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2">
                    <span class="font-bold text-white truncate">${esc(t.name)}</span>
                    <span class="text-[10.5px] admin-mono px-1.5 py-0.5 rounded bg-white/10 text-[#cbd5e1]">${esc(t.teamKey || t.team_key || t.code)}</span>
                  </div>
                  <div class="text-xs text-[#7e98b8] truncate mt-0.5">${esc(t.code)} · 种子 #${esc(t.seed ?? '-')} · ${esc(t.status || 'active')}</div>
                </div>
                <span class="w-3 h-3 rounded-full shrink-0 border border-white/30" style="background:${esc(t.color || '#3b82f6')}" title="代表色"></span>
              </div>

              <div class="flex items-center gap-2 pt-2 border-t border-white/10">
                <label class="admin-btn admin-btn--sm cursor-pointer flex-1">
                  上传队徽
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" class="hidden" data-upload-logo="${esc(t.id)}" />
                </label>
                <button type="button" class="admin-btn admin-btn--sm" data-edit-team="${esc(t.id)}">编辑</button>
                ${(t.logoUrl || t.logo) ? `<button type="button" class="admin-btn admin-btn--danger admin-btn--sm" data-clear-logo="${esc(t.id)}" title="清除队徽">清徽</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      `;

      container.querySelector('#team-create-btn')?.addEventListener('click', () => {
        openTeamEditor(null, ctx, () => render(ctx));
      });

      container.querySelectorAll('[data-edit-team]').forEach(btn => {
        btn.addEventListener('click', () => {
          const team = teams.find(t => Number(t.id) === Number(btn.dataset.editTeam));
          if (team) openTeamEditor(team, ctx, () => render(ctx));
        });
      });

      container.querySelectorAll('[data-clear-logo]').forEach(btn => {
        btn.addEventListener('click', async () => {
          try {
            await api.updateTeam(Number(btn.dataset.clearLogo), { logoUrl: '' });
            window.AdminApp.toast('已清除队徽，前台将恢复缩写占位', 'success');
            render(ctx);
          } catch (err) {
            window.AdminApp.toast(err.message, 'error');
          }
        });
      });

      container.querySelectorAll('[data-upload-logo]').forEach(input => {
        input.addEventListener('change', async () => {
          const file = input.files && input.files[0];
          if (!file) return;
          if (file.size > 2 * 1024 * 1024) {
            window.AdminApp.toast('图片大小不能超过 2MB', 'error');
            input.value = '';
            return;
          }
          try {
            const dataBase64 = await fileToBase64(file);
            await api.uploadLogo(Number(input.dataset.uploadLogo), {
              filename: file.name,
              mimeType: file.type || 'image/png',
              dataBase64
            });
            window.AdminApp.toast(`队徽 ${file.name} 上传成功`, 'success');
            render(ctx);
          } catch (err) {
            window.AdminApp.toast(`上传失败：${err.message}`, 'error');
          } finally {
            input.value = '';
          }
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="admin-card p-6 admin-form-error">加载队伍失败：${esc(err.message)}</div>`;
    }
  }

  window.AdminApp.teams = { render };
})();
