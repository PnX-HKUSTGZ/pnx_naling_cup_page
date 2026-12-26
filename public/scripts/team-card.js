/* ============================================================================
 * 文件：scripts/team-card.js
 * 用途：提供无边框队伍标识 HTML 渲染器与统一队徽接口 renderTeamLogo()
 *       （胜率展示、跨页面队伍高亮与底部队伍浮窗均已移除）。
 * 启用时机：在 state.js 之后第 3 个加载，挂载到 window.ScheduleApp.teamCard；
 *           赛程表、积分榜、关键数据榜单、树状赛程表及保留的战队分析弹窗
 *           均调用本模块的 renderTeamLogo() 统一渲染队徽；战队分析弹窗使用 renderTeamCard()。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};

  /**
   * 读取队伍队徽图片地址：统一以 team.logo 作为唯一队徽图片接口。
   * 仅接受非空字符串（相对路径 / 绝对 URL / data URL）；空串、缺省或其它类型视为未配置，走默认占位符。
   * 启用时机：renderTeamLogo() 每次渲染队徽时读取；未配置时不创建 img、不发起图片请求。
   */
  function getTeamLogoSrc(team) {
    return team && typeof team.logo === 'string' ? team.logo.trim() : '';
  }

  /**
   * 生成默认队徽占位文案：沿用当前规则，取队伍 code（缺省用 name）前两位大写字母；无队伍信息时返回 '?'。
   * 启用时机：renderTeamLogo() 未配置 team.logo、或队徽图片加载失败回退到默认占位时使用。
   */
  function getTeamLogoPlaceholder(team) {
    const text = team && (team.code || team.name);
    return text ? String(text).slice(0, 2).toUpperCase() : '?';
  }

  /**
   * 转义队徽图片地址中的 HTML 属性特殊字符，避免包含引号/尖括号的 URL 破坏模板。
   * 启用时机：renderTeamLogo() 输出 <img src="..."> 时对 team.logo 的值调用。
   */
  function escapeLogoAttr(value) {
    return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /**
   * 统一队徽接口（所有视图共用）：返回带 .team-logo 标记的徽章 HTML。
   * - team.logo 为空或缺省：显示当前默认占位徽章（圆形底 + code/name 前两位大写），与改造前外观一致。
   * - team.logo 非空：输出 1:1 正方形图片 .team-logo-img（object-fit: cover 不拉伸），并保留占位文字作为回退；
   *   若图片加载失败，全局 error 捕获监听会移除 img 与 has-logo-image 类，自动显示默认占位徽章。
   * - options.className：场景/尺寸类名（默认 'team-card-logo'；树状槽位传 'scut-slot-logo'，可按原逻辑附 is-tbd）。
   * - options.text：可选占位文案覆盖（缺省按 getTeamLogoPlaceholder(team) 生成）。
   * 启用时机：renderTeamCard() 以及 bracket.js 的 buildSlotHtml() / buildResultSlotHtml() 每次渲染时调用。
   */
  function renderTeamLogo(team, options = {}) {
    const className = options.className || 'team-card-logo';
    const placeholder = options.text || getTeamLogoPlaceholder(team);
    const src = getTeamLogoSrc(team);
    if (!src) {
      return `<span class="team-logo ${className}" aria-hidden="true">${placeholder}</span>`;
    }
    return `<span class="team-logo ${className} has-logo-image" aria-hidden="true">` +
      `<img class="team-logo-img" src="${escapeLogoAttr(src)}" alt="" loading="lazy" decoding="async">` +
      `<span class="team-logo-placeholder">${placeholder}</span></span>`;
  }

  /**
   * 渲染无边框队伍标识 HTML（统一队徽 + 队名）。
   * 胜率块、积分/比分块、辅助代码与卡片边框已整体移除，队伍信息只保留队名。
   * 启用时机：保留的战队分析弹窗渲染队伍标识时调用。
   */
  function renderTeamCard(team) {
    return `
      <div class="team-card" aria-label="${team.name || '待定'}">
        ${renderTeamLogo(team, { className: 'team-card-logo' })}
        <span class="team-card-copy">
          <span class="team-card-name">${team.name || '待定'}</span>
        </span>
      </div>
    `;
  }

  // 队徽图片加载失败回退：图片 error 事件不冒泡，这里在 document 捕获阶段监听；
  // 启用时机：任意 .team-logo-img 因 404/路径无效/网络失败而触发 error 时，移除 has-logo-image 类与 img 元素，
  //           露出内部 .team-logo-placeholder，恢复当前默认占位徽章；正常加载的图片不受影响。
  document.addEventListener('error', (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains('team-logo-img')) return;
    const wrap = img.closest('.team-logo');
    if (wrap) wrap.classList.remove('has-logo-image');
    img.remove();
  }, true);

  // 原 updateFocusDock() / applyTeamHighlight() 已随底部队伍浮窗与跨页高亮一起移除：
  // 启用时机：不再启用；赛程表、积分榜、数据榜单不会再因悬停或点击队伍而增亮、描边、淡化或滚出操作浮窗。
  window.ScheduleApp.teamCard = {
    renderTeamLogo,
    renderTeamCard
  };
})();
