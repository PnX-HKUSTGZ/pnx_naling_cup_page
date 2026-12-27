import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { URL } from 'node:url';
import { db, migrate, audit, parseJson, now } from './db.js';
import { seedIfEmpty } from './seed.js';
import {
  ensureDefaultAdmin, verifyPassword, createSession, getSessionUser, deleteSession,
  changePassword, setSessionCookie, clearSessionCookie, publicUser
} from './auth.js';
import {
  STATS_GROUPS, computeDataVersion, buildPublicSnapshot, buildStandings, buildTeamStats,
  buildBracket, buildSchedule, buildLeadboard, advanceKoFromStandings, advanceKoFromMatch, generateSwissRound, recomputeAndCache,
  getEventScoringConfig, normalizeScoringConfig, computeGameSide, rollupMatchFromGames, recalculateEventGames, boMaxGames
} from './calculator.js';

migrate();
seedIfEmpty();
ensureDefaultAdmin();

const root = path.resolve(import.meta.dirname, '..');
const publicDir = path.resolve(root, 'public');
const uploadsDir = path.resolve(process.env.UPLOADS_DIR || path.join(root, 'data', 'uploads'));
const logosDir = path.join(uploadsDir, 'logos');
fs.mkdirSync(logosDir, { recursive: true });
const PORT = Number(process.env.PORT || 3000);
const MAX_JSON_BYTES = 12 * 1024 * 1024;

const q = (sql, params = []) => db.prepare(sql).all(...params);
const one = (sql, params = []) => db.prepare(sql).get(...params);
const run = (sql, params = []) => db.prepare(sql).run(...params);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2'
};
const LOGO_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/gif': 'gif' };

function send(res, status, payload, headers = {}) {
  if (res.writableEnded) return;
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': typeof payload === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type, authorization', ...headers
  });
  res.end(body);
}

function errorResponse(res, error) {
  const status = Number(error?.statusCode || error?.status || 500);
  if (status >= 500) console.error(error);
  send(res, status, { error: error?.message || 'internal server error' });
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_JSON_BYTES) { const error = new Error('request body too large'); error.statusCode = 413; throw error; }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { const error = new Error('invalid JSON body'); error.statusCode = 400; throw error; }
}

function invalidate(eventId) { if (eventId !== null && eventId !== undefined) run('DELETE FROM calculation_cache WHERE event_id=?', [Number(eventId)]); }

function eventForResponse(event) {
  if (!event) return null;
  return { id: Number(event.id), season: event.season, zone: event.zone, name: event.name, venue: event.venue,
    timezone: event.timezone, status: event.status, ruleVersion: event.scoring_rule_version,
    scoringRuleVersion: event.scoring_rule_version,
    featuredMatchId: event.featured_match_id ? Number(event.featured_match_id) : null,
    createdAt: event.created_at, updatedAt: event.updated_at };
}

function resolveEventId(value) { const id = Number(value); return Number.isInteger(id) && id > 0 ? id : null; }
function requireEvent(eventId) { const event = one('SELECT * FROM events WHERE id=?', [Number(eventId)]); if (!event) { const error = new Error('event not found'); error.statusCode = 404; throw error; } return event; }

function resolveMatchId(value, eventId = null) {
  if (/^\d+$/.test(String(value))) {
    const row = one(eventId ? 'SELECT id FROM matches WHERE id=? AND event_id=?' : 'SELECT id FROM matches WHERE id=?', eventId ? [Number(value), Number(eventId)] : [Number(value)]);
    if (row) return Number(row.id);
  }
  const row = one(eventId ? 'SELECT id FROM matches WHERE match_code=? AND event_id=?' : 'SELECT id FROM matches WHERE match_code=?', eventId ? [String(value), Number(eventId)] : [String(value)]);
  return row ? Number(row.id) : null;
}

function resolveTeamId(value, eventId) {
  if (value === null || value === undefined || value === '') return null;
  const row = /^\d+$/.test(String(value))
    ? one('SELECT id FROM teams WHERE id=? AND event_id=?', [Number(value), Number(eventId)])
    : one('SELECT id FROM teams WHERE team_key=? AND event_id=?', [String(value), Number(eventId)]);
  return row ? Number(row.id) : null;
}

function getCanonicalResult(matchId) {
  const row = one('SELECT * FROM match_results WHERE match_id=? AND is_canonical=1', [Number(matchId)]);
  return row ? { ...row, games: parseJson(row.games_json, []) } : null;
}
function getMatchRow(matchId) { return one(`SELECT m.*, s.stage_code, s.name AS stage_name, e.name AS event_name
  FROM matches m JOIN stages s ON s.id=m.stage_id JOIN events e ON e.id=m.event_id WHERE m.id=?`, [Number(matchId)]); }

function getActiveOverrides(eventId, entityType = null, entityId = null, includeDeleted = false) {
  const params = [Number(eventId)]; let sql = 'SELECT * FROM overrides WHERE event_id=?';
  if (entityType) { sql += ' AND entity_type=?'; params.push(entityType); }
  if (entityId !== null && entityId !== undefined) { sql += ' AND entity_id=?'; params.push(Number(entityId)); }
  if (!includeDeleted) sql += ' AND deleted_at IS NULL';
  return q(`${sql} ORDER BY priority DESC,id DESC`, params);
}

function normalizeStats(stats, score) {
  if (!stats || typeof stats !== 'object') return null;
  const fields = ['simple_score', 'peg_score', 'step_score', 'vision_score', 'vision_level', 'golf_count', 'sandbag_count', 'energy_count', 'bonus_score', 'penalty_score'];
  const normalized = {}; for (const field of fields) normalized[field] = Number(stats[field] ?? 0);
  const calculated = normalized.simple_score + normalized.peg_score + normalized.step_score + normalized.vision_score + normalized.bonus_score - normalized.penalty_score;
  normalized.total_score = stats.total_score === undefined || stats.total_score === null ? calculated : Number(stats.total_score);
  if (!Number.isFinite(normalized.total_score)) normalized.total_score = Number(score || 0);
  return normalized;
}
function upsertMatchStats(matchId, teamId, stats) {
  if (!teamId || !stats) return;
  run(`INSERT INTO match_team_stats(match_id,team_id,simple_score,peg_score,step_score,vision_score,vision_level,golf_count,sandbag_count,energy_count,bonus_score,penalty_score,total_score,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
       ON CONFLICT(match_id,team_id) DO UPDATE SET simple_score=excluded.simple_score,peg_score=excluded.peg_score,step_score=excluded.step_score,vision_score=excluded.vision_score,vision_level=excluded.vision_level,golf_count=excluded.golf_count,sandbag_count=excluded.sandbag_count,energy_count=excluded.energy_count,bonus_score=excluded.bonus_score,penalty_score=excluded.penalty_score,total_score=excluded.total_score,updated_at=CURRENT_TIMESTAMP`,
    [matchId, teamId, stats.simple_score, stats.peg_score, stats.step_score, stats.vision_score, stats.vision_level, stats.golf_count, stats.sandbag_count, stats.energy_count, stats.bonus_score, stats.penalty_score, stats.total_score]);
}
function adminStatsForMatch(matchId, teamId) {
  const row = one('SELECT * FROM match_team_stats WHERE match_id=? AND team_id=?', [Number(matchId), Number(teamId)]); if (!row) return null;
  const out = { ...row }; for (const key of ['id', 'match_id', 'team_id', 'created_at', 'updated_at']) delete out[key]; return out;
}
function adminMatchResponse(match) {
  const result = getCanonicalResult(match.id); const red = match.red_team_id ? one('SELECT * FROM teams WHERE id=?', [Number(match.red_team_id)]) : null; const blue = match.blue_team_id ? one('SELECT * FROM teams WHERE id=?', [Number(match.blue_team_id)]) : null;
  const gameRows = q('SELECT game_no,status,result_status,red_final_score,blue_final_score,winner_side FROM match_games WHERE match_id=? ORDER BY game_no', [Number(match.id)]);
  return { dbId: Number(match.id), matchCode: match.match_code, stageCode: match.stage_code, dateKey: match.date_key, timeSlot: match.time_slot,
    roundNo: Number(match.round_no), matchNo: Number(match.match_no), displayNo: match.display_no, boFormat: match.bo_format, arena: match.arena,
    bracketNodeId: match.bracket_node_id, bracketOrder: match.bracket_order, redTeamDbId: red ? Number(red.id) : null, blueTeamDbId: blue ? Number(blue.id) : null,
    redTeamKey: red?.team_key || null, blueTeamKey: blue?.team_key || null, redName: red?.name || null, blueName: blue?.name || null,
    redLogo: red?.logo_url || '', blueLogo: blue?.logo_url || '', redPlaceholder: match.red_placeholder || null, bluePlaceholder: match.blue_placeholder || null,
    status: match.status, sourceRef: match.source_ref || null, result: result ? { redScore: Number(result.red_score), blueScore: Number(result.blue_score), resultStatus: result.result_status, games: result.games, winnerTeamId: result.winner_team_id } : null,
    games: gameRows.map((g) => ({ gameNo: Number(g.game_no), status: g.status, resultStatus: g.result_status, redFinalScore: Number(g.red_final_score || 0), blueFinalScore: Number(g.blue_final_score || 0), winnerSide: g.winner_side || null })),
    gameCount: gameRows.length,
    redStats: red ? adminStatsForMatch(match.id, red.id) : null, blueStats: blue ? adminStatsForMatch(match.id, blue.id) : null, overrides: getActiveOverrides(match.event_id, 'match', match.id) };
}

