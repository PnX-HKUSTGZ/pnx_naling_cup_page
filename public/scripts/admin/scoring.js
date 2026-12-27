/* ============================================================================
 * 文件：scripts/admin/scoring.js
 * 用途：后台「比赛录分」面板，按小局原始规则录入、复核与审计。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};
  const api = window.AdminApp.api;

  const STATUS_TEXT = { upcoming: '未开始', live: '进行中', pending_review: '待复核', finished: '已结束' };
  const RESULT_STATUS_TEXT = { draft: '草稿 (draft)', live_preview: '实时预览 (live_preview)', pending_review: '待复核 (pending_review)', official: '正式计分 (official)' };
  const ORES = ['golf', 'sandbag', 'energy'];
  const ORE_LABELS = { golf: '高尔夫球', sandbag: '沙包', energy: '能量单元' };
  const ZONES = ['simple', 'vision', 'step', 'peg'];
  const ZONE_LABELS = { simple: '简单兑换区', vision: '视觉自动兑换区', step: '台阶兑换区', peg: '插杆兑换区' };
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
  function quantityValue(value) { return Math.max(0, Math.round(numberValue(value, 0))); }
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
    return teamCard && teamCard.renderTeamLogo ? teamCard.renderTeamLogo({ name: name, code: code, logo: logo || '' }, { className: 'team-card-logo stats-team-logo' }) : '';
  }
  function savedSide(game, side) {
    return game && game[side] ? game[side] : { useSimple: false, entries: [], yellowCards: 0, redCard: false, weightKg: null, lengthMm: null, widthMm: null, heightMm: null, maxDimMm: null, manualAdjust: 0 };
  }
  function entryMap(side) {
    const map = new Map();
    (side.entries || []).forEach(entry => map.set(String(entry.zone) + '|' + String(entry.levelCode || '') + '|' + String(entry.oreType), quantityValue(entry.quantity)));
    return map;
  }
  function entryInput(side, zone, levelCode, ore, value) {
    return '<input type="number" min="0" step="1" class="admin-input admin-mono text-center text-xs" data-entry-side="' + esc(side) + '" data-entry-zone="' + esc(zone) + '" data-entry-level="' + esc(levelCode || '') + '" data-entry-ore="' + esc(ore) + '" value="' + esc(value || 0) + '" />';
  }
  function renderSimpleRows(side, entries) {
    return ORES.map(ore => '<div><label class="admin-label">' + esc(ORE_LABELS[ore]) + '</label>' + entryInput(side, 'simple', '', ore, entries.get('simple||' + ore)) + '</div>').join('');
  }
  function renderVisionRows(side, entries, levels) {
    if (!levels.length) return '<tr><td colspan="6" class="text-center py-4 text-xs text-[#7e98b8]">暂无启用的视觉等级</td></tr>';
    return levels.map(level => {
      const code = String(level.code || '');
      const name = String(level.name || code);
      const multiplier = numberValue(level.multiplier, 1);
      return '<tr><td class="whitespace-nowrap"><span class="admin-mono text-[#fbbf24] font-bold">' + esc(code) + '</span><span class="text-xs text-white ml-1">' + esc(name) + '</span></td><td class="admin-mono text-[#60a5fa]">×' + esc(multiplier) + '</td>' +
        ORES.map(ore => '<td>' + entryInput(side, 'vision', code, ore, entries.get('vision|' + code + '|' + ore)) + '</td>').join('') + '<td class="admin-mono text-right" data-level-subtotal="' + esc(side + '|' + code) + '">0</td></tr>';
    }).join('');
  }
  function renderZoneRows(side, zone, entries, config) {
    const allowed = zone === 'peg' ? ORES.filter(ore => config.zones.peg.ores[ore] > 0) : ORES;
    if (!allowed.length) return '<div class="text-xs text-[#7e98b8]">当前配置没有可录入矿石</div>';
    return allowed.map(ore => '<div><label class="admin-label">' + esc(ORE_LABELS[ore]) + '</label>' + entryInput(side, zone, '', ore, entries.get(zone + '||' + ore)) + '</div>').join('');
  }
  function renderSideCard(side, game, levels, config, match) {
    const saved = savedSide(game, side);
    const entries = entryMap(saved);
    const red = side === 'red';
    const border = red ? 'border-red-400/20' : 'border-blue-400/20';
    const label = red ? 'text-[#fca5a5]' : 'text-[#93c5fd]';
    const teamName = red ? (match.redName || match.redPlaceholder || '待定') : (match.blueName || match.bluePlaceholder || '待定');
    const teamKey = red ? (match.redTeamKey || 'R') : (match.blueTeamKey || 'B');
    const teamLogo = red ? match.redLogo : match.blueLogo;
    let html = '<div class="score-side-card ' + (red ? 'is-red' : 'is-blue') + '" data-side-card="' + side + '">' +
      '<div class="flex items-center justify-between gap-3 pb-2.5 border-b ' + border + '"><div class="flex items-center gap-2 min-w-0"><span class="px-2 py-0.5 rounded text-[11px] font-bold ' + (red ? 'bg-red-500/25 text-red-300 border border-red-400/40' : 'bg-blue-500/25 text-blue-300 border border-blue-400/40') + '">' + (red ? '红方' : '蓝方') + '</span>' + renderLogo(teamName, teamKey, teamLogo) + '<span class="font-bold text-white truncate">' + esc(teamName) + '</span></div><span class="admin-badge is-live" data-side-highest="' + side + '">最高等级：—</span></div>' +
      '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3"><div class="flex flex-wrap items-center justify-between gap-2 mb-2"><h4 class="text-xs font-bold text-white">简单兑换区</h4><label class="flex items-center gap-2 text-xs ' + label + ' cursor-pointer"><input type="checkbox" class="accent-[#409eff]" data-side-field="' + side + '.useSimple" ' + (saved.useSimple ? 'checked' : '') + ' />使用简单模式</label></div><div class="grid grid-cols-3 gap-2">' + renderSimpleRows(side, entries) + '</div><div class="text-[10.5px] text-[#fbbf24] mt-2 hidden" data-simple-notice="' + side + '">填入简单区数量后会自动勾选，并将降级台阶/插杆倍率。</div><div class="text-right text-xs mt-2 text-[#9bb2cd]">小计 <span class="admin-mono font-bold text-white" data-zone-subtotal="' + side + '.simple">0</span></div></div>' +
      '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3"><div class="flex flex-wrap items-center justify-between gap-2 mb-2"><h4 class="text-xs font-bold text-white">视觉自动兑换区</h4><span class="text-[10.5px] text-[#9bb2cd]" data-unlock-state="' + side + '">台阶/插杆默认解锁（常规倍率）</span></div><div class="admin-table-wrap"><table class="admin-table text-xs"><thead><tr><th>等级</th><th>等级倍率</th><th>高尔夫球</th><th>沙包</th><th>能量单元</th><th>小计</th></tr></thead><tbody>' + renderVisionRows(side, entries, levels) + '</tbody></table></div><div class="text-right text-xs mt-2 text-[#9bb2cd]">总小计 <span class="admin-mono font-bold text-white" data-zone-subtotal="' + side + '.vision">0</span></div></div>';
    ['step', 'peg'].forEach(zone => {
      html += '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3"><div class="flex flex-wrap items-center justify-between gap-2 mb-2"><h4 class="text-xs font-bold text-white">' + esc(ZONE_LABELS[zone]) + '</h4><span class="admin-mono text-[#60a5fa] text-xs" data-effective-multiplier="' + side + '.' + zone + '">×0</span></div><div class="grid grid-cols-3 gap-2">' + renderZoneRows(side, zone, entries, config) + '</div><div class="text-right text-xs mt-2 text-[#9bb2cd]">小计 <span class="admin-mono font-bold text-white" data-zone-subtotal="' + side + '.' + zone + '">0</span></div></div>';
    });
    html += '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3"><div class="flex flex-wrap items-center justify-between gap-2 mb-2"><h4 class="text-xs font-bold text-white">检录</h4><span class="text-[10.5px] text-[#9bb2cd] admin-mono" data-inspection-badge="' + side + '">未录入尺寸</span></div><div class="grid grid-cols-2 sm:grid-cols-4 gap-2">' +
      '<div><label class="admin-label">整车重量 (kg)</label><input type="number" min="0" step="0.01" class="admin-input admin-mono" data-side-field="' + side + '.weightKg" value="' + (saved.weightKg === null || saved.weightKg === undefined ? '' : esc(saved.weightKg)) + '" /></div>' +
      '<div><label class="admin-label">长 L (mm)</label><input type="number" min="0" step="1" class="admin-input admin-mono" data-side-field="' + side + '.lengthMm" value="' + (saved.lengthMm === null || saved.lengthMm === undefined ? '' : esc(saved.lengthMm)) + '" /></div>' +
      '<div><label class="admin-label">宽 W (mm)</label><input type="number" min="0" step="1" class="admin-input admin-mono" data-side-field="' + side + '.widthMm" value="' + (saved.widthMm === null || saved.widthMm === undefined ? '' : esc(saved.widthMm)) + '" /></div>' +
      '<div><label class="admin-label">高 H (mm)</label><input type="number" min="0" step="1" class="admin-input admin-mono" data-side-field="' + side + '.heightMm" value="' + (saved.heightMm === null || saved.heightMm === undefined ? '' : esc(saved.heightMm)) + '" /></div></div></div>' +
      '<div class="mt-3 rounded-lg bg-black/20 border border-white/10 p-3"><h4 class="text-xs font-bold text-white mb-2">判罚</h4><div class="grid grid-cols-3 gap-2">' +
      '<div><label class="admin-label">黄牌数</label><input type="number" min="0" step="1" class="admin-input admin-mono" data-side-field="' + side + '.yellowCards" value="' + esc(saved.yellowCards || 0) + '" /></div>' +
      '<div><label class="admin-label">红牌判负</label><label class="flex h-9 items-center gap-2 text-xs text-[#fca5a5]"><input type="checkbox" class="accent-[#ef4444]" data-side-field="' + side + '.redCard" ' + (saved.redCard ? 'checked' : '') + ' />判负</label></div>' +
      '<div><label class="admin-label">人工加减分</label><input type="number" step="0.01" class="admin-input admin-mono" data-side-field="' + side + '.manualAdjust" value="' + esc(saved.manualAdjust || 0) + '" /></div></div></div>' +
      '<div class="mt-3 rounded-lg bg-black/25 border border-white/10 p-3"><div class="flex flex-wrap items-center justify-between gap-2 text-xs"><span class="text-[#9bb2cd]">原始分 <b class="admin-mono text-white" data-summary="' + side + '.rawScore">0</b></span><span class="text-[#9bb2cd]">检录扣分 <b class="admin-mono text-[#fbbf24]" data-summary="' + side + '.specPenaltyPct">0%</b></span><span class="text-[#9bb2cd]">黄牌扣分 <b class="admin-mono text-[#fbbf24]" data-summary="' + side + '.yellowPenaltyPct">0%</b></span><span class="text-[#9bb2cd]">总扣分 <b class="admin-mono text-[#fbbf24]" data-summary="' + side + '.totalPenaltyPct">0%</b></span><span class="text-white font-bold">最终得分 <b class="admin-mono text-lg ' + (red ? 'text-red-300' : 'text-blue-300') + '" data-summary="' + side + '.finalScore">0</b></span><span class="admin-badge is-danger hidden" data-summary="' + side + '.forfeit">判负</span></div></div></div>';
    return html;
  }

  function getGame(state, gameNo) {
    return state.games.find(game => Number(game.gameNo) === Number(gameNo)) || {
      gameNo: gameNo, status: 'upcoming', resultStatus: 'draft', red: { useSimple: false, entries: [], yellowCards: 0, redCard: false, weightKg: null, lengthMm: null, widthMm: null, heightMm: null, maxDimMm: null, manualAdjust: 0 }, blue: { useSimple: false, entries: [], yellowCards: 0, redCard: false, weightKg: null, lengthMm: null, widthMm: null, heightMm: null, maxDimMm: null, manualAdjust: 0 }, redFinalScore: 0, blueFinalScore: 0, winnerSide: null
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
      merged.set(key, { zone: zone, levelCode: levelCode, oreType: oreType, quantity: quantity + (old ? old.quantity : 0) });
    });
    let simpleQuantity = false;
    let visionCount = 0;
    let visionMaxLevel = 0;
    let visionMaxCode = '';
    merged.forEach(entry => {
      if (entry.zone === 'simple' && config.zones.simple.ores[entry.oreType] > 0) simpleQuantity = true;
      if (entry.zone === 'vision' && config.zones.vision.ores[entry.oreType] > 0) {
        visionCount += entry.quantity;
        const level = levelMap.get(entry.levelCode);
        const order = level ? (level.order_no === undefined ? level.orderNo : level.order_no) : 0;
        const numericOrder = numberValue(order, 0);
        if (numericOrder > visionMaxLevel) {
          visionMaxLevel = numericOrder;
          visionMaxCode = String(level && level.code || entry.levelCode || '');
        }
      }
    });
    const useSimple = Boolean(input && input.useSimple) || simpleQuantity;
    const visionUnlocked = visionCount > 0;
    const effectiveMultiplier = zone => {
      const zoneConfig = config.zones[zone];
      if (zone === 'simple') return useSimple ? zoneConfig.multiplier : 0;
      if (zone === 'vision') return zoneConfig.multiplier;
      return useSimple ? zoneConfig.simpleModeMultiplier : zoneConfig.multiplier;
    };
    const zoneScores = { simple: 0, vision: 0, step: 0, peg: 0 };
    const normalizedEntries = [];
    merged.forEach(entry => {
      const zoneConfig = config.zones[entry.zone];
      const level = entry.zone === 'vision' ? levelMap.get(entry.levelCode) : null;
      const baseValue = numberValue(zoneConfig.ores[entry.oreType], 0);
      const appliedMultiplier = entry.zone === 'vision' ? numberValue(level && level.multiplier, 1) * zoneConfig.multiplier : effectiveMultiplier(entry.zone);
      const score = Number((entry.quantity * baseValue * appliedMultiplier).toFixed(4));
      zoneScores[entry.zone] += score;
      normalizedEntries.push({ zone: entry.zone, levelCode: entry.levelCode, oreType: entry.oreType, quantity: entry.quantity, levelOrder: numberValue(level && (level.order_no === undefined ? level.orderNo : level.order_no), 0), baseValue: baseValue, appliedMultiplier: appliedMultiplier, score: score });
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
    return { useSimple: useSimple, entries: normalizedEntries, zoneScores: zoneScores, rawScore: rawScore, weightKg: weightKg, lengthMm: lengthMm, widthMm: widthMm, heightMm: heightMm, maxDimMm: maxDimMm, specPenaltyPct: specPenalty * 100, yellowCards: yellowCards, yellowPenaltyPct: yellowPenalty * 100, totalPenaltyPct: totalPenalty * 100, manualAdjust: manualAdjust, finalScore: finalScore, forfeited: redCard || yellowCards >= config.penalties.redCardYellowThreshold, visionUnlocked: visionUnlocked, visionMaxLevel: visionMaxLevel, visionMaxCode: visionMaxCode, effectiveMultiplier: effectiveMultiplier };
  }

  function readSide(modalBody, side) {
    const readField = field => {
      const element = modalBody.querySelector('[data-side-field="' + side + '.' + field + '"]');
      if (!element) return '';
      return element.type === 'checkbox' ? Boolean(element.checked) : element.value;
    };
    const entries = [];
    modalBody.querySelectorAll('[data-entry-side="' + side + '"]').forEach(element => {
      const quantity = quantityValue(element.value);
      if (quantity) entries.push({ zone: element.dataset.entryZone, levelCode: element.dataset.entryLevel || '', oreType: element.dataset.entryOre, quantity: quantity });
    });
    const optionalDim = field => {
      const raw = readField(field);
      if (raw === '' || raw === null || raw === undefined) return null;
      return numberValue(raw, null);
    };
    return { useSimple: Boolean(readField('useSimple')), yellowCards: quantityValue(readField('yellowCards')), redCard: Boolean(readField('redCard')), weightKg: optionalDim('weightKg'), lengthMm: optionalDim('lengthMm'), widthMm: optionalDim('widthMm'), heightMm: optionalDim('heightMm'), manualAdjust: numberValue(readField('manualAdjust'), 0), entries: entries };
  }

  function readLocalGame(modalBody, state) {
    const red = readSide(modalBody, 'red');
    const blue = readSide(modalBody, 'blue');
    const redCalc = computeSide(red, state.levels, state.scoringConfig);
    const blueCalc = computeSide(blue, state.levels, state.scoringConfig);
    let winnerSide = 'draw';
    if (redCalc.forfeited && !blueCalc.forfeited) winnerSide = 'blue';
    else if (blueCalc.forfeited && !redCalc.forfeited) winnerSide = 'red';
    else if (redCalc.forfeited && blueCalc.forfeited) winnerSide = 'draw';
    else if (redCalc.finalScore > blueCalc.finalScore) winnerSide = 'red';
    else if (blueCalc.finalScore > redCalc.finalScore) winnerSide = 'blue';
    return { status: modalBody.querySelector('#sg-status').value, resultStatus: modalBody.querySelector('#sg-result-status').value, red: red, blue: blue, redCalc: redCalc, blueCalc: blueCalc, winnerSide: winnerSide };
  }

  function projectedScore(state, local) {
    const rows = state.games.filter(game => Number(game.gameNo) !== Number(state.currentNo));
    let red = 0;
    let blue = 0;
    rows.concat([{ status: local.status, resultStatus: local.resultStatus, winnerSide: local.winnerSide }]).forEach(game => {
      if (game.status !== 'finished' && game.resultStatus !== 'official') return;
      if (game.winnerSide === 'red') red += 1;
      if (game.winnerSide === 'blue') blue += 1;
    });
    return { red: red, blue: blue };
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
  function resultOptions(value) {
    return Object.entries(RESULT_STATUS_TEXT).map(pair => '<option value="' + esc(pair[0]) + '" ' + (pair[0] === value ? 'selected' : '') + '>' + esc(pair[1]) + '</option>').join('');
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
    let html = '<form id="score-game-form" class="space-y-4">' +
      '<div class="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-white/[0.04] border border-white/10"><div><label class="admin-label">赛制</label><select id="sg-bo" class="admin-select">';
    for (let number = 1; number <= 5; number += 1) html += '<option value="BO' + number + '" ' + (state.latestMatch.boFormat === 'BO' + number ? 'selected' : '') + '>BO' + number + '</option>';
    html += '</select></div><div class="flex-1 min-w-[220px]"><div class="admin-label">小局标签页</div><div class="flex flex-wrap gap-1.5">' + renderTabs(state) + '</div></div>';
    if (hasSaved) html += '<button type="button" id="sg-delete" class="admin-btn admin-btn--danger admin-btn--sm self-end">删除第 ' + esc(state.currentNo) + ' 局</button>';
    html += '</div><div class="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-white/[0.04] border border-white/10"><div><label class="admin-label">当前小局状态</label><select id="sg-status" class="admin-select">' + statusOptions(game.status || 'upcoming') + '</select></div><div><label class="admin-label">当前结果状态</label><select id="sg-result-status" class="admin-select">' + resultOptions(game.resultStatus || 'draft') + '</select></div><div class="ml-auto text-sm font-bold text-white" data-projected-top>预计本局胜方：— · 预计整场小局胜负比：0 : 0</div></div>' +
      '<div class="grid grid-cols-1 lg:grid-cols-2 gap-3.5">' + renderSideCard('red', game, state.levels, config, state.latestMatch) + renderSideCard('blue', game, state.levels, config, state.latestMatch) + '</div>' +
      '<div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-white/[0.04] border border-white/10"><div class="text-sm font-bold text-white" data-projected-bottom>预计本局胜方：— · 预计整场小局胜负比：0 : 0</div><div class="text-[11.5px] ' + (state.latestMatch.stageCode === 'TRAINING' ? 'text-[#fbbf24] font-semibold' : 'text-[#7e98b8]') + '">' + (state.latestMatch.stageCode === 'TRAINING' ? '⚠ 适应性训练仅作赛程展示，不计入瑞士轮积分榜及任何 18 项关键数据指标。' : '提示：仅 official 小局会进入瑞士轮正式积分榜与 18 项关键数据榜单。') + '</div></div>' +
      '<div><label class="admin-label">修订说明 / 原因（可选，写入审计日志）</label><input id="sg-reason" class="admin-input" placeholder="例如：裁判现场确认结算单" /></div><div id="sg-error" class="admin-form-error hidden"></div>' +
      '<details class="rounded-xl bg-white/[0.03] border border-white/10 p-3"><summary class="cursor-pointer text-sm font-bold text-white">本场修改审计记录（' + esc(state.audits.length) + '）</summary><div class="mt-3">' + renderAudits(state.audits) + '</div></details>' +
      '<div class="flex justify-end gap-2 pt-2 border-t border-white/10"><button type="button" class="admin-btn" id="sg-cancel">取消</button><button type="submit" class="admin-btn admin-btn--primary px-5" id="sg-save">保存第 ' + esc(state.currentNo) + ' 局（写入审计）</button></div></form>';
    return html;
  }

  function refreshModal(modalBody, state) {
    const local = readLocalGame(modalBody, state);
    ['red', 'blue'].forEach(side => {
      const calc = local[side + 'Calc'];
      const setText = (key, value) => {
        const element = modalBody.querySelector('[data-summary="' + side + '.' + key + '"]');
        if (element) element.textContent = String(value);
      };
      setText('rawScore', calc.rawScore);
      setText('specPenaltyPct', calc.specPenaltyPct.toFixed(2) + '%');
      setText('yellowPenaltyPct', calc.yellowPenaltyPct.toFixed(2) + '%');
      setText('totalPenaltyPct', calc.totalPenaltyPct.toFixed(2) + '%');
      setText('finalScore', calc.finalScore);
      const forfeit = modalBody.querySelector('[data-summary="' + side + '.forfeit"]');
      if (forfeit) forfeit.classList.toggle('hidden', !calc.forfeited);
      const highest = modalBody.querySelector('[data-side-highest="' + side + '"]');
      if (highest) highest.textContent = '最高等级：' + (calc.visionMaxCode || '—');
      const notice = modalBody.querySelector('[data-simple-notice="' + side + '"]');
      const hasSimpleQuantity = calc.entries.some(entry => entry.zone === 'simple' && entry.quantity > 0);
      if (hasSimpleQuantity) {
        const simpleToggle = modalBody.querySelector('[data-side-field="' + side + '.useSimple"]');
        if (simpleToggle) simpleToggle.checked = true;
      }
      if (notice) notice.classList.toggle('hidden', !(calc.useSimple && hasSimpleQuantity));
      const inspectionBadge = modalBody.querySelector('[data-inspection-badge="' + side + '"]');
      if (inspectionBadge) {
        if (calc.maxDimMm !== null) {
          inspectionBadge.textContent = 'max(L,W,H) ' + calc.maxDimMm + 'mm' + (calc.specPenaltyPct > 0 ? ' · 扣分 ' + calc.specPenaltyPct.toFixed(2) + '%' : ' · 合规');
        } else if (calc.specPenaltyPct > 0) {
          inspectionBadge.textContent = '重量超限 · 扣分 ' + calc.specPenaltyPct.toFixed(2) + '%';
        } else {
          inspectionBadge.textContent = '未录入尺寸';
        }
      }
      const unlock = modalBody.querySelector('[data-unlock-state="' + side + '"]');
      if (unlock) unlock.textContent = calc.useSimple ? '台阶/插杆（简单模式倍率）' : '台阶/插杆默认解锁（常规倍率）';
      ['simple', 'vision', 'step', 'peg'].forEach(zone => {
        const subtotal = modalBody.querySelector('[data-zone-subtotal="' + side + '.' + zone + '"]');
        if (subtotal) subtotal.textContent = String(calc.zoneScores[zone] || 0);
      });
      modalBody.querySelectorAll('[data-level-subtotal^="' + side + '|"]').forEach(element => {
        const code = element.dataset.levelSubtotal.split('|').slice(1).join('|');
        const subtotal = calc.entries.filter(entry => entry.zone === 'vision' && entry.levelCode === code).reduce((sum, entry) => sum + entry.score, 0);
        element.textContent = String(Number(subtotal.toFixed(2)));
      });
      ['step', 'peg'].forEach(zone => {
        const multiplier = modalBody.querySelector('[data-effective-multiplier="' + side + '.' + zone + '"]');
        if (multiplier) multiplier.textContent = '×' + calc.effectiveMultiplier(zone);
      });
    });
    const projected = projectedScore(state, local);
    const projectedText = '预计本局胜方：' + (local.winnerSide === 'red' ? '红方' : local.winnerSide === 'blue' ? '蓝方' : '平局') + ' · 预计整场小局胜负比：' + projected.red + ' : ' + projected.blue;
    const top = modalBody.querySelector('[data-projected-top]');
    const bottom = modalBody.querySelector('[data-projected-bottom]');
    if (top) top.textContent = projectedText;
    if (bottom) bottom.textContent = projectedText;
    return local;
  }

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
      ctx: ctx,
      onSaved: onSaved
    };
    if (!state.games.some(game => Number(game.gameNo) === state.currentNo) && state.games.length) state.currentNo = Number(state.games[state.games.length - 1].gameNo);
    const body = window.AdminApp.openModal({ title: (state.latestMatch.matchCode || state.latestMatch.id) + ' · ' + (state.latestMatch.stageCode || '') + ' · ' + (state.latestMatch.boFormat || 'BO1'), badge: STATUS_TEXT[state.latestMatch.status] || state.latestMatch.status, badgeClass: 'admin-badge is-' + (state.latestMatch.status || 'upcoming'), maxWidth: 'max-w-6xl', html: renderModalHtml(state) });
    if (!body) return;
    bindModal(body, state, onSaved);
    refreshModal(body, state);
  }

  function bindModal(body, state, onSaved) {
    const status = body.querySelector('#sg-status');
    const resultStatus = body.querySelector('#sg-result-status');
    if (status) status.addEventListener('change', () => {
      if (status.value === 'live') resultStatus.value = 'live_preview';
      else if (status.value === 'pending_review') resultStatus.value = 'pending_review';
      else if (status.value === 'finished') resultStatus.value = 'official';
      else if (status.value === 'upcoming') resultStatus.value = 'draft';
      refreshModal(body, state);
    });
    body.querySelectorAll('input, select').forEach(element => {
      if (element.id === 'sg-bo' || element.id === 'sg-status' || element.id === 'sg-result-status') return;
      element.addEventListener('input', () => refreshModal(body, state));
      element.addEventListener('change', () => refreshModal(body, state));
    });
    body.querySelectorAll('[data-game-tab]').forEach(button => button.addEventListener('click', async () => {
      state.currentNo = Number(button.dataset.gameTab);
      await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, state.currentNo);
    }));
    const boSelect = body.querySelector('#sg-bo');
    if (boSelect) boSelect.addEventListener('change', async () => {
      const nextBo = boSelect.value;
      const oldBo = state.latestMatch.boFormat;
      const nextMax = Number(nextBo.slice(2));
      const overflow = state.games.some(game => Number(game.gameNo) > nextMax);
      if (overflow && !window.confirm('当前已有超出 ' + nextBo + ' 的小局数据，继续切换后这些数据将保留但不可在当前赛制中录入。是否继续？')) {
        boSelect.value = oldBo;
        return;
      }
      try {
        boSelect.disabled = true;
        await api.updateMatch(state.latestMatch.dbId, { boFormat: nextBo });
        window.AdminApp.toast('赛制已切换为 ' + nextBo, 'success');
        if (typeof onSaved === 'function') onSaved();
        await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, Math.min(state.currentNo, nextMax));
      } catch (error) {
        boSelect.value = oldBo;
        window.AdminApp.toast('切换赛制失败：' + error.message, 'error');
      } finally {
        boSelect.disabled = false;
      }
    });
    const deleteButton = body.querySelector('#sg-delete');
    if (deleteButton) deleteButton.addEventListener('click', async () => {
      const reason = (body.querySelector('#sg-reason') && body.querySelector('#sg-reason').value.trim()) || ('删除第 ' + state.currentNo + ' 局');
      if (!window.confirm('确认删除第 ' + state.currentNo + ' 局吗？')) return;
      try {
        const response = await api.deleteMatchGame(state.latestMatch.dbId, state.currentNo, reason);
        window.AdminApp.toast('已删除第 ' + state.currentNo + ' 局' + (response.rollup && response.rollup.status ? '，本场状态 ' + response.rollup.status : ''), 'success');
        if (typeof onSaved === 'function') onSaved();
        await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, Math.min(state.currentNo, state.maxGames));
      } catch (error) {
        window.AdminApp.toast('删除小局失败：' + error.message, 'error');
      }
    });
    const cancel = body.querySelector('#sg-cancel');
    if (cancel) cancel.addEventListener('click', window.AdminApp.closeModal);
    const form = body.querySelector('#score-game-form');
    if (form) form.addEventListener('submit', async event => {
      event.preventDefault();
      const errorElement = body.querySelector('#sg-error');
      const saveButton = body.querySelector('#sg-save');
      errorElement.classList.add('hidden');
      saveButton.disabled = true;
      try {
        const local = readLocalGame(body, state);
        const payload = { status: local.status, resultStatus: local.resultStatus, reason: body.querySelector('#sg-reason').value.trim(), red: local.red, blue: local.blue };
        const response = await api.saveMatchGame(state.latestMatch.dbId, state.currentNo, payload);
        const advanced = Array.isArray(response.advancedMatches) ? response.advancedMatches : [];
        window.AdminApp.toast('已保存第 ' + state.currentNo + ' 局' + (advanced.length ? '，已推进 ' + advanced.join(', ') : ''), 'success');
        if (typeof onSaved === 'function') onSaved();
        await loadMatchGames(state.latestMatch, state.ctx, state.onSaved, state.currentNo);
      } catch (error) {
        errorElement.textContent = error.message || '保存失败';
        errorElement.classList.remove('hidden');
      } finally {
        saveButton.disabled = false;
      }
    });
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
      const response = await api.getMatches(ctx.eventId, filters);
      const matches = Array.isArray(response.matches) ? response.matches : (Array.isArray(response) ? response : []);
      lastMatches = matches;
      let html = '<div class="stats-heading"><div class="stats-heading-main"><div class="stats-heading-line"><span class="stats-heading-accent" aria-hidden="true"></span><h2>比赛录分与小局原始规则录入</h2></div></div><div class="stats-heading-meta admin-mono">共 ' + esc(matches.length) + ' 场 · 点击任意场次录入小局</div></div>' +
        '<div class="admin-toolbar"><button type="button" class="admin-filter-pill ' + (filters.stage === '' ? 'is-active' : '') + '" data-stage="">全部赛段</button><button type="button" class="admin-filter-pill ' + (filters.stage === 'TRAINING' ? 'is-active' : '') + '" data-stage="TRAINING">适应性训练</button><button type="button" class="admin-filter-pill ' + (filters.stage === 'SWISS' ? 'is-active' : '') + '" data-stage="SWISS">瑞士轮</button><button type="button" class="admin-filter-pill ' + (filters.stage === 'KO' ? 'is-active' : '') + '" data-stage="KO">淘汰赛</button><span class="w-px h-5 bg-white/15 mx-1"></span>' +
        '<select id="scoring-date-filter" class="admin-select" style="width:140px;min-height:30px;padding:4px 8px;"><option value="" ' + (filters.date === '' ? 'selected' : '') + '>全部日期</option><option value="12-27" ' + (filters.date === '12-27' ? 'selected' : '') + '>12-27 训练</option><option value="12-28" ' + (filters.date === '12-28' ? 'selected' : '') + '>12-28 瑞士轮</option><option value="12-29" ' + (filters.date === '12-29' ? 'selected' : '') + '>12-29 淘汰赛</option></select>' +
        '<select id="scoring-status-filter" class="admin-select" style="width:140px;min-height:30px;padding:4px 8px;"><option value="" ' + (filters.status === '' ? 'selected' : '') + '>全部状态</option><option value="upcoming" ' + (filters.status === 'upcoming' ? 'selected' : '') + '>未开始</option><option value="live" ' + (filters.status === 'live' ? 'selected' : '') + '>进行中</option><option value="pending_review" ' + (filters.status === 'pending_review' ? 'selected' : '') + '>待复核</option><option value="finished" ' + (filters.status === 'finished' ? 'selected' : '') + '>已结束</option></select><button type="button" id="scoring-refresh-btn" class="admin-btn admin-btn--sm ml-auto">刷新列表</button></div>' +
        '<div class="stats-board"><div class="admin-table-wrap" style="max-height:calc(100vh - 260px);overflow:auto;"><table class="admin-table"><thead><tr><th>编号</th><th>日期 / 时间</th><th>赛段 / 赛制</th><th>红方</th><th class="text-center">比分</th><th>蓝方</th><th class="text-center">状态 / 正式性</th><th class="text-right">操作</th></tr></thead><tbody>';
      if (matches.length) {
        html += matches.map(match => {
          const result = match.result;
          const rowClass = match.status === 'live' ? 'is-live-tr' : match.status === 'pending_review' ? 'is-review-tr' : '';
          let gameLabels = '';
          if (Array.isArray(match.games)) gameLabels = match.games.map(game => '<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded ' + ((game.status === 'live' || game.resultStatus === 'live_preview') ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/5 text-[#9bb2cd]') + '">' + statusDot(game.status) + 'G' + esc(game.gameNo) + ' ' + esc(game.redFinalScore) + ':' + esc(game.blueFinalScore) + '</span>').join('');
          return '<tr class="' + rowClass + '"><td class="admin-mono font-bold text-[#fbbf24]">' + esc(match.matchCode) + (Array.isArray(match.overrides) && match.overrides.length ? '<span class="admin-badge is-override ml-1">覆盖</span>' : '') + '</td><td class="admin-mono text-xs text-[#b8cce3]"><div>' + esc(match.dateKey || '-') + '</div><div class="text-[#7e98b8]">' + esc(match.timeSlot || '时间待定') + '</div></td><td class="text-xs"><span class="font-semibold text-white">' + esc(match.stageCode) + '</span><span class="text-[#7e98b8] ml-1">' + esc(match.boFormat) + '</span></td><td><span class="stats-team">' + renderLogo(match.redName || 'TBD', match.redTeamKey || 'R', match.redLogo) + '<span class="text-[#fecaca] font-semibold">' + esc(match.redName || match.redPlaceholder || '待定') + '</span></span></td><td class="text-center admin-mono font-extrabold text-base whitespace-nowrap"><span class="text-[#f87171]">' + esc(result ? result.redScore : '–') + '</span><span class="text-[#64748b] mx-1">:</span><span class="text-[#60a5fa]">' + esc(result ? result.blueScore : '–') + '</span>' + (gameLabels ? '<div class="flex flex-wrap justify-center gap-1 mt-1">' + gameLabels + '</div>' : '') + '</td><td><span class="stats-team">' + renderLogo(match.blueName || 'TBD', match.blueTeamKey || 'B', match.blueLogo) + '<span class="text-[#bfdbfe] font-semibold">' + esc(match.blueName || match.bluePlaceholder || '待定') + '</span></span></td><td class="text-center"><div class="flex flex-col items-center gap-1"><span class="admin-badge is-' + esc(match.status) + '">' + esc(STATUS_TEXT[match.status] || match.status) + '</span>' + (result ? '<span class="text-[10.5px] text-[#7e98b8] admin-mono">' + esc(result.resultStatus) + '</span>' : '') + '</div></td><td class="text-right whitespace-nowrap"><div class="inline-flex items-center gap-1.5">' + ((match.status !== 'live' && match.status !== 'finished') ? '<button type="button" class="admin-btn admin-btn--sm" data-set-live="' + esc(match.dbId) + '">开赛</button>' : '') + '<button type="button" class="admin-btn admin-btn--primary admin-btn--sm" data-open-score="' + esc(match.dbId) + '">录分/明细</button></div></td></tr>';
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

  window.AdminApp.scoring = { render: render, openScoreModal: openScoreModal };
})();
