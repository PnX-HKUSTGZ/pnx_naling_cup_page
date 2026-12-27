/* ============================================================================
 * 文件：scripts/admin/scoring.js
 * 用途：后台「比赛录分」面板。
 *       小局总览为严格只读视图；点击红方/蓝方「录分」按钮弹出独立分区录入弹窗，
 *       支持按分区（简单/视觉/台阶/插杆/检录/判罚）原子提交，其中四个兑换区默认为
 *       增量修改（可切换覆盖），检录与判罚仅支持覆盖修改，避免多人同时录分冲突。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};
  const api = window.AdminApp.api;

  const STATUS_TEXT = { upcoming: '未开始', live: '进行中', pending_review: '待复核', finished: '已结束' };
  const ORES = ['golf', 'sandbag', 'energy'];
  const ORE_LABELS = { golf: '高尔夫球', sandbag: '沙包', energy: '能量单元' };
  const ZONES = ['simple', 'vision', 'step', 'peg'];
  const ZONE_LABELS = { simple: '简单兑换区', vision: '视觉自动兑换区', step: '台阶兑换区', peg: '插杆兑换区' };
  const SECTIONS = [
    { key: 'simple', label: '简单兑换区', isExchange: true },
    { key: 'vision', label: '视觉自动兑换区', isExchange: true },
    { key: 'step', label: '台阶兑换区', isExchange: true },
    { key: 'peg', label: '插杆兑换区', isExchange: true },
    { key: 'inspection', label: '检录', isExchange: false },
    { key: 'penalty', label: '判罚', isExchange: false }
  ];
  const DEFAULT_CONFIG = {
    zones: {
      simple: { label: '简单兑换区', multiplier: 0.5, simpleModeMultiplier: 0.5, requiresUnlock: false, ores: { golf: 15, sandbag: 30, energy: 50 } },
      vision: { label: '视觉自动兑换区', multiplier: 1, simpleModeMultiplier: 1, requiresUnlock: false, ores: { golf: 15, sandbag: 30, energy: 50 } },
      step: { label: '台阶兑换区', multiplier: 1.5, simpleModeMultiplier: 1, requiresUnlock: false, ores: { golf: 15, sandbag: 30, energy: 50 } },
      peg: { label: '插杆兑换区', multiplier: 2, simpleModeMultiplier: 1, requiresUnlock: false, ores: { golf: 0, sandbag: 0, energy: 50 } }
    },
    penalties: { yellowCardRatio: 0.3, redCardYellowThreshold: 3, maxWeightKg: 4, maxDimMm: 400 }
  };

  let filters = { stage: '', date: '', status: '' };
  let lastMatches = [];

  function esc(value) { return window.AdminApp.esc(value); }
  function numberValue(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : (fallback === undefined ? 0 : fallback);
  }
  function intValue(value) { return Math.round(numberValue(value, 0)); }
  function quantityValue(value) { return Math.max(0, intValue(value)); }
  function fmtTime(value) {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    const pad = n => String(n).padStart(2, '0');
    return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
  }
  function mergeConfig(raw) {
    const source = raw || {};
    const config = { zones: {}, penalties: {} };
    ZONES.forEach(zone => {
      const sourceZone = source.zones && source.zones[zone] ? source.zones[zone] : {};
      const baseZone = DEFAULT_CONFIG.zones[zone];
      config.zones[zone] = {
        label: sourceZone.label || baseZone.label,
        multiplier: Math.max(0, numberValue(sourceZone.multiplier, baseZone.multiplier)),
        simpleModeMultiplier: Math.max(0, numberValue(sourceZone.simpleModeMultiplier, baseZone.simpleModeMultiplier)),
        requiresUnlock: false,
        ores: {}
      };
      ORES.forEach(ore => {
        config.zones[zone].ores[ore] = Math.max(0, numberValue(sourceZone.ores && sourceZone.ores[ore], baseZone.ores[ore]));
      });
    });
    config.penalties = {
      yellowCardRatio: Math.min(1, Math.max(0, numberValue(source.penalties && source.penalties.yellowCardRatio, DEFAULT_CONFIG.penalties.yellowCardRatio))),
      redCardYellowThreshold: Math.max(1, Math.round(numberValue(source.penalties && source.penalties.redCardYellowThreshold, DEFAULT_CONFIG.penalties.redCardYellowThreshold))),
      maxWeightKg: Math.max(0.1, numberValue(source.penalties && source.penalties.maxWeightKg, DEFAULT_CONFIG.penalties.maxWeightKg)),
      maxDimMm: Math.max(1, numberValue(source.penalties && source.penalties.maxDimMm, DEFAULT_CONFIG.penalties.maxDimMm))
    };
    return config;
  }
  function renderLogo(name, code, logo) {
    const teamCard = window.ScheduleApp && window.ScheduleApp.teamCard;
    return teamCard && teamCard.renderTeamLogo ? teamCard.renderTeamLogo({ name, code, logo: logo || '' }, { className: 'team-card-logo stats-team-logo' }) : '';
  }
  function savedSide(game, side) {
    return game && game[side] ? game[side] : {
      useSimple: false, entries: [], yellowCards: 0, redCard: false,
      weightKg: null, lengthMm: null, widthMm: null, heightMm: null, maxDimMm: null, manualAdjust: 0
    };
  }
  function entryMap(side) {
    const map = new Map();
    (side.entries || []).forEach(entry => {
      map.set(String(entry.zone) + '|' + String(entry.levelCode || '') + '|' + String(entry.oreType), quantityValue(entry.quantity));
    });
    return map;
  }
  function getGame(state, gameNo) {
    return state.games.find(game => Number(game.gameNo) === Number(gameNo)) || {
      gameNo,
      status: 'upcoming',
      resultStatus: 'draft',
      red: savedSide(null, 'red'),
      blue: savedSide(null, 'blue'),
      redFinalScore: 0,
      blueFinalScore: 0,
      winnerSide: null
    };
  }

  function computeSide(input, levels, rawConfig) {
    const config = mergeConfig(rawConfig);
    const levelMap = new Map(levels.map(level => [String(level.code), level]));
    const merged = new Map();
    (input && Array.isArray(input.entries) ? input.entries : []).forEach(entry => {
      const zone = String(entry.zone || '');
      const oreType = String(entry.oreType || entry.ore_type || '');
      const levelCode = zone === 'vision' ? String(entry.levelCode || entry.level_code || '') : '';
      if (!ZONES.includes(zone) || !ORES.includes(oreType) || (zone === 'vision' && !levelMap.has(levelCode))) return;
      const quantity = quantityValue(entry.quantity);
      if (!quantity) return;
      const key = zone + '|' + levelCode + '|' + oreType;
      const old = merged.get(key);
      merged.set(key, { zone, levelCode, oreType, quantity: quantity + (old ? old.quantity : 0) });
    });
    let simpleQuantity = false;
    let visionMaxLevel = 0;
    let visionMaxCode = '';
    merged.forEach(entry => {
      if (entry.zone === 'simple' && config.zones.simple.ores[entry.oreType] > 0) simpleQuantity = true;
      if (entry.zone === 'vision' && config.zones.vision.ores[entry.oreType] > 0) {
        const level = levelMap.get(entry.levelCode);
        const order = level ? (level.order_no === undefined ? level.orderNo : level.order_no) : 0;
        const numericOrder = numberValue(order, 0);
        if (numericOrder > visionMaxLevel) {
          visionMaxLevel = numericOrder;
          visionMaxCode = String((level && level.code) || entry.levelCode || '');
        }
      }
    });
    const useSimple = simpleQuantity;
    const effectiveMultiplier = zone => {
      const zoneConfig = config.zones[zone];
      if (zone === 'simple' || zone === 'vision') return zoneConfig.multiplier;
      return useSimple ? zoneConfig.simpleModeMultiplier : zoneConfig.multiplier;
    };
    const zoneScores = { simple: 0, vision: 0, step: 0, peg: 0 };
    const levelScores = {};
    merged.forEach(entry => {
      const zoneConfig = config.zones[entry.zone];
      const level = entry.zone === 'vision' ? levelMap.get(entry.levelCode) : null;
      const baseValue = numberValue(zoneConfig.ores[entry.oreType], 0);
      const appliedMultiplier = entry.zone === 'vision'
        ? numberValue(level && level.multiplier, 1) * zoneConfig.multiplier
        : effectiveMultiplier(entry.zone);
      const score = Number((entry.quantity * baseValue * appliedMultiplier).toFixed(4));
      zoneScores[entry.zone] += score;
      if (entry.zone === 'vision') {
        levelScores[entry.levelCode] = Number(((levelScores[entry.levelCode] || 0) + score).toFixed(2));
      }
    });
    Object.keys(zoneScores).forEach(zone => { zoneScores[zone] = Number(zoneScores[zone].toFixed(2)); });
    const rawScore = Number((zoneScores.simple + zoneScores.vision + zoneScores.step + zoneScores.peg).toFixed(2));
    const parseDim = value => {
      if (value === '' || value === null || value === undefined) return null;
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const weightKg = parseDim(input && input.weightKg);
    const lengthMm = parseDim(input && input.lengthMm);
    const widthMm = parseDim(input && input.widthMm);
    const heightMm = parseDim(input && input.heightMm);
    const providedDims = [lengthMm, widthMm, heightMm].filter(d => d !== null);
    const maxDimMm = providedDims.length ? Math.max.apply(null, providedDims) : parseDim(input && input.maxDimMm);
    let specPenalty = 0;
    if ((weightKg !== null && weightKg > config.penalties.maxWeightKg) || (maxDimMm !== null && maxDimMm > config.penalties.maxDimMm)) {
      const weightRatio = weightKg === null ? 0 : Math.max(0, (weightKg - config.penalties.maxWeightKg) / config.penalties.maxWeightKg);
      const dimRatio = maxDimMm === null ? 0 : Math.max(0, (maxDimMm - config.penalties.maxDimMm) / config.penalties.maxDimMm);
      specPenalty = Math.min(1, 0.6 * Math.pow(weightRatio, 1.5) + 1.5 * Math.pow(dimRatio, 1.5));
    }
    const yellowCards = quantityValue(input && input.yellowCards);
    const yellowPenalty = Math.min(1, yellowCards * config.penalties.yellowCardRatio);
    const totalPenalty = Math.min(1, specPenalty + yellowPenalty);
    const afterPenalty = Math.floor(rawScore * (1 - totalPenalty) + 0.5);
    const manualAdjust = numberValue(input && input.manualAdjust, 0);
    const finalScore = Math.max(0, Number((afterPenalty + manualAdjust).toFixed(2)));
    const redCard = Boolean(input && input.redCard);
    return {
      useSimple, zoneScores, levelScores, rawScore,
      weightKg, lengthMm, widthMm, heightMm, maxDimMm,
      specPenaltyPct: Number((specPenalty * 100).toFixed(2)),
      yellowCards,
      yellowPenaltyPct: Number((yellowPenalty * 100).toFixed(2)),
      totalPenaltyPct: Number((totalPenalty * 100).toFixed(2)),
      manualAdjust, finalScore,
      forfeited: redCard || yellowCards >= config.penalties.redCardYellowThreshold,
      visionMaxLevel, visionMaxCode, effectiveMultiplier
    };
  }

  function readonlyCell(label, value, valueClass = 'text-white') {
    return '<div class="rounded-md bg-black/25 border border-white/10 px-2.5 py-1.5">' +
      '<div class="text-[10.5px] text-[#8ea5c2]">' + esc(label) + '</div>' +
      '<div class="admin-mono text-sm font-bold mt-0.5 ' + valueClass + '">' + esc(value) + '</div>' +
    '</div>';
  }

  function renderReadOnlySideCard(side, game, levels, config, match, hasBothTeams) {
    const saved = savedSide(game, side);
    const entries = entryMap(saved);
    const calc = computeSide(saved, levels, config);
    const red = side === 'red';
    const border = red ? 'border-red-400/20' : 'border-blue-400/20';
    const teamName = red ? (match.redName || match.redPlaceholder || '待定') : (match.blueName || match.bluePlaceholder || '待定');
    const teamKey = red ? (match.redTeamKey || 'R') : (match.blueTeamKey || 'B');
    const teamLogo = red ? match.redLogo : match.blueLogo;

    const oreDisplayGrid = (zone) => {
      const allowed = zone === 'peg' ? ORES.filter(ore => config.zones.peg.ores[ore] > 0) : ORES;
      if (!allowed.length) return '<div class="text-xs text-[#7e98b8]">当前配置没有可录入矿石</div>';
      return '<div class="grid grid-cols-' + allowed.length + ' gap-2">' +
        allowed.map(ore => readonlyCell(ORE_LABELS[ore], entries.get(zone + '||' + ore) || 0)).join('') +
      '</div>';
    };

    const visionRows = levels.length
      ? levels.map(level => {
          const code = String(level.code || '');
          const name = String(level.name || code);
          const mult = numberValue(level.multiplier, 1);
          return '<tr>' +
            '<td class="whitespace-nowrap"><span class="admin-mono text-[#fbbf24] font-bold">' + esc(code) + '</span><span class="text-xs text-white ml-1">' + esc(name) + '</span></td>' +
            '<td class="admin-mono text-[#60a5fa]">×' + esc(mult) + '</td>' +
            ORES.map(ore => '<td class="admin-mono text-center text-white">' + esc(entries.get('vision|' + code + '|' + ore) || 0) + '</td>').join('') +
            '<td class="admin-mono text-right font-semibold text-white">' + esc(calc.levelScores[code] || 0) + '</td>' +
          '</tr>';
        }).join('')
      : '<tr><td colspan="6" class="text-center py-3 text-xs text-[#7e98b8]">暂无启用的视觉等级</td></tr>';

    const inspectionBadge = calc.maxDimMm !== null
      ? ('max(L,W,H) ' + calc.maxDimMm + 'mm' + (calc.specPenaltyPct > 0 ? ' · 扣分 ' + calc.specPenaltyPct.toFixed(2) + '%' : ' · 合规'))
      : (calc.specPenaltyPct > 0 ? ('重量超限 · 扣分 ' + calc.specPenaltyPct.toFixed(2) + '%') : '未录入尺寸');

    const fmtOpt = (v) => (v === null || v === undefined ? '—' : String(v));

    return '<div class="score-side-card ' + (red ? 'is-red' : 'is-blue') + '" data-side-card="' + side + '">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b ' + border + '">' +
        '<div class="flex items-center gap-2 min-w-0">' +
          '<span class="px-2 py-0.5 rounded text-[11px] font-bold ' + (red ? 'bg-red-500/25 text-red-300 border border-red-400/40' : 'bg-blue-500/25 text-blue-300 border border-blue-400/40') + '">' + (red ? '红方' : '蓝方') + '</span>' +
          renderLogo(teamName, teamKey, teamLogo) +
          '<span class="font-bold text-white truncate">' + esc(teamName) + '</span>' +
        '</div>' +
        '<div class="flex items-center gap-2 shrink-0">' +
          '<span class="admin-badge is-live">最高等级：' + esc(calc.visionMaxCode || '—') + '</span>' +
          '<button type="button" class="admin-btn admin-btn--primary admin-btn--sm" data-open-side-score="' + side + '"' + (hasBothTeams ? '' : ' disabled title="请先指定双方队伍"') + '>+ 录分</button>' +
        '</div>' +
      '</div>' +

      '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3">' +
        '<div class="flex items-center justify-between gap-2 mb-2"><h4 class="text-xs font-bold text-white">简单兑换区</h4><span class="admin-mono text-[#60a5fa] text-xs">×' + esc(calc.effectiveMultiplier('simple')) + '</span></div>' +
        oreDisplayGrid('simple') +
        '<div class="text-right text-xs mt-2 text-[#9bb2cd]">小计 <span class="admin-mono font-bold text-white">' + esc(calc.zoneScores.simple) + '</span></div>' +
      '</div>' +

      '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2"><h4 class="text-xs font-bold text-white">视觉自动兑换区</h4><span class="text-[10.5px] text-[#9bb2cd]">' + (calc.useSimple ? '台阶/插杆（简单模式倍率）' : '台阶/插杆默认解锁（常规倍率）') + '</span></div>' +
        '<div class="admin-table-wrap"><table class="admin-table text-xs"><thead><tr><th>等级</th><th>等级倍率</th><th class="text-center">高尔夫球</th><th class="text-center">沙包</th><th class="text-center">能量单元</th><th class="text-right">小计</th></tr></thead><tbody>' + visionRows + '</tbody></table></div>' +
        '<div class="text-right text-xs mt-2 text-[#9bb2cd]">总小计 <span class="admin-mono font-bold text-white">' + esc(calc.zoneScores.vision) + '</span></div>' +
      '</div>' +

      ['step', 'peg'].map(zone => (
        '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3">' +
          '<div class="flex items-center justify-between gap-2 mb-2"><h4 class="text-xs font-bold text-white">' + esc(ZONE_LABELS[zone]) + '</h4><span class="admin-mono text-[#60a5fa] text-xs">×' + esc(calc.effectiveMultiplier(zone)) + '</span></div>' +
          oreDisplayGrid(zone) +
          '<div class="text-right text-xs mt-2 text-[#9bb2cd]">小计 <span class="admin-mono font-bold text-white">' + esc(calc.zoneScores[zone]) + '</span></div>' +
        '</div>'
      )).join('') +

      '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2"><h4 class="text-xs font-bold text-white">检录</h4><span class="text-[10.5px] text-[#9bb2cd] admin-mono">' + esc(inspectionBadge) + '</span></div>' +
        '<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">' +
          readonlyCell('整车重量 (kg)', fmtOpt(calc.weightKg)) +
          readonlyCell('长 L (mm)', fmtOpt(calc.lengthMm)) +
          readonlyCell('宽 W (mm)', fmtOpt(calc.widthMm)) +
          readonlyCell('高 H (mm)', fmtOpt(calc.heightMm)) +
        '</div>' +
      '</div>' +

      '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3">' +
        '<h4 class="text-xs font-bold text-white mb-2">判罚</h4>' +
        '<div class="grid grid-cols-3 gap-2">' +
          readonlyCell('黄牌数', calc.yellowCards, calc.yellowCards > 0 ? 'text-[#fbbf24]' : 'text-white') +
          readonlyCell('红牌判负', saved.redCard ? '是（判负）' : '否', saved.redCard ? 'text-red-400' : 'text-[#9bb2cd]') +
          readonlyCell('人工加减分', calc.manualAdjust > 0 ? ('+' + calc.manualAdjust) : String(calc.manualAdjust)) +
        '</div>' +
      '</div>' +

      '<div class="mt-3 rounded-lg bg-black/25 border border-white/10 p-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 text-xs">' +
          '<span class="text-[#9bb2cd]">原始分 <b class="admin-mono text-white">' + esc(calc.rawScore) + '</b></span>' +
          '<span class="text-[#9bb2cd]">检录扣分 <b class="admin-mono text-[#fbbf24]">' + esc(calc.specPenaltyPct.toFixed(2)) + '%</b></span>' +
          '<span class="text-[#9bb2cd]">黄牌扣分 <b class="admin-mono text-[#fbbf24]">' + esc(calc.yellowPenaltyPct.toFixed(2)) + '%</b></span>' +
          '<span class="text-[#9bb2cd]">总扣分 <b class="admin-mono text-[#fbbf24]">' + esc(calc.totalPenaltyPct.toFixed(2)) + '%</b></span>' +
          '<span class="text-white font-bold">最终得分 <b class="admin-mono text-lg ' + (red ? 'text-red-300' : 'text-blue-300') + '">' + esc(calc.finalScore) + '</b></span>' +
          (calc.forfeited ? '<span class="admin-badge is-danger">判负</span>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function statusDot(status) {
    const colors = { upcoming: 'bg-slate-400', live: 'bg-emerald-400', pending_review: 'bg-amber-400', finished: 'bg-sky-400' };
    return '<span class="inline-block w-2 h-2 rounded-full ' + (colors[status] || 'bg-slate-400') + '"></span>';
  }
  function renderTabs(state) {
    let html = '';
    for (let index = 1; index <= state.maxGames; index += 1) {
      const game = state.games.find(row => Number(row.gameNo) === index);
      const score = game ? ' ' + game.redFinalScore + ':' + game.blueFinalScore : '';
      html += '<button type="button" class="admin-btn admin-btn--sm ' + (Number(state.currentNo) === index ? 'admin-btn--primary' : '') + '" data-game-tab="' + index + '">' + statusDot(game ? game.status : 'upcoming') + ' 第 ' + index + ' 局' + esc(score) + '</button>';
    }
    return html;
  }
  function statusOptions(value) {
    return Object.entries(STATUS_TEXT).map(pair => '<option value="' + esc(pair[0]) + '" ' + (pair[0] === value ? 'selected' : '') + '>' + esc(pair[1]) + '</option>').join('');
  }
  function auditValue(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'string') {
      try { return JSON.stringify(JSON.parse(value), null, 2); } catch (_) { return value; }
    }
    return JSON.stringify(value, null, 2);
  }
  function renderAudits(audits) {
    if (!audits.length) return '<div class="text-xs text-[#7e98b8] py-2">暂无本场修改审计记录</div>';
    return audits.map(audit => '<details class="rounded-lg bg-black/20 border border-white/10 p-2.5 mb-2"><summary class="cursor-pointer text-xs text-[#cbd5e1]"><span class="admin-mono">' + esc(fmtTime(audit.created_at)) + '</span><span class="ml-2 text-[#60a5fa]">' + esc(audit.operator || '—') + '</span><span class="ml-2 admin-badge is-' + esc(audit.action || 'update') + '">' + esc(audit.action || '—') + '</span><span class="ml-2 text-[#9bb2cd]">' + esc(audit.entity_type || '—') + '</span><span class="ml-2">' + esc(audit.reason || '') + '</span></summary><div class="grid grid-cols-1 lg:grid-cols-2 gap-2 mt-2"><div><div class="admin-label">before</div><pre class="text-[10px] whitespace-pre-wrap break-all bg-black/30 rounded p-2">' + esc(auditValue(audit.before_json)) + '</pre></div><div><div class="admin-label">after</div><pre class="text-[10px] whitespace-pre-wrap break-all bg-black/30 rounded p-2">' + esc(auditValue(audit.after_json)) + '</pre></div></div></details>').join('');
  }

  function renderModalHtml(state) {
    const game = getGame(state, state.currentNo);
    const config = mergeConfig(state.scoringConfig);
    const hasSaved = state.games.some(row => Number(row.gameNo) === Number(state.currentNo));
    const hasBothTeams = Boolean(state.latestMatch.redTeamDbId && state.latestMatch.blueTeamDbId);

    return '<div id="score-overview-root" class="space-y-4">' +
      (!hasBothTeams ? '<div class="admin-form-error">当前场次尚未指定红蓝双方队伍，请先前往「赛程拓扑」指定双方队伍后再登记成绩。</div>' : '') +
      '<div class="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-white/[0.04] border border-white/10">' +
        '<div><div class="admin-label">赛制</div><div class="h-9 px-3 rounded-lg bg-black/25 border border-white/10 flex items-center admin-mono text-sm font-bold text-[#60a5fa]">' + esc(state.latestMatch.boFormat || 'BO1') + '</div></div>' +
        '<div class="flex-1 min-w-[220px]"><div class="admin-label">小局标签页</div><div class="flex flex-wrap gap-1.5">' + renderTabs(state) + '</div></div>' +
        '<button type="button" id="sg-refresh" class="admin-btn admin-btn--sm self-end">刷新最新数据</button>' +
        (hasSaved ? '<button type="button" id="sg-delete" class="admin-btn admin-btn--danger admin-btn--sm self-end">清空第 ' + esc(state.currentNo) + ' 局数据</button>' : '') +
      '</div>' +
      '<div class="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.04] border border-white/10">' +
        '<div class="flex items-end gap-2">' +
          '<div><label class="admin-label">当前小局状态</label><select id="sg-status" class="admin-select" style="height:36px;"' + (hasBothTeams ? '' : ' disabled') + '>' + statusOptions(game.status || 'upcoming') + '</select></div>' +
          '<button type="button" id="sg-save-status" class="admin-btn"' + (hasBothTeams ? '' : ' disabled') + '>保存状态</button>' +
        '</div>' +
        '<div class="text-xs text-[#9bb2cd]">总览不可直接修改；请点击红方或蓝方卡片右上角「<b class="text-white">+ 录分</b>」按分区提交。</div>' +
      '</div>' +
      '<div class="grid grid-cols-1 lg:grid-cols-2 gap-3.5">' +
        renderReadOnlySideCard('red', game, state.levels, config, state.latestMatch, hasBothTeams) +
        renderReadOnlySideCard('blue', game, state.levels, config, state.latestMatch, hasBothTeams) +
      '</div>' +
      '<div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-white/[0.04] border border-white/10"><div class="text-[11.5px] ' + (state.latestMatch.stageCode === 'TRAINING' ? 'text-[#fbbf24] font-semibold' : 'text-[#7e98b8]') + '">' + (state.latestMatch.stageCode === 'TRAINING' ? '⚠ 适应性训练仅作赛程展示，不计入瑞士轮积分榜及任何 18 项关键数据指标。' : '提示：仅已结束的对局会计入瑞士轮积分榜与 18 项关键数据榜单。') + '</div></div>' +
      '<details class="rounded-xl bg-white/[0.03] border border-white/10 p-3"><summary class="cursor-pointer text-sm font-bold text-white">本场修改审计记录（' + esc(state.audits.length) + '）</summary><div class="mt-3">' + renderAudits(state.audits) + '</div></details>' +
      '<div class="flex justify-end gap-2 pt-2 border-t border-white/10"><button type="button" class="admin-btn" id="sg-close">关闭</button></div>' +
    '</div>';
  }

  /* ======================== 二级分区录分弹窗（防并发冲突） ======================== */

  function ensureSubModal() {
    let el = document.getElementById('admin-submodal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'admin-submodal';
    el.className = 'fixed inset-0 z-[65] hidden items-center justify-center p-4 modal-backdrop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = '<div class="scut-modal-glass rounded-2xl w-full max-w-2xl overflow-hidden text-[#f1f5f9] border border-white/15 shadow-2xl">' +
      '<div class="px-5 py-3.5 bg-white/[0.05] border-b border-white/10 flex items-center justify-between gap-3">' +
        '<div class="flex items-center gap-2 min-w-0">' +
          '<span id="submodal-side-pill" class="px-2 py-0.5 rounded text-[11px] font-bold"></span>' +
          '<h3 id="submodal-title" class="text-sm sm:text-base font-bold text-white truncate"></h3>' +
        '</div>' +
        '<button type="button" id="submodal-close" class="w-8 h-8 rounded-lg text-[#cbd5e1] hover:text-white hover:bg-white/10 flex items-center justify-center text-xl leading-none" aria-label="关闭">×</button>' +
      '</div>' +
      '<div id="submodal-body" class="p-5 max-h-[82vh] overflow-y-auto"></div>' +
    '</div>';
    document.body.appendChild(el);
    el.querySelector('#submodal-close').addEventListener('click', closeSubModal);
    el.addEventListener('click', e => { if (e.target === el) closeSubModal(); });
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !el.classList.contains('hidden')) {
        e.stopImmediatePropagation();
        closeSubModal();
      }
    }, true);
    return el;
  }

  function closeSubModal() {
    const el = document.getElementById('admin-submodal');
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('flex');
  }

  function openSectionScoreModal(state, side) {
    const subEl = ensureSubModal();
    const red = side === 'red';
    const teamName = red
      ? (state.latestMatch.redName || state.latestMatch.redPlaceholder || '待定')
      : (state.latestMatch.blueName || state.latestMatch.bluePlaceholder || '待定');
    const sidePill = subEl.querySelector('#submodal-side-pill');
    sidePill.textContent = red ? '红方' : '蓝方';
    sidePill.className = 'px-2 py-0.5 rounded text-[11px] font-bold ' + (red ? 'bg-red-500/25 text-red-300 border border-red-400/40' : 'bg-blue-500/25 text-blue-300 border border-blue-400/40');
    subEl.querySelector('#submodal-title').textContent = (state.latestMatch.matchCode || '') + ' · 第 ' + state.currentNo + ' 局 · ' + teamName + ' 录分';

    const game = getGame(state, state.currentNo);
    const saved = savedSide(game, side);
    const entries = entryMap(saved);
    const config = mergeConfig(state.scoringConfig);
    const subBody = subEl.querySelector('#submodal-body');

    let activeSection = null;
    let activeMode = 'delta';

    function renderSectionForm() {
      const secObj = SECTIONS.find(s => s.key === activeSection);
      let formHtml = '<div class="space-y-4">' +
        '<div>' +
          '<div class="admin-label mb-2">1. 选择要修改的分区</div>' +
          '<div class="grid grid-cols-2 sm:grid-cols-3 gap-2">' +
            SECTIONS.map(sec => (
              '<button type="button" class="admin-btn admin-btn--sm justify-start ' + (activeSection === sec.key ? 'admin-btn--primary' : '') + '" data-pick-section="' + esc(sec.key) + '">' +
                '<span>' + esc(sec.label) + '</span>' +
                '<span class="ml-auto text-[10px] opacity-75">' + (sec.isExchange ? '增量/覆盖' : '仅覆盖') + '</span>' +
              '</button>'
            )).join('') +
          '</div>' +
        '</div>';

      if (!secObj) {
        formHtml += '<div class="rounded-xl bg-white/[0.03] border border-white/10 p-6 text-center text-xs text-[#9bb2cd]">请先在上方选中一个需要修改的分区。<br/>兑换区默认使用<b class="text-white">增量修改</b>，检录与判罚仅支持<b class="text-white">覆盖修改</b>，提交时只更新该分区，不影响其他人同时录入的其他分区。</div>' +
          '<div class="flex justify-end pt-2 border-t border-white/10"><button type="button" class="admin-btn" id="sec-cancel">取消</button></div></div>';
        subBody.innerHTML = formHtml;
        bindSubEvents();
        return;
      }

      formHtml += '<form id="section-score-form" class="space-y-4">';

      if (secObj.isExchange) {
        formHtml += '<div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-white/[0.04] border border-white/10">' +
          '<div class="text-xs font-bold text-white">2. 修改方式</div>' +
          '<div class="flex items-center gap-2">' +
            '<button type="button" class="admin-filter-pill ' + (activeMode === 'delta' ? 'is-active' : '') + '" data-pick-mode="delta">增量修改（默认）</button>' +
            '<button type="button" class="admin-filter-pill ' + (activeMode === 'overwrite' ? 'is-active' : '') + '" data-pick-mode="overwrite">覆盖修改</button>' +
          '</div>' +
        '</div>';

        const isDelta = activeMode === 'delta';
        formHtml += '<div class="rounded-xl bg-black/25 border border-white/10 p-3.5 space-y-3">' +
          '<div class="flex items-center justify-between gap-2">' +
            '<div class="text-xs font-bold text-white">' + esc(secObj.label) + ' · ' + (isDelta ? '输入本次增减数量（可填负数纠错）' : '输入新的最终数量（将覆盖本分区）') + '</div>' +
            '<span class="text-[11px] text-[#7e98b8]">' + (isDelta ? '与服务器最新值相加，最低为 0' : '直接替换本分区数值') + '</span>' +
          '</div>';

        if (activeSection === 'vision') {
          if (!state.levels.length) {
            formHtml += '<div class="text-xs text-[#7e98b8] py-4 text-center">暂无启用的视觉等级</div>';
          } else {
            formHtml += '<div class="admin-table-wrap"><table class="admin-table text-xs"><thead><tr><th>等级</th><th>倍率</th><th class="text-center">高尔夫球</th><th class="text-center">沙包</th><th class="text-center">能量单元</th></tr></thead><tbody>' +
              state.levels.map(lv => {
                const code = String(lv.code || '');
                return '<tr>' +
                  '<td class="whitespace-nowrap"><span class="admin-mono text-[#fbbf24] font-bold">' + esc(code) + '</span><span class="ml-1 text-white">' + esc(lv.name || code) + '</span></td>' +
                  '<td class="admin-mono text-[#60a5fa]">×' + esc(numberValue(lv.multiplier, 1)) + '</td>' +
                  ORES.map(ore => {
                    const cur = entries.get('vision|' + code + '|' + ore) || 0;
                    const initVal = isDelta ? 0 : cur;
                    return '<td>' +
                      '<input type="number" step="1"' + (isDelta ? '' : ' min="0"') + ' class="admin-input admin-mono text-center text-xs" data-sec-ore="' + esc(ore) + '" data-sec-level="' + esc(code) + '" data-sec-cur="' + cur + '" value="' + initVal + '" />' +
                      '<div class="text-[10px] text-center text-[#7e98b8] admin-mono mt-0.5" data-sec-preview="vision|' + esc(code) + '|' + esc(ore) + '">当前 ' + cur + '</div>' +
                    '</td>';
                  }).join('') +
                '</tr>';
              }).join('') +
            '</tbody></table></div>';
          }
        } else {
          const allowed = activeSection === 'peg' ? ORES.filter(ore => config.zones.peg.ores[ore] > 0) : ORES;
          if (!allowed.length) {
            formHtml += '<div class="text-xs text-[#7e98b8] py-4 text-center">当前配置没有可录入矿石</div>';
          } else {
            formHtml += '<div class="grid grid-cols-' + allowed.length + ' gap-3">' +
              allowed.map(ore => {
                const cur = entries.get(activeSection + '||' + ore) || 0;
                const initVal = isDelta ? 0 : cur;
                return '<div class="rounded-lg bg-white/[0.03] border border-white/10 p-2.5">' +
                  '<label class="admin-label">' + esc(ORE_LABELS[ore]) + '</label>' +
                  '<input type="number" step="1"' + (isDelta ? '' : ' min="0"') + ' class="admin-input admin-mono text-center" data-sec-ore="' + esc(ore) + '" data-sec-level="" data-sec-cur="' + cur + '" value="' + initVal + '" />' +
                  '<div class="text-[11px] text-[#9bb2cd] admin-mono mt-1.5 flex items-center justify-between"><span>当前：' + cur + '</span><span data-sec-preview="' + esc(activeSection) + '||' + esc(ore) + '"></span></div>' +
                '</div>';
              }).join('') +
            '</div>';
          }
        }
        formHtml += '</div>';
      } else if (activeSection === 'inspection') {
        formHtml += '<div class="flex items-center justify-between gap-2 p-3 rounded-xl bg-white/[0.04] border border-white/10">' +
          '<div class="text-xs font-bold text-white">2. 检录数据（整车重量与 L / W / H）</div>' +
          '<span class="admin-badge is-pending_review">仅支持覆盖修改</span>' +
        '</div>' +
        '<div class="rounded-xl bg-black/25 border border-white/10 p-3.5">' +
          '<div class="grid grid-cols-2 sm:grid-cols-4 gap-3">' +
            '<div><label class="admin-label">整车重量 (kg)</label><input id="sec-weight" type="number" min="0" step="0.01" class="admin-input admin-mono" value="' + (saved.weightKg === null || saved.weightKg === undefined ? '' : esc(saved.weightKg)) + '" placeholder="留空不限" /></div>' +
            '<div><label class="admin-label">长 L (mm)</label><input id="sec-length" type="number" min="0" step="1" class="admin-input admin-mono" value="' + (saved.lengthMm === null || saved.lengthMm === undefined ? '' : esc(saved.lengthMm)) + '" /></div>' +
            '<div><label class="admin-label">宽 W (mm)</label><input id="sec-width" type="number" min="0" step="1" class="admin-input admin-mono" value="' + (saved.widthMm === null || saved.widthMm === undefined ? '' : esc(saved.widthMm)) + '" /></div>' +
            '<div><label class="admin-label">高 H (mm)</label><input id="sec-height" type="number" min="0" step="1" class="admin-input admin-mono" value="' + (saved.heightMm === null || saved.heightMm === undefined ? '' : esc(saved.heightMm)) + '" /></div>' +
          '</div>' +
          '<div id="sec-ins-preview" class="text-xs text-[#9bb2cd] admin-mono mt-3"></div>' +
        '</div>';
      } else if (activeSection === 'penalty') {
        formHtml += '<div class="flex items-center justify-between gap-2 p-3 rounded-xl bg-white/[0.04] border border-white/10">' +
          '<div class="text-xs font-bold text-white">2. 判罚数据</div>' +
          '<span class="admin-badge is-pending_review">仅支持覆盖修改</span>' +
        '</div>' +
        '<div class="rounded-xl bg-black/25 border border-white/10 p-3.5">' +
          '<div class="grid grid-cols-3 gap-3">' +
            '<div><label class="admin-label">黄牌数</label><input id="sec-yellow" type="number" min="0" step="1" class="admin-input admin-mono" value="' + esc(saved.yellowCards || 0) + '" /></div>' +
            '<div><label class="admin-label">红牌判负</label><label class="flex h-9 items-center gap-2 text-xs text-[#fca5a5]"><input id="sec-red-card" type="checkbox" class="accent-[#ef4444]" ' + (saved.redCard ? 'checked' : '') + ' />判负</label></div>' +
            '<div><label class="admin-label">人工加减分</label><input id="sec-adjust" type="number" step="0.01" class="admin-input admin-mono" value="' + esc(saved.manualAdjust || 0) + '" /></div>' +
          '</div>' +
        '</div>';
      }

      formHtml += '<div><label class="admin-label">修订说明 / 原因（可选，写入审计日志）</label><input id="sec-reason" class="admin-input" placeholder="例如：裁判现场登记该分区数据" /></div>' +
        '<div id="sec-error" class="admin-form-error hidden"></div>' +
        '<div class="flex justify-end gap-2 pt-2 border-t border-white/10">' +
          '<button type="button" class="admin-btn" id="sec-cancel">取消</button>' +
          '<button type="submit" class="admin-btn admin-btn--primary px-5" id="sec-submit">提交' + esc(secObj.label) + '（' + (secObj.isExchange && activeMode === 'delta' ? '增量' : '覆盖') + '）</button>' +
        '</div></form></div>';

      subBody.innerHTML = formHtml;
      bindSubEvents();
      refreshSubPreviews();
    }

    function refreshSubPreviews() {
      const secObj = SECTIONS.find(s => s.key === activeSection);
      if (!secObj) return;
      if (secObj.isExchange) {
        const isDelta = activeMode === 'delta';
        subBody.querySelectorAll('[data-sec-ore]').forEach(input => {
          const cur = Number(input.dataset.secCur || 0);
          const val = intValue(input.value);
          const levelCode = input.dataset.secLevel || '';
          const ore = input.dataset.secOre;
          const preview = subBody.querySelector('[data-sec-preview="' + activeSection + '|' + levelCode + '|' + ore + '"]');
          if (!preview) return;
          if (isDelta) {
            const next = Math.max(0, cur + val);
            preview.textContent = val === 0 ? ('当前 ' + cur) : ('当前 ' + cur + ' → 预计 ' + next);
          } else {
            const next = Math.max(0, val);
            preview.textContent = '覆盖为 ' + next;
          }
        });
      } else if (activeSection === 'inspection') {
        const parseOpt = id => {
          const v = subBody.querySelector('#' + id)?.value;
          if (v === '' || v === null || v === undefined) return null;
          const n = Number(v);
          return Number.isFinite(n) && n >= 0 ? n : null;
        };
        const w = parseOpt('sec-weight');
        const l = parseOpt('sec-length');
        const wi = parseOpt('sec-width');
        const h = parseOpt('sec-height');
        const dims = [l, wi, h].filter(x => x !== null);
        const maxDim = dims.length ? Math.max.apply(null, dims) : null;
        let p = 0;
        if ((w !== null && w > config.penalties.maxWeightKg) || (maxDim !== null && maxDim > config.penalties.maxDimMm)) {
          const rm = w === null ? 0 : Math.max(0, (w - config.penalties.maxWeightKg) / config.penalties.maxWeightKg);
          const rd = maxDim === null ? 0 : Math.max(0, (maxDim - config.penalties.maxDimMm) / config.penalties.maxDimMm);
          p = Math.min(1, 0.6 * Math.pow(rm, 1.5) + 1.5 * Math.pow(rd, 1.5));
        }
        const el = subBody.querySelector('#sec-ins-preview');
        if (el) el.textContent = '当前预览：max(L,W,H) = ' + (maxDim === null ? '—' : (maxDim + ' mm')) + ' · 检录扣分 ' + (p * 100).toFixed(2) + '%';
      }
    }

    function bindSubEvents() {
      subBody.querySelectorAll('[data-pick-section]').forEach(btn => {
        btn.addEventListener('click', () => {
          activeSection = btn.dataset.pickSection;
          const secObj = SECTIONS.find(s => s.key === activeSection);
          activeMode = secObj && secObj.isExchange ? 'delta' : 'overwrite';
          renderSectionForm();
        });
      });
      subBody.querySelectorAll('[data-pick-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
          activeMode = btn.dataset.pickMode;
          renderSectionForm();
        });
      });
      subBody.querySelector('#sec-cancel')?.addEventListener('click', closeSubModal);
      subBody.querySelectorAll('input').forEach(inp => inp.addEventListener('input', refreshSubPreviews));

      const form = subBody.querySelector('#section-score-form');
      if (form) form.addEventListener('submit', async e => {
        e.preventDefault();
        const errEl = subBody.querySelector('#sec-error');
        const submitBtn = subBody.querySelector('#sec-submit');
        errEl.classList.add('hidden');
        const secObj = SECTIONS.find(s => s.key === activeSection);
        if (!secObj) return;

        const payload = {
          side,
          section: activeSection,
          mode: secObj.isExchange ? activeMode : 'overwrite',
          reason: (subBody.querySelector('#sec-reason')?.value || '').trim()
        };

        if (secObj.isExchange) {
          const list = [];
          let hasNonZeroDelta = false;
          subBody.querySelectorAll('[data-sec-ore]').forEach(input => {
            const qty = activeMode === 'delta' ? intValue(input.value) : quantityValue(input.value);
            if (activeMode === 'delta' && qty !== 0) hasNonZeroDelta = true;
            if (activeMode === 'delta' ? qty !== 0 : qty > 0) {
              list.push({ oreType: input.dataset.secOre, levelCode: input.dataset.secLevel || '', quantity: qty });
            }
          });
          if (activeMode === 'delta' && !hasNonZeroDelta) {
            errEl.textContent = '增量修改请至少输入一个非 0 的数量变化';
            errEl.classList.remove('hidden');
            return;
          }
          payload.entries = list;
        } else if (activeSection === 'inspection') {
          const readOpt = id => {
            const raw = subBody.querySelector('#' + id)?.value;
            return raw === '' || raw === null || raw === undefined ? null : numberValue(raw, null);
          };
          payload.inspection = {
            weightKg: readOpt('sec-weight'),
            lengthMm: readOpt('sec-length'),
            widthMm: readOpt('sec-width'),
            heightMm: readOpt('sec-height')
          };
        } else if (activeSection === 'penalty') {
          payload.penalty = {
            yellowCards: quantityValue(subBody.querySelector('#sec-yellow')?.value),
            redCard: Boolean(subBody.querySelector('#sec-red-card')?.checked),
            manualAdjust: numberValue(subBody.querySelector('#sec-adjust')?.value, 0)
          };
        }

        submitBtn.disabled = true;
        try {
          const resp = await api.patchMatchGameSection(state.latestMatch.dbId, state.currentNo, payload);
          const advanced = Array.isArray(resp.advancedMatches) ? resp.advancedMatches : [];
          window.AdminApp.toast(
            '已' + (payload.mode === 'delta' ? '增量' : '覆盖') + '提交第 ' + state.currentNo + ' 局' + (red ? '红方' : '蓝方') + ' · ' + secObj.label + (advanced.length ? '（已推进 ' + advanced.join(', ') + '）' : ''),
            'success'
          );
          closeSubModal();
          if (typeof state.onSaved === 'function') state.onSaved();
          await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, state.currentNo);
        } catch (err) {
          errEl.textContent = err.message || '提交失败';
          errEl.classList.remove('hidden');
        } finally {
          submitBtn.disabled = false;
        }
      });
    }

    renderSectionForm();
    subEl.classList.remove('hidden');
    subEl.classList.add('flex');
  }

  /* ======================== 主小局只读总览弹窗 ======================== */

  async function loadMatchGames(match, ctx, onSaved, preferredNo) {
    const response = await api.getMatchGames(match.dbId);
    const state = {
      match: response.match || match,
      latestMatch: response.match || match,
      maxGames: Number(response.maxGames || 1),
      levels: Array.isArray(response.levels) ? response.levels : [],
      scoringConfig: mergeConfig(response.scoringConfig),
      games: Array.isArray(response.games) ? response.games : [],
      audits: Array.isArray(response.audits) ? response.audits : [],
      currentNo: Math.min(Math.max(1, Number(preferredNo || 1)), Number(response.maxGames || 1)),
      ctx,
      onSaved
    };
    const body = window.AdminApp.openModal({
      title: (state.latestMatch.matchCode || state.latestMatch.id) + ' · ' + (state.latestMatch.stageCode || '') + ' · ' + (state.latestMatch.boFormat || 'BO1'),
      badge: STATUS_TEXT[state.latestMatch.status] || state.latestMatch.status,
      badgeClass: 'admin-badge is-' + (state.latestMatch.status || 'upcoming'),
      maxWidth: 'max-w-6xl',
      html: renderModalHtml(state)
    });
    if (!body) return;
    bindModal(body, state, onSaved);
  }

  function bindModal(body, state, onSaved) {
    body.querySelectorAll('[data-game-tab]').forEach(button => button.addEventListener('click', async () => {
      const targetNo = Number(button.dataset.gameTab);
      await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, targetNo);
    }));

    body.querySelector('#sg-refresh')?.addEventListener('click', async () => {
      try {
        await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, state.currentNo);
        window.AdminApp.toast('已拉取服务器最新小局数据', 'info');
      } catch (error) {
        window.AdminApp.toast('刷新失败：' + error.message, 'error');
      }
    });

    body.querySelectorAll('[data-open-side-score]').forEach(button => button.addEventListener('click', async () => {
      const side = button.dataset.openSideScore;
      try {
        // 打开录分弹窗前先拉取最新小局数据，确保参考值最新
        const latest = await api.getMatchGames(state.latestMatch.dbId);
        state.latestMatch = latest.match || state.latestMatch;
        state.levels = Array.isArray(latest.levels) ? latest.levels : state.levels;
        state.scoringConfig = mergeConfig(latest.scoringConfig);
        state.games = Array.isArray(latest.games) ? latest.games : [];
        state.audits = Array.isArray(latest.audits) ? latest.audits : [];
        openSectionScoreModal(state, side);
      } catch (error) {
        window.AdminApp.toast('加载最新数据失败：' + error.message, 'error');
      }
    }));

    const saveStatusBtn = body.querySelector('#sg-save-status');
    const statusEl = body.querySelector('#sg-status');
    if (saveStatusBtn && statusEl) {
      saveStatusBtn.addEventListener('click', async () => {
        saveStatusBtn.disabled = true;
        try {
          const resp = await api.updateMatchGameStatus(state.latestMatch.dbId, state.currentNo, statusEl.value);
          const advanced = Array.isArray(resp.advancedMatches) ? resp.advancedMatches : [];
          window.AdminApp.toast(
            '第 ' + state.currentNo + ' 局状态已更新为「' + (STATUS_TEXT[statusEl.value] || statusEl.value) + '」' + (advanced.length ? '（已推进 ' + advanced.join(', ') + '）' : ''),
            'success'
          );
          if (typeof onSaved === 'function') onSaved();
          await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, state.currentNo);
        } catch (error) {
          window.AdminApp.toast('更新小局状态失败：' + error.message, 'error');
        } finally {
          saveStatusBtn.disabled = false;
        }
      });
    }

    const deleteButton = body.querySelector('#sg-delete');
    if (deleteButton) deleteButton.addEventListener('click', async () => {
      if (!window.confirm('确认清空第 ' + state.currentNo + ' 局已保存的数据吗？')) return;
      try {
        const response = await api.deleteMatchGame(state.latestMatch.dbId, state.currentNo, '清空第 ' + state.currentNo + ' 局数据');
        window.AdminApp.toast('已清空第 ' + state.currentNo + ' 局数据' + (response.rollup && response.rollup.status ? '，本场状态 ' + (STATUS_TEXT[response.rollup.status] || response.rollup.status) : ''), 'success');
        if (typeof onSaved === 'function') onSaved();
        await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, Math.min(state.currentNo, state.maxGames));
      } catch (error) {
        window.AdminApp.toast('清空小局数据失败：' + error.message, 'error');
      }
    });

    body.querySelector('#sg-close')?.addEventListener('click', window.AdminApp.closeModal);
  }

  async function openScoreModal(match, ctx, onSaved) {
    try { await loadMatchGames(match, ctx, onSaved, 1); }
    catch (error) { window.AdminApp.toast('加载小局失败：' + error.message, 'error'); }
  }

  async function render(ctx, opts) {
    const options = opts || {};
    const container = document.getElementById('admin-panel-scoring');
    if (!container || !ctx.eventId) return;
    container.innerHTML = '<div class="admin-card p-8 text-center text-sm text-[#9bb2cd]">正在加载赛程列表...</div>';
    try {
      const [response, eventsResp] = await Promise.all([
        api.getMatches(ctx.eventId, filters),
        api.getEvents()
      ]);
      const matches = Array.isArray(response.matches) ? response.matches : (Array.isArray(response) ? response : []);
      const eventsList = Array.isArray(eventsResp.events) ? eventsResp.events : (Array.isArray(eventsResp) ? eventsResp : []);
      const curEvent = eventsList.find(ev => Number(ev.id) === Number(ctx.eventId)) || {};
      const featuredMatchId = curEvent.featuredMatchId ? Number(curEvent.featuredMatchId) : null;
      const featuredMatchObj = featuredMatchId ? matches.find(m => Number(m.dbId) === featuredMatchId) : null;
      lastMatches = matches;
      let html = '<div class="stats-heading"><div class="stats-heading-main"><div class="stats-heading-line"><span class="stats-heading-accent" aria-hidden="true"></span><h2>比赛录分与小局原始规则录入</h2></div></div><div class="flex flex-wrap items-center gap-2">' +
        (featuredMatchId ? '<span class="admin-badge is-override">大屏已投：' + esc(featuredMatchObj ? featuredMatchObj.matchCode : ('#' + featuredMatchId)) + '</span><button type="button" id="scoring-clear-featured-btn" class="admin-btn admin-btn--sm">取消投屏锁定</button>' : '') +
        '<a href="/leadboard" target="_blank" rel="noopener" class="admin-btn admin-btn--gold admin-btn--sm">打开大屏 /leadboard ↗</a>' +
      '</div></div>' +
        '<div class="admin-toolbar"><button type="button" class="admin-filter-pill ' + (filters.stage === '' ? 'is-active' : '') + '" data-stage="">全部赛段</button><button type="button" class="admin-filter-pill ' + (filters.stage === 'TRAINING' ? 'is-active' : '') + '" data-stage="TRAINING">适应性训练</button><button type="button" class="admin-filter-pill ' + (filters.stage === 'SWISS' ? 'is-active' : '') + '" data-stage="SWISS">瑞士轮</button><button type="button" class="admin-filter-pill ' + (filters.stage === 'KO' ? 'is-active' : '') + '" data-stage="KO">淘汰赛</button><span class="w-px h-5 bg-white/15 mx-1"></span>' +
        '<select id="scoring-date-filter" class="admin-select" style="width:140px;min-height:30px;padding:4px 8px;"><option value="" ' + (filters.date === '' ? 'selected' : '') + '>全部日期</option><option value="12-27" ' + (filters.date === '12-27' ? 'selected' : '') + '>12-27 训练</option><option value="12-28" ' + (filters.date === '12-28' ? 'selected' : '') + '>12-28 瑞士轮</option><option value="12-29" ' + (filters.date === '12-29' ? 'selected' : '') + '>12-29 淘汰赛</option></select>' +
        '<select id="scoring-status-filter" class="admin-select" style="width:140px;min-height:30px;padding:4px 8px;"><option value="" ' + (filters.status === '' ? 'selected' : '') + '>全部状态</option><option value="upcoming" ' + (filters.status === 'upcoming' ? 'selected' : '') + '>未开始</option><option value="live" ' + (filters.status === 'live' ? 'selected' : '') + '>进行中</option><option value="pending_review" ' + (filters.status === 'pending_review' ? 'selected' : '') + '>待复核</option><option value="finished" ' + (filters.status === 'finished' ? 'selected' : '') + '>已结束</option></select><button type="button" id="scoring-refresh-btn" class="admin-btn admin-btn--sm ml-auto">刷新列表</button></div>' +
        '<div class="stats-board"><div class="admin-table-wrap" style="max-height:calc(100vh - 260px);overflow:auto;"><table class="admin-table"><thead><tr><th>编号</th><th>日期 / 时间</th><th>赛段 / 赛制</th><th>红方</th><th class="text-center">比分</th><th>蓝方</th><th class="text-center">状态</th><th class="text-right">操作</th></tr></thead><tbody>';
      if (matches.length) {
        html += matches.map(match => {
          const result = match.result;
          const rowClass = match.status === 'live' ? 'is-live-tr' : match.status === 'pending_review' ? 'is-review-tr' : '';
          let gameLabels = '';
          if (Array.isArray(match.games)) gameLabels = match.games.map(game => '<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded ' + ((game.status === 'live' || game.resultStatus === 'live_preview') ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/5 text-[#9bb2cd]') + '">' + statusDot(game.status) + 'G' + esc(game.gameNo) + ' ' + esc(game.redFinalScore) + ':' + esc(game.blueFinalScore) + '</span>').join('');
          const hasBothTeams = Boolean(match.redTeamDbId && match.blueTeamDbId);
          const isFeatured = featuredMatchId && Number(match.dbId) === featuredMatchId;
          return '<tr class="' + rowClass + '"><td class="admin-mono font-bold text-[#fbbf24]">' + esc(match.matchCode) + (isFeatured ? '<span class="admin-badge is-override ml-1">大屏</span>' : '') + (Array.isArray(match.overrides) && match.overrides.length ? '<span class="admin-badge is-override ml-1">覆盖</span>' : '') + '</td><td class="admin-mono text-xs text-[#b8cce3]"><div>' + esc(match.dateKey || '-') + '</div><div class="text-[#7e98b8]">' + esc(match.timeSlot || '时间待定') + '</div></td><td class="text-xs"><span class="font-semibold text-white">' + esc(match.stageCode) + '</span><span class="text-[#7e98b8] ml-1">' + esc(match.boFormat) + '</span></td><td><span class="stats-team">' + renderLogo(match.redName || 'TBD', match.redTeamKey || 'R', match.redLogo) + '<span class="text-[#fecaca] font-semibold">' + esc(match.redName || match.redPlaceholder || '待定') + '</span></span></td><td class="text-center admin-mono font-extrabold text-base whitespace-nowrap"><span class="text-[#f87171]">' + esc(result ? result.redScore : '–') + '</span><span class="text-[#64748b] mx-1">:</span><span class="text-[#60a5fa]">' + esc(result ? result.blueScore : '–') + '</span>' + (gameLabels ? '<div class="flex flex-wrap justify-center gap-1 mt-1">' + gameLabels + '</div>' : '') + '</td><td><span class="stats-team">' + renderLogo(match.blueName || 'TBD', match.blueTeamKey || 'B', match.blueLogo) + '<span class="text-[#bfdbfe] font-semibold">' + esc(match.blueName || match.bluePlaceholder || '待定') + '</span></span></td><td class="text-center"><span class="admin-badge is-' + esc(match.status) + '">' + esc(STATUS_TEXT[match.status] || match.status) + '</span></td><td class="text-right whitespace-nowrap"><div class="inline-flex items-center gap-1.5"><button type="button" class="admin-btn ' + (isFeatured ? 'admin-btn--gold' : '') + ' admin-btn--sm" data-cast-screen="' + esc(match.dbId) + '" data-is-featured="' + (isFeatured ? '1' : '0') + '">' + (isFeatured ? '大屏中' : '投大屏') + '</button>' + (hasBothTeams && match.status !== 'live' && match.status !== 'finished' ? '<button type="button" class="admin-btn admin-btn--sm" data-set-live="' + esc(match.dbId) + '">开赛</button>' : '') + (hasBothTeams ? '<button type="button" class="admin-btn admin-btn--primary admin-btn--sm" data-open-score="' + esc(match.dbId) + '">录分/明细</button>' : '<button type="button" class="admin-btn admin-btn--sm" disabled title="请先在赛程拓扑中指定红蓝双方队伍">待指定双方</button>') + '</div></td></tr>';
        }).join('');
      } else {
        html += '<tr><td colspan="8" class="text-center py-8 text-xs text-[#7e98b8]">当前筛选条件下没有比赛</td></tr>';
      }
      html += '</tbody></table></div></div>';
      container.innerHTML = html;
      container.querySelectorAll('[data-stage]').forEach(button => button.addEventListener('click', () => { filters.stage = button.dataset.stage; render(ctx); }));
      container.querySelector('#scoring-date-filter')?.addEventListener('change', event => { filters.date = event.target.value; render(ctx); });
      container.querySelector('#scoring-status-filter')?.addEventListener('change', event => { filters.status = event.target.value; render(ctx); });
      container.querySelector('#scoring-refresh-btn')?.addEventListener('click', () => render(ctx));
      container.querySelector('#scoring-clear-featured-btn')?.addEventListener('click', async () => {
        try {
          await api.setFeaturedMatch(ctx.eventId, null);
          window.AdminApp.toast('已取消大屏锁定，大屏将自动跟随进行中场次', 'info');
          render(ctx);
        } catch (error) {
          window.AdminApp.toast(error.message, 'error');
        }
      });
      container.querySelectorAll('[data-cast-screen]').forEach(button => button.addEventListener('click', async () => {
        const matchDbId = Number(button.dataset.castScreen);
        const already = button.dataset.isFeatured === '1';
        try {
          await api.setFeaturedMatch(ctx.eventId, already ? null : matchDbId);
          window.AdminApp.toast(already ? '已取消大屏锁定' : '已将该场投放到 /leadboard 大屏', 'success');
          render(ctx);
        } catch (error) {
          window.AdminApp.toast(error.message, 'error');
        }
      }));
      container.querySelectorAll('[data-set-live]').forEach(button => button.addEventListener('click', async () => {
        try { await api.updateMatchStatus(Number(button.dataset.setLive), 'live'); window.AdminApp.toast('已切换为进行中状态', 'success'); render(ctx); }
        catch (error) { window.AdminApp.toast(error.message, 'error'); }
      }));
      container.querySelectorAll('[data-open-score]').forEach(button => button.addEventListener('click', () => {
        const match = lastMatches.find(item => Number(item.dbId) === Number(button.dataset.openScore));
        if (match) openScoreModal(match, ctx, () => render(ctx));
      }));
      if (options.openMatchId) {
        const target = lastMatches.find(item => Number(item.dbId) === Number(options.openMatchId));
        if (target) openScoreModal(target, ctx, () => render(ctx));
      }
    } catch (error) {
      container.innerHTML = '<div class="admin-card p-6 admin-form-error">加载赛程失败：' + esc(error.message) + '</div>';
    }
  }

  window.AdminApp.scoring = { render, openScoreModal };
})();