function buildGameResponse(gameRow, exchangeRows, levels, scoringConfig) {
  const entriesFor = (side) => exchangeRows
    .filter((e) => Number(e.game_id) === Number(gameRow.id) && e.side === side)
    .map((e) => ({
      zone: e.zone,
      levelCode: e.level_code || '',
      levelOrder: Number(e.level_order || 0),
      oreType: e.ore_type,
      quantity: Number(e.quantity || 0),
      baseValue: Number(e.base_value || 0),
      appliedMultiplier: Number(e.applied_multiplier || 0),
      score: Number(e.score || 0)
    }));
  const optNum = (v) => (v === null || v === undefined ? null : Number(v));
  const redInput = {
    useSimple: Boolean(gameRow.red_use_simple),
    yellowCards: Number(gameRow.red_yellow_cards || 0),
    redCard: Boolean(gameRow.red_red_card),
    weightKg: optNum(gameRow.red_weight_kg),
    lengthMm: optNum(gameRow.red_length_mm),
    widthMm: optNum(gameRow.red_width_mm),
    heightMm: optNum(gameRow.red_height_mm),
    maxDimMm: optNum(gameRow.red_max_dim_mm),
    specPenaltyPct: Number(gameRow.red_spec_penalty_pct || 0),
    manualAdjust: Number(gameRow.red_manual_adjust || 0),
    entries: entriesFor('red')
  };
  const blueInput = {
    useSimple: Boolean(gameRow.blue_use_simple),
    yellowCards: Number(gameRow.blue_yellow_cards || 0),
    redCard: Boolean(gameRow.blue_red_card),
    weightKg: optNum(gameRow.blue_weight_kg),
    lengthMm: optNum(gameRow.blue_length_mm),
    widthMm: optNum(gameRow.blue_width_mm),
    heightMm: optNum(gameRow.blue_height_mm),
    maxDimMm: optNum(gameRow.blue_max_dim_mm),
    specPenaltyPct: Number(gameRow.blue_spec_penalty_pct || 0),
    manualAdjust: Number(gameRow.blue_manual_adjust || 0),
    entries: entriesFor('blue')
  };
  return {
    id: Number(gameRow.id),
    matchId: Number(gameRow.match_id),
    gameNo: Number(gameRow.game_no),
    status: gameRow.status,
    resultStatus: gameRow.result_status,
    red: { ...redInput, computed: computeGameSide(redInput, levels, scoringConfig) },
    blue: { ...blueInput, computed: computeGameSide(blueInput, levels, scoringConfig) },
    redRawScore: Number(gameRow.red_raw_score || 0),
    blueRawScore: Number(gameRow.blue_raw_score || 0),
    redFinalScore: Number(gameRow.red_final_score || 0),
    blueFinalScore: Number(gameRow.blue_final_score || 0),
    winnerSide: gameRow.winner_side || null,
    reason: gameRow.reason || '',
    updatedBy: gameRow.updated_by || '',
    updatedAt: gameRow.updated_at
  };
}

function gameAuditSnapshot(gameRow, match) {
  if (!gameRow) return null;
  const exRows = q('SELECT side,zone,level_code,level_order,ore_type,quantity,base_value,applied_multiplier,score FROM match_game_exchanges WHERE game_id=? ORDER BY side,zone,level_order,ore_type', [Number(gameRow.id)]);
  return {
    gameId: Number(gameRow.id),
    matchId: Number(match.id),
    matchCode: match.match_code,
    gameNo: Number(gameRow.game_no),
    status: gameRow.status,
    resultStatus: gameRow.result_status,
    redUseSimple: Boolean(gameRow.red_use_simple),
    blueUseSimple: Boolean(gameRow.blue_use_simple),
    redYellowCards: Number(gameRow.red_yellow_cards || 0),
    blueYellowCards: Number(gameRow.blue_yellow_cards || 0),
    redRedCard: Boolean(gameRow.red_red_card),
    blueRedCard: Boolean(gameRow.blue_red_card),
    redWeightKg: gameRow.red_weight_kg,
    redLengthMm: gameRow.red_length_mm,
    redWidthMm: gameRow.red_width_mm,
    redHeightMm: gameRow.red_height_mm,
    redMaxDimMm: gameRow.red_max_dim_mm,
    blueWeightKg: gameRow.blue_weight_kg,
    blueLengthMm: gameRow.blue_length_mm,
    blueWidthMm: gameRow.blue_width_mm,
    blueHeightMm: gameRow.blue_height_mm,
    blueMaxDimMm: gameRow.blue_max_dim_mm,
    redSpecPenaltyPct: Number(gameRow.red_spec_penalty_pct || 0),
    blueSpecPenaltyPct: Number(gameRow.blue_spec_penalty_pct || 0),
    redManualAdjust: Number(gameRow.red_manual_adjust || 0),
    blueManualAdjust: Number(gameRow.blue_manual_adjust || 0),
    redRawScore: Number(gameRow.red_raw_score || 0),
    blueRawScore: Number(gameRow.blue_raw_score || 0),
    redFinalScore: Number(gameRow.red_final_score || 0),
    blueFinalScore: Number(gameRow.blue_final_score || 0),
    winnerSide: gameRow.winner_side,
    reason: gameRow.reason || '',
    entries: exRows
  };
}
function gameStatusToResultStatus(status) {
  return status === 'finished' ? 'official' : status === 'live' ? 'live_preview' : status === 'pending_review' ? 'pending_review' : 'draft';
}

function loadGameSideInput(existing, side, exchangeRows) {
  if (!existing) {
    return {
      useSimple: false, yellowCards: 0, redCard: false,
      weightKg: null, lengthMm: null, widthMm: null, heightMm: null, maxDimMm: null,
      specPenaltyPct: 0, manualAdjust: 0, entries: []
    };
  }
  const optNum = (v) => (v === null || v === undefined ? null : Number(v));
  const p = side === 'red' ? 'red_' : 'blue_';
  return {
    useSimple: Boolean(existing[`${p}use_simple`]),
    yellowCards: Number(existing[`${p}yellow_cards`] || 0),
    redCard: Boolean(existing[`${p}red_card`]),
    weightKg: optNum(existing[`${p}weight_kg`]),
    lengthMm: optNum(existing[`${p}length_mm`]),
    widthMm: optNum(existing[`${p}width_mm`]),
    heightMm: optNum(existing[`${p}height_mm`]),
    maxDimMm: optNum(existing[`${p}max_dim_mm`]),
    specPenaltyPct: Number(existing[`${p}spec_penalty_pct`] || 0),
    manualAdjust: Number(existing[`${p}manual_adjust`] || 0),
    entries: exchangeRows
      .filter((e) => e.side === side)
      .map((e) => ({ zone: e.zone, levelCode: e.level_code || '', oreType: e.ore_type, quantity: Number(e.quantity || 0) }))
  };
}

