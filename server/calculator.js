import crypto from 'node:crypto';
import { db, parseJson, json, now, audit } from './db.js';
import { SOURCE_DATA } from './source-data.js';

export const STATS_GROUPS = SOURCE_DATA.STATS_GROUPS;
const STAT_KEYS = STATS_GROUPS.flatMap((group) => group.columns.map((column) => column.key));
const STAT_FIELDS = {
  maxSingleScore: ['total_score', 'max'],
  avgScore: ['total_score', 'avg'],
  visionMaxLevel: ['vision_level', 'max'],
  visionAvgLevel: ['vision_level', 'avg'],
  maxSimple: ['simple_score', 'max'],
  maxPeg: ['peg_score', 'max'],
  maxStep: ['step_score', 'max'],
  maxVision: ['vision_score', 'max'],
  avgSimple: ['simple_score', 'avg'],
  avgPeg: ['peg_score', 'avg'],
  avgStep: ['step_score', 'avg'],
  avgVision: ['vision_score', 'avg'],
  golfAvg: ['golf_count', 'avg'],
  sandbagAvg: ['sandbag_count', 'avg'],
  energyAvg: ['energy_count', 'avg'],
  golfMax: ['golf_count', 'max'],
  sandbagMax: ['sandbag_count', 'max'],
  energyMax: ['energy_count', 'max']
};

const q = (sql, params = []) => db.prepare(sql).all(...params);
const one = (sql, params = []) => db.prepare(sql).get(...params);
const run = (sql, params = []) => db.prepare(sql).run(...params);
const round1 = (value) => value === null || value === undefined ? null : Number(Number(value).toFixed(1));
const round2 = (value) => value === null || value === undefined ? null : Number(Number(value).toFixed(2));

function eventRow(eventId) {
  return one('SELECT * FROM events WHERE id=?', [Number(eventId)]);
}

function stageRow(eventId, stageCode) {
  return one('SELECT * FROM stages WHERE event_id=? AND stage_code=?', [Number(eventId), stageCode]);
}

function teamRows(eventId) {
  return q('SELECT * FROM teams WHERE event_id=? AND status=\'active\' ORDER BY COALESCE(seed,999), id', [Number(eventId)]);
}

function mapTeams(eventId) {
  const rows = teamRows(eventId);
  return {
    byDbId: new Map(rows.map((team) => [Number(team.id), team])),
    byKey: new Map(rows.map((team) => [team.team_key, team]))
  };
}

function getActiveOverrides(eventId, entityType, entityId) {
  const timestamp = now();
  return q(`SELECT * FROM overrides
            WHERE event_id=? AND entity_type=? AND entity_id=? AND deleted_at IS NULL
              AND (valid_from IS NULL OR valid_from<=?)
              AND (valid_to IS NULL OR valid_to>=?)
            ORDER BY priority DESC, id DESC`, [Number(eventId), entityType, Number(entityId), timestamp, timestamp]);
}

function parseOverride(value) {
  try { return JSON.parse(value); } catch { return value; }
}

function setField(target, fieldPath, value) {
  const parts = String(fieldPath || '').split('.').filter(Boolean);
  if (!parts.length) return;
  let cursor = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    if (!cursor[parts[index]] || typeof cursor[parts[index]] !== 'object') cursor[parts[index]] = {};
    cursor = cursor[parts[index]];
  }
  cursor[parts[parts.length - 1]] = value;
}

function applyOverrides(target, overrides) {
  const result = { ...target };
  for (const override of overrides) setField(result, override.field_path, parseOverride(override.override_value));
  if (overrides.length) result.isOverridden = true;
  return result;
}

function canonicalResult(matchId) {
  return one('SELECT * FROM match_results WHERE match_id=? AND is_canonical=1', [Number(matchId)]);
}

function canonicalMatchRows(eventId) {
  return q(`SELECT m.*, s.stage_code, s.name AS stage_name,
                   r.id AS result_id, r.red_score, r.blue_score, r.winner_team_id,
                   r.games_json, r.result_status, r.source_ref AS result_source_ref, r.reason AS result_reason
            FROM matches m
            JOIN stages s ON s.id=m.stage_id
            LEFT JOIN match_results r ON r.match_id=m.id AND r.is_canonical=1
            WHERE m.event_id=?
            ORDER BY m.date_key, m.round_no, m.match_no, m.id`, [Number(eventId)]);
}

function officialSwissRows(eventId) {
  return q(`SELECT m.*, r.red_score, r.blue_score, r.winner_team_id, r.result_status
            FROM matches m
            JOIN stages s ON s.id=m.stage_id AND s.stage_code='SWISS'
            JOIN match_results r ON r.match_id=m.id AND r.is_canonical=1 AND r.result_status='official'
            WHERE m.event_id=? AND m.status='finished'
            ORDER BY m.round_no, m.match_no, m.id`, [Number(eventId)]);
}

function allOfficialStats(eventId) {
  return q(`SELECT mts.*, m.match_code, m.event_id, s.stage_code
            FROM match_team_stats mts
            JOIN matches m ON m.id=mts.match_id
            JOIN stages s ON s.id=m.stage_id
            JOIN match_results r ON r.match_id=m.id AND r.is_canonical=1 AND r.result_status='official'
            WHERE m.event_id=? AND m.status='finished' AND s.stage_code<>'TRAINING'`, [Number(eventId)]);
}

export const ORE_TYPES = ['golf', 'sandbag', 'energy'];
export const ZONE_KEYS = ['simple', 'vision', 'step', 'peg'];

export function defaultScoringConfig() {
  return {
    zones: {
      simple: { label: '简单兑换区', multiplier: 0.5, simpleModeMultiplier: 0.5, requiresUnlock: false, ores: { golf: 15, sandbag: 30, energy: 50 } },
      vision: { label: '视觉自动兑换区', multiplier: 1.0, simpleModeMultiplier: 1.0, requiresUnlock: false, ores: { golf: 15, sandbag: 30, energy: 50 } },
      step:   { label: '台阶兑换区', multiplier: 1.5, simpleModeMultiplier: 1.0, requiresUnlock: false, ores: { golf: 15, sandbag: 30, energy: 50 } },
      peg:    { label: '插杆兑换区', multiplier: 2.0, simpleModeMultiplier: 1.0, requiresUnlock: false, ores: { golf: 0,  sandbag: 0,  energy: 50 } }
    },
    penalties: {
      yellowCardRatio: 0.3,
      redCardYellowThreshold: 3,
      maxWeightKg: 4,
      maxDimMm: 400
    }
  };
}

