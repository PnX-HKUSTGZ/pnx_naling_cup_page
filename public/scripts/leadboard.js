/* ============================================================================
 * 文件：scripts/leadboard.js
 * 用途：公开大屏（/leadboard）实时数据轮询、大比分与每局四区小分渲染、
 *       分数变动脉冲动效与顶部隐藏导播控制条（M 切场 / F 全屏）。
 * ============================================================================ */
(function () {
  const POLL_MS = 1500;
  const STATUS_TEXT = {
    upcoming: '未开始',
    live: '进行中 LIVE',
    pending_review: '待复核',
    finished: '已结束'
  };
  const MODE_TEXT = {
    url_pinned: '模式：URL 已锁定场次',
    admin_featured: '模式：跟随后台「投大屏」指定',
    auto_live: '模式：自动跟随进行中比赛',
    auto_latest: '模式：自动展示最近完赛场次',
    auto_upcoming: '模式：自动展示下一场待开赛',
    standby: '模式：待机等待中'
  };

  let eventIdParam = '';
  let matchParam = '';
  let lastVersion = '';
  let lastRenderKey = '';
  let lastMatchId = null;
  let prevScoreMap = new Map();
  let hideBarTimer = null;
  let isFetching = false;

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function readUrlParams() {
    const params = new URLSearchParams(window.location.search);
    eventIdParam = (params.get('eventId') || '').trim();
    matchParam = (params.get('match') || '').trim();
  }

  function syncUrl() {
    try {
      const url = new URL(window.location.href);
      if (eventIdParam) url.searchParams.set('eventId', eventIdParam);
      else url.searchParams.delete('eventId');
      if (matchParam) url.searchParams.set('match', matchParam);
      else url.searchParams.delete('match');
      window.history.replaceState(null, '', url.pathname + url.search);
    } catch (_) {}
  }

  function renderLogo(team) {
    const hasTeam = Boolean(team && team.dbId);
    const cls = hasTeam ? 'team-card-logo lb-team-logo' : 'team-card-logo lb-team-logo is-tbd';
    const tc = window.ScheduleApp && window.ScheduleApp.teamCard;
    if (tc && tc.renderTeamLogo) {
      return tc.renderTeamLogo(hasTeam ? team : null, {
        className: cls,
        ...(hasTeam ? {} : { text: '?' })
      });
    }
    const fallbackText = hasTeam ? String(team.code || team.name || '?').slice(0, 2).toUpperCase() : '?';
    return '<span class="team-logo ' + cls + '" aria-hidden="true">' + esc(fallbackText) + '</span>';
  }

  function fmtNum(v) {
    if (v === null || v === undefined) return '–';
    const n = Number(v);
    if (!Number.isFinite(n)) return '–';
    return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)));
  }

  function buildApiUrl() {
    const params = new URLSearchParams();
    if (matchParam) params.set('match', matchParam);
    const qs = params.toString();
    if (eventIdParam) return `/api/public/events/${encodeURIComponent(eventIdParam)}/leadboard${qs ? '?' + qs : ''}`;
    return `/api/public/leadboard${qs ? '?' + qs : ''}`;
  }

  function renderHero(match) {
    const heroEl = document.getElementById('lb-hero');
    if (!heroEl) return;
    if (!match) {
      heroEl.innerHTML = '<div class="lb-standby"><div class="lb-standby-title">赛事准备中</div><div class="lb-standby-sub">当前暂无待展示场次，开赛后将自动切换</div></div>';
      return;
    }

    const isFinished = match.status === 'finished';
    const redLoser = isFinished && match.winnerSide === 'blue';
    const blueLoser = isFinished && match.winnerSide === 'red';
    const redWin = isFinished && match.winnerSide === 'red';
    const blueWin = isFinished && match.winnerSide === 'blue';

    const sideBadges = (sideObj, isWin) => {
      const items = [];
      if (isWin) items.push('<span class="lb-mini-badge is-win-crown">★ 胜方</span>');
      if (sideObj.visionMaxCode) items.push('<span class="lb-mini-badge is-vision">视觉最高 ' + esc(sideObj.visionMaxCode) + '</span>');
      if (sideObj.totalYellowCards > 0) items.push('<span class="lb-mini-badge is-yellow">黄牌 ×' + esc(sideObj.totalYellowCards) + '</span>');
      if (sideObj.anyForfeit) items.push('<span class="lb-mini-badge is-forfeit">红牌/判负</span>');
      return items.join('');
    };

    const winPips = (wins, needed, side) => {
      const count = Math.max(1, Number(needed || 1));
      const lit = Math.max(0, Number(wins || 0));
      let out = '<span class="lb-win-pips" aria-label="已胜局数">';
      for (let i = 0; i < count; i += 1) {
        out += '<span class="lb-pip' + (i < lit ? (' is-lit-' + side) : '') + '"></span>';
      }
      return out + '</span>';
    };

    const redBigCls = 'lb-digit-red' + (redLoser || match.redScore === null ? ' lb-digit-muted' : '');
    const blueBigCls = 'lb-digit-blue' + (blueLoser || match.blueScore === null ? ' lb-digit-muted' : '');

    heroEl.innerHTML =
      '<div class="lb-team-panel is-red' + (redLoser ? ' is-loser' : '') + '">' +
        '<div class="lb-team-ghost" aria-hidden="true">' + esc(match.red.code || 'RED') + '</div>' +
        '<div class="lb-team-main">' +
          renderLogo(match.red) +
          '<div class="lb-team-info">' +
            '<div class="lb-side-row"><span class="lb-side-tag is-red">RED SIDE</span>' + winPips(match.redScore, match.winsNeeded, 'red') + '</div>' +
            '<div class="lb-team-name" title="' + esc(match.red.name) + '">' + esc(match.red.name) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="lb-team-badges">' + sideBadges(match.red, redWin) + '</div>' +
      '</div>' +

      '<div class="lb-center-score">' +
        '<div class="lb-score-kicker">MATCH SCORE</div>' +
        '<div class="lb-big-digits">' +
          '<span class="' + redBigCls + '" data-pulse-key="match-red">' + esc(match.redScore === null ? '–' : match.redScore) + '</span>' +
          '<span class="lb-digit-colon">:</span>' +
          '<span class="' + blueBigCls + '" data-pulse-key="match-blue">' + esc(match.blueScore === null ? '–' : match.blueScore) + '</span>' +
        '</div>' +
        '<div class="lb-score-sub">' + esc(match.boFormat) + ' · 先胜 ' + esc(match.winsNeeded) + ' 局' + (match.timeSlot ? ' · ' + esc(match.timeSlot) : '') + '</div>' +
      '</div>' +

      '<div class="lb-team-panel is-blue' + (blueLoser ? ' is-loser' : '') + '">' +
        '<div class="lb-team-ghost" aria-hidden="true">' + esc(match.blue.code || 'BLUE') + '</div>' +
        '<div class="lb-team-main">' +
          renderLogo(match.blue) +
          '<div class="lb-team-info">' +
            '<div class="lb-side-row"><span class="lb-side-tag is-blue">BLUE SIDE</span>' + winPips(match.blueScore, match.winsNeeded, 'blue') + '</div>' +
            '<div class="lb-team-name" title="' + esc(match.blue.name) + '">' + esc(match.blue.name) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="lb-team-badges">' + sideBadges(match.blue, blueWin) + '</div>' +
      '</div>';
  }

  function renderGameFlags(sideObj, side) {
    if (!sideObj) return '';
    const chips = [];
    if (sideObj.specPenaltyPct > 0) chips.push('<span class="lb-flag-chip is-warn">检录 -' + esc(sideObj.specPenaltyPct) + '%</span>');
    if (sideObj.yellowCards > 0) chips.push('<span class="lb-flag-chip is-warn">黄牌 ×' + esc(sideObj.yellowCards) + '</span>');
    if (sideObj.forfeited) chips.push('<span class="lb-flag-chip is-danger">判负</span>');
    if (sideObj.manualAdjust) chips.push('<span class="lb-flag-chip is-warn">调整 ' + (sideObj.manualAdjust > 0 ? '+' : '') + esc(sideObj.manualAdjust) + '</span>');
    return '<div class="lb-flag-side is-' + side + '">' + chips.join('') + '</div>';
  }

  function renderGames(match, games) {
    const gamesEl = document.getElementById('lb-games');
    if (!gamesEl) return;
    if (!match || !Array.isArray(games) || !games.length) {
      gamesEl.style.gridTemplateColumns = '1fr';
      gamesEl.innerHTML = '';
      return;
    }

    const isBo1 = games.length === 1;
    gamesEl.style.gridTemplateColumns = `repeat(${games.length}, minmax(0, 1fr))`;

    gamesEl.innerHTML = games.map(g => {
      const winCls = g.status === 'finished' && (g.winnerSide === 'red' || g.winnerSide === 'blue') ? (' is-win-' + g.winnerSide) : '';
      const cardCls = 'lb-game-card is-' + esc(g.status || 'upcoming') + winCls + (isBo1 ? ' is-bo1' : '');
      const statusText = STATUS_TEXT[g.status] || g.status;
      if (!g.saved || !g.red || !g.blue) {
        return '<article class="' + cardCls + '">' +
          '<div class="lb-game-head">' +
            '<span class="lb-game-title">GAME ' + esc(g.gameNo) + ' · 第 ' + esc(g.gameNo) + ' 局</span>' +
            '<span class="lb-game-status is-upcoming">' + esc(statusText) + '</span>' +
          '</div>' +
          '<div class="lb-game-score-empty">STANDBY · — : —</div>' +
        '</article>';
      }

      const isFin = g.status === 'finished';
      const rMuted = isFin && g.winnerSide === 'blue';
      const bMuted = isFin && g.winnerSide === 'red';
      const rCls = 'lb-digit-red' + (rMuted ? ' lb-digit-muted' : '');
      const bCls = 'lb-digit-blue' + (bMuted ? ' lb-digit-muted' : '');
      const totalPts = Number(g.red.finalScore || 0) + Number(g.blue.finalScore || 0);
      const redShare = totalPts > 0 ? Math.round((Number(g.red.finalScore || 0) / totalPts) * 100) : 50;
      const blueShare = 100 - redShare;

      const zoneDefs = [
        { key: 'simpleScore', label: isBo1 ? '简单兑换区' : '简单' },
        { key: 'visionScore', label: isBo1 ? '视觉自动兑换区' : '视觉', vision: true },
        { key: 'stepScore', label: isBo1 ? '台阶兑换区' : '台阶' },
        { key: 'pegScore', label: isBo1 ? '插杆兑换区' : '插杆' }
      ];

      const zonesHtml = zoneDefs.map(z => {
        const rv = Number(g.red[z.key] || 0);
        const bv = Number(g.blue[z.key] || 0);
        const rLv = z.vision && g.red.visionMaxCode ? '<span class="lb-zone-lv">' + esc(g.red.visionMaxCode) + '</span>' : '';
        const bLv = z.vision && g.blue.visionMaxCode ? '<span class="lb-zone-lv">' + esc(g.blue.visionMaxCode) + '</span>' : '';
        if (isBo1) {
          const maxV = Math.max(rv, bv, 1);
          const rPct = Math.round((rv / maxV) * 100);
          const bPct = Math.round((bv / maxV) * 100);
          return '<div class="lb-zone-row">' +
            '<span class="lb-zone-val is-red">' + fmtNum(rv) + rLv + '</span>' +
            '<div class="lb-bar-track is-red"><div class="lb-bar-fill is-red" style="width:' + rPct + '%"></div></div>' +
            '<span class="lb-zone-label">' + esc(z.label) + '</span>' +
            '<div class="lb-bar-track is-blue"><div class="lb-bar-fill is-blue" style="width:' + bPct + '%"></div></div>' +
            '<span class="lb-zone-val is-blue">' + bLv + fmtNum(bv) + '</span>' +
          '</div>';
        }
        return '<div class="lb-zone-row">' +
          '<span class="lb-zone-val is-red">' + fmtNum(rv) + rLv + '</span>' +
          '<span class="lb-zone-label">' + esc(z.label) + '</span>' +
          '<span class="lb-zone-val is-blue">' + bLv + fmtNum(bv) + '</span>' +
        '</div>';
      }).join('');

      return '<article class="' + cardCls + '">' +
        '<div class="lb-game-head">' +
          '<span class="lb-game-title">GAME ' + esc(g.gameNo) + ' · 第 ' + esc(g.gameNo) + ' 局</span>' +
          '<span class="lb-game-status is-' + esc(g.status) + '">' + esc(statusText) + '</span>' +
        '</div>' +
        '<div class="lb-game-score-row">' +
          '<span class="' + rCls + '" data-pulse-key="g' + g.gameNo + '-red">' + fmtNum(g.red.finalScore) + '</span>' +
          '<span class="lb-digit-colon">:</span>' +
          '<span class="' + bCls + '" data-pulse-key="g' + g.gameNo + '-blue">' + fmtNum(g.blue.finalScore) + '</span>' +
        '</div>' +
        '<div class="lb-tug-bar" aria-hidden="true"><div class="lb-tug-red" style="width:' + redShare + '%"></div><div class="lb-tug-blue" style="width:' + blueShare + '%"></div></div>' +
        '<div class="lb-zones-grid">' + zonesHtml + '</div>' +
        '<div class="lb-game-flags">' + renderGameFlags(g.red, 'red') + renderGameFlags(g.blue, 'blue') + '</div>' +
      '</article>';
    }).join('');
  }

  function applyScorePulses(match, games) {
    const nextMap = new Map();
    if (match) {
      nextMap.set('match-red', String(match.redScore));
      nextMap.set('match-blue', String(match.blueScore));
    }
    (games || []).forEach(g => {
      if (g.saved && g.red && g.blue) {
        nextMap.set('g' + g.gameNo + '-red', String(g.red.finalScore));
        nextMap.set('g' + g.gameNo + '-blue', String(g.blue.finalScore));
      }
    });

    const sameMatch = match && lastMatchId === match.dbId;
    if (sameMatch) {
      nextMap.forEach((val, key) => {
        if (prevScoreMap.has(key) && prevScoreMap.get(key) !== val) {
          const el = document.querySelector('[data-pulse-key="' + key + '"]');
          if (el) {
            el.classList.remove('lb-pulse');
            void el.offsetWidth;
            el.classList.add('lb-pulse');
          }
        }
      });
    }
    prevScoreMap = nextMap;
    lastMatchId = match ? match.dbId : null;
  }

  function updateControlBar(data) {
    const select = document.getElementById('lb-match-select');
    const hint = document.getElementById('lb-mode-hint');
    if (hint) hint.textContent = MODE_TEXT[data.mode] || '';
    if (!select) return;
    const isFocused = document.activeElement === select;
    if (isFocused) return;

    const currentCode = data.match ? data.match.matchCode : '';
    const options = ['<option value="">— 跟随后台指定 / 自动跟随 —</option>'];
    (data.matchList || []).forEach(m => {
      const score = m.redScore !== null && m.blueScore !== null ? ` [${m.redScore}:${m.blueScore}]` : '';
      const featuredMark = data.event && data.event.featuredMatchId === m.dbId ? '★ ' : '';
      const statusShort = m.status === 'live' ? '● ' : '';
      const label = `${featuredMark}${statusShort}${m.matchCode} (${m.boFormat}) ${m.redName} vs ${m.blueName}${score}`;
      const selected = matchParam && (matchParam.toUpperCase() === String(m.matchCode).toUpperCase() || matchParam === String(m.dbId));
      options.push('<option value="' + esc(m.matchCode) + '"' + (selected ? ' selected' : '') + '>' + esc(label) + '</option>');
    });
    select.innerHTML = options.join('');
    if (!matchParam && currentCode) {
      select.value = '';
    }
  }

  function renderAll(data) {
    const ev = data.event || {};
    const match = data.match;
    const subEl = document.getElementById('lb-event-sub');
    const titleEl = document.getElementById('lb-event-title');
    if (subEl) subEl.textContent = `${ev.season || '2027'} · ${ev.zone || '校内赛'}`;
    if (titleEl) titleEl.textContent = ev.name || 'hkustgz PnX 校内赛';

    const codeEl = document.getElementById('lb-match-code');
    const stageEl = document.getElementById('lb-stage-name');
    const boEl = document.getElementById('lb-bo-pill');
    const statusEl = document.getElementById('lb-status-pill');

    if (match) {
      if (codeEl) codeEl.textContent = match.matchCode;
      if (stageEl) stageEl.textContent = match.stageName || match.stageCode;
      if (boEl) boEl.textContent = match.boFormat;
      if (statusEl) {
        statusEl.textContent = STATUS_TEXT[match.status] || match.status;
        statusEl.className = 'lb-status-pill is-' + (match.status || 'upcoming');
      }
      document.title = `${match.matchCode} (${match.redScore ?? '–'}:${match.blueScore ?? '–'}) · 实时比分大屏`;
    } else {
      if (codeEl) codeEl.textContent = 'STANDBY';
      if (stageEl) stageEl.textContent = '等待开赛';
      if (boEl) boEl.textContent = '—';
      if (statusEl) {
        statusEl.textContent = '待机中';
        statusEl.className = 'lb-status-pill is-upcoming';
      }
    }

    const footerTimeEl = document.getElementById('lb-footer-time');
    if (footerTimeEl) {
      footerTimeEl.textContent = match
        ? `${match.dateKey || ''} ${match.timeSlot || ''} · ${MODE_TEXT[data.mode] || 'LIVE ARENA DISPLAY'}`.trim()
        : (MODE_TEXT[data.mode] || 'LIVE ARENA DISPLAY');
    }

    renderHero(match);
    renderGames(match, data.games || []);
    applyScorePulses(match, data.games || []);
    updateControlBar(data);
  }

  async function poll(force = false) {
    if (isFetching) return;
    isFetching = true;
    const syncDot = document.getElementById('lb-sync-dot');
    try {
      const res = await fetch(buildApiUrl(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (syncDot) {
        syncDot.className = 'lb-sync-dot is-ok';
        syncDot.title = '实时同步正常 · ' + (data.serverTime || '');
      }
      const renderKey = `${data.version}|${data.mode}|${data.match ? data.match.dbId : 'none'}`;
      if (force || renderKey !== lastRenderKey || data.version !== lastVersion) {
        lastVersion = data.version || '';
        lastRenderKey = renderKey;
        renderAll(data);
      }
    } catch (_) {
      if (syncDot) {
        syncDot.className = 'lb-sync-dot is-warn';
        syncDot.title = '网络重连中，保留上一帧画面';
      }
    } finally {
      isFetching = false;
    }
  }

  function showControlBar(autoHide = true) {
    const bar = document.getElementById('lb-control-bar');
    if (!bar) return;
    bar.classList.add('is-visible');
    if (hideBarTimer) clearTimeout(hideBarTimer);
    if (autoHide) {
      hideBarTimer = setTimeout(() => {
        const select = document.getElementById('lb-match-select');
        if (bar.matches(':hover') || document.activeElement === select) return;
        bar.classList.remove('is-visible');
      }, 3200);
    }
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function bindControls() {
    const bar = document.getElementById('lb-control-bar');
    const select = document.getElementById('lb-match-select');
    const autoBtn = document.getElementById('lb-auto-btn');
    const fsBtn = document.getElementById('lb-fullscreen-btn');
    const corner = document.getElementById('lb-corner-trigger');

    document.addEventListener('mousemove', e => {
      if (e.clientY <= 48) showControlBar(true);
    });
    bar?.addEventListener('mouseleave', () => showControlBar(true));
    corner?.addEventListener('click', () => {
      if (bar?.classList.contains('is-visible')) bar.classList.remove('is-visible');
      else showControlBar(true);
    });

    select?.addEventListener('change', () => {
      matchParam = select.value.trim();
      syncUrl();
      lastRenderKey = '';
      poll(true);
    });

    autoBtn?.addEventListener('click', () => {
      matchParam = '';
      syncUrl();
      lastRenderKey = '';
      poll(true);
    });

    fsBtn?.addEventListener('click', toggleFullscreen);

    document.addEventListener('keydown', e => {
      if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        if (bar?.classList.contains('is-visible')) bar.classList.remove('is-visible');
        else showControlBar(false);
      } else if (e.key === 'Escape') {
        bar?.classList.remove('is-visible');
      }
    });
  }

  readUrlParams();
  bindControls();
  poll(true);
  setInterval(() => poll(false), POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) poll(false);
  });
})();
