/* ============================================================================
 * 文件：scripts/admin/audit.js
 * 用途：后台「覆盖与审计」面板，管理手动临时覆盖（新增/撤销）与审计日志查询对比。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};
  const { api } = window.AdminApp;

  let auditFilter = '';

  function esc(v) {
    return window.AdminApp.esc(v);
  }

  function prettyJson(raw) {
    if (!raw) return '—';
    try {
      const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return JSON.stringify(obj, null, 2);
    } catch (_) {
      return String(raw);
    }
  }

  function openOverrideModal(ctx, onSaved) {
    const body = window.AdminApp.openModal({
      title: '新增临时覆盖',
      maxWidth: 'max-w-lg',
      html: `
        <form id="ov-form" class="space-y-3">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="admin-label">实体类型 (entityType)</label>
              <select id="ov-type" class="admin-select">
                <option value="team_standing">team_standing（队伍积分榜）</option>
                <option value="team_stat">team_stat（队伍 18 项指标）</option>
                <option value="match">match（比赛展示字段）</option>
              </select>
            </div>
            <div>
              <label class="admin-label">实体数据库 ID (entityId)</label>
              <input id="ov-id" type="number" class="admin-input admin-mono" required placeholder="如 1" />
            </div>
            <div>
              <label class="admin-label">字段路径 (fieldPath)</label>
              <input id="ov-field" class="admin-input admin-mono" required placeholder="如 points / maxSingleScore / time_slot" />
            </div>
            <div>
              <label class="admin-label">优先级 (priority)</label>
              <input id="ov-priority" type="number" class="admin-input admin-mono" value="100" />
            </div>
          </div>
          <div>
            <label class="admin-label">覆盖值 (支持数字/字符串/JSON)</label>
            <input id="ov-value" class="admin-input admin-mono" required placeholder="如 6 或 &quot;19:00-19:20&quot;" />
          </div>
          <div>
            <label class="admin-label">覆盖原因（必填，写入审计）</label>
            <input id="ov-reason" class="admin-input" required placeholder="如：裁判长核准加分申诉" />
          </div>
          <div id="ov-error" class="admin-form-error hidden"></div>
          <div class="flex justify-end gap-2 pt-2 border-t border-white/10">
            <button type="button" class="admin-btn" id="ov-cancel">取消</button>
            <button type="submit" class="admin-btn admin-btn--gold">应用覆盖</button>
          </div>
        </form>
      `
    });

    body.querySelector('#ov-cancel')?.addEventListener('click', window.AdminApp.closeModal);
    body.querySelector('#ov-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = body.querySelector('#ov-error');
      errEl.classList.add('hidden');

      const rawVal = body.querySelector('#ov-value').value.trim();
      let parsedValue = rawVal;
      if (rawVal !== '') {
        try {
          parsedValue = JSON.parse(rawVal);
        } catch (_) {
          parsedValue = rawVal;
        }
      }

      try {
        await api.createOverride({
          eventId: ctx.eventId,
          entityType: body.querySelector('#ov-type').value,
          entityId: Number(body.querySelector('#ov-id').value),
          fieldPath: body.querySelector('#ov-field').value.trim(),
          value: parsedValue,
          priority: Number(body.querySelector('#ov-priority').value || 100),
          reason: body.querySelector('#ov-reason').value.trim()
        });
        window.AdminApp.toast('临时覆盖已生效，前台相关条目将标记“覆盖”', 'success');
        window.AdminApp.closeModal();
        if (onSaved) onSaved();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });
  }

  async function render(ctx) {
    const container = document.getElementById('admin-panel-audit');
    if (!container || !ctx.eventId) return;

    container.innerHTML = `<div class="admin-card p-8 text-center text-sm text-[#9bb2cd]">正在加载覆盖与审计记录...</div>`;
    try {
      const [ovResp, auditResp] = await Promise.all([
        api.getOverrides(ctx.eventId, false),
        api.getAudit({ eventId: ctx.eventId, entityType: auditFilter, limit: 100 })
      ]);
      const overrides = Array.isArray(ovResp.overrides) ? ovResp.overrides : (Array.isArray(ovResp) ? ovResp : []);
      const audits = Array.isArray(auditResp.audits) ? auditResp.audits : (Array.isArray(auditResp) ? auditResp : []);

      container.innerHTML = `
        <div class="stats-heading">
          <div class="stats-heading-main">
            <div class="stats-heading-line">
              <span class="stats-heading-accent" aria-hidden="true"></span>
              <h2>临时覆盖与审计日志</h2>
            </div>
          </div>
          <button type="button" id="ov-create-btn" class="admin-btn admin-btn--gold admin-btn--sm">+ 新增临时覆盖</button>
        </div>

        <!-- 生效覆盖列表 -->
        <div class="admin-card p-4 mb-4">
          <div class="flex items-center justify-between mb-3">
            <h3 class="text-sm font-bold text-white">当前生效覆盖（${overrides.length}）</h3>
            <span class="text-[11.5px] text-[#7e98b8]">覆盖不篡改原始事实表，撤销后自动恢复原始计算</span>
          </div>
          ${overrides.length ? `
            <div class="admin-table-wrap">
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>实体</th>
                    <th>字段</th>
                    <th>覆盖值</th>
                    <th>优先级</th>
                    <th>原因 / 操作人</th>
                    <th class="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  ${overrides.map(o => `
                    <tr>
                      <td class="admin-mono text-xs text-[#9bb2cd]">#${esc(o.id)}</td>
                      <td><span class="admin-badge is-override">${esc(o.entity_type || o.entityType)} #${esc(o.entity_id ?? o.entityId)}</span></td>
                      <td class="admin-mono text-xs text-[#60a5fa]">${esc(o.field_path || o.fieldPath)}</td>
                      <td class="admin-mono font-bold text-[#fde68a]">${esc(o.override_value ?? o.value)}</td>
                      <td class="admin-mono text-xs">${esc(o.priority)}</td>
                      <td class="text-xs text-[#cbd5e1]">
                        <div>${esc(o.reason || '—')}</div>
                        <div class="text-[10.5px] text-[#7e98b8]">${esc(o.operator || 'admin')} · ${esc(window.AdminApp.fmtTime(o.created_at))}</div>
                      </td>
                      <td class="text-right">
                        <button type="button" class="admin-btn admin-btn--danger admin-btn--sm" data-del-ov="${esc(o.id)}">撤销</button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : `<div class="py-5 text-center text-xs text-[#7e98b8]">当前没有生效中的手动覆盖</div>`}
        </div>

        <!-- 审计日志 -->
        <div class="stats-board p-4">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 class="text-sm font-bold text-white">审计日志（最近 ${audits.length} 条）</h3>
            <div class="flex items-center gap-2">
              <select id="audit-entity-filter" class="admin-select" style="width:170px;min-height:30px;padding:4px 8px;">
                <option value="" ${auditFilter === '' ? 'selected' : ''}>全部实体类型</option>
                <option value="match_result" ${auditFilter === 'match_result' ? 'selected' : ''}>match_result</option>
                <option value="match" ${auditFilter === 'match' ? 'selected' : ''}>match</option>
                <option value="team" ${auditFilter === 'team' ? 'selected' : ''}>team</option>
                <option value="override" ${auditFilter === 'override' ? 'selected' : ''}>override</option>
                <option value="level" ${auditFilter === 'level' ? 'selected' : ''}>level</option>
                <option value="event" ${auditFilter === 'event' ? 'selected' : ''}>event</option>
              </select>
              <button type="button" id="audit-refresh-btn" class="admin-btn admin-btn--sm">刷新</button>
            </div>
          </div>

          <div class="admin-table-wrap" style="max-height:calc(100vh - 360px);overflow:auto;">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>动作</th>
                  <th>实体</th>
                  <th>操作人 / 原因</th>
                  <th class="text-right">详情</th>
                </tr>
              </thead>
              <tbody>
                ${audits.length ? audits.map((a, idx) => `
                  <tr>
                    <td class="admin-mono text-xs text-[#9bb2cd] whitespace-nowrap">${esc(window.AdminApp.fmtTime(a.created_at))}</td>
                    <td><span class="font-semibold text-[#60a5fa] text-xs">${esc(a.action)}</span></td>
                    <td class="admin-mono text-xs">${esc(a.entity_type)}${a.entity_id ? ` #${esc(a.entity_id)}` : ''}</td>
                    <td class="text-xs">
                      <span class="text-white">${esc(a.operator || 'system')}</span>
                      ${a.reason ? `<span class="text-[#9bb2cd] ml-1.5">· ${esc(a.reason)}</span>` : ''}
                    </td>
                    <td class="text-right">
                      <button type="button" class="admin-btn admin-btn--sm" data-view-audit="${idx}">JSON 对比</button>
                    </td>
                  </tr>
                `).join('') : `<tr><td colspan="5" class="text-center py-6 text-xs text-[#7e98b8]">暂无审计记录</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;

      container.querySelector('#ov-create-btn')?.addEventListener('click', () => {
        openOverrideModal(ctx, () => render(ctx));
      });
      container.querySelector('#audit-entity-filter')?.addEventListener('change', (e) => {
        auditFilter = e.target.value;
        render(ctx);
      });
      container.querySelector('#audit-refresh-btn')?.addEventListener('click', () => render(ctx));

      container.querySelectorAll('[data-del-ov]').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!window.confirm('撤销该覆盖后将恢复原始计算结果，确定撤销？')) return;
          try {
            await api.deleteOverride(Number(btn.dataset.delOv));
            window.AdminApp.toast('已撤销覆盖并恢复原始计算', 'success');
            render(ctx);
          } catch (err) {
            window.AdminApp.toast(`撤销失败：${err.message}`, 'error');
          }
        });
      });

      container.querySelectorAll('[data-view-audit]').forEach(btn => {
        btn.addEventListener('click', () => {
          const item = audits[Number(btn.dataset.viewAudit)];
          if (!item) return;
          window.AdminApp.openModal({
            title: `审计详情 · ${item.action} (${item.entity_type}${item.entity_id ? ' #' + item.entity_id : ''})`,
            maxWidth: 'max-w-3xl',
            html: `
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div class="admin-label">变更前 (before_json)</div>
                  <pre class="admin-json-pre">${esc(prettyJson(item.before_json))}</pre>
                </div>
                <div>
                  <div class="admin-label">变更后 (after_json)</div>
                  <pre class="admin-json-pre">${esc(prettyJson(item.after_json))}</pre>
                </div>
              </div>
              <div class="mt-3 text-xs text-[#9bb2cd] flex flex-wrap justify-between gap-2">
                <span>操作人：${esc(item.operator || 'system')}</span>
                <span>原因：${esc(item.reason || '无')}</span>
                <span class="admin-mono">${esc(item.created_at || '')}</span>
              </div>
            `
          });
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="admin-card p-6 admin-form-error">加载覆盖与审计失败：${esc(err.message)}</div>`;
    }
  }

  window.AdminApp.audit = { render };
})();