function nonNeg(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function normalizeScoringConfig(raw) {
  const base = defaultScoringConfig();
  const src = raw && typeof raw === 'object' ? raw : {};
  const zones = {};
  for (const key of ZONE_KEYS) {
    const def = base.zones[key];
    const z = (src.zones && src.zones[key]) || {};
    const ores = {};
    for (const ore of ORE_TYPES) {
      ores[ore] = z.ores && z.ores[ore] !== undefined ? nonNeg(z.ores[ore], def.ores[ore]) : def.ores[ore];
    }
    zones[key] = {
      label: typeof z.label === 'string' && z.label.trim() ? z.label.trim() : def.label,
      multiplier: z.multiplier !== undefined ? nonNeg(z.multiplier, def.multiplier) : def.multiplier,
      simpleModeMultiplier: z.simpleModeMultiplier !== undefined ? nonNeg(z.simpleModeMultiplier, def.simpleModeMultiplier) : def.simpleModeMultiplier,
      requiresUnlock: false,
      ores
    };
  }
  const p = src.penalties || {};
  return {
    zones,
    penalties: {
      yellowCardRatio: p.yellowCardRatio !== undefined ? Math.min(1, nonNeg(p.yellowCardRatio, base.penalties.yellowCardRatio)) : base.penalties.yellowCardRatio,
      redCardYellowThreshold: p.redCardYellowThreshold !== undefined ? Math.max(1, Math.round(nonNeg(p.redCardYellowThreshold, base.penalties.redCardYellowThreshold))) : base.penalties.redCardYellowThreshold,
      maxWeightKg: p.maxWeightKg !== undefined ? Math.max(0.1, nonNeg(p.maxWeightKg, base.penalties.maxWeightKg)) : base.penalties.maxWeightKg,
      maxDimMm: p.maxDimMm !== undefined ? Math.max(1, nonNeg(p.maxDimMm, base.penalties.maxDimMm)) : base.penalties.maxDimMm
    }
  };
}

export function getEventScoringConfig(eventId) {
  const ev = eventRow(eventId);
  return normalizeScoringConfig(parseJson(ev?.scoring_config_json, {}));
}

export function computeGameSide(sideInput, levels, scoringConfig) {
  const cfg = normalizeScoringConfig(scoringConfig);
  const levelList = Array.isArray(levels) ? levels.filter((lv) => lv.active !== 0) : [];
  const levelMap = new Map(levelList.map((lv) => [String(lv.code), lv]));
  const input = sideInput && typeof sideInput === 'object' ? sideInput : {};
  const rawEntries = Array.isArray(input.entries) ? input.entries : [];

  const merged = new Map();
  for (const entry of rawEntries) {
    if (!entry) continue;
    const zone = String(entry.zone || '');
    const oreType = String(entry.oreType || entry.ore_type || '');
    if (!ZONE_KEYS.includes(zone) || !ORE_TYPES.includes(oreType)) continue;
    const levelCode = zone === 'vision' ? String(entry.levelCode || entry.level_code || '') : '';
    if (zone === 'vision' && !levelMap.has(levelCode)) continue;
    const qty = Math.max(0, Math.round(Number(entry.quantity || 0)));
    if (!qty) continue;
    const k = `${zone}|${levelCode}|${oreType}`;
    merged.set(k, { zone, levelCode, oreType, quantity: (merged.get(k)?.quantity || 0) + qty });
  }

  let hasSimpleQty = false;
  let visionCount = 0;
  let visionMaxLevel = 0;
  for (const e of merged.values()) {
    if (e.zone === 'simple' && e.quantity > 0 && cfg.zones.simple.ores[e.oreType] > 0) hasSimpleQty = true;
    if (e.zone === 'vision' && e.quantity > 0 && cfg.zones.vision.ores[e.oreType] > 0) {
      visionCount += e.quantity;
      const lvOrder = Number(levelMap.get(e.levelCode)?.order_no || 0);
      if (lvOrder > visionMaxLevel) visionMaxLevel = lvOrder;
    }
  }

  const useSimple = Boolean(input.useSimple || input.use_simple || hasSimpleQty);
  const visionUnlocked = visionCount > 0;

  let simpleScore = 0;
  let visionScore = 0;
  let stepScore = 0;
  let pegScore = 0;
  let golfCount = 0;
  let sandbagCount = 0;
  let energyCount = 0;

  const zoneEffectiveMultiplier = (zone) => {
    const zCfg = cfg.zones[zone];
    if (zone === 'simple') return useSimple ? zCfg.multiplier : 0;
    if (zone === 'vision') return zCfg.multiplier;
    return useSimple ? zCfg.simpleModeMultiplier : zCfg.multiplier;
  };

  const normalizedEntries = [];
  for (const e of merged.values()) {
    const zCfg = cfg.zones[e.zone];
    const baseValue = Number(zCfg.ores[e.oreType] || 0);
    const lv = e.zone === 'vision' ? levelMap.get(e.levelCode) : null;
    const appliedMultiplier = e.zone === 'vision'
      ? Number(lv?.multiplier ?? 1) * zCfg.multiplier
      : zoneEffectiveMultiplier(e.zone);
    const score = Number((e.quantity * baseValue * appliedMultiplier).toFixed(4));
    if (e.zone === 'simple') simpleScore += score;
    else if (e.zone === 'vision') visionScore += score;
    else if (e.zone === 'step') stepScore += score;
    else if (e.zone === 'peg') pegScore += score;

    if (e.oreType === 'golf') golfCount += e.quantity;
    else if (e.oreType === 'sandbag') sandbagCount += e.quantity;
    else if (e.oreType === 'energy') energyCount += e.quantity;

    normalizedEntries.push({
      zone: e.zone,
      levelCode: e.levelCode,
      levelOrder: Number(lv?.order_no || 0),
      oreType: e.oreType,
      quantity: e.quantity,
      baseValue,
      appliedMultiplier,
      score
    });
  }

  simpleScore = Number(simpleScore.toFixed(2));
  visionScore = Number(visionScore.toFixed(2));
  stepScore = Number(stepScore.toFixed(2));
  pegScore = Number(pegScore.toFixed(2));
  const rawScore = Number((simpleScore + visionScore + stepScore + pegScore).toFixed(2));

  const parseOptionalDim = (value) => {
    if (value === undefined || value === '' || value === null) return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const weightKg = parseOptionalDim(input.weightKg);
  const lengthMm = parseOptionalDim(input.lengthMm);
  const widthMm = parseOptionalDim(input.widthMm);
  const heightMm = parseOptionalDim(input.heightMm);
  const providedDims = [lengthMm, widthMm, heightMm].filter((d) => d !== null);
  const maxDimMm = providedDims.length ? Math.max(...providedDims) : parseOptionalDim(input.maxDimMm);
  let specPenalty = 0;
  if ((weightKg !== null && weightKg > cfg.penalties.maxWeightKg)
    || (maxDimMm !== null && maxDimMm > cfg.penalties.maxDimMm)) {
    const rm = weightKg !== null ? Math.max(0, (weightKg - cfg.penalties.maxWeightKg) / cfg.penalties.maxWeightKg) : 0;
    const rd = maxDimMm !== null ? Math.max(0, (maxDimMm - cfg.penalties.maxDimMm) / cfg.penalties.maxDimMm) : 0;
    specPenalty = Math.min(1, 0.6 * (rm ** 1.5) + 1.5 * (rd ** 1.5));
  } else {
    specPenalty = Math.min(1, Math.max(0, Number(input.specPenaltyPct || 0)) / 100);
  }

  const yellowCards = Math.max(0, Math.round(Number(input.yellowCards || 0)));
  const redCard = Boolean(input.redCard);
  const manualAdjust = Number.isFinite(Number(input.manualAdjust)) ? Number(input.manualAdjust) : 0;
  const yellowPenalty = Math.min(1, yellowCards * cfg.penalties.yellowCardRatio);
  const totalPenalty = Math.min(1, specPenalty + yellowPenalty);
  const afterPenalty = Math.floor(rawScore * (1 - totalPenalty) + 0.5);
  const finalScore = Math.max(0, Number((afterPenalty + manualAdjust).toFixed(2)));
  const forfeited = Boolean(redCard || yellowCards >= cfg.penalties.redCardYellowThreshold);

  return {
    useSimple,
    visionUnlocked,
    visionMaxLevel,
    simpleScore,
    visionScore,
    stepScore,
    pegScore,
    rawScore,
    weightKg,
    lengthMm,
    widthMm,
    heightMm,
    maxDimMm,
    specPenaltyPct: Number((specPenalty * 100).toFixed(2)),
    yellowCards,
    redCard,
    yellowPenaltyPct: Number((yellowPenalty * 100).toFixed(2)),
    totalPenaltyPct: Number((totalPenalty * 100).toFixed(2)),
    manualAdjust,
    finalScore,
    forfeited,
    golfCount,
    sandbagCount,
    energyCount,
    stepMultiplier: zoneEffectiveMultiplier('step'),
    pegMultiplier: zoneEffectiveMultiplier('peg'),
    normalizedEntries
  };
}

function gameStatsRowsByTeam(eventId) {
  const games = q(`SELECT g.*, m.red_team_id, m.blue_team_id, m.match_code, s.stage_code
                   FROM match_games g
                   JOIN matches m ON m.id=g.match_id
                   JOIN stages s ON s.id=m.stage_id
                   WHERE m.event_id=? AND s.stage_code<>'TRAINING' AND m.status='finished' AND g.status='finished' AND g.result_status='official'`, [Number(eventId)]);
  if (!games.length) return { map: new Map(), matchIdsWithGames: new Set() };
  const exchanges = q(`SELECT e.* FROM match_game_exchanges e
                       JOIN match_games g ON g.id=e.game_id
                       JOIN matches m ON m.id=e.match_id
                       JOIN stages s ON s.id=m.stage_id
                       WHERE m.event_id=? AND s.stage_code<>'TRAINING' AND m.status='finished' AND g.status='finished' AND g.result_status='official'`, [Number(eventId)]);
  const exByGameSide = new Map();
  for (const ex of exchanges) {
    const k = `${ex.game_id}|${ex.side}`;
    if (!exByGameSide.has(k)) exByGameSide.set(k, []);
    exByGameSide.get(k).push(ex);
  }
  const map = new Map();
  const matchIdsWithGames = new Set();
  for (const g of games) {
    matchIdsWithGames.add(Number(g.match_id));
    for (const [side, teamId, totalScore] of [['red', g.red_team_id, g.red_final_score], ['blue', g.blue_team_id, g.blue_final_score]]) {
      if (!teamId) continue;
      const list = exByGameSide.get(`${g.id}|${side}`) || [];
      let simple_score = 0; let vision_score = 0; let step_score = 0; let peg_score = 0;
      let vision_level = 0; let golf_count = 0; let sandbag_count = 0; let energy_count = 0;
      for (const ex of list) {
        if (ex.zone === 'simple') simple_score += Number(ex.score || 0);
        else if (ex.zone === 'vision') {
          vision_score += Number(ex.score || 0);
          if (Number(ex.quantity || 0) > 0 && Number(ex.level_order || 0) > vision_level) vision_level = Number(ex.level_order || 0);
        } else if (ex.zone === 'step') step_score += Number(ex.score || 0);
        else if (ex.zone === 'peg') peg_score += Number(ex.score || 0);
        if (ex.ore_type === 'golf') golf_count += Number(ex.quantity || 0);
        else if (ex.ore_type === 'sandbag') sandbag_count += Number(ex.quantity || 0);
        else if (ex.ore_type === 'energy') energy_count += Number(ex.quantity || 0);
      }
      if (!map.has(Number(teamId))) map.set(Number(teamId), []);
      map.get(Number(teamId)).push({
        team_id: Number(teamId),
        simple_score, peg_score, step_score, vision_score, vision_level,
        golf_count, sandbag_count, energy_count,
        total_score: Number(totalScore || 0)
      });
    }
  }
  return { map, matchIdsWithGames };
}

function statsByTeam(eventId) {
  const { map: values, matchIdsWithGames } = gameStatsRowsByTeam(eventId);
  const legacyRows = allOfficialStats(eventId);
  for (const row of legacyRows) {
    if (matchIdsWithGames.has(Number(row.match_id))) continue;
    if (!values.has(Number(row.team_id))) values.set(Number(row.team_id), []);
    values.get(Number(row.team_id)).push(row);
  }
  return values;
}

export function buildTeamStats(eventId) {
  const teams = teamRows(eventId);
  const grouped = statsByTeam(eventId);
  const output = {};
  for (const team of teams) {
    const rows = grouped.get(Number(team.id)) || [];
    const metrics = {};
    for (const key of STAT_KEYS) {
      if (!rows.length) {
        metrics[key] = null;
        continue;
      }
      const [field, op] = STAT_FIELDS[key];
      const numbers = rows.map((row) => Number(row[field] || 0));
      const value = op === 'max'
        ? Math.max(...numbers)
        : numbers.reduce((sum, number) => sum + number, 0) / numbers.length;
      metrics[key] = key.includes('Avg') || key.startsWith('avg') || key === 'avgScore' ? round1(value) : Number(value);
    }
    const overrides = getActiveOverrides(eventId, 'team_stat', team.id);
    output[team.team_key] = applyOverrides(metrics, overrides);
  }
  return output;
}

export function buildStandings(eventId) {
  const numericEventId = Number(eventId);
  const teams = teamRows(numericEventId);
  const { byDbId } = mapTeams(numericEventId);
  const swissMatches = officialSwissRows(numericEventId);
  const map = new Map(teams.map((team) => [Number(team.id), {
    team,
    teamId: Number(team.id),
    played: 0,
    w: 0,
    d: 0,
    l: 0,
    bye: 0,
    points: 0,
    scoreFor: 0,
    scoreAgainst: 0,
    opponentScore: 0,
    form: []
  }]));

  const officialGamesByMatch = new Map();
  const gameScoreRows = q(`SELECT g.match_id,
                                  SUM(COALESCE(g.red_final_score, 0)) AS red_pts,
                                  SUM(COALESCE(g.blue_final_score, 0)) AS blue_pts,
                                  COUNT(*) AS cnt
                           FROM match_games g
                           JOIN matches m ON m.id=g.match_id
                           JOIN stages s ON s.id=m.stage_id AND s.stage_code='SWISS'
                           WHERE m.event_id=? AND m.status='finished' AND g.status='finished' AND g.result_status='official'
                           GROUP BY g.match_id`, [numericEventId]);
  for (const row of gameScoreRows) {
    officialGamesByMatch.set(Number(row.match_id), {
      redPts: Number(row.red_pts || 0),
      bluePts: Number(row.blue_pts || 0)
    });
  }

  // First pass. Every official Swiss match contributes match points from game-win ratio.
  // scoreFor/scoreAgainst/diff use raw game final scores when official match_games exist,
  // otherwise falling back to match_results scores.
  for (const match of swissMatches) {
    const red = map.get(Number(match.red_team_id));
    const blue = map.get(Number(match.blue_team_id));
    if (!red || !blue) continue;
    const redScore = Number(match.red_score || 0);
    const blueScore = Number(match.blue_score || 0);
    const rawPts = officialGamesByMatch.get(Number(match.id));
    const redFor = rawPts ? rawPts.redPts : redScore;
    const blueFor = rawPts ? rawPts.bluePts : blueScore;
    red.played += 1;
    blue.played += 1;
    red.scoreFor += redFor;
    red.scoreAgainst += blueFor;
    blue.scoreFor += blueFor;
    blue.scoreAgainst += redFor;
    if (redScore > blueScore) {
      red.w += 1;
      blue.l += 1;
      red.points += 2;
      red.form.push('W');
      blue.form.push('L');
    } else if (blueScore > redScore) {
      blue.w += 1;
      red.l += 1;
      blue.points += 2;
      blue.form.push('W');
      red.form.push('L');
    } else {
      red.d += 1;
      blue.d += 1;
      red.points += 1;
      blue.points += 1;
      red.form.push('D');
      blue.form.push('D');
    }
  }

  // A bye is awarded once when the round has at least one official result.
  const completedRounds = new Set(swissMatches.map((match) => Number(match.round_no)));
  const byes = q('SELECT round_no, team_id, bye_points FROM swiss_round_byes WHERE event_id=? ORDER BY round_no', [numericEventId]);
  for (const bye of byes) {
    if (!completedRounds.has(Number(bye.round_no))) continue;
    const row = map.get(Number(bye.team_id));
    if (!row) continue;
    row.bye += 1;
    row.points += Number(bye.bye_points ?? 1);
  }

  // Second pass. Buchholz is the sum of each opponent's final Swiss points.
  for (const match of swissMatches) {
    const red = map.get(Number(match.red_team_id));
    const blue = map.get(Number(match.blue_team_id));
    if (!red || !blue) continue;
    red.opponentScore += blue.points;
    blue.opponentScore += red.points;
  }

  const teamStats = buildTeamStats(numericEventId);
  const rows = [...map.values()].map((row) => {
    const team = row.team;
    const stats = teamStats[team.team_key] || {};
    const base = {
      id: team.team_key,
      dbId: Number(team.id),
      teamId: Number(team.id),
      teamKey: team.team_key,
      name: team.name,
      code: team.code,
      logo: team.logo_url || '',
      logoUrl: team.logo_url || '',
      school: team.school,
      shortName: team.short_name || team.name,
      color: team.color,
      played: row.played,
      w: row.w,
      d: row.d,
      l: row.l,
      bye: row.bye,
      opponentScore: Number(row.opponentScore),
      diff: Number(row.scoreFor - row.scoreAgainst),
      scoreFor: Number(row.scoreFor),
      scoreAgainst: Number(row.scoreAgainst),
      points: Number(row.points),
      totalDamage: Number(team.total_damage || 0),
      kills: Number(team.kills || 0),
      totalEcon: Number(team.total_econ || 0),
      visionMaxLevel: stats.visionMaxLevel === null || stats.visionMaxLevel === undefined ? 0 : Number(stats.visionMaxLevel),
      avgScore: stats.avgScore === null || stats.avgScore === undefined ? null : Number(stats.avgScore),
      form: row.form,
      isOverridden: false
    };
    const overrides = getActiveOverrides(numericEventId, 'team_standing', team.id);
    return applyOverrides(base, overrides);
  });

  rows.sort((a, b) => Number(b.points || 0) - Number(a.points || 0)
    || Number(b.opponentScore || 0) - Number(a.opponentScore || 0)
    || Number(b.diff || 0) - Number(a.diff || 0)
    || Number(b.scoreFor || 0) - Number(a.scoreFor || 0)
    || Number(b.visionMaxLevel || 0) - Number(a.visionMaxLevel || 0)
    || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'));
  rows.forEach((row, index) => { row.seed = index + 1; });
  return rows;
}

function dayMap(eventId) {
  return new Map(q('SELECT * FROM schedule_days WHERE event_id=? ORDER BY order_no', [Number(eventId)]).map((day) => [day.date_key, day]));
}

function displayDate(day) {
  if (!day) return '';
  const match = String(day.label).match(/^([^（]+)/);
  return match ? match[1] : day.short;
}

function stageDisplayName(stageCode, roundNo, matchCode) {
  if (stageCode === 'TRAINING') return '适应性训练 · BO1';
  if (stageCode === 'SWISS') return `瑞士轮 · R${roundNo}`;
  if (matchCode === '3RD') return '淘汰赛 · 季军赛';
  if (matchCode === 'FIN') return '淘汰赛 · 冠军赛';
  return `淘汰赛 · ${matchCode}`;
}

function gamesFor(result, status) {
  const games = parseJson(result?.games_json, []);
  if (Array.isArray(games) && games.length) return games;
  if (!result) return status === 'upcoming' ? ['待开赛'] : [];
  if (result.result_status === 'live_preview' || status === 'live') return [`进行中 (${result.red_score}:${result.blue_score})`];
  return [`${result.red_score}:${result.blue_score}`];
}

function publicMatch(row, teamsById, days) {
  const result = row.result_id ? {
    id: Number(row.result_id),
    redScore: row.red_score === null ? null : Number(row.red_score),
    blueScore: row.blue_score === null ? null : Number(row.blue_score),
    winnerTeamId: row.winner_team_id === null ? null : Number(row.winner_team_id),
    games: gamesFor(row, row.status),
    resultStatus: row.result_status,
    sourceRef: row.result_source_ref || null,
    reason: row.result_reason || ''
  } : null;
  const red = row.red_team_id ? teamsById.get(Number(row.red_team_id)) : null;
  const blue = row.blue_team_id ? teamsById.get(Number(row.blue_team_id)) : null;
  const day = days.get(row.date_key);
  const raw = {
    id: row.match_code,
    dbId: Number(row.id),
    matchCode: row.match_code,
    date: row.date_key,
    dateKey: row.date_key,
    dateLabel: displayDate(day),
    time: row.time_slot || '',
    timeSlot: row.time_slot || '',
    stage: stageDisplayName(row.stage_code, row.round_no, row.match_code),
    stageCode: row.stage_code,
    roundNo: Number(row.round_no),
    matchNo: Number(row.match_no),
    displayNo: row.display_no || String(row.match_no),
    bo: row.bo_format || row.format || 'BO1',
    boFormat: row.bo_format || row.format || 'BO1',
    arena: row.arena || row.field || '',
    red: red?.team_key || null,
    blue: blue?.team_key || null,
    redPlaceholder: row.red_placeholder || null,
    bluePlaceholder: row.blue_placeholder || null,
    status: row.status,
    resultStatus: result?.resultStatus || null,
    redScore: result?.redScore ?? null,
    blueScore: result?.blueScore ?? null,
    games: result?.games || gamesFor(null, row.status),
    isOverridden: false
  };
  return applyOverrides(raw, getActiveOverrides(row.event_id, 'match', row.id));
}

function slotFor(match, side, teamsById) {
  if (!match) return { side, teamId: null, score: '-', result: 'tbd', placeholder: '??' };
  const teamId = side === 'red' ? match.red_team_id : match.blue_team_id;
  const score = side === 'red' ? match.red_score : match.blue_score;
  const resultStatus = match.result_status;
  const team = teamId ? teamsById.get(Number(teamId)) : null;
  let result = 'tbd';
  if (team) {
    if (resultStatus === 'official') {
      result = Number(match.red_score) === Number(match.blue_score)
        ? 'pending'
        : (side === 'red' ? Number(match.red_score) > Number(match.blue_score) : Number(match.blue_score) > Number(match.red_score)) ? 'win' : 'loss';
    } else if (match.status === 'live' || resultStatus === 'live_preview') {
      result = 'live';
    } else {
      result = 'pending';
    }
  }
  const placeholder = side === 'red' ? match.red_placeholder : match.blue_placeholder;
  return {
    side,
    teamId: team?.team_key || null,
    score: score === null || score === undefined ? '-' : Number(score),
    result,
    ...(placeholder && !team ? { placeholder } : {})
  };
}

function flowRow(match, teamsById, fallbackCode = '') {
  return {
    matchId: match?.match_code || fallbackCode,
    no: String(match?.display_no || match?.match_no || '').padStart(2, '0'),
    a: slotFor(match, 'red', teamsById),
    b: slotFor(match, 'blue', teamsById)
  };
}

const SWISS_NODE_DEFS = [
  [{ id: 'r1-00', title: '瑞士轮第一轮 · 0-0', col: 0, order: 0, matches: ['R1-M1', 'R1-M2', 'R1-M3', 'R1-M4', 'R1-M5', 'R1-M6'] }],
  [
    { id: 'r2-10', title: '瑞士轮第二轮 · 1-0', col: 1, order: 0, matches: ['R2-M1', 'R2-M2', 'R2-M3'] },
    { id: 'r2-01', title: '瑞士轮第二轮 · 0-1 / 轮空', col: 1, order: 1, matches: ['R2-M4', 'R2-M5', 'R2-M6'] }
  ],
  [
    { id: 'r3-20', title: '瑞士轮第三轮 · 2-0', col: 2, order: 0, matches: ['R3-M1', 'R3-M2'] },
    { id: 'r3-11', title: '瑞士轮第三轮 · 1-1', col: 2, order: 1, matches: ['R3-M3', 'R3-M4', 'R3-M5'] },
    { id: 'r3-02', title: '瑞士轮第三轮 · 0-2', col: 2, order: 2, matches: ['R3-M6'] }
  ],
  [
    { id: 'r4-30', title: '瑞士轮第四轮 · 3-0', col: 3, order: 0, matches: ['R4-M1'] },
    { id: 'r4-21', title: '瑞士轮第四轮 · 2-1', col: 3, order: 1, matches: ['R4-M2', 'R4-M3'] },
    { id: 'r4-12', title: '瑞士轮第四轮 · 1-2', col: 3, order: 2, matches: ['R4-M4', 'R4-M5'] },
    { id: 'r4-03', title: '瑞士轮第四轮 · 0-3', col: 3, order: 3, matches: ['R4-M6'] }
  ],
  [
    { id: 'r5-40', title: '瑞士轮第五轮 · 4-0', col: 4, order: 0, matches: ['R5-M1'] },
    { id: 'r5-31', title: '瑞士轮第五轮 · 3-1', col: 4, order: 1, matches: ['R5-M2', 'R5-M3'] },
    { id: 'r5-22', title: '瑞士轮第五轮 · 2-2', col: 4, order: 2, matches: ['R5-M4', 'R5-M5'] },
    { id: 'r5-13', title: '瑞士轮第五轮 · 1-3', col: 4, order: 3, matches: ['R5-M6'] }
  ],
  [
    { id: 'res-top8', title: '晋级八强 · 第 1–8 名', col: 5, order: 0, result: 'top8' },
    { id: 'res-out', title: '未晋级 · 第 9–13 名', col: 5, order: 1, result: 'out' }
  ]
];

const SWISS_EDGES = [
  ['r1-00', 'r2-10', 'win'], ['r1-00', 'r2-01', 'loss'],
  ['r2-10', 'r3-20', 'win'], ['r2-10', 'r3-11', 'loss'],
  ['r2-01', 'r3-11', 'win'], ['r2-01', 'r3-02', 'loss'],
  ['r3-20', 'r4-30', 'win'], ['r3-20', 'r4-21', 'loss'],
  ['r3-11', 'r4-21', 'win'], ['r3-11', 'r4-12', 'loss'],
  ['r3-02', 'r4-12', 'win'], ['r3-02', 'r4-03', 'loss'],
  ['r4-30', 'r5-40', 'win'], ['r4-30', 'r5-31', 'loss'],
  ['r4-21', 'r5-31', 'win'], ['r4-21', 'r5-22', 'loss'],
  ['r4-12', 'r5-22', 'win'], ['r4-12', 'r5-13', 'loss'],
  ['r4-03', 'r5-13', 'win'],
  ['r5-40', 'res-top8', 'win'], ['r5-31', 'res-top8', 'win'], ['r5-22', 'res-top8', 'win'],
  ['r5-22', 'res-out', 'loss'], ['r5-13', 'res-out', 'loss']
].map(([from, to, type]) => ({ from, to, type }));

function buildTrainingFlow(matches, teamsById) {
  const byCode = new Map(matches.map((match) => [match.match_code, match]));
  const nodes = [
    { id: 'tr-01-06', title: '适应性训练 BO1 · 第 1–6 场', theme: 'teal', col: 0, order: 0, codes: ['TR-01', 'TR-02', 'TR-03', 'TR-04', 'TR-05', 'TR-06'] },
    { id: 'tr-07-13', title: '适应性训练 BO1 · 第 7–13 场', theme: 'teal', col: 1, order: 0, codes: ['TR-07', 'TR-08', 'TR-09', 'TR-10', 'TR-11', 'TR-12', 'TR-13'] }
  ];
  return nodes.map((node) => [{ id: node.id, title: node.title, theme: node.theme, rows: node.codes.map((code) => flowRow(byCode.get(code), teamsById, code)) }]);
}

function buildSwissFlow(eventId, matches, teamsById, standings) {
  const byCode = new Map(matches.map((match) => [match.match_code, match]));
  const hasOfficialSwiss = matches.some((match) => match.result_status === 'official');
  const result = SWISS_NODE_DEFS.map((column) => column.map((definition) => {
    if (definition.result) {
      const start = definition.result === 'top8' ? 0 : 8;
      const end = definition.result === 'top8' ? 8 : 13;
      const rows = hasOfficialSwiss
        ? standings.slice(start, end).map((team, index) => ({
          tag: `${start + index + 1}${start + index + 1 === 1 ? 'st' : start + index + 1 === 2 ? 'nd' : start + index + 1 === 3 ? 'rd' : 'th'}`,
          rankTone: definition.result === 'top8' ? 'gold' : 'gray',
          teamId: team.id,
          ...(team.id ? {} : { placeholder: definition.result === 'top8' ? '待定（晋级名额）' : '待定（淘汰名额）' })
        }))
        : [];
      while (rows.length < (definition.result === 'top8' ? 8 : 5)) {
        const rank = start + rows.length + 1;
        const suffix = rank === 1 ? 'st' : rank === 2 ? 'nd' : rank === 3 ? 'rd' : 'th';
        rows.push({ tag: `${rank}${suffix}`, rankTone: definition.result === 'top8' ? 'gold' : 'gray', teamId: null, placeholder: definition.result === 'top8' ? '待定（晋级名额）' : '待定（淘汰名额）' });
      }
      return { id: definition.id, title: definition.title, theme: definition.result === 'top8' ? 'gold' : 'gray', slots: rows };
    }
    const node = {
      id: definition.id,
      title: definition.title,
      theme: 'teal',
      rows: definition.matches.map((code) => flowRow(byCode.get(code), teamsById, code))
    };
    const round = Number(definition.id.slice(1, 2));
    const bye = one('SELECT b.*, t.team_key, t.name FROM swiss_round_byes b JOIN teams t ON t.id=b.team_id WHERE b.event_id=? AND b.round_no=?', [Number(eventId), round]);
    if (bye) {
      const officialRound = matches.some((match) => Number(match.round_no) === round && match.result_status === 'official');
      node.byeRow = { no: '空', teamId: bye.team_key, tag: '轮空', text: `${bye.name}（${officialRound ? '计 1 分' : '未定'}）` };
    }
    return node;
  }));
  return { cols: result, edges: SWISS_EDGES };
}

const KO_BANNERS = [
  { id: 'banner-qf', title: '8进4 BO3', theme: 'teal', col: 0, alignWith: 'ko-qf1', offsetY: -50 },
  { id: 'banner-sf', title: '半决赛 BO3', theme: 'teal', col: 1, alignWith: 'ko-sf1', offsetY: -50 },
  { id: 'banner-fin', title: '冠军争夺战 BO5', theme: 'teal', col: 2, alignWith: 'ko-fin', offsetY: -46 },
  { id: 'banner-3rd', title: '季军争夺战 BO3', theme: 'teal', col: 2, alignWith: 'ko-3rd', offsetY: -46 }
];
const KO_NODE_DEFS = [
  ['ko-qf1', 'QF1', 0, 0, '31'], ['ko-qf2', 'QF2', 0, 1, '32'], ['ko-qf3', 'QF3', 0, 2, '33'], ['ko-qf4', 'QF4', 0, 3, '34'],
  ['ko-sf1', 'SF1', 1, 0, '35'], ['ko-sf2', 'SF2', 1, 1, '36'],
  ['ko-fin', 'FIN', 2, 0, '38'], ['ko-3rd', '3RD', 2, 1, '37']
];
const KO_EDGES = [
  ['ko-qf1', 'ko-sf1', 'win'], ['ko-qf2', 'ko-sf1', 'win'], ['ko-qf3', 'ko-sf2', 'win'], ['ko-qf4', 'ko-sf2', 'win'],
  ['ko-sf1', 'ko-fin', 'win'], ['ko-sf2', 'ko-fin', 'win'], ['ko-sf1', 'ko-3rd', 'loss'], ['ko-sf2', 'ko-3rd', 'loss']
].map(([from, to, type]) => ({ from, to, type }));

function buildKoFlow(eventId, matches, teamsById) {
  const byCode = new Map(matches.map((match) => [match.match_code, match]));
  const nodes = KO_NODE_DEFS.map(([id, code, col, order, no]) => {
    const match = byCode.get(code);
    return {
      id,
      matchId: id,
      dbId: match ? Number(match.id) : null,
      col,
      order,
      no,
      a: slotFor(match, 'red', teamsById),
      b: slotFor(match, 'blue', teamsById)
    };
  });
  return { banners: KO_BANNERS, matches: nodes, edges: KO_EDGES };
}

export function buildBracket(eventId, stageCode) {
  const numericEventId = Number(eventId);
  const teams = mapTeams(numericEventId);
  const rows = canonicalMatchRows(numericEventId);
  const stageRows = rows.filter((row) => row.stage_code === stageCode);
  if (stageCode === 'TRAINING') {
    const cols = buildTrainingFlow(stageRows, teams.byDbId);
    return { eventId: numericEventId, stageCode, cols, edges: [], TRAINING_FLOW_COLS: cols, TRAINING_FLOW_EDGES: [] };
  }
  if (stageCode === 'SWISS') {
    const layout = buildSwissFlow(numericEventId, stageRows, teams.byDbId, buildStandings(numericEventId));
    return { eventId: numericEventId, stageCode, cols: layout.cols, edges: layout.edges, SWISS_FLOW_COLS: layout.cols, SWISS_FLOW_EDGES: layout.edges };
  }
  const layout = buildKoFlow(numericEventId, stageRows, teams.byDbId);
  return { eventId: numericEventId, stageCode: 'KO', ...layout, KO_FLOW_LAYOUT: layout };
}

export function buildSchedule(eventId, dateKey) {
  const numericEventId = Number(eventId);
  const teams = mapTeams(numericEventId).byDbId;
  const days = dayMap(numericEventId);
  const rows = canonicalMatchRows(numericEventId).filter((row) => !dateKey || row.date_key === dateKey);
  return rows.map((row) => publicMatch(row, teams, days));
}

export function buildLeadboard(eventId, requestedMatchRef = null) {
  let ev = eventId ? eventRow(eventId) : null;
  if (!ev) ev = one('SELECT * FROM events ORDER BY season DESC, id DESC LIMIT 1');
  if (!ev) return null;
  const numericEventId = Number(ev.id);
  const teamsById = mapTeams(numericEventId).byDbId;
  const days = dayMap(numericEventId);
  const rows = canonicalMatchRows(numericEventId);
  const levels = q('SELECT * FROM levels WHERE event_id=? AND active=1 ORDER BY order_no,id', [numericEventId]);
  const levelByOrder = new Map(levels.map((lv) => [Number(lv.order_no), String(lv.code)]));
  const scoringConfig = getEventScoringConfig(numericEventId);

  const latestGameUpdateByMatch = new Map(
    q(`SELECT g.match_id, MAX(g.updated_at) AS last_upd
       FROM match_games g
       JOIN matches m ON m.id=g.match_id
       WHERE m.event_id=?
       GROUP BY g.match_id`, [numericEventId]).map((r) => [Number(r.match_id), String(r.last_upd || '')])
  );

  let mode = 'standby';
  let chosen = null;
  const ref = requestedMatchRef !== null && requestedMatchRef !== undefined ? String(requestedMatchRef).trim() : '';
  if (ref) {
    if (/^\d+$/.test(ref)) chosen = rows.find((r) => Number(r.id) === Number(ref)) || null;
    if (!chosen) chosen = rows.find((r) => String(r.match_code || '').toUpperCase() === ref.toUpperCase()) || null;
    if (chosen) mode = 'url_pinned';
  }
  if (!chosen && ev.featured_match_id) {
    chosen = rows.find((r) => Number(r.id) === Number(ev.featured_match_id)) || null;
    if (chosen) mode = 'admin_featured';
  }
  if (!chosen) {
    const liveMatches = rows.filter((r) => r.status === 'live');
    if (liveMatches.length) {
      liveMatches.sort((a, b) => (latestGameUpdateByMatch.get(Number(b.id)) || '').localeCompare(latestGameUpdateByMatch.get(Number(a.id)) || '') || Number(b.id) - Number(a.id));
      chosen = liveMatches[0];
      mode = 'auto_live';
    }
  }
  if (!chosen) {
    const activeScored = rows.filter((r) => r.status === 'pending_review' || r.status === 'finished');
    if (activeScored.length) {
      activeScored.sort((a, b) => (latestGameUpdateByMatch.get(Number(b.id)) || '').localeCompare(latestGameUpdateByMatch.get(Number(a.id)) || '') || Number(b.id) - Number(a.id));
      chosen = activeScored[0];
      mode = 'auto_latest';
    }
  }
  if (!chosen) {
    chosen = rows.find((r) => r.status === 'upcoming' && r.red_team_id && r.blue_team_id) || rows[0] || null;
    if (chosen) mode = 'auto_upcoming';
  }

  const formatTeam = (teamId, placeholder) => {
    const t = teamId ? teamsById.get(Number(teamId)) : null;
    if (!t) return { dbId: null, teamKey: null, name: placeholder || '待定', shortName: placeholder || '待定', code: 'TBD', logo: '', color: '#64748b' };
    return {
      dbId: Number(t.id),
      teamKey: t.team_key,
      name: t.name,
      shortName: t.short_name || t.name,
      code: t.code,
      logo: t.logo_url || '',
      color: t.color || '#64748b'
    };
  };

  let matchPayload = null;
  let gamesPayload = [];

  if (chosen) {
    const maxGames = boMaxGames(chosen.bo_format || chosen.format || 'BO1');
    const winsNeeded = Math.floor(maxGames / 2) + 1;
    const gameRows = q('SELECT * FROM match_games WHERE match_id=? ORDER BY game_no', [Number(chosen.id)]);
    const exchangeRows = q('SELECT * FROM match_game_exchanges WHERE match_id=? ORDER BY game_id,side,zone,level_order,ore_type', [Number(chosen.id)]);
    const gameByNo = new Map(gameRows.map((g) => [Number(g.game_no), g]));

    const buildPublicGameSide = (g, side) => {
      const p = side === 'red' ? 'red_' : 'blue_';
      const optNum = (v) => (v === null || v === undefined ? null : Number(v));
      const entries = exchangeRows
        .filter((e) => Number(e.game_id) === Number(g.id) && e.side === side)
        .map((e) => ({ zone: e.zone, levelCode: e.level_code || '', oreType: e.ore_type, quantity: Number(e.quantity || 0) }));
      const calc = computeGameSide({
        useSimple: Boolean(g[`${p}use_simple`]),
        yellowCards: Number(g[`${p}yellow_cards`] || 0),
        redCard: Boolean(g[`${p}red_card`]),
        weightKg: optNum(g[`${p}weight_kg`]),
        lengthMm: optNum(g[`${p}length_mm`]),
        widthMm: optNum(g[`${p}width_mm`]),
        heightMm: optNum(g[`${p}height_mm`]),
        maxDimMm: optNum(g[`${p}max_dim_mm`]),
        specPenaltyPct: Number(g[`${p}spec_penalty_pct`] || 0),
        manualAdjust: Number(g[`${p}manual_adjust`] || 0),
        entries
      }, levels, scoringConfig);
      return {
        simpleScore: calc.simpleScore,
        visionScore: calc.visionScore,
        stepScore: calc.stepScore,
        pegScore: calc.pegScore,
        rawScore: calc.rawScore,
        finalScore: calc.finalScore,
        visionMaxLevel: calc.visionMaxLevel,
        visionMaxCode: calc.visionMaxLevel > 0 ? (levelByOrder.get(calc.visionMaxLevel) || `L${calc.visionMaxLevel}`) : '',
        yellowCards: calc.yellowCards,
        redCard: calc.redCard,
        forfeited: calc.forfeited,
        specPenaltyPct: calc.specPenaltyPct,
        yellowPenaltyPct: calc.yellowPenaltyPct,
        totalPenaltyPct: calc.totalPenaltyPct,
        manualAdjust: calc.manualAdjust
      };
    };

    let redMaxLv = 0;
    let blueMaxLv = 0;
    let redTotalYellow = 0;
    let blueTotalYellow = 0;
    let redAnyForfeit = false;
    let blueAnyForfeit = false;

    for (let no = 1; no <= maxGames; no += 1) {
      const g = gameByNo.get(no);
      if (!g) {
        gamesPayload.push({ gameNo: no, status: 'upcoming', winnerSide: null, saved: false, red: null, blue: null });
      } else {
        const redSide = buildPublicGameSide(g, 'red');
        const blueSide = buildPublicGameSide(g, 'blue');
        if (redSide.visionMaxLevel > redMaxLv) redMaxLv = redSide.visionMaxLevel;
        if (blueSide.visionMaxLevel > blueMaxLv) blueMaxLv = blueSide.visionMaxLevel;
        redTotalYellow += redSide.yellowCards;
        blueTotalYellow += blueSide.yellowCards;
        if (redSide.forfeited) redAnyForfeit = true;
        if (blueSide.forfeited) blueAnyForfeit = true;
        gamesPayload.push({
          gameNo: no,
          status: g.status,
          winnerSide: g.winner_side || null,
          saved: true,
          updatedAt: g.updated_at,
          red: redSide,
          blue: blueSide
        });
      }
    }

    const hasResult = chosen.result_id !== null && chosen.result_id !== undefined;
    const redScore = hasResult ? Number(chosen.red_score || 0) : (chosen.status === 'live' ? 0 : null);
    const blueScore = hasResult ? Number(chosen.blue_score || 0) : (chosen.status === 'live' ? 0 : null);
    let winnerSide = null;
    if (chosen.status === 'finished' && redScore !== null && blueScore !== null) {
      if (redScore > blueScore) winnerSide = 'red';
      else if (blueScore > redScore) winnerSide = 'blue';
      else winnerSide = 'draw';
    }
    const day = days.get(chosen.date_key);
    matchPayload = {
      dbId: Number(chosen.id),
      matchCode: chosen.match_code,
      stageCode: chosen.stage_code,
      stageName: stageDisplayName(chosen.stage_code, chosen.round_no, chosen.match_code),
      dateKey: chosen.date_key || '',
      dateLabel: displayDate(day),
      timeSlot: chosen.time_slot || '',
      boFormat: chosen.bo_format || chosen.format || 'BO1',
      maxGames,
      winsNeeded,
      status: chosen.status,
      redScore,
      blueScore,
      winnerSide,
      red: {
        ...formatTeam(chosen.red_team_id, chosen.red_placeholder),
        visionMaxCode: redMaxLv > 0 ? (levelByOrder.get(redMaxLv) || `L${redMaxLv}`) : '',
        totalYellowCards: redTotalYellow,
        anyForfeit: redAnyForfeit
      },
      blue: {
        ...formatTeam(chosen.blue_team_id, chosen.blue_placeholder),
        visionMaxCode: blueMaxLv > 0 ? (levelByOrder.get(blueMaxLv) || `L${blueMaxLv}`) : '',
        totalYellowCards: blueTotalYellow,
        anyForfeit: blueAnyForfeit
      }
    };
  }

  const matchList = rows.map((r) => {
    const red = r.red_team_id ? teamsById.get(Number(r.red_team_id)) : null;
    const blue = r.blue_team_id ? teamsById.get(Number(r.blue_team_id)) : null;
    return {
      dbId: Number(r.id),
      matchCode: r.match_code,
      stageCode: r.stage_code,
      dateKey: r.date_key || '',
      timeSlot: r.time_slot || '',
      boFormat: r.bo_format || r.format || 'BO1',
      status: r.status,
      redName: red?.name || r.red_placeholder || '待定',
      blueName: blue?.name || r.blue_placeholder || '待定',
      redScore: r.result_id ? Number(r.red_score || 0) : null,
      blueScore: r.result_id ? Number(r.blue_score || 0) : null,
      hasBothTeams: Boolean(r.red_team_id && r.blue_team_id)
    };
  });

  return {
    event: {
      id: numericEventId,
      season: ev.season,
      zone: ev.zone,
      name: ev.name,
      featuredMatchId: ev.featured_match_id ? Number(ev.featured_match_id) : null
    },
    version: computeDataVersion(numericEventId),
    serverTime: now(),
    mode,
    match: matchPayload,
    games: gamesPayload,
    matchList
  };
}

export function computeDataVersion(eventId) {
  const numericEventId = Number(eventId);
  const payload = {
    event: eventRow(numericEventId),
    stages: q('SELECT * FROM stages WHERE event_id=? ORDER BY id', [numericEventId]),
    scheduleDays: q('SELECT * FROM schedule_days WHERE event_id=? ORDER BY order_no,id', [numericEventId]),
    teams: q('SELECT * FROM teams WHERE event_id=? ORDER BY id', [numericEventId]),
    matches: q('SELECT * FROM matches WHERE event_id=? ORDER BY id', [numericEventId]),
    byes: q('SELECT * FROM swiss_round_byes WHERE event_id=? ORDER BY round_no,id', [numericEventId]),
    results: q(`SELECT r.* FROM match_results r JOIN matches m ON m.id=r.match_id WHERE m.event_id=? ORDER BY r.id`, [numericEventId]),
    games: q(`SELECT g.* FROM match_games g JOIN matches m ON m.id=g.match_id WHERE m.event_id=? ORDER BY g.id`, [numericEventId]),
    gameExchanges: q(`SELECT e.* FROM match_game_exchanges e JOIN matches m ON m.id=e.match_id WHERE m.event_id=? ORDER BY e.id`, [numericEventId]),
    levels: q('SELECT * FROM levels WHERE event_id=? ORDER BY id', [numericEventId]),
    stats: q(`SELECT s.* FROM match_team_stats s JOIN matches m ON m.id=s.match_id WHERE m.event_id=? ORDER BY s.id`, [numericEventId]),
    overrides: q('SELECT * FROM overrides WHERE event_id=? ORDER BY id', [numericEventId]),
    bracketNodes: q('SELECT * FROM bracket_nodes WHERE event_id=? ORDER BY id', [numericEventId]),
    bracketEdges: q('SELECT * FROM bracket_edges WHERE event_id=? ORDER BY id', [numericEventId])
  };
  return crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex');
}

export function buildPublicSnapshot(eventId) {
  const numericEventId = Number(eventId);
  const event = eventRow(numericEventId);
  if (!event) return null;
  const teamsById = mapTeams(numericEventId).byDbId;
  const days = dayMap(numericEventId);
  const standings = buildStandings(numericEventId);
  const teamStats = buildTeamStats(numericEventId);
  const rows = canonicalMatchRows(numericEventId);
  const snapshotTeams = standings.map((row) => ({ ...row, ...({ ...(teamStats[row.id] || {}) }) }));
  const snapshotMatches = rows.map((row) => publicMatch(row, teamsById, days));
  const training = buildBracket(numericEventId, 'TRAINING');
  const swiss = buildBracket(numericEventId, 'SWISS');
  const ko = buildBracket(numericEventId, 'KO');
  const version = computeDataVersion(numericEventId);
  const calculatedAt = now();
  return {
    event: {
      id: Number(event.id),
      season: event.season,
      zone: event.zone,
      name: event.name,
      venue: event.venue,
      timezone: event.timezone,
      ruleVersion: event.scoring_rule_version,
      status: event.status
    },
    version,
    dataVersion: version,
    calculatedAt,
    SCHEDULE_DATES: q('SELECT date_key AS key, short, week, label, sub FROM schedule_days WHERE event_id=? ORDER BY order_no', [numericEventId]),
    TEAMS: snapshotTeams,
    MATCHES: snapshotMatches,
    TRAINING_FLOW_COLS: training.TRAINING_FLOW_COLS,
    TRAINING_FLOW_EDGES: training.TRAINING_FLOW_EDGES,
    SWISS_FLOW_COLS: swiss.SWISS_FLOW_COLS,
    SWISS_FLOW_EDGES: swiss.SWISS_FLOW_EDGES,
    KO_FLOW_LAYOUT: ko.KO_FLOW_LAYOUT,
    STATS_GROUPS,
    TEAM_STATS: teamStats
  };
}

function teamIdFor(value, eventId) {
  if (value === null || value === undefined || value === '') return null;
  if (/^\d+$/.test(String(value))) {
    const row = one('SELECT id FROM teams WHERE event_id=? AND id=?', [Number(eventId), Number(value)]);
    return row ? Number(row.id) : null;
  }
  const row = one('SELECT id FROM teams WHERE event_id=? AND team_key=?', [Number(eventId), String(value)]);
  return row ? Number(row.id) : null;
}

function setKoSide(eventId, matchCode, side, teamId, placeholder, options = {}) {
  const column = side === 'red' ? 'red_team_id' : 'blue_team_id';
  const placeholderColumn = side === 'red' ? 'red_placeholder' : 'blue_placeholder';
  const match = one('SELECT * FROM matches WHERE event_id=? AND match_code=?', [Number(eventId), matchCode]);
  if (!match) return false;
  if (options.skipManual && (match.status === 'finished' || match.source_ref === 'manual')) return false;
  const old = match[column];
  if (old === (teamId ?? null) && (match[placeholderColumn] || null) === (placeholder || null)) return false;
  run(`UPDATE matches SET ${column}=?, ${placeholderColumn}=?, source_ref=? WHERE id=?`, [
    teamId ?? null,
    placeholder || null,
    options.sourceRef || 'ko_auto',
    Number(match.id)
  ]);
  return true;
}

function winnerAndLoser(eventId, matchCode) {
  const row = one(`SELECT m.*, r.red_score, r.blue_score, r.winner_team_id, r.result_status
                   FROM matches m LEFT JOIN match_results r ON r.match_id=m.id AND r.is_canonical=1
                   WHERE m.event_id=? AND m.match_code=?`, [Number(eventId), matchCode]);
  if (!row || row.result_status !== 'official') return { winner: null, loser: null };
  if (row.winner_team_id) return {
    winner: Number(row.winner_team_id),
    loser: Number(row.winner_team_id) === Number(row.red_team_id) ? row.blue_team_id : row.red_team_id
  };
  if (Number(row.red_score) === Number(row.blue_score)) return { winner: null, loser: null };
  return Number(row.red_score) > Number(row.blue_score)
    ? { winner: row.red_team_id, loser: row.blue_team_id }
    : { winner: row.blue_team_id, loser: row.red_team_id };
}

function advanceKoInternal(eventId) {
  const standings = buildStandings(eventId);
  const pairs = [
    ['QF1', standings[0]?.dbId, standings[7]?.dbId, '待定（第 1 名）', '待定（第 8 名）'],
    ['QF2', standings[3]?.dbId, standings[4]?.dbId, '待定（第 4 名）', '待定（第 5 名）'],
    ['QF3', standings[1]?.dbId, standings[6]?.dbId, '待定（第 2 名）', '待定（第 7 名）'],
    ['QF4', standings[2]?.dbId, standings[5]?.dbId, '待定（第 3 名）', '待定（第 6 名）']
  ];
  const updated = [];
  for (const [code, red, blue, redPh, bluePh] of pairs) {
    if (setKoSide(eventId, code, 'red', red, red ? null : redPh)) updated.push(code);
    if (setKoSide(eventId, code, 'blue', blue, blue ? null : bluePh)) updated.push(code);
  }
  const qfToSf = [['QF1', 'SF1', 'red'], ['QF2', 'SF1', 'blue'], ['QF3', 'SF2', 'red'], ['QF4', 'SF2', 'blue']];
  for (const [from, to, side] of qfToSf) {
    const info = winnerAndLoser(eventId, from);
    const placeholder = info.winner ? null : `待定（${from} 胜者）`;
    if (setKoSide(eventId, to, side, info.winner, placeholder)) updated.push(to);
  }
  const sfToFinal = [['SF1', 'FIN', 'red'], ['SF2', 'FIN', 'blue']];
  const sfToThird = [['SF1', '3RD', 'red'], ['SF2', '3RD', 'blue']];
  for (const [from, to, side] of sfToFinal) {
    const info = winnerAndLoser(eventId, from);
    if (setKoSide(eventId, to, side, info.winner, info.winner ? null : `待定（${from} 胜者）`)) updated.push(to);
  }
  for (const [from, to, side] of sfToThird) {
    const info = winnerAndLoser(eventId, from);
    if (setKoSide(eventId, to, side, info.loser, info.loser ? null : `待定（${from} 败者）`)) updated.push(to);
  }
  return [...new Set(updated)];
}

export function advanceKoFromMatch(matchId, operator = 'admin') {
  const row = one(`SELECT m.*, s.stage_code, r.red_score, r.blue_score, r.winner_team_id, r.result_status
                   FROM matches m
                   JOIN stages s ON s.id=m.stage_id
                   LEFT JOIN match_results r ON r.match_id=m.id AND r.is_canonical=1
                   WHERE m.id=?`, [Number(matchId)]);
  if (!row || row.stage_code !== 'KO' || row.status !== 'finished' || row.result_status !== 'official') {
    return [];
  }
  const info = winnerAndLoser(row.event_id, row.match_code);
  if (!info.winner || !info.loser) return [];

  const transitions = {
    QF1: [{ to: 'SF1', side: 'red', teamId: info.winner }],
    QF2: [{ to: 'SF1', side: 'blue', teamId: info.winner }],
    QF3: [{ to: 'SF2', side: 'red', teamId: info.winner }],
    QF4: [{ to: 'SF2', side: 'blue', teamId: info.winner }],
    SF1: [
      { to: 'FIN', side: 'red', teamId: info.winner },
      { to: '3RD', side: 'red', teamId: info.loser }
    ],
    SF2: [
      { to: 'FIN', side: 'blue', teamId: info.winner },
      { to: '3RD', side: 'blue', teamId: info.loser }
    ]
  };
  const targets = transitions[row.match_code];
  if (!targets) return [];

  const advanced = [];
  for (const t of targets) {
    if (setKoSide(row.event_id, t.to, t.side, t.teamId, null, { skipManual: true, sourceRef: 'ko_auto' })) {
      advanced.push(t.to);
    }
  }
  const unique = [...new Set(advanced)];
  if (unique.length) {
    audit('advance', 'ko_match', row.id, { from: row.match_code }, { advancedMatches: unique, winner: info.winner, loser: info.loser }, operator, `auto-advance after ${row.match_code}`, row.event_id);
  }
  return unique;
}

function pairKey(a, b) {
  const x = Number(a);
  const y = Number(b);
  return x < y ? `${x}-${y}` : `${y}-${x}`;
}

function solveSwissPairings(teamIds, playedPairs, allowRematch) {
  const result = [];
  function backtrack(remaining, rematchBudget) {
    if (remaining.length === 0) return true;
    const first = remaining[0];
    for (let i = 1; i < remaining.length; i += 1) {
      const opp = remaining[i];
      const isRematch = playedPairs.has(pairKey(first, opp));
      if (isRematch && !allowRematch) continue;
      if (isRematch && rematchBudget <= 0) continue;
      const next = remaining.slice(1, i).concat(remaining.slice(i + 1));
      result.push([first, opp, isRematch]);
      if (backtrack(next, rematchBudget - (isRematch ? 1 : 0))) return true;
      result.pop();
    }
    return false;
  }
  if (!allowRematch) {
    return backtrack(teamIds, 0) ? result : null;
  }
  for (let budget = 1; budget <= Math.floor(teamIds.length / 2); budget += 1) {
    result.length = 0;
    if (backtrack(teamIds, budget)) return result;
  }
  return null;
}

export function generateSwissRound(eventId, options = {}, operator = 'admin') {
  const numericEventId = Number(eventId);
  const swissStage = stageRow(numericEventId, 'SWISS');
  if (!swissStage) throw new Error('SWISS stage not found');

  const allSwissMatches = q(`SELECT m.*, r.result_status
                             FROM matches m
                             LEFT JOIN match_results r ON r.match_id=m.id AND r.is_canonical=1
                             WHERE m.event_id=? AND m.stage_id=?
                             ORDER BY m.round_no, m.match_no, m.id`, [numericEventId, swissStage.id]);
  const roundNumbers = [...new Set(allSwissMatches.map((m) => Number(m.round_no)))].filter((r) => r >= 1).sort((a, b) => a - b);

  let targetRound = options.roundNo ? Number(options.roundNo) : null;
  if (!targetRound) {
    for (const r of roundNumbers) {
      const rMatches = allSwissMatches.filter((m) => Number(m.round_no) === r);
      if (rMatches.some((m) => m.status !== 'finished')) {
        targetRound = r;
        break;
      }
    }
    if (!targetRound) targetRound = roundNumbers[roundNumbers.length - 1] || 1;
  }
  if (targetRound < 1 || targetRound > 5) {
    throw new Error('roundNo must be between 1 and 5');
  }

  const standings = buildStandings(numericEventId);
  if (standings.length < 2) throw new Error('not enough teams to generate Swiss round');

  const prevByes = new Set(
    q('SELECT team_id FROM swiss_round_byes WHERE event_id=? AND round_no<?', [numericEventId, targetRound])
      .map((row) => Number(row.team_id))
  );

  let byeTeam = null;
  let activeStandings = standings;
  if (standings.length % 2 === 1) {
    const candidates = [...standings].reverse();
    byeTeam = candidates.find((t) => !prevByes.has(Number(t.dbId))) || candidates[0];
    activeStandings = standings.filter((t) => Number(t.dbId) !== Number(byeTeam.dbId));
  }

  const prevMatches = allSwissMatches.filter((m) => Number(m.round_no) < targetRound && m.red_team_id && m.blue_team_id);
  const playedPairs = new Set(prevMatches.map((m) => pairKey(m.red_team_id, m.blue_team_id)));
  const redCounts = new Map();
  const blueCounts = new Map();
  for (const t of standings) {
    redCounts.set(Number(t.dbId), 0);
    blueCounts.set(Number(t.dbId), 0);
  }
  for (const m of prevMatches) {
    redCounts.set(Number(m.red_team_id), (redCounts.get(Number(m.red_team_id)) || 0) + 1);
    blueCounts.set(Number(m.blue_team_id), (blueCounts.get(Number(m.blue_team_id)) || 0) + 1);
  }

  const orderedIds = activeStandings.map((t) => Number(t.dbId));
  const rawPairs = solveSwissPairings(orderedIds, playedPairs, false) || solveSwissPairings(orderedIds, playedPairs, true);
  if (!rawPairs) throw new Error('unable to compute Swiss pairings');

  const teamById = new Map(standings.map((t) => [Number(t.dbId), t]));
  const targetMatches = allSwissMatches.filter((m) => Number(m.round_no) === targetRound);
  const force = options.force !== false ? Boolean(options.force) : false;

  const pairings = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    if (byeTeam) {
      run(`INSERT INTO swiss_round_byes(event_id, round_no, team_id, bye_points)
           VALUES(?,?,?,1)
           ON CONFLICT(event_id, round_no) DO UPDATE SET team_id=excluded.team_id, bye_points=1`,
      [numericEventId, targetRound, Number(byeTeam.dbId)]);
    }

    for (let i = 0; i < Math.min(rawPairs.length, targetMatches.length); i += 1) {
      const match = targetMatches[i];
      if (!force && match.status === 'finished') continue;
      let [aId, bId, rematch] = rawPairs[i];
      const aRedDiff = (redCounts.get(aId) || 0) - (blueCounts.get(aId) || 0);
      const bRedDiff = (redCounts.get(bId) || 0) - (blueCounts.get(bId) || 0);
      if (aRedDiff > bRedDiff) [aId, bId] = [bId, aId];
      redCounts.set(aId, (redCounts.get(aId) || 0) + 1);
      blueCounts.set(bId, (blueCounts.get(bId) || 0) + 1);

      run('UPDATE matches SET red_team_id=?, blue_team_id=?, red_placeholder=NULL, blue_placeholder=NULL, source_ref=? WHERE id=?',
        [aId, bId, 'swiss_auto', Number(match.id)]);
      const redTeam = teamById.get(aId);
      const blueTeam = teamById.get(bId);
      pairings.push({
        matchId: Number(match.id),
        matchCode: match.match_code,
        redTeamId: aId,
        redTeamKey: redTeam?.id || null,
        redName: redTeam?.name || '',
        blueTeamId: bId,
        blueTeamKey: blueTeam?.id || null,
        blueName: blueTeam?.name || '',
        rematch: Boolean(rematch)
      });
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }

  run('DELETE FROM calculation_cache WHERE event_id=?', [numericEventId]);
  audit('generate', 'swiss_round', targetRound, null, { roundNo: targetRound, byeTeamId: byeTeam?.dbId || null, pairings }, operator, `auto-generate Swiss R${targetRound}`, numericEventId);

  return {
    ok: true,
    roundNo: targetRound,
    byeTeamId: byeTeam ? Number(byeTeam.dbId) : null,
    byeTeamKey: byeTeam ? byeTeam.id : null,
    byeTeamName: byeTeam ? byeTeam.name : null,
    pairings,
    version: computeDataVersion(numericEventId)
  };
}

export function boMaxGames(boFormat) {
  const m = String(boFormat || 'BO1').toUpperCase().match(/^BO([1-5])$/);
  return m ? Number(m[1]) : 1;
}

export function rollupMatchFromGames(matchId, operator = 'admin', reason = '') {
  const match = one('SELECT m.*, s.stage_code FROM matches m JOIN stages s ON s.id=m.stage_id WHERE m.id=?', [Number(matchId)]);
  if (!match) return { advancedMatches: [] };
  const games = q('SELECT * FROM match_games WHERE match_id=? ORDER BY game_no', [Number(matchId)]);
  if (!games.length) {
    run('UPDATE match_results SET is_canonical=0 WHERE match_id=?', [Number(matchId)]);
    run("UPDATE matches SET status='upcoming' WHERE id=?", [Number(matchId)]);
    run('DELETE FROM calculation_cache WHERE event_id=?', [Number(match.event_id)]);
    return { advancedMatches: [] };
  }

  run("UPDATE match_game_exchanges SET team_id=? WHERE match_id=? AND side='red'", [match.red_team_id ?? null, Number(matchId)]);
  run("UPDATE match_game_exchanges SET team_id=? WHERE match_id=? AND side='blue'", [match.blue_team_id ?? null, Number(matchId)]);

  const maxGames = boMaxGames(match.bo_format);
  // Final match score (redScore:blueScore) is ALWAYS the ratio of games won across BO1-BO5.
  let redScore = 0;
  let blueScore = 0;
  const gamesLabel = [];
  for (const g of games) {
    const prefix = `G${g.game_no}: `;
    if (g.result_status === 'live_preview' || g.status === 'live') {
      gamesLabel.push(`${prefix}进行中 (${g.red_final_score}:${g.blue_final_score})`);
    } else {
      gamesLabel.push(`${prefix}${g.red_final_score}:${g.blue_final_score}`);
    }
    if (g.status === 'finished') {
      if (g.winner_side === 'red') redScore += 1;
      else if (g.winner_side === 'blue') blueScore += 1;
    }
  }

  const hasLive = games.some((g) => g.status === 'live' || g.result_status === 'live_preview');
  const hasReview = games.some((g) => g.status === 'pending_review' || g.result_status === 'pending_review');
  const officialCount = games.filter((g) => g.status === 'finished').length;
  const winsNeeded = Math.floor(maxGames / 2) + 1;

  let status = 'upcoming';
  let resultStatus = 'draft';
  if (hasLive) {
    status = 'live';
    resultStatus = 'live_preview';
  } else if (hasReview) {
    status = 'pending_review';
    resultStatus = 'pending_review';
  } else if (maxGames === 1) {
    status = games[0].status;
    resultStatus = games[0].result_status;
  } else if (redScore >= winsNeeded || blueScore >= winsNeeded || officialCount >= maxGames) {
    status = 'finished';
    resultStatus = 'official';
  } else if (officialCount > 0) {
    status = 'live';
    resultStatus = 'live_preview';
  }

  let winnerTeamId = null;
  if (redScore > blueScore) winnerTeamId = match.red_team_id;
  else if (blueScore > redScore) winnerTeamId = match.blue_team_id;

  run('UPDATE match_results SET is_canonical=0 WHERE match_id=?', [Number(matchId)]);
  run(`INSERT INTO match_results(match_id,red_score,blue_score,winner_team_id,games_json,result_status,source_ref,reason,is_canonical)
       VALUES(?,?,?,?,?,?,?,?,1)`,
  [Number(matchId), redScore, blueScore, winnerTeamId, JSON.stringify(gamesLabel), resultStatus, 'game_rollup', reason || 'rollup from games']);
  run('UPDATE matches SET status=? WHERE id=?', [status, Number(matchId)]);
  run('DELETE FROM calculation_cache WHERE event_id=?', [Number(match.event_id)]);

  let advancedMatches = [];
  if (match.stage_code === 'KO' && status === 'finished' && resultStatus === 'official') {
    advancedMatches = advanceKoFromMatch(Number(matchId), operator);
    run('DELETE FROM calculation_cache WHERE event_id=?', [Number(match.event_id)]);
  }
  return { advancedMatches, status, resultStatus, redScore, blueScore, games: gamesLabel };
}

export function recalculateEventGames(eventId, operator = 'admin', reason = 'scoring config updated') {
  const numericEventId = Number(eventId);
  const levels = q('SELECT * FROM levels WHERE event_id=? AND active=1 ORDER BY order_no,id', [numericEventId]);
  const scoringConfig = getEventScoringConfig(numericEventId);
  const games = q(`SELECT g.*, m.red_team_id, m.blue_team_id FROM match_games g
                   JOIN matches m ON m.id=g.match_id
                   WHERE m.event_id=? ORDER BY g.match_id, g.game_no`, [numericEventId]);
  const affectedMatches = new Set();
  for (const g of games) {
    affectedMatches.add(Number(g.match_id));
    const exRows = q('SELECT * FROM match_game_exchanges WHERE game_id=?', [Number(g.id)]);
    const entriesFor = (side) => exRows.filter((e) => e.side === side).map((e) => ({
      zone: e.zone, levelCode: e.level_code, oreType: e.ore_type, quantity: e.quantity
    }));
    const redCalc = computeGameSide({
      useSimple: Boolean(g.red_use_simple),
      yellowCards: g.red_yellow_cards,
      redCard: Boolean(g.red_red_card),
      weightKg: g.red_weight_kg,
      lengthMm: g.red_length_mm,
      widthMm: g.red_width_mm,
      heightMm: g.red_height_mm,
      maxDimMm: g.red_max_dim_mm,
      specPenaltyPct: g.red_spec_penalty_pct,
      manualAdjust: g.red_manual_adjust,
      entries: entriesFor('red')
    }, levels, scoringConfig);
    const blueCalc = computeGameSide({
      useSimple: Boolean(g.blue_use_simple),
      yellowCards: g.blue_yellow_cards,
      redCard: Boolean(g.blue_red_card),
      weightKg: g.blue_weight_kg,
      lengthMm: g.blue_length_mm,
      widthMm: g.blue_width_mm,
      heightMm: g.blue_height_mm,
      maxDimMm: g.blue_max_dim_mm,
      specPenaltyPct: g.blue_spec_penalty_pct,
      manualAdjust: g.blue_manual_adjust,
      entries: entriesFor('blue')
    }, levels, scoringConfig);

    let winnerSide = null;
    if (redCalc.forfeited && !blueCalc.forfeited) winnerSide = 'blue';
    else if (blueCalc.forfeited && !redCalc.forfeited) winnerSide = 'red';
    else if (redCalc.forfeited && blueCalc.forfeited) winnerSide = 'draw';
    else if (redCalc.finalScore > blueCalc.finalScore) winnerSide = 'red';
    else if (blueCalc.finalScore > redCalc.finalScore) winnerSide = 'blue';
    else winnerSide = 'draw';

    run(`UPDATE match_games SET red_raw_score=?, blue_raw_score=?, red_final_score=?, blue_final_score=?,
         red_max_dim_mm=?, blue_max_dim_mm=?, red_spec_penalty_pct=?, blue_spec_penalty_pct=?, winner_side=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
    [redCalc.rawScore, blueCalc.rawScore, redCalc.finalScore, blueCalc.finalScore,
      redCalc.maxDimMm, blueCalc.maxDimMm, redCalc.specPenaltyPct, blueCalc.specPenaltyPct, winnerSide, Number(g.id)]);
    run('DELETE FROM match_game_exchanges WHERE game_id=?', [Number(g.id)]);
    const ins = db.prepare(`INSERT INTO match_game_exchanges
      (game_id,match_id,side,team_id,zone,level_code,level_order,ore_type,quantity,base_value,applied_multiplier,score)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const [side, teamId, calc] of [['red', g.red_team_id, redCalc], ['blue', g.blue_team_id, blueCalc]]) {
      for (const e of calc.normalizedEntries) {
        ins.run(Number(g.id), Number(g.match_id), side, teamId || null, e.zone, e.levelCode, e.levelOrder, e.oreType, e.quantity, e.baseValue, e.appliedMultiplier, e.score);
      }
    }
  }
  for (const matchId of affectedMatches) {
    rollupMatchFromGames(matchId, operator, reason);
  }
  run('DELETE FROM calculation_cache WHERE event_id=?', [numericEventId]);
  return affectedMatches.size;
}

export function advanceKoFromStandings(eventId, operator = 'system') {
  const numericEventId = Number(eventId);
  const before = q('SELECT * FROM matches WHERE event_id=? AND bracket_node_id IS NOT NULL ORDER BY id', [numericEventId]);
  const updatedMatches = advanceKoInternal(numericEventId);
  if (updatedMatches.length) {
    run('DELETE FROM calculation_cache WHERE event_id=?', [numericEventId]);
    audit('update', 'ko_bracket', numericEventId, before, q('SELECT * FROM matches WHERE event_id=? AND bracket_node_id IS NOT NULL ORDER BY id', [numericEventId]), operator, 'advance KO from Swiss standings', numericEventId);
  }
  return { ok: true, updatedMatches, version: computeDataVersion(numericEventId) };
}

export function recomputeAndCache(eventId) {
  const numericEventId = Number(eventId);
  const version = computeDataVersion(numericEventId);
  const payload = {
    eventId: numericEventId,
    version,
    standings: buildStandings(numericEventId),
    teamStats: buildTeamStats(numericEventId),
    calculatedAt: now()
  };
  run(`INSERT INTO calculation_cache(cache_key,event_id,payload_json,input_hash,calculated_at)
       VALUES(?,?,?,?,CURRENT_TIMESTAMP)
       ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json,input_hash=excluded.input_hash,calculated_at=excluded.calculated_at`,
    [`event:${numericEventId}:snapshot`, numericEventId, json(payload), version]);
  return { ...payload, inputHash: version };
}
