/* ============================================================================
 * 文件：scripts/admin/rules.js
 * 用途：后台「规则与等级」面板，维护赛事元信息与视觉自动兑换等级倍率配置。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};
  const { api } = window.AdminApp;

  const ZONE_KEYS = ['simple', 'vision', 'step', 'peg'];
  const ZONE_LABELS = {
    simple: '简单兑换区',
    vision: '视觉自动兑换区',
    step: '台阶兑换区',
    peg: '插杆兑换区'
  };

  function esc(v) {
    return window.AdminApp.esc(v);
  }

  function openLevelEditor(level, ctx, onSaved) {
    const isEdit = Boolean(level);
    const lv = level || { code: 'L6', name: '', orderNo: 6, multiplier: 2.5, threshold: 5, active: 1 };

    const body = window.AdminApp.openModal({
      title: isEdit ? `编辑兑换等级 · ${lv.code}` : '新增兑换等级',
      maxWidth: 'max-w-md',
      html: `
        <form id="level-form" class="space-y-3">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="admin-label">代码 (code)</label>
              <input id="lv-code" class="admin-input admin-mono" value="${esc(lv.code)}" required />
            </div>
            <div>
              <label class="admin-label">名称</label>
              <input id="lv-name" class="admin-input" value="${esc(lv.name)}" required />
            </div>
            <div>
              <label class="admin-label">排序序号</label>
              <input id="lv-order" type="number" class="admin-input admin-mono" value="${esc(lv.orderNo ?? lv.order_no ?? 1)}" />
            </div>
            <div>
              <label class="admin-label">倍率</label>
              <input id="lv-mult" type="number" step="0.05" class="admin-input admin-mono" value="${esc(lv.multiplier ?? 1)}" />
            </div>
            <div class="col-span-2">
              <label class="admin-label">门槛值 (threshold)</label>
              <input id="lv-thresh" type="number" step="0.1" class="admin-input admin-mono" value="${esc(lv.threshold ?? '')}" />
            </div>
          </div>
          <div id="lv-error" class="admin-form-error hidden"></div>
          <div class="flex justify-end gap-2 pt-2 border-t border-white/10">
            <button type="button" class="admin-btn" id="lv-cancel">取消</button>
            <button type="submit" class="admin-btn admin-btn--primary">保存等级</button>
          </div>
        </form>
      `
    });

    body.querySelector('#lv-cancel')?.addEventListener('click', window.AdminApp.closeModal);
    body.querySelector('#level-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = body.querySelector('#lv-error');
      errEl.classList.add('hidden');
      const threshRaw = body.querySelector('#lv-thresh').value.trim();
      const payload = {
        eventId: ctx.eventId,
        code: body.querySelector('#lv-code').value.trim(),
        name: body.querySelector('#lv-name').value.trim(),
        orderNo: Number(body.querySelector('#lv-order').value || 0),
        multiplier: Number(body.querySelector('#lv-mult').value || 1),
        threshold: threshRaw === '' ? null : Number(threshRaw)
      };
      try {
        if (isEdit) await api.updateLevel(lv.id, payload);
        else await api.createLevel(payload);
        window.AdminApp.toast(isEdit ? '兑换等级已更新' : '已新增兑换等级', 'success');
        window.AdminApp.closeModal();
        if (onSaved) onSaved();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });
  }

  function renderScoringConfigCard(scoringConfig) {
    const cfg = scoringConfig || {};
    const zones = cfg.zones || {};
    const penalties = cfg.penalties || {};
    return `
      <div class="admin-card p-4 lg:col-span-3">
        <div class="mb-3">
          <h3 class="text-sm font-bold text-white">各兑换区倍率与矿石基础收益配置</h3>
          <p class="text-[11.5px] text-[#7e98b8] mt-0.5">保存后会按当前规则重算已有小局，并保留小局审计记录。</p>
        </div>
        <form id="scoring-config-form" class="space-y-3">
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead><tr>
                <th>兑换区名称</th><th class="text-center">常规倍率</th><th class="text-center">简单模式倍率</th>
                <th class="text-center">需要解锁</th><th class="text-center">高尔夫球基础分</th>
                <th class="text-center">沙包基础分</th><th class="text-center">能量单元基础分</th>
              </tr></thead>
              <tbody>
                ${ZONE_KEYS.map(zone => {
                  const z = zones[zone] || {};
                  const ores = z.ores || {};
                  return `
                    <tr>
                      <td class="font-semibold text-white">${esc(z.label || ZONE_LABELS[zone])}</td>
                      <td><input class="admin-input admin-mono text-center" data-zone="${esc(zone)}" data-zone-field="multiplier" type="number" min="0" step="0.05" value="${esc(z.multiplier ?? 0)}" /></td>
                      <td><input class="admin-input admin-mono text-center" data-zone="${esc(zone)}" data-zone-field="simpleModeMultiplier" type="number" min="0" step="0.05" value="${esc(z.simpleModeMultiplier ?? 0)}" /></td>
                      <td class="text-center"><input type="checkbox" class="accent-[#409eff]" data-zone="${esc(zone)}" data-zone-field="requiresUnlock" ${z.requiresUnlock ? 'checked' : ''} /></td>
                      <td><input class="admin-input admin-mono text-center" data-zone="${esc(zone)}" data-ore="golf" type="number" min="0" step="1" value="${esc(ores.golf ?? 0)}" /></td>
                      <td><input class="admin-input admin-mono text-center" data-zone="${esc(zone)}" data-ore="sandbag" type="number" min="0" step="1" value="${esc(ores.sandbag ?? 0)}" /></td>
                      <td><input class="admin-input admin-mono text-center" data-zone="${esc(zone)}" data-ore="energy" type="number" min="0" step="1" value="${esc(ores.energy ?? 0)}" /></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label class="admin-label">黄牌扣分比例</label>
              <input class="admin-input admin-mono" data-penalty="yellowCardRatio" type="number" min="0" max="1" step="0.01" value="${esc(penalties.yellowCardRatio ?? 0.3)}" />
              <div class="text-[10px] text-[#7e98b8] mt-1">0.3 表示每张黄牌扣 30%</div>
            </div>
            <div>
              <label class="admin-label">几张黄牌等价红牌判负</label>
              <input class="admin-input admin-mono" data-penalty="redCardYellowThreshold" type="number" min="1" step="1" value="${esc(penalties.redCardYellowThreshold ?? 3)}" />
            </div>
            <div>
              <label class="admin-label">限重 (kg)</label>
              <input class="admin-input admin-mono" data-penalty="maxWeightKg" type="number" min="0.1" step="0.1" value="${esc(penalties.maxWeightKg ?? 4)}" />
            </div>
            <div>
              <label class="admin-label">最大尺寸 (mm)</label>
              <input class="admin-input admin-mono" data-penalty="maxDimMm" type="number" min="1" step="1" value="${esc(penalties.maxDimMm ?? 400)}" />
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
            <div>
              <label class="admin-label">修订原因（可选）</label>
              <input id="scoring-config-reason" class="admin-input" placeholder="例如：赛前裁判确认新一版结算表" />
            </div>
            <button type="submit" class="admin-btn admin-btn--primary">保存兑换区倍率与基础收益（并重算已有小局）</button>
          </div>
          <div id="scoring-config-error" class="admin-form-error hidden"></div>
        </form>
      </div>
    `;
  }

  function readScoringConfig(container, current) {
    const next = { zones: {}, penalties: {} };
    ZONE_KEYS.forEach(zone => {
      const existing = current?.zones?.[zone] || {};
      const readNumber = (selector, fallback) => {
        const n = Number(container.querySelector(selector)?.value);
        return Number.isFinite(n) && n >= 0 ? n : fallback;
      };
      next.zones[zone] = {
        label: existing.label || ZONE_LABELS[zone],
        multiplier: readNumber(`[data-zone="${zone}"][data-zone-field="multiplier"]`, Number(existing.multiplier || 0)),
        simpleModeMultiplier: readNumber(`[data-zone="${zone}"][data-zone-field="simpleModeMultiplier"]`, Number(existing.simpleModeMultiplier || 0)),
        requiresUnlock: Boolean(container.querySelector(`[data-zone="${zone}"][data-zone-field="requiresUnlock"]`)?.checked),
        ores: {
          golf: readNumber(`[data-zone="${zone}"][data-ore="golf"]`, Number(existing.ores?.golf || 0)),
          sandbag: readNumber(`[data-zone="${zone}"][data-ore="sandbag"]`, Number(existing.ores?.sandbag || 0)),
          energy: readNumber(`[data-zone="${zone}"][data-ore="energy"]`, Number(existing.ores?.energy || 0))
        }
      };
    });
    ['yellowCardRatio', 'redCardYellowThreshold', 'maxWeightKg', 'maxDimMm'].forEach(key => {
      const fallback = Number(current?.penalties?.[key] ?? 0);
      const n = Number(container.querySelector(`[data-penalty="${key}"]`)?.value);
      next.penalties[key] = Number.isFinite(n) ? n : fallback;
    });
    return next;
  }

  async function render(ctx) {
    const container = document.getElementById('admin-panel-rules');
    if (!container || !ctx.eventId) return;

    container.innerHTML = `<div class="admin-card p-8 text-center text-sm text-[#9bb2cd]">正在加载规则与等级配置...</div>`;
    try {
      const [eventsResp, levelsResp, scoringResp] = await Promise.all([
        api.getEvents(),
        api.getLevels(ctx.eventId),
        api.getScoringConfig(ctx.eventId)
      ]);
      const events = Array.isArray(eventsResp.events) ? eventsResp.events : (Array.isArray(eventsResp) ? eventsResp : []);
      const ev = events.find(item => Number(item.id) === Number(ctx.eventId)) || events[0] || {};
      const levels = Array.isArray(levelsResp.levels) ? levelsResp.levels : (Array.isArray(levelsResp) ? levelsResp : []);
      const scoringConfig = scoringResp?.scoringConfig || scoringResp || {};

      container.innerHTML = `
        <div class="stats-heading">
          <div class="stats-heading-main">
            <div class="stats-heading-line">
              <span class="stats-heading-accent" aria-hidden="true"></span>
              <h2>赛事规则与兑换等级</h2>
            </div>
          </div>
          <button type="button" id="lv-add-btn" class="admin-btn admin-btn--primary admin-btn--sm">+ 新增等级</button>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <!-- 赛事基础信息 -->
          <div class="admin-card p-4">
            <h3 class="text-sm font-bold text-white mb-3">赛事基础配置</h3>
            <form id="ev-meta-form" class="space-y-3">
              <div>
                <label class="admin-label">赛事名称</label>
                <input id="ev-name" class="admin-input" value="${esc(ev.name || '')}" required />
              </div>
              <div class="grid grid-cols-2 gap-2.5">
                <div>
                  <label class="admin-label">赛季 (Season)</label>
                  <input id="ev-season" class="admin-input admin-mono" value="${esc(ev.season || ev.year || '2027')}" />
                </div>
                <div>
                  <label class="admin-label">赛区 (Zone)</label>
                  <input id="ev-zone" class="admin-input" value="${esc(ev.zone || '校内赛')}" />
                </div>
              </div>
              <div>
                <label class="admin-label">状态</label>
                <select id="ev-status" class="admin-select">
                  <option value="published" ${ev.status === 'published' ? 'selected' : ''}>published</option>
                  <option value="draft" ${ev.status === 'draft' ? 'selected' : ''}>draft</option>
                  <option value="archived" ${ev.status === 'archived' ? 'selected' : ''}>archived</option>
                </select>
              </div>
              <div>
                <label class="admin-label">规则版本</label>
                <input id="ev-rule-ver" class="admin-input admin-mono" value="${esc(ev.scoringRuleVersion || ev.scoring_rule_version || 'swiss-v1')}" />
              </div>
              <button type="submit" class="admin-btn admin-btn--primary w-full">保存赛事配置</button>
            </form>
          </div>

          <!-- 视觉兑换等级 -->
          <div class="stats-board lg:col-span-2 p-4">
            <h3 class="text-sm font-bold text-white mb-3">视觉自动兑换等级倍率表</h3>
            <div class="admin-table-wrap">
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>代码</th>
                    <th>等级名称</th>
                    <th class="text-center">顺序</th>
                    <th class="text-center">倍率</th>
                    <th class="text-center">门槛</th>
                    <th class="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  ${levels.length ? levels.map(lv => `
                    <tr>
                      <td class="admin-mono font-bold text-[#fbbf24]">${esc(lv.code)}</td>
                      <td class="font-semibold text-white">${esc(lv.name)}</td>
                      <td class="text-center admin-mono">${esc(lv.orderNo ?? lv.order_no)}</td>
                      <td class="text-center admin-mono text-[#60a5fa] font-bold">×${esc(lv.multiplier)}</td>
                      <td class="text-center admin-mono text-[#9bb2cd]">${esc(lv.threshold ?? '—')}</td>
                      <td class="text-right whitespace-nowrap">
                        <button type="button" class="admin-btn admin-btn--sm" data-edit-lv="${esc(lv.id)}">编辑</button>
                        <button type="button" class="admin-btn admin-btn--danger admin-btn--sm ml-1" data-del-lv="${esc(lv.id)}" title="删除" aria-label="删除"><svg class="w-3.5 h-3.5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button>
                      </td>
                    </tr>
                  `).join('') : `<tr><td colspan="6" class="text-center py-6 text-xs text-[#7e98b8]">暂无兑换等级</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
          ${renderScoringConfigCard(scoringConfig)}
        </div>
      `;

      container.querySelector('#lv-add-btn')?.addEventListener('click', () => {
        openLevelEditor(null, ctx, () => render(ctx));
      });

      container.querySelector('#ev-meta-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api.updateEvent(ctx.eventId, {
            name: container.querySelector('#ev-name').value.trim(),
            season: container.querySelector('#ev-season').value.trim(),
            zone: container.querySelector('#ev-zone').value.trim(),
            status: container.querySelector('#ev-status').value,
            scoringRuleVersion: container.querySelector('#ev-rule-ver').value.trim()
          });
          window.AdminApp.toast('赛事基础配置已保存', 'success');
          await window.AdminApp.reloadEvents();
          render(ctx);
        } catch (err) {
          window.AdminApp.toast(`保存失败：${err.message}`, 'error');
        }
      });

      container.querySelector('#scoring-config-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errorEl = container.querySelector('#scoring-config-error');
        errorEl.classList.add('hidden');
        const button = e.submitter;
        if (button) button.disabled = true;
        try {
          const result = await api.saveScoringConfig(ctx.eventId, {
            scoringConfig: readScoringConfig(container, scoringConfig),
            reason: container.querySelector('#scoring-config-reason').value.trim()
          });
          window.AdminApp.toast(`兑换区配置已保存，已重算 ${Number(result.affectedMatches || 0)} 场`, 'success');
          render(ctx);
        } catch (err) {
          errorEl.textContent = err.message || '保存失败';
          errorEl.classList.remove('hidden');
        } finally {
          if (button) button.disabled = false;
        }
      });

      container.querySelectorAll('[data-edit-lv]').forEach(btn => {
        btn.addEventListener('click', () => {
          const lv = levels.find(item => Number(item.id) === Number(btn.dataset.editLv));
          if (lv) openLevelEditor(lv, ctx, () => render(ctx));
        });
      });

      container.querySelectorAll('[data-del-lv]').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!window.confirm('确认删除该兑换等级？')) return;
          try {
            await api.deleteLevel(Number(btn.dataset.delLv));
            window.AdminApp.toast('已删除兑换等级', 'success');
            render(ctx);
          } catch (err) {
            window.AdminApp.toast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="admin-card p-6 admin-form-error">加载规则配置失败：${esc(err.message)}</div>`;
    }
  }

  window.AdminApp.rules = { render };
})();
