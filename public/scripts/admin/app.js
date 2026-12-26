/* ============================================================================
 * 文件：scripts/admin/app.js
 * 用途：管理后台总控入口，负责鉴权登录、修改密码、赛事下拉、Tab 调度、通用弹窗与 Toast。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};
  const { api } = window.AdminApp;

  const ctx = {
    user: null,
    events: [],
    eventId: null,
    activeTab: 'dashboard'
  };

  let pwdBannerDismissed = false;

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function fmtTime(iso) {
    if (!iso) return '-';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso).slice(0, 19);
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    } catch (_) {
      return String(iso).slice(0, 19);
    }
  }

  function toast(message, type = 'info') {
    const container = document.getElementById('admin-toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `admin-toast is-${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  function openModal({ title, badge, badgeClass, maxWidth, html }) {
    const modal = document.getElementById('admin-modal');
    const card = document.getElementById('admin-modal-card');
    const titleEl = document.getElementById('admin-modal-title');
    const badgeEl = document.getElementById('admin-modal-badge');
    const bodyEl = document.getElementById('admin-modal-body');
    if (!modal || !bodyEl) return null;

    card.className = `scut-modal-glass rounded-2xl w-full ${maxWidth || 'max-w-3xl'} overflow-hidden text-[#f1f5f9]`;
    titleEl.textContent = title || '操作';
    if (badge) {
      badgeEl.textContent = badge;
      badgeEl.className = badgeClass || 'admin-badge is-finished';
    } else {
      badgeEl.className = 'hidden';
    }
    bodyEl.innerHTML = html || '';
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    return bodyEl;
  }

  function closeModal() {
    const modal = document.getElementById('admin-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  function updatePwdBanner() {
    const banner = document.getElementById('default-pwd-banner');
    const show = Boolean(ctx.user && ctx.user.usingDefaultPassword && !pwdBannerDismissed);
    if (banner) banner.classList.toggle('hidden', !show);
    document.body.classList.toggle('has-pwd-banner', show);
  }

  function showLoginModal() {
    const modal = document.getElementById('login-modal');
    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      document.getElementById('login-username')?.focus();
    }
    document.getElementById('admin-user-chip')?.classList.add('hidden');
  }

  function hideLoginModal() {
    const modal = document.getElementById('login-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  }

  function openChangePasswordModal() {
    const body = openModal({
      title: '修改管理员密码',
      maxWidth: 'max-w-md',
      html: `
        <form id="pwd-change-form" class="space-y-3.5">
          <div>
            <label class="admin-label">当前密码</label>
            <input id="cp-old" type="password" class="admin-input" required autocomplete="current-password" />
          </div>
          <div>
            <label class="admin-label">新密码（至少 6 位）</label>
            <input id="cp-new" type="password" class="admin-input" required minlength="6" autocomplete="new-password" />
          </div>
          <div>
            <label class="admin-label">确认新密码</label>
            <input id="cp-confirm" type="password" class="admin-input" required minlength="6" autocomplete="new-password" />
          </div>
          <div id="cp-error" class="admin-form-error hidden"></div>
          <div class="flex justify-end gap-2 pt-2 border-t border-white/10">
            <button type="button" class="admin-btn" id="cp-cancel">取消</button>
            <button type="submit" class="admin-btn admin-btn--primary">确认修改</button>
          </div>
        </form>
      `
    });

    body.querySelector('#cp-cancel')?.addEventListener('click', closeModal);
    body.querySelector('#pwd-change-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = body.querySelector('#cp-error');
      errEl.classList.add('hidden');
      const cur = body.querySelector('#cp-old').value;
      const next = body.querySelector('#cp-new').value;
      const confirm = body.querySelector('#cp-confirm').value;
      if (next !== confirm) {
        errEl.textContent = '两次输入的新密码不一致';
        errEl.classList.remove('hidden');
        return;
      }
      try {
        const res = await api.changePassword(cur, next);
        ctx.user = res.user || { ...ctx.user, usingDefaultPassword: false };
        updatePwdBanner();
        closeModal();
        toast('管理员密码已更新', 'success');
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });
  }

  function renderEventSelector() {
    const valEl = document.getElementById('admin-event-value');
    const menuEl = document.getElementById('admin-event-menu');
    if (!ctx.events.length) {
      if (valEl) valEl.textContent = '无赛事';
      if (menuEl) menuEl.innerHTML = '';
      return;
    }
    const active = ctx.events.find(ev => Number(ev.id) === Number(ctx.eventId)) || ctx.events[0];
    ctx.eventId = active.id;
    if (valEl) valEl.textContent = `${active.season || active.year || '2027'} · ${active.zone || active.name}`;
    if (menuEl) {
      menuEl.innerHTML = ctx.events.map(ev => {
        const selected = Number(ev.id) === Number(active.id);
        return `
          <button type="button"
                  data-event-id="${esc(ev.id)}"
                  role="option"
                  aria-selected="${selected}"
                  class="scut-select-option${selected ? ' is-selected' : ''}">
            <span class="scut-option-overlay" aria-hidden="true"></span>
            <span class="relative z-[1]">${esc(ev.season || ev.year || '')} ${esc(ev.zone || ev.name)}</span>
          </button>
        `;
      }).join('');
    }
  }

  async function reloadEvents() {
    const resp = await api.getEvents();
    ctx.events = Array.isArray(resp.events) ? resp.events : (Array.isArray(resp) ? resp : []);
    if (!ctx.eventId && ctx.events.length) ctx.eventId = ctx.events[0].id;
    renderEventSelector();
  }

  function switchTab(tabName, opts = {}) {
    ctx.activeTab = tabName;
    document.querySelectorAll('#admin-tabs .nav-tab').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.admin-panel').forEach(panel => {
      panel.classList.toggle('is-active', panel.id === `admin-panel-${tabName}`);
    });
    const mod = window.AdminApp[tabName];
    if (mod && typeof mod.render === 'function') {
      mod.render(ctx, opts);
    }
  }

  async function bootstrapAfterLogin(user) {
    ctx.user = user;
    hideLoginModal();
    const chip = document.getElementById('admin-user-chip');
    const nameEl = document.getElementById('admin-user-name');
    if (nameEl) nameEl.textContent = user.username || 'admin';
    if (chip) chip.classList.remove('hidden');
    updatePwdBanner();

    try {
      await reloadEvents();
      switchTab(ctx.activeTab || 'dashboard');
    } catch (err) {
      toast(`初始化后台数据失败：${err.message}`, 'error');
    }
  }

  function bindGlobalEvents() {
    // Tabs
    document.getElementById('admin-tabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-tab[data-tab]');
      if (!btn) return;
      switchTab(btn.dataset.tab);
    });

    // Event dropdown
    const wrap = document.getElementById('admin-event-wrap');
    const btn = document.getElementById('admin-event-btn');
    const menu = document.getElementById('admin-event-menu');
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = !wrap.classList.contains('is-open');
      wrap.classList.toggle('is-open', open);
      btn.setAttribute('aria-expanded', String(open));
    });
    menu?.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-event-id]');
      if (!opt) return;
      ctx.eventId = Number(opt.dataset.eventId);
      wrap.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      renderEventSelector();
      switchTab(ctx.activeTab);
    });
    document.addEventListener('click', () => {
      wrap?.classList.remove('is-open');
      btn?.setAttribute('aria-expanded', 'false');
    });

    // Modal close
    document.getElementById('admin-modal-close')?.addEventListener('click', closeModal);
    document.getElementById('admin-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'admin-modal') closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    // Login form
    document.getElementById('login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('login-error');
      const submitBtn = document.getElementById('login-submit-btn');
      errEl.classList.add('hidden');
      submitBtn.disabled = true;
      try {
        const username = document.getElementById('login-username').value.trim();
        const password = document.getElementById('login-password').value;
        const res = await api.login(username, password);
        if (res.token) api.setToken(res.token);
        document.getElementById('login-password').value = '';
        toast(`欢迎回来，${res.user?.username || username}`, 'success');
        await bootstrapAfterLogin(res.user);
      } catch (err) {
        errEl.textContent = err.message || '账号或密码错误';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    });

    // Logout & Change password
    document.getElementById('admin-logout-btn')?.addEventListener('click', async () => {
      try {
        await api.logout();
      } catch (_) {}
      api.setToken('');
      ctx.user = null;
      updatePwdBanner();
      showLoginModal();
      toast('已安全退出', 'info');
    });
    document.getElementById('admin-pwd-btn')?.addEventListener('click', openChangePasswordModal);
    document.getElementById('banner-change-pwd-btn')?.addEventListener('click', openChangePasswordModal);
    document.getElementById('banner-dismiss-pwd-btn')?.addEventListener('click', () => {
      pwdBannerDismissed = true;
      updatePwdBanner();
    });

    api.setUnauthorizedHandler(() => {
      api.setToken('');
      ctx.user = null;
      updatePwdBanner();
      showLoginModal();
    });
  }

  async function init() {
    bindGlobalEvents();
    try {
      const me = await api.me();
      if (me && me.user) {
        await bootstrapAfterLogin(me.user);
        return;
      }
    } catch (_) {
      // not logged in
    }
    showLoginModal();
  }

  window.AdminApp.esc = esc;
  window.AdminApp.fmtTime = fmtTime;
  window.AdminApp.toast = toast;
  window.AdminApp.openModal = openModal;
  window.AdminApp.closeModal = closeModal;
  window.AdminApp.switchTab = switchTab;
  window.AdminApp.reloadEvents = reloadEvents;

  init();
})();