function saveGameInTx(match, gameNo, status, redInput, blueInput, levels, scoringConfig, reason, operator, existing) {
  const id = Number(match.id);
  const resultStatus = gameStatusToResultStatus(status);
  const beforeSnap = gameAuditSnapshot(existing, match);
  const redCalc = computeGameSide(redInput, levels, scoringConfig);
  const blueCalc = computeGameSide(blueInput, levels, scoringConfig);
  let winnerSide = 'draw';
  if (redCalc.forfeited && !blueCalc.forfeited) winnerSide = 'blue';
  else if (blueCalc.forfeited && !redCalc.forfeited) winnerSide = 'red';
  else if (redCalc.forfeited && blueCalc.forfeited) winnerSide = 'draw';
  else if (redCalc.finalScore > blueCalc.finalScore) winnerSide = 'red';
  else if (blueCalc.finalScore > redCalc.finalScore) winnerSide = 'blue';

  run(`INSERT INTO match_games(
        match_id,game_no,status,result_status,
        red_use_simple,blue_use_simple,red_yellow_cards,blue_yellow_cards,red_red_card,blue_red_card,
        red_weight_kg,red_length_mm,red_width_mm,red_height_mm,red_max_dim_mm,
        blue_weight_kg,blue_length_mm,blue_width_mm,blue_height_mm,blue_max_dim_mm,
        red_spec_penalty_pct,blue_spec_penalty_pct,red_manual_adjust,blue_manual_adjust,
        red_raw_score,blue_raw_score,red_final_score,blue_final_score,winner_side,reason,updated_by,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(match_id,game_no) DO UPDATE SET
        status=excluded.status, result_status=excluded.result_status,
        red_use_simple=excluded.red_use_simple, blue_use_simple=excluded.blue_use_simple,
        red_yellow_cards=excluded.red_yellow_cards, blue_yellow_cards=excluded.blue_yellow_cards,
        red_red_card=excluded.red_red_card, blue_red_card=excluded.blue_red_card,
        red_weight_kg=excluded.red_weight_kg, red_length_mm=excluded.red_length_mm,
        red_width_mm=excluded.red_width_mm, red_height_mm=excluded.red_height_mm,
        red_max_dim_mm=excluded.red_max_dim_mm,
        blue_weight_kg=excluded.blue_weight_kg, blue_length_mm=excluded.blue_length_mm,
        blue_width_mm=excluded.blue_width_mm, blue_height_mm=excluded.blue_height_mm,
        blue_max_dim_mm=excluded.blue_max_dim_mm,
        red_spec_penalty_pct=excluded.red_spec_penalty_pct, blue_spec_penalty_pct=excluded.blue_spec_penalty_pct,
        red_manual_adjust=excluded.red_manual_adjust, blue_manual_adjust=excluded.blue_manual_adjust,
        red_raw_score=excluded.red_raw_score, blue_raw_score=excluded.blue_raw_score,
        red_final_score=excluded.red_final_score, blue_final_score=excluded.blue_final_score,
        winner_side=excluded.winner_side, reason=excluded.reason, updated_by=excluded.updated_by,
        updated_at=CURRENT_TIMESTAMP`, [
    id, gameNo, status, resultStatus,
    redCalc.useSimple ? 1 : 0, blueCalc.useSimple ? 1 : 0,
    redCalc.yellowCards, blueCalc.yellowCards, redCalc.redCard ? 1 : 0, blueCalc.redCard ? 1 : 0,
    redCalc.weightKg, redCalc.lengthMm, redCalc.widthMm, redCalc.heightMm, redCalc.maxDimMm,
    blueCalc.weightKg, blueCalc.lengthMm, blueCalc.widthMm, blueCalc.heightMm, blueCalc.maxDimMm,
    redCalc.specPenaltyPct, blueCalc.specPenaltyPct, redCalc.manualAdjust, blueCalc.manualAdjust,
    redCalc.rawScore, blueCalc.rawScore, redCalc.finalScore, blueCalc.finalScore,
    winnerSide, reason, operator
  ]);
  const gameRow = one('SELECT * FROM match_games WHERE match_id=? AND game_no=?', [id, gameNo]);
  run('DELETE FROM match_game_exchanges WHERE game_id=?', [Number(gameRow.id)]);
  const ins = db.prepare(`INSERT INTO match_game_exchanges
    (game_id,match_id,side,team_id,zone,level_code,level_order,ore_type,quantity,base_value,applied_multiplier,score)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const [side, teamId, calc] of [['red', match.red_team_id, redCalc], ['blue', match.blue_team_id, blueCalc]]) {
    for (const e of calc.normalizedEntries) {
      ins.run(Number(gameRow.id), id, side, teamId || null, e.zone, e.levelCode, e.levelOrder, e.oreType, e.quantity, e.baseValue, e.appliedMultiplier, e.score);
    }
  }
  const afterSnap = gameAuditSnapshot(gameRow, match);
  audit(beforeSnap ? 'update' : 'create', 'match_game', id, beforeSnap, afterSnap, operator, reason || `save G${gameNo}`, match.event_id);
  const rollup = rollupMatchFromGames(id, operator, reason || `rollup after G${gameNo}`);
  const exRows = q('SELECT * FROM match_game_exchanges WHERE game_id=?', [Number(gameRow.id)]);
  const savedGame = buildGameResponse(gameRow, exRows, levels, scoringConfig);
  return { savedGame, rollup };
}

function queryAdminMatches(eventId, url) {
  const params = [Number(eventId)]; let sql = `SELECT m.*,s.stage_code FROM matches m JOIN stages s ON s.id=m.stage_id WHERE m.event_id=?`;
  if (url.searchParams.get('stage')) { sql += ' AND s.stage_code=?'; params.push(url.searchParams.get('stage')); }
  if (url.searchParams.get('date')) { sql += ' AND m.date_key=?'; params.push(url.searchParams.get('date')); }
  if (url.searchParams.get('status')) { sql += ' AND m.status=?'; params.push(url.searchParams.get('status')); }
  return q(`${sql} ORDER BY m.date_key,m.round_no,m.match_no,m.id`, params).map(adminMatchResponse);
}

function publicEventList() { return q('SELECT * FROM events ORDER BY season DESC,id DESC').map((event) => ({ ...eventForResponse(event), dataVersion: computeDataVersion(event.id) })); }
function createEvent(body) {
  const result = run(`INSERT INTO events(season,year,zone,name,venue,timezone,status,scoring_rule_version) VALUES(?,?,?,?,?,?,?,?)`, [String(body.season ?? ''), body.year ?? (Number(body.season) || null), String(body.zone ?? ''), String(body.name ?? ''), String(body.venue ?? ''), String(body.timezone ?? 'Asia/Shanghai'), String(body.status ?? 'draft'), String(body.scoringRuleVersion ?? body.scoring_rule_version ?? 'swiss-v1')]);
  const event = one('SELECT * FROM events WHERE id=?', [Number(result.lastInsertRowid)]); audit('create', 'event', event.id, null, eventForResponse(event), 'admin', '', event.id); return event;
}
function patchEvent(eventId, body) {
  const before = requireEvent(eventId); const mapping = { season: 'season', zone: 'zone', name: 'name', venue: 'venue', timezone: 'timezone', status: 'status', scoringRuleVersion: 'scoring_rule_version', scoring_rule_version: 'scoring_rule_version' }; const fields = []; const values = [];
  for (const [key, column] of Object.entries(mapping)) if (body[key] !== undefined) { fields.push(`${column}=?`); values.push(body[key]); }
  if (fields.length) { fields.push('updated_at=CURRENT_TIMESTAMP'); values.push(Number(eventId)); run(`UPDATE events SET ${fields.join(',')} WHERE id=?`, values); }
  const after = requireEvent(eventId); if (fields.length) audit('update', 'event', eventId, eventForResponse(before), eventForResponse(after), 'admin', '', eventId); invalidate(eventId); return after;
}

function serveFile(res, filePath, notFoundStatus = 404) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(res, notFoundStatus, { error: 'not found' });
  const ext = path.extname(filePath).toLowerCase();
  const headers = { 'content-type': MIME_TYPES[ext] || 'application/octet-stream' };
  if (['.html', '.js', '.mjs', '.css'].includes(ext)) headers['cache-control'] = 'no-cache';
  res.writeHead(200, headers); fs.createReadStream(filePath).on('error', () => { if (!res.writableEnded) res.end(); }).pipe(res);
}
function safePath(baseDir, requestPath) {
  let decoded; try { decoded = decodeURIComponent(requestPath); } catch { return null; }
  if (decoded.includes('\0')) return null; const base = path.resolve(baseDir); const target = path.resolve(base, decoded.replace(/^[/\\]+/, '')); const relative = path.relative(base, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null; return target;
}
function fallbackAdminHtml() { return '<!doctype html><html><head><meta charset="utf-8"><title>PnX Admin</title></head><body><main id="admin-root">PnX admin</main></body></html>'; }
function serveStatic(res, pathname) {
  if (pathname === '/admin' || pathname === '/admin/' || (pathname.startsWith('/admin/') && !path.extname(pathname))) { const file = path.join(publicDir, 'admin.html'); return fs.existsSync(file) ? serveFile(res, file) : send(res, 200, fallbackAdminHtml(), { 'content-type': 'text/html; charset=utf-8' }); }
  if (pathname === '/leadboard' || pathname === '/leadboard/' || (pathname.startsWith('/leadboard/') && !path.extname(pathname))) { const file = path.join(publicDir, 'leadboard.html'); return fs.existsSync(file) ? serveFile(res, file) : send(res, 404, { error: 'leadboard not found' }); }
  if (pathname === '/uploads' || pathname.startsWith('/uploads/')) { const target = safePath(uploadsDir, pathname === '/uploads' ? '' : pathname.slice('/uploads/'.length)); return target ? serveFile(res, target) : send(res, 403, { error: 'forbidden' }); }
  const relative = pathname === '/' || pathname === '/index.html' ? 'index.html' : pathname.replace(/^\/+/, ''); let target = safePath(publicDir, relative); if (!target) return send(res, 403, { error: 'forbidden' });
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) { if (!path.extname(relative)) target = path.join(publicDir, 'index.html'); else return send(res, 404, { error: 'not found' }); } return serveFile(res, target);
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); const pathname = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, '');
  if (!pathname.startsWith('/api/')) return serveStatic(res, pathname);
  if (req.method === 'GET' && pathname === '/api/health') return send(res, 200, { ok: true, time: now(), version: '2.0.0' });

  if (req.method === 'POST' && pathname === '/api/admin/auth/login') {
    const body = await readJson(req); const row = one('SELECT * FROM admin_users WHERE username=?', [String(body.username || '')]);
    if (!row || !verifyPassword(String(body.password || ''), row.password_hash)) return send(res, 401, { error: 'invalid credentials' });
    const session = createSession(row.id); audit('login', 'admin_session', row.id, null, { username: row.username }, row.username, '', null);
    return send(res, 200, { ok: true, token: session.token, expiresAt: session.expiresAt, user: publicUser(row) }, { 'set-cookie': setSessionCookie(session.token) });
  }
  const isAdminRoute = pathname.startsWith('/api/admin/'); const user = isAdminRoute ? getSessionUser(req) : null; if (isAdminRoute && !user) return send(res, 401, { error: 'unauthorized' });

  if (req.method === 'GET' && pathname === '/api/public/bootstrap') { const events = publicEventList(); const requested = resolveEventId(url.searchParams.get('eventId')); return send(res, 200, { events, defaultEventId: requested && events.some((event) => event.id === requested) ? requested : events[0]?.id || null, serverTime: now() }); }
  if (req.method === 'GET' && pathname === '/api/public/leadboard') { const eventId = resolveEventId(url.searchParams.get('eventId')); const data = buildLeadboard(eventId, url.searchParams.get('match')); return data ? send(res, 200, data) : send(res, 404, { error: 'event not found' }); }
  let m = pathname.match(/^\/api\/public\/events\/(\d+)\/leadboard$/); if (req.method === 'GET' && m) { const data = buildLeadboard(Number(m[1]), url.searchParams.get('match')); return data ? send(res, 200, data) : send(res, 404, { error: 'event not found' }); }
  m = pathname.match(/^\/api\/public\/events\/(\d+)\/snapshot$/); if (req.method === 'GET' && m) { const snapshot = buildPublicSnapshot(Number(m[1])); return snapshot ? send(res, 200, snapshot) : send(res, 404, { error: 'event not found' }); }
  m = pathname.match(/^\/api\/public\/events\/(\d+)\/bracket$/); if (req.method === 'GET' && m) { const eventId = Number(m[1]); requireEvent(eventId); return send(res, 200, { eventId, version: computeDataVersion(eventId), calculatedAt: now(), ...buildBracket(eventId, String(url.searchParams.get('stage') || 'SWISS').toUpperCase()) }); }
  m = pathname.match(/^\/api\/public\/events\/(\d+)\/schedule$/); if (req.method === 'GET' && m) { const eventId = Number(m[1]); requireEvent(eventId); return send(res, 200, { eventId, version: computeDataVersion(eventId), calculatedAt: now(), matches: buildSchedule(eventId, url.searchParams.get('date')) }); }
  m = pathname.match(/^\/api\/public\/events\/(\d+)\/standings$/); if (req.method === 'GET' && m) { const eventId = Number(m[1]); requireEvent(eventId); return send(res, 200, { eventId, version: computeDataVersion(eventId), calculatedAt: now(), standings: buildStandings(eventId) }); }
  m = pathname.match(/^\/api\/public\/events\/(\d+)\/stats$/); if (req.method === 'GET' && m) { const eventId = Number(m[1]); requireEvent(eventId); const stats = buildTeamStats(eventId); return send(res, 200, { eventId, version: computeDataVersion(eventId), calculatedAt: now(), STATS_GROUPS, TEAM_STATS: stats, stats }); }

  if (req.method === 'GET' && pathname === '/api/events') return send(res, 200, q('SELECT * FROM events ORDER BY season DESC,id DESC'));
  m = pathname.match(/^\/api\/events\/(\d+)$/); if (req.method === 'GET' && m) { const event = requireEvent(Number(m[1])); return send(res, 200, { ...event, stages: q('SELECT * FROM stages WHERE event_id=? ORDER BY order_no', [event.id]).map((stage) => ({ ...stage, rules: parseJson(stage.rules_json) })) }); }
  m = pathname.match(/^\/api\/events\/(\d+)\/teams$/); if (req.method === 'GET' && m) return send(res, 200, q('SELECT * FROM teams WHERE event_id=? ORDER BY seed,id', [Number(m[1])]));
  m = pathname.match(/^\/api\/events\/(\d+)\/levels$/); if (req.method === 'GET' && m) return send(res, 200, q('SELECT * FROM levels WHERE event_id=? AND active=1 ORDER BY order_no,id', [Number(m[1])]));
  m = pathname.match(/^\/api\/events\/(\d+)\/schedule$/); if (req.method === 'GET' && m) return send(res, 200, { eventId: Number(m[1]), matches: buildSchedule(Number(m[1]), url.searchParams.get('date')) });
  m = pathname.match(/^\/api\/events\/(\d+)\/standings$/); if (req.method === 'GET' && m) return send(res, 200, { eventId: Number(m[1]), standings: buildStandings(Number(m[1])) });
  m = pathname.match(/^\/api\/matches\/([^/]+)$/); if (req.method === 'GET' && m) { const id = resolveMatchId(decodeURIComponent(m[1])); if (!id) return send(res, 404, { error: 'match not found' }); const match = getMatchRow(id); return send(res, 200, { ...match, result: getCanonicalResult(id), exchanges: q('SELECT * FROM exchanges WHERE match_id=? ORDER BY id', [id]), overrides: getActiveOverrides(match.event_id, 'match', id) }); }

  if (req.method === 'POST' && pathname === '/api/admin/auth/logout') { deleteSession(req); return send(res, 200, { ok: true }, { 'set-cookie': clearSessionCookie() }); }
  if (req.method === 'GET' && pathname === '/api/admin/auth/me') return send(res, 200, { user });
  if (req.method === 'POST' && pathname === '/api/admin/auth/change-password') { const body = await readJson(req); return send(res, 200, { ok: true, user: changePassword(user.id, body.currentPassword, body.newPassword) }); }

  if (req.method === 'GET' && pathname === '/api/admin/events') return send(res, 200, publicEventList());
  if (req.method === 'POST' && pathname === '/api/admin/events') return send(res, 201, eventForResponse(createEvent(await readJson(req))));
  m = pathname.match(/^\/api\/admin\/events\/(\d+)$/); if (m && req.method === 'PATCH') return send(res, 200, eventForResponse(patchEvent(Number(m[1]), await readJson(req))));
  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/dashboard$/); if (m && req.method === 'GET') {
    const eventId = Number(m[1]); const event = requireEvent(eventId); const matches = q('SELECT m.*,s.stage_code FROM matches m JOIN stages s ON s.id=m.stage_id WHERE m.event_id=? ORDER BY m.date_key,m.round_no,m.match_no', [eventId]);
    const summary = { totalMatches: matches.length, finishedMatches: matches.filter((row) => row.status === 'finished').length, liveMatches: matches.filter((row) => row.status === 'live').length, pendingReviewMatches: matches.filter((row) => row.status === 'pending_review').length, upcomingMatches: matches.filter((row) => row.status === 'upcoming').length, totalTeams: q("SELECT id FROM teams WHERE event_id=? AND status='active'", [eventId]).length, activeOverrides: Number(one('SELECT COUNT(*) AS count FROM overrides WHERE event_id=? AND deleted_at IS NULL', [eventId]).count) };
    const stageProgress = q('SELECT stage_code,name FROM stages WHERE event_id=? ORDER BY order_no', [eventId]).map((stage) => { const rows = matches.filter((row) => row.stage_code === stage.stage_code); return { stageCode: stage.stage_code, name: stage.name, total: rows.length, finished: rows.filter((row) => row.status === 'finished').length, live: rows.filter((row) => row.status === 'live').length, pendingReview: rows.filter((row) => row.status === 'pending_review').length }; });
    return send(res, 200, { event: eventForResponse(event), version: computeDataVersion(eventId), calculatedAt: now(), summary, stageProgress, liveAndReviewMatches: matches.filter((row) => ['live', 'pending_review'].includes(row.status)).map(adminMatchResponse), topStandings: buildStandings(eventId).slice(0, 8), recentAudits: q('SELECT * FROM audit_log WHERE event_id=? ORDER BY id DESC LIMIT 20', [eventId]) });
  }

  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/featured-match$/);
  if (m && req.method === 'PUT') {
    const eventId = Number(m[1]);
    const ev = requireEvent(eventId);
    const body = await readJson(req);
    let nextMatchId = null;
    if (body.matchId !== null && body.matchId !== undefined && body.matchId !== '') {
      nextMatchId = resolveMatchId(body.matchId, eventId);
      if (!nextMatchId) return send(res, 404, { error: 'match not found in event' });
    }
    const before = { featuredMatchId: ev.featured_match_id ? Number(ev.featured_match_id) : null };
    run('UPDATE events SET featured_match_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [nextMatchId, eventId]);
    invalidate(eventId);
    audit('update', 'featured_match', eventId, before, { featuredMatchId: nextMatchId }, user.username, String(body.reason || (nextMatchId ? `pin match ${nextMatchId} to leadboard` : 'clear leadboard featured match')), eventId);
    return send(res, 200, { ok: true, featuredMatchId: nextMatchId, version: computeDataVersion(eventId) });
  }

  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/scoring-config$/);
  if (m && req.method === 'GET') {
    const eventId = Number(m[1]);
    requireEvent(eventId);
    return send(res, 200, {
      eventId,
      scoringConfig: getEventScoringConfig(eventId),
      levels: q('SELECT * FROM levels WHERE event_id=? ORDER BY order_no,id', [eventId])
    });
  }
  if (m && req.method === 'PUT') {
    const eventId = Number(m[1]);
    const ev = requireEvent(eventId);
    const body = await readJson(req);
    const before = normalizeScoringConfig(parseJson(ev.scoring_config_json, {}));
    const after = normalizeScoringConfig(body.scoringConfig || body);
    const reason = String(body.reason || 'scoring config updated');
    let affectedMatches = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      run('UPDATE events SET scoring_config_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [JSON.stringify(after), eventId]);
      audit('update', 'scoring_config', eventId, before, after, user.username, reason, eventId);
      affectedMatches = recalculateEventGames(eventId, user.username, reason);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
    invalidate(eventId);
    return send(res, 200, { ok: true, scoringConfig: after, affectedMatches, version: computeDataVersion(eventId) });
  }

  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/levels$/); if (m && req.method === 'GET') return send(res, 200, q('SELECT * FROM levels WHERE event_id=? ORDER BY order_no,id', [Number(m[1])]));
  if (req.method === 'POST' && pathname === '/api/admin/levels') { const body = await readJson(req); const eventId = resolveEventId(body.eventId); requireEvent(eventId); const result = run('INSERT INTO levels(event_id,stage_id,code,name,order_no,multiplier,threshold,active) VALUES(?,?,?,?,?,?,?,?)', [eventId, body.stageId ? Number(body.stageId) : null, body.code, body.name, Number(body.orderNo ?? body.order_no ?? 0), Number(body.multiplier ?? 1), body.threshold ?? null, body.active === false ? 0 : 1]); recalculateEventGames(eventId, user.username, 'level updated'); invalidate(eventId); audit('create', 'level', Number(result.lastInsertRowid), null, body, user.username, '', eventId); return send(res, 201, { ok: true, id: Number(result.lastInsertRowid) }); }
  m = pathname.match(/^\/api\/admin\/levels\/(\d+)$/); if (m && req.method === 'PATCH') { const before = one('SELECT * FROM levels WHERE id=?', [Number(m[1])]); if (!before) return send(res, 404, { error: 'level not found' }); const body = await readJson(req); const mapping = { code: 'code', name: 'name', orderNo: 'order_no', order_no: 'order_no', multiplier: 'multiplier', threshold: 'threshold', active: 'active', stageId: 'stage_id' }; const fields = []; const values = []; for (const [key, column] of Object.entries(mapping)) if (body[key] !== undefined) { fields.push(`${column}=?`); values.push(body[key]); } if (fields.length) { values.push(Number(m[1])); run(`UPDATE levels SET ${fields.join(',')} WHERE id=?`, values); } const after = one('SELECT * FROM levels WHERE id=?', [Number(m[1])]); recalculateEventGames(before.event_id, user.username, 'level updated'); invalidate(before.event_id); audit('update', 'level', before.id, before, after, user.username, '', before.event_id); return send(res, 200, after); }
  if (m && req.method === 'DELETE') { const before = one('SELECT * FROM levels WHERE id=?', [Number(m[1])]); if (!before) return send(res, 404, { error: 'level not found' }); run('UPDATE levels SET active=0 WHERE id=?', [Number(m[1])]); recalculateEventGames(before.event_id, user.username, 'level updated'); invalidate(before.event_id); audit('delete', 'level', before.id, before, null, user.username, '', before.event_id); return send(res, 200, { ok: true }); }

  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/teams$/); if (m && req.method === 'GET') return send(res, 200, q('SELECT * FROM teams WHERE event_id=? ORDER BY COALESCE(seed,999),id', [Number(m[1])]).map((team) => ({ ...team, logo: team.logo_url || '' })));
  if (req.method === 'POST' && pathname === '/api/admin/teams') { const body = await readJson(req); const eventId = resolveEventId(body.eventId); requireEvent(eventId); const max = one("SELECT COALESCE(MAX(CAST(SUBSTR(team_key,2) AS INTEGER)),0) AS max FROM teams WHERE event_id=?", [eventId]).max; const key = body.teamKey || `t${String(Number(max) + 1).padStart(2, '0')}`; const result = run('INSERT INTO teams(event_id,team_key,code,name,school,short_name,logo_url,color,seed,status,total_damage,kills,total_econ,rune_active,avg_score) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [eventId, key, body.code || key.toUpperCase(), body.name || key, body.school || '', body.shortName || body.short_name || body.name || key, body.logoUrl || '', body.color || '#64748b', body.seed ?? null, body.status || 'active', body.totalDamage || 0, body.kills || 0, body.totalEcon || 0, body.runeActive || 0, body.avgScore ?? null]); const team = one('SELECT * FROM teams WHERE id=?', [Number(result.lastInsertRowid)]); invalidate(eventId); audit('create', 'team', team.id, null, team, user.username, '', eventId); return send(res, 201, { ...team, logo: team.logo_url || '' }); }
  m = pathname.match(/^\/api\/admin\/teams\/(\d+)$/); if (m && req.method === 'PATCH') { const before = one('SELECT * FROM teams WHERE id=?', [Number(m[1])]); if (!before) return send(res, 404, { error: 'team not found' }); const body = await readJson(req); const mapping = { teamKey: 'team_key', code: 'code', name: 'name', school: 'school', shortName: 'short_name', short_name: 'short_name', color: 'color', seed: 'seed', status: 'status', logoUrl: 'logo_url', totalDamage: 'total_damage', kills: 'kills', totalEcon: 'total_econ', runeActive: 'rune_active', avgScore: 'avg_score' }; const fields = []; const values = []; for (const [key, column] of Object.entries(mapping)) if (body[key] !== undefined) { fields.push(`${column}=?`); values.push(body[key]); } if (fields.length) { values.push(Number(m[1])); run(`UPDATE teams SET ${fields.join(',')} WHERE id=?`, values); } const after = one('SELECT * FROM teams WHERE id=?', [Number(m[1])]); invalidate(before.event_id); audit('update', 'team', before.id, before, after, user.username, '', before.event_id); return send(res, 200, { ...after, logo: after.logo_url || '' }); }
  if (m && req.method === 'DELETE') { const before = one('SELECT * FROM teams WHERE id=?', [Number(m[1])]); if (!before) return send(res, 404, { error: 'team not found' }); const refs = Number(one('SELECT COUNT(*) AS count FROM matches WHERE red_team_id=? OR blue_team_id=?', [before.id, before.id]).count); if (refs > 0 && url.searchParams.get('soft') !== '1') return send(res, 409, { error: 'team is referenced by matches', references: refs }); if (refs > 0) run("UPDATE teams SET status='inactive' WHERE id=?", [before.id]); else run('DELETE FROM teams WHERE id=?', [before.id]); invalidate(before.event_id); audit('delete', 'team', before.id, before, refs > 0 ? { status: 'inactive' } : null, user.username, '', before.event_id); return send(res, 200, { ok: true, soft: refs > 0 }); }
  m = pathname.match(/^\/api\/admin\/teams\/(\d+)\/logo$/); if (m && req.method === 'POST') { const team = one('SELECT * FROM teams WHERE id=?', [Number(m[1])]); if (!team) return send(res, 404, { error: 'team not found' }); const body = await readJson(req); const mime = String(body.mimeType || '').toLowerCase(); const extension = LOGO_EXTENSIONS[mime]; if (!extension) return send(res, 400, { error: 'unsupported image MIME type' }); let base64 = String(body.dataBase64 || ''); const prefix = /^data:([^;,]+);base64,/i.exec(base64); if (prefix) { if (prefix[1].toLowerCase() !== mime) return send(res, 400, { error: 'MIME prefix does not match mimeType' }); base64 = base64.slice(prefix[0].length); } if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return send(res, 400, { error: 'invalid base64 image' }); const buffer = Buffer.from(base64, 'base64'); if (!buffer.length || buffer.length > 2 * 1024 * 1024) return send(res, 413, { error: 'logo must be at most 2MB after decoding' }); const fileName = `team-${team.id}-${Date.now()}.${extension}`; fs.writeFileSync(path.join(logosDir, fileName), buffer); const logoUrl = `/uploads/logos/${fileName}`; run('UPDATE teams SET logo_url=? WHERE id=?', [logoUrl, team.id]); const after = one('SELECT * FROM teams WHERE id=?', [team.id]); invalidate(team.event_id); audit('upload', 'team_logo', team.id, { logo_url: team.logo_url || '' }, { logo_url: logoUrl, mimeType: mime, bytes: buffer.length }, user.username, '', team.event_id); return send(res, 200, { ok: true, logoUrl, team: { ...after, logo: logoUrl } }); }

  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/matches$/); if (m && req.method === 'GET') return send(res, 200, queryAdminMatches(Number(m[1]), url));
  if (req.method === 'POST' && pathname === '/api/admin/matches') { const body = await readJson(req); const eventId = resolveEventId(body.eventId); requireEvent(eventId); const stageCode = String(body.stageCode || body.stage || 'SWISS').toUpperCase(); const stage = one('SELECT * FROM stages WHERE event_id=? AND stage_code=?', [eventId, stageCode]); if (!stage) return send(res, 400, { error: 'stage not found' }); const red = resolveTeamId(body.redTeamId ?? body.redTeamKey ?? body.red, eventId); const blue = resolveTeamId(body.blueTeamId ?? body.blueTeamKey ?? body.blue, eventId); if (red && blue && Number(red) === Number(blue)) return send(res, 400, { error: '红方和蓝方不能选择同一支队伍' }); const result = run('INSERT INTO matches(event_id,stage_id,match_code,group_code,date_key,time_slot,round_no,match_no,display_no,bo_format,arena,bracket_node_id,bracket_order,red_team_id,blue_team_id,red_placeholder,blue_placeholder,status,source_ref) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [eventId, stage.id, body.matchCode || `${stageCode}-${Date.now()}`, body.groupCode || null, body.dateKey || null, body.timeSlot || '', Number(body.roundNo || 0), Number(body.matchNo || 0), String(body.displayNo ?? body.matchNo ?? ''), body.boFormat || 'BO1', body.arena || '', body.bracketNodeId || null, body.bracketOrder ?? null, red, blue, body.redPlaceholder || null, body.bluePlaceholder || null, body.status || 'upcoming', body.sourceRef || 'admin']); const match = getMatchRow(Number(result.lastInsertRowid)); invalidate(eventId); audit('create', 'match', match.id, null, match, user.username, '', eventId); return send(res, 201, adminMatchResponse(match)); }
  m = pathname.match(/^\/api\/admin\/matches\/([^/]+)$/); if (m && req.method === 'PATCH') {
    const id = resolveMatchId(decodeURIComponent(m[1])); if (!id) return send(res, 404, { error: 'match not found' });
    const before = getMatchRow(id); const body = await readJson(req);
    if (body.boFormat !== undefined) {
      const normalizedBo = String(body.boFormat || '').toUpperCase();
      if (!['BO1', 'BO2', 'BO3', 'BO4', 'BO5'].includes(normalizedBo)) return send(res, 400, { error: 'invalid boFormat (must be BO1-BO5)' });
      body.boFormat = normalizedBo;
    }
    const mapping = { matchCode: 'match_code', dateKey: 'date_key', timeSlot: 'time_slot', roundNo: 'round_no', matchNo: 'match_no', displayNo: 'display_no', boFormat: 'bo_format', arena: 'arena', bracketNodeId: 'bracket_node_id', bracketOrder: 'bracket_order', redPlaceholder: 'red_placeholder', bluePlaceholder: 'blue_placeholder', status: 'status', sourceRef: 'source_ref' };
    const fields = []; const values = [];
    const teamChanged = ['redTeamId','redTeamKey','blueTeamId','blueTeamKey'].some((key) => body[key] !== undefined);
    const boChanged = body.boFormat !== undefined && body.boFormat !== String(before.bo_format || 'BO1').toUpperCase();
    for (const [key, column] of Object.entries(mapping)) if (body[key] !== undefined) { fields.push(`${column}=?`); values.push(body[key]); }
    let nextRedId = before.red_team_id ? Number(before.red_team_id) : null;
    let nextBlueId = before.blue_team_id ? Number(before.blue_team_id) : null;
    for (const [key, column] of [['redTeamId','red_team_id'],['redTeamKey','red_team_id'],['blueTeamId','blue_team_id'],['blueTeamKey','blue_team_id']]) if (body[key] !== undefined) {
      const resolved = resolveTeamId(body[key], before.event_id);
      if (column === 'red_team_id') nextRedId = resolved;
      else nextBlueId = resolved;
      fields.push(`${column}=?`); values.push(resolved);
    }
    if (nextRedId && nextBlueId && Number(nextRedId) === Number(nextBlueId)) return send(res, 400, { error: '红方和蓝方不能选择同一支队伍' });
    if (teamChanged && body.sourceRef === undefined) { fields.push('source_ref=?'); values.push('manual'); }
    if (fields.length) { values.push(id); run(`UPDATE matches SET ${fields.join(',')} WHERE id=?`, values); }
    const after = getMatchRow(id);
    if ((boChanged || teamChanged) && one('SELECT COUNT(*) AS cnt FROM match_games WHERE match_id=?', [id]).cnt > 0) {
      rollupMatchFromGames(id, user.username, boChanged ? `boFormat changed ${before.bo_format}->${after.bo_format}` : 'teams updated');
    }
    invalidate(before.event_id);
    audit('update', 'match', id, before, after, user.username, boChanged ? `boFormat: ${before.bo_format} -> ${after.bo_format}` : String(body.reason || ''), before.event_id);
    return send(res, 200, adminMatchResponse(getMatchRow(id)));
  }
  if (m && req.method === 'DELETE') { const id = resolveMatchId(decodeURIComponent(m[1])); if (!id) return send(res, 404, { error: 'match not found' }); const before = getMatchRow(id); run('DELETE FROM matches WHERE id=?', [id]); invalidate(before.event_id); audit('delete', 'match', id, before, null, user.username, '', before.event_id); return send(res, 200, { ok: true }); }

  m = pathname.match(/^\/api\/admin\/matches\/([^/]+)\/games$/);
  if (m && req.method === 'GET') {
    const id = resolveMatchId(decodeURIComponent(m[1]));
    if (!id) return send(res, 404, { error: 'match not found' });
    const match = getMatchRow(id);
    const levels = q('SELECT * FROM levels WHERE event_id=? AND active=1 ORDER BY order_no,id', [match.event_id]);
    const scoringConfig = getEventScoringConfig(match.event_id);
    const gameRows = q('SELECT * FROM match_games WHERE match_id=? ORDER BY game_no', [id]);
    const exchangeRows = q('SELECT * FROM match_game_exchanges WHERE match_id=? ORDER BY game_id,side,zone,level_order,ore_type', [id]);
    const audits = q(`SELECT * FROM audit_log
                      WHERE event_id=? AND entity_id=? AND entity_type IN ('match_game','match','match_status','match_result')
                      ORDER BY id DESC LIMIT 100`, [match.event_id, id]);
    return send(res, 200, {
      match: adminMatchResponse(match),
      maxGames: boMaxGames(match.bo_format),
      levels,
      scoringConfig,
      games: gameRows.map((g) => buildGameResponse(g, exchangeRows, levels, scoringConfig)),
      audits
    });
  }

  m = pathname.match(/^\/api\/admin\/matches\/([^/]+)\/games\/(\d+)\/section$/);
  if (m && req.method === 'PATCH') {
    const id = resolveMatchId(decodeURIComponent(m[1]));
    if (!id) return send(res, 404, { error: 'match not found' });
    const gameNo = Number(m[2]);
    const match = getMatchRow(id);
    if (!match.red_team_id || !match.blue_team_id) return send(res, 400, { error: '请先在赛程拓扑中指定红方和蓝方队伍后再登记成绩' });
    if (Number(match.red_team_id) === Number(match.blue_team_id)) return send(res, 400, { error: '红方和蓝方不能是同一支队伍' });
    const maxGames = boMaxGames(match.bo_format);
    if (!Number.isInteger(gameNo) || gameNo < 1 || gameNo > 5) return send(res, 400, { error: 'gameNo must be between 1 and 5' });
    if (gameNo > maxGames) return send(res, 400, { error: `gameNo ${gameNo} exceeds ${match.bo_format} (max ${maxGames})` });

    const body = await readJson(req);
    const side = String(body.side || '');
    const section = String(body.section || '');
    const exchangeSections = ['simple', 'vision', 'step', 'peg'];
    const allSections = [...exchangeSections, 'inspection', 'penalty'];
    if (!['red', 'blue'].includes(side)) return send(res, 400, { error: 'side must be red or blue' });
    if (!allSections.includes(section)) return send(res, 400, { error: 'invalid section' });

    const isExchange = exchangeSections.includes(section);
    const mode = body.mode ? String(body.mode) : (isExchange ? 'delta' : 'overwrite');
    if (isExchange && !['delta', 'overwrite'].includes(mode)) return send(res, 400, { error: 'mode must be delta or overwrite' });
    if (!isExchange && mode !== 'overwrite') return send(res, 400, { error: '检录与判罚仅支持覆盖修改 (overwrite)' });

    const sectionLabels = { simple: '简单兑换区', vision: '视觉自动兑换区', step: '台阶兑换区', peg: '插杆兑换区', inspection: '检录', penalty: '判罚' };
    const sideLabel = side === 'red' ? '红方' : '蓝方';
    const modeLabel = mode === 'delta' ? '增量' : '覆盖';
    const userReason = String(body.reason || '').trim();
    const auditReason = `[G${gameNo}·${sideLabel}·${sectionLabels[section]}·${modeLabel}]${userReason ? ' ' + userReason : ''}`;

    const levels = q('SELECT * FROM levels WHERE event_id=? AND active=1 ORDER BY order_no,id', [match.event_id]);
    const activeLevelCodes = new Set(levels.map((lv) => String(lv.code)));
    const scoringConfig = getEventScoringConfig(match.event_id);

    let result;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = one('SELECT * FROM match_games WHERE match_id=? AND game_no=?', [id, gameNo]);
      const existingExchanges = existing ? q('SELECT * FROM match_game_exchanges WHERE game_id=?', [Number(existing.id)]) : [];
      const redInput = loadGameSideInput(existing, 'red', existingExchanges);
      const blueInput = loadGameSideInput(existing, 'blue', existingExchanges);
      const target = side === 'red' ? redInput : blueInput;
      const status = existing?.status || 'upcoming';

      if (isExchange) {
        const incoming = Array.isArray(body.entries) ? body.entries : [];
        const otherEntries = target.entries.filter((e) => e.zone !== section);
        const zoneMap = new Map();
        if (mode === 'delta') {
          for (const e of target.entries) {
            if (e.zone !== section) continue;
            const k = `${e.levelCode || ''}|${e.oreType}`;
            zoneMap.set(k, (zoneMap.get(k) || 0) + Math.max(0, Math.round(Number(e.quantity || 0))));
          }
        }
        for (const item of incoming) {
          if (!item) continue;
          const oreType = String(item.oreType || item.ore_type || '');
          if (!['golf', 'sandbag', 'energy'].includes(oreType)) continue;
          const levelCode = section === 'vision' ? String(item.levelCode || item.level_code || '') : '';
          if (section === 'vision' && !activeLevelCodes.has(levelCode)) continue;
          const rawQty = Number(item.quantity);
          if (!Number.isFinite(rawQty)) continue;
          const k = `${levelCode}|${oreType}`;
          if (mode === 'delta') {
            zoneMap.set(k, Math.max(0, (zoneMap.get(k) || 0) + Math.round(rawQty)));
          } else {
            zoneMap.set(k, Math.max(0, Math.round(rawQty)));
          }
        }
        const nextZoneEntries = [];
        for (const [k, qty] of zoneMap.entries()) {
          if (qty <= 0) continue;
          const [levelCode, oreType] = k.split('|');
          nextZoneEntries.push({ zone: section, levelCode, oreType, quantity: qty });
        }
        target.entries = [...otherEntries, ...nextZoneEntries];
        target.useSimple = target.entries.some((e) => e.zone === 'simple' && e.quantity > 0);
      } else if (section === 'inspection') {
        const ins = body.inspection && typeof body.inspection === 'object' ? body.inspection : body;
        const opt = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
        target.weightKg = opt(ins.weightKg);
        target.lengthMm = opt(ins.lengthMm);
        target.widthMm = opt(ins.widthMm);
        target.heightMm = opt(ins.heightMm);
        target.maxDimMm = null;
        target.specPenaltyPct = 0;
      } else if (section === 'penalty') {
        const pen = body.penalty && typeof body.penalty === 'object' ? body.penalty : body;
        target.yellowCards = Math.max(0, Math.round(Number(pen.yellowCards || 0)));
        target.redCard = Boolean(pen.redCard);
        target.manualAdjust = Number.isFinite(Number(pen.manualAdjust)) ? Number(pen.manualAdjust) : 0;
      }

      result = saveGameInTx(match, gameNo, status, redInput, blueInput, levels, scoringConfig, auditReason, user.username, existing);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
    invalidate(match.event_id);
    return send(res, 200, {
      ok: true,
      game: result.savedGame,
      match: adminMatchResponse(getMatchRow(id)),
      rollup: result.rollup,
      advancedMatches: result.rollup?.advancedMatches || [],
      version: computeDataVersion(match.event_id)
    });
  }

  m = pathname.match(/^\/api\/admin\/matches\/([^/]+)\/games\/(\d+)\/status$/);
  if (m && req.method === 'PATCH') {
    const id = resolveMatchId(decodeURIComponent(m[1]));
    if (!id) return send(res, 404, { error: 'match not found' });
    const gameNo = Number(m[2]);
    const match = getMatchRow(id);
    if (!match.red_team_id || !match.blue_team_id) return send(res, 400, { error: '请先在赛程拓扑中指定红方和蓝方队伍后再修改小局状态' });
    if (Number(match.red_team_id) === Number(match.blue_team_id)) return send(res, 400, { error: '红方和蓝方不能是同一支队伍' });
    const maxGames = boMaxGames(match.bo_format);
    if (!Number.isInteger(gameNo) || gameNo < 1 || gameNo > 5) return send(res, 400, { error: 'gameNo must be between 1 and 5' });
    if (gameNo > maxGames) return send(res, 400, { error: `gameNo ${gameNo} exceeds ${match.bo_format} (max ${maxGames})` });

    const body = await readJson(req);
    const status = String(body.status || '');
    if (!['upcoming', 'live', 'pending_review', 'finished'].includes(status)) return send(res, 400, { error: 'invalid game status' });
    const userReason = String(body.reason || '').trim();
    const auditReason = `[G${gameNo}·状态变更→${status}]${userReason ? ' ' + userReason : ''}`;

    const levels = q('SELECT * FROM levels WHERE event_id=? AND active=1 ORDER BY order_no,id', [match.event_id]);
    const scoringConfig = getEventScoringConfig(match.event_id);

    let result;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = one('SELECT * FROM match_games WHERE match_id=? AND game_no=?', [id, gameNo]);
      const existingExchanges = existing ? q('SELECT * FROM match_game_exchanges WHERE game_id=?', [Number(existing.id)]) : [];
      const redInput = loadGameSideInput(existing, 'red', existingExchanges);
      const blueInput = loadGameSideInput(existing, 'blue', existingExchanges);
      result = saveGameInTx(match, gameNo, status, redInput, blueInput, levels, scoringConfig, auditReason, user.username, existing);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
    invalidate(match.event_id);
    return send(res, 200, {
      ok: true,
      game: result.savedGame,
      match: adminMatchResponse(getMatchRow(id)),
      rollup: result.rollup,
      advancedMatches: result.rollup?.advancedMatches || [],
      version: computeDataVersion(match.event_id)
    });
  }

  m = pathname.match(/^\/api\/admin\/matches\/([^/]+)\/games\/(\d+)$/);
  if (m && req.method === 'PUT') {
    const id = resolveMatchId(decodeURIComponent(m[1]));
    if (!id) return send(res, 404, { error: 'match not found' });
    const gameNo = Number(m[2]);
    const match = getMatchRow(id);
    if (!match.red_team_id || !match.blue_team_id) return send(res, 400, { error: '请先在赛程拓扑中指定红方和蓝方队伍后再登记成绩' });
    if (Number(match.red_team_id) === Number(match.blue_team_id)) return send(res, 400, { error: '红方和蓝方不能是同一支队伍' });
    const maxGames = boMaxGames(match.bo_format);
    if (!Number.isInteger(gameNo) || gameNo < 1 || gameNo > 5) return send(res, 400, { error: 'gameNo must be between 1 and 5' });
    if (gameNo > maxGames) return send(res, 400, { error: `gameNo ${gameNo} exceeds ${match.bo_format} (max ${maxGames})` });
    const body = await readJson(req);
    const status = String(body.status || 'finished');
    if (!['upcoming', 'live', 'pending_review', 'finished'].includes(status)) return send(res, 400, { error: 'invalid game status' });
    const reason = String(body.reason || '');
    const levels = q('SELECT * FROM levels WHERE event_id=? AND active=1 ORDER BY order_no,id', [match.event_id]);
    const scoringConfig = getEventScoringConfig(match.event_id);

    let result;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = one('SELECT * FROM match_games WHERE match_id=? AND game_no=?', [id, gameNo]);
      result = saveGameInTx(match, gameNo, status, body.red, body.blue, levels, scoringConfig, reason, user.username, existing);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
    invalidate(match.event_id);
    return send(res, 200, {
      ok: true,
      game: result.savedGame,
      match: adminMatchResponse(getMatchRow(id)),
      rollup: result.rollup,
      advancedMatches: result.rollup?.advancedMatches || [],
      version: computeDataVersion(match.event_id)
    });
  }
  if (m && req.method === 'DELETE') {
    const id = resolveMatchId(decodeURIComponent(m[1]));
    if (!id) return send(res, 404, { error: 'match not found' });
    const gameNo = Number(m[2]);
    if (!Number.isInteger(gameNo) || gameNo < 1 || gameNo > 5) return send(res, 400, { error: 'gameNo must be between 1 and 5' });
    const match = getMatchRow(id);
    const reason = String(url.searchParams.get('reason') || `delete G${gameNo}`);
    let rollup;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = one('SELECT * FROM match_games WHERE match_id=? AND game_no=?', [id, gameNo]);
      if (!existing) {
        db.exec('ROLLBACK');
        return send(res, 404, { error: 'game not found' });
      }
      const beforeSnap = gameAuditSnapshot(existing, match);
      run('DELETE FROM match_games WHERE id=?', [Number(existing.id)]);
      audit('delete', 'match_game', id, beforeSnap, null, user.username, reason, match.event_id);
      rollup = rollupMatchFromGames(id, user.username, reason);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
    invalidate(match.event_id);
    return send(res, 200, { ok: true, match: adminMatchResponse(getMatchRow(id)), rollup, version: computeDataVersion(match.event_id) });
  }
  m = pathname.match(/^\/api\/admin\/matches\/([^/]+)\/result$/); if (m && req.method === 'POST') { const id = resolveMatchId(decodeURIComponent(m[1])); if (!id) return send(res, 404, { error: 'match not found' }); const match = getMatchRow(id); if (!match.red_team_id || !match.blue_team_id) return send(res, 400, { error: '请先在赛程拓扑中指定红方和蓝方队伍后再登记成绩' }); if (Number(match.red_team_id) === Number(match.blue_team_id)) return send(res, 400, { error: '红方和蓝方不能是同一支队伍' }); const stageRowInfo = one('SELECT stage_code FROM stages WHERE id=?', [match.stage_id]); const body = await readJson(req); const redScore = Number(body.redScore ?? 0); const blueScore = Number(body.blueScore ?? 0); const resultStatus = String(body.resultStatus || 'official'); const status = String(body.status || (resultStatus === 'official' ? 'finished' : resultStatus === 'live_preview' ? 'live' : 'pending_review')); const before = { result: getCanonicalResult(id), redStats: match.red_team_id ? adminStatsForMatch(id, match.red_team_id) : null, blueStats: match.blue_team_id ? adminStatsForMatch(id, match.blue_team_id) : null, status: match.status }; let resultId;
    try { db.exec('BEGIN IMMEDIATE'); run('UPDATE match_results SET is_canonical=0 WHERE match_id=?', [id]); const winner = redScore === blueScore ? null : redScore > blueScore ? match.red_team_id : match.blue_team_id; const inserted = run('INSERT INTO match_results(match_id,red_score,blue_score,winner_team_id,games_json,result_status,source_ref,reason,is_canonical) VALUES(?,?,?,?,?,?,?,?,1)', [id, redScore, blueScore, winner, JSON.stringify(Array.isArray(body.games) ? body.games : [`${redScore}:${blueScore}`]), resultStatus, body.sourceRef || 'admin', body.reason || '']); resultId = Number(inserted.lastInsertRowid); upsertMatchStats(id, match.red_team_id, normalizeStats(body.redStats, redScore)); upsertMatchStats(id, match.blue_team_id, normalizeStats(body.blueStats, blueScore)); run('UPDATE matches SET status=? WHERE id=?', [status, id]); invalidate(match.event_id); audit('create', 'match_result', resultId, before, { ...body, matchId: id, resultId }, user.username, body.reason || '', match.event_id); db.exec('COMMIT'); } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
    let advancedMatches = []; if (stageRowInfo?.stage_code === 'KO' && status === 'finished' && resultStatus === 'official') { advancedMatches = advanceKoFromMatch(id, user.username); invalidate(match.event_id); }
    return send(res, 200, { ok: true, matchId: id, matchCode: match.match_code, dbId: id, resultId, advancedMatches, version: computeDataVersion(match.event_id) }); }
  m = pathname.match(/^\/api\/admin\/matches\/([^/]+)\/status$/); if (m && req.method === 'PATCH') { const id = resolveMatchId(decodeURIComponent(m[1])); if (!id) return send(res, 404, { error: 'match not found' }); const before = getMatchRow(id); const body = await readJson(req); if (!['upcoming','live','pending_review','finished'].includes(body.status)) return send(res, 400, { error: 'invalid status' }); if (body.status !== 'upcoming' && (!before.red_team_id || !before.blue_team_id || Number(before.red_team_id) === Number(before.blue_team_id))) return send(res, 400, { error: '请先在赛程拓扑中指定不同的红方和蓝方队伍后再修改比赛状态' }); run('UPDATE matches SET status=? WHERE id=?', [body.status, id]); const after = getMatchRow(id); invalidate(before.event_id); audit('update', 'match_status', id, before, after, user.username, '', before.event_id); return send(res, 200, adminMatchResponse(after)); }
  m = pathname.match(/^\/api\/admin\/matches\/([^/]+)\/exchange$/); if (m && req.method === 'POST') { const id = resolveMatchId(decodeURIComponent(m[1])); if (!id) return send(res, 404, { error: 'match not found' }); const match = getMatchRow(id); const body = await readJson(req); const level = body.levelId ? one('SELECT * FROM levels WHERE id=?', [Number(body.levelId)]) : null; const quantity = Number(body.quantity || 0); const baseValue = Number(body.baseValue || 0); const multiplier = Number(body.multiplier ?? level?.multiplier ?? 1); const total = quantity * baseValue * multiplier; const result = run('INSERT INTO exchanges(match_id,team_id,level_id,category,quantity,base_value,multiplier,total_value,status,source_ref) VALUES(?,?,?,?,?,?,?,?,?,?)', [id, resolveTeamId(body.teamId, match.event_id), body.levelId || null, body.category || 'visual', quantity, baseValue, multiplier, total, body.status || 'verified', body.sourceRef || 'admin']); invalidate(match.event_id); audit('create', 'exchange', Number(result.lastInsertRowid), null, { ...body, totalValue: total }, user.username, '', match.event_id); return send(res, 201, { ok: true, id: Number(result.lastInsertRowid), totalValue: total }); }

  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/swiss-byes$/); if (m && req.method === 'GET') return send(res, 200, q('SELECT b.*,t.team_key,t.name FROM swiss_round_byes b JOIN teams t ON t.id=b.team_id WHERE b.event_id=? ORDER BY b.round_no', [Number(m[1])]));
  if (m && req.method === 'PUT') { const eventId = Number(m[1]); requireEvent(eventId); const body = await readJson(req); const before = q('SELECT * FROM swiss_round_byes WHERE event_id=? ORDER BY round_no', [eventId]); db.exec('BEGIN IMMEDIATE'); try { run('DELETE FROM swiss_round_byes WHERE event_id=?', [eventId]); const insert = db.prepare('INSERT INTO swiss_round_byes(event_id,round_no,team_id,bye_points) VALUES(?,?,?,?)'); for (const bye of Array.isArray(body.byes) ? body.byes : []) { const teamId = resolveTeamId(bye.teamId ?? bye.teamKey, eventId); if (teamId) insert.run(eventId, Number(bye.roundNo), teamId, Number(bye.byePoints ?? 1)); } db.exec('COMMIT'); } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; } invalidate(eventId); const after = q('SELECT * FROM swiss_round_byes WHERE event_id=? ORDER BY round_no', [eventId]); audit('update', 'swiss_byes', eventId, before, after, user.username, '', eventId); return send(res, 200, { ok: true, byes: after, version: computeDataVersion(eventId) }); }
  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/bracket-config$/); if (m && req.method === 'GET') { const eventId = Number(m[1]); requireEvent(eventId); return send(res, 200, { nodes: q('SELECT * FROM bracket_nodes WHERE event_id=? ORDER BY stage_code,col_no,order_no,id', [eventId]), edges: q('SELECT * FROM bracket_edges WHERE event_id=? ORDER BY stage_code,order_no,id', [eventId]) }); }
  if (m && req.method === 'PUT') { const eventId = Number(m[1]); requireEvent(eventId); const body = await readJson(req); const before = { nodes: q('SELECT * FROM bracket_nodes WHERE event_id=? ORDER BY id', [eventId]), edges: q('SELECT * FROM bracket_edges WHERE event_id=? ORDER BY id', [eventId]) }; db.exec('BEGIN IMMEDIATE'); try { if (Array.isArray(body.nodes)) { run('DELETE FROM bracket_nodes WHERE event_id=?', [eventId]); const insert = db.prepare('INSERT INTO bracket_nodes(event_id,stage_code,node_id,title,theme,col_no,order_no,slot_count,slots_json,meta_json) VALUES(?,?,?,?,?,?,?,?,?,?)'); body.nodes.forEach((node,index) => insert.run(eventId,node.stageCode || node.stage_code || 'SWISS',node.nodeId || node.node_id || node.id,node.title || '',node.theme || 'teal',Number(node.col ?? node.colNo ?? 0),Number(node.order ?? node.orderNo ?? index),Number(node.slotCount ?? 0),JSON.stringify(node.slots || []),JSON.stringify(node.meta || {}))); } if (Array.isArray(body.edges)) { run('DELETE FROM bracket_edges WHERE event_id=?', [eventId]); const insert = db.prepare('INSERT INTO bracket_edges(event_id,stage_code,from_node_id,to_node_id,edge_type,order_no) VALUES(?,?,?,?,?,?)'); body.edges.forEach((edge,index) => insert.run(eventId,edge.stageCode || edge.stage_code || 'SWISS',edge.from || edge.fromNodeId,edge.to || edge.toNodeId,edge.type || edge.edgeType || 'win',Number(edge.order ?? index))); } db.exec('COMMIT'); } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; } invalidate(eventId); const after = { nodes: q('SELECT * FROM bracket_nodes WHERE event_id=? ORDER BY id', [eventId]), edges: q('SELECT * FROM bracket_edges WHERE event_id=? ORDER BY id', [eventId]) }; audit('update', 'bracket_config', eventId, before, after, user.username, '', eventId); return send(res, 200, { ok: true, ...after, version: computeDataVersion(eventId) }); }
  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/generate-swiss-round$/); if (m && req.method === 'POST') { const eventId = Number(m[1]); requireEvent(eventId); return send(res, 200, generateSwissRound(eventId, await readJson(req), user.username)); }
  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/advance-ko$/); if (m && req.method === 'POST') { const eventId = Number(m[1]); requireEvent(eventId); return send(res, 200, advanceKoFromStandings(eventId, user.username)); }

  m = pathname.match(/^\/api\/admin\/events\/(\d+)\/overrides$/); if (m && req.method === 'GET') return send(res, 200, getActiveOverrides(Number(m[1]), null, null, url.searchParams.get('includeDeleted') === '1'));
  if (req.method === 'POST' && pathname === '/api/admin/overrides') { const body = await readJson(req); const eventId = resolveEventId(body.eventId); requireEvent(eventId); let entityId = Number(body.entityId); if (!Number.isInteger(entityId) && body.entityType !== 'match') entityId = resolveTeamId(body.entityId, eventId); const result = run('INSERT INTO overrides(event_id,entity_type,entity_id,field_path,override_value,priority,valid_from,valid_to,reason,operator) VALUES(?,?,?,?,?,?,?,?,?,?)', [eventId, body.entityType, entityId, body.fieldPath || body.field_path, typeof body.value === 'string' ? body.value : JSON.stringify(body.value), Number(body.priority ?? 100), body.validFrom || null, body.validTo || null, body.reason || '', user.username]); invalidate(eventId); audit('create', 'override', Number(result.lastInsertRowid), null, body, user.username, body.reason || '', eventId); return send(res, 201, { ok: true, id: Number(result.lastInsertRowid), override: one('SELECT * FROM overrides WHERE id=?', [Number(result.lastInsertRowid)]) }); }
  m = pathname.match(/^\/api\/admin\/overrides\/(\d+)$/); if (m && req.method === 'DELETE') { const before = one('SELECT * FROM overrides WHERE id=?', [Number(m[1])]); if (!before) return send(res, 404, { error: 'override not found' }); run('UPDATE overrides SET deleted_at=CURRENT_TIMESTAMP WHERE id=?', [Number(m[1])]); invalidate(before.event_id); audit('delete', 'override', before.id, before, { ...before, deleted_at: now() }, user.username, '', before.event_id); return send(res, 200, { ok: true }); }
  if (req.method === 'POST' && pathname === '/api/admin/recompute') { const body = await readJson(req); const eventId = resolveEventId(body.eventId); requireEvent(eventId); const result = recomputeAndCache(eventId); return send(res, 200, { ok: true, eventId, inputHash: result.inputHash, version: result.version, calculatedAt: result.calculatedAt }); }
  if (req.method === 'GET' && pathname === '/api/admin/audit') { const params = []; let sql = 'SELECT * FROM audit_log WHERE 1=1'; if (url.searchParams.get('eventId')) { sql += ' AND event_id=?'; params.push(Number(url.searchParams.get('eventId'))); } if (url.searchParams.get('entityType')) { sql += ' AND entity_type=?'; params.push(url.searchParams.get('entityType')); } sql += ' ORDER BY id DESC LIMIT ?'; params.push(Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 100)))); return send(res, 200, q(sql, params)); }
  return send(res, 404, { error: 'route not found' });
}

const server = http.createServer((req, res) => { handle(req, res).catch((error) => errorResponse(res, error)); });
server.listen(PORT, '0.0.0.0', () => console.log(`PnX tracker listening on http://0.0.0.0:${PORT}`));
export { server };
