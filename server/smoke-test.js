import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = 3111;
const base = `http://127.0.0.1:${port}`;
const dataDir = path.join(process.cwd(), 'data');
const smokeDb = path.join(dataDir, 'smoke-test.db');
const smokeUploads = path.join(dataDir, 'smoke-test-uploads');

function removePath(target) {
  try { fs.rmSync(target, { recursive: true, force: true }); } catch {}
  for (const suffix of ['-wal', '-shm']) {
    try { fs.rmSync(`${target}${suffix}`, { force: true }); } catch {}
  }
}

removePath(smokeDb);
removePath(smokeUploads);

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), DB_FILE: smokeDb, UPLOADS_DIR: smokeUploads, ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'pnx2027admin' },
  stdio: ['ignore', 'pipe', 'pipe']
});
child.stderr.on('data', (data) => process.stderr.write(data));
child.stdout.on('data', (data) => process.stdout.write(data));

async function rawRequest(pathname, options = {}) {
  let lastError;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${base}${pathname}`, options);
      const contentType = response.headers.get('content-type') || '';
      const body = contentType.includes('application/json') ? await response.json() : await response.text();
      return { response, body };
    } catch (error) {
      lastError = error;
      await delay(100);
    }
  }
  throw lastError;
}

async function request(pathname, options = {}) {
  const { response, body } = await rawRequest(pathname, options);
  if (!response.ok) throw new Error(`${pathname} ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

function assert(condition, message) { if (!condition) throw new Error(message); }
function jsonHeaders(token) { return { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }; }
function gameSide(overrides = {}) {
  return { useSimple: false, yellowCards: 0, redCard: false, weightKg: null, maxDimMm: null, manualAdjust: 0, entries: [], ...overrides };
}
function teamFromSnapshot(snapshot, teamKey) {
  return snapshot.TEAMS.find((team) => team.id === teamKey || team.teamKey === teamKey || team.team_key === teamKey);
}

function officialStandingsFromSnapshot(snapshot, byeByRound = {}) {
  const rows = new Map(snapshot.TEAMS.map((team) => [team.id, { points: 0, scoreFor: 0, scoreAgainst: 0, opponentScore: 0 }]));
  const official = snapshot.MATCHES.filter((match) => match.stageCode === 'SWISS' && match.resultStatus === 'official');
  for (const match of official) {
    const red = rows.get(match.red);
    const blue = rows.get(match.blue);
    if (!red || !blue) continue;
    red.scoreFor += Number(match.redScore);
    red.scoreAgainst += Number(match.blueScore);
    blue.scoreFor += Number(match.blueScore);
    blue.scoreAgainst += Number(match.redScore);
    if (Number(match.redScore) > Number(match.blueScore)) red.points += 2;
    else if (Number(match.blueScore) > Number(match.redScore)) blue.points += 2;
    else { red.points += 1; blue.points += 1; }
  }
  const officialRounds = new Set(official.map((match) => Number(match.roundNo)));
  for (const [round, teamId] of Object.entries(byeByRound)) {
    if (officialRounds.has(Number(round)) && rows.has(teamId)) rows.get(teamId).points += 1;
  }
  for (const match of official) {
    const red = rows.get(match.red);
    const blue = rows.get(match.blue);
    if (red && blue) {
      red.opponentScore += blue.points;
      blue.opponentScore += red.points;
    }
  }
  return rows;
}

try {
  const health = await request('/api/health');
  assert(health.ok && health.version === '2.0.0', 'health check failed');
  const bootstrap = await request('/api/public/bootstrap');
  assert(bootstrap.events.length === 1, 'expected one seeded event');
  const eventId = bootstrap.defaultEventId;

  // 0. 断言干净初始态：仅保留适应性训练 13 场真实对阵，其余全清空
  const snapshot = await request(`/api/public/events/${eventId}/snapshot`);
  assert(snapshot.TEAMS.length === 13, 'expected 13 teams');
  assert(snapshot.SCHEDULE_DATES.length === 3, 'expected 3 dates');
  assert(Array.isArray(snapshot.TRAINING_FLOW_COLS) && snapshot.TRAINING_FLOW_COLS.length === 2 && snapshot.TRAINING_FLOW_COLS.every((col) => Array.isArray(col) && col.length === 1), 'TRAINING_FLOW_COLS must be 2D array');
  assert(snapshot.SWISS_FLOW_COLS.flat().find((n) => n.id === 'res-out')?.theme === 'gray', 'res-out panel must use gray theme');
  assert(snapshot.KO_FLOW_LAYOUT.matches.length === 8, 'expected 8 KO nodes');
  assert(JSON.stringify(snapshot.KO_FLOW_LAYOUT.matches.map((match) => match.id)) === JSON.stringify(['ko-qf1', 'ko-qf2', 'ko-qf3', 'ko-qf4', 'ko-sf1', 'ko-sf2', 'ko-fin', 'ko-3rd']), 'fixed KO node ids missing');
  assert(snapshot.KO_FLOW_LAYOUT.edges.length === 8, 'expected 8 KO edges');

  const trainingMatches = snapshot.MATCHES.filter((m) => m.stageCode === 'TRAINING');
  const swissMatches = snapshot.MATCHES.filter((m) => m.stageCode === 'SWISS');
  const koMatches = snapshot.MATCHES.filter((m) => m.stageCode === 'KO');
  assert(trainingMatches.length === 13 && trainingMatches.every((m) => m.red && m.blue && m.status === 'upcoming'), 'training matches must keep all 13 pairings');
  assert(swissMatches.length === 30 && swissMatches.every((m) => !m.red && !m.blue && m.status === 'upcoming' && !m.resultStatus), 'swiss matches must be empty upcoming slots');
  assert(koMatches.length === 8 && koMatches.every((m) => !m.red && !m.blue && m.status === 'upcoming' && !m.resultStatus), 'ko matches must be empty upcoming slots');
  assert(snapshot.TEAMS.every((t) => t.points === 0 && t.opponentScore === 0 && t.diff === 0 && t.w === 0 && t.l === 0 && t.bye === 0), 'all teams must start at 0 points/stats');
  const statKeys = snapshot.STATS_GROUPS.flatMap((group) => group.columns.map((column) => column.key));
  assert(statKeys.length === 18, 'expected 18 stat definitions');
  for (const team of snapshot.TEAMS) {
    for (const key of statKeys) {
      assert(snapshot.TEAM_STATS[team.id][key] === null, `expected clean null stat ${team.id}.${key}`);
    }
  }
  const top8Node = snapshot.SWISS_FLOW_COLS.flat().find((n) => n.id === 'res-top8');
  const outNode = snapshot.SWISS_FLOW_COLS.flat().find((n) => n.id === 'res-out');
  assert(top8Node.slots.every((s) => s.teamId === null) && outNode.slots.every((s) => s.teamId === null), 'swiss result slots must be TBD initially');

  const unauth = await rawRequest('/api/admin/events');
  assert(unauth.response.status === 401, 'admin endpoint should require auth');
  const login = await request('/api/admin/auth/login', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ username: 'admin', password: 'pnx2027admin' }) });
  assert(login.ok && login.user.usingDefaultPassword === true && login.token, 'default login failed');
  const token = login.token;
  const me = await request('/api/admin/auth/me', { headers: jsonHeaders(token) });
  assert(me.user.username === 'admin', 'auth/me failed');
  const initialByes = await request(`/api/admin/events/${eventId}/swiss-byes`, { headers: jsonHeaders(token) });
  assert(initialByes.length === 0, 'swiss byes must be empty initially');
  const dashboard = await request(`/api/admin/events/${eventId}/dashboard`, { headers: jsonHeaders(token) });
  assert(dashboard.summary.totalMatches === 51 && dashboard.summary.finishedMatches === 0 && dashboard.summary.liveMatches === 0, 'dashboard initial summary mismatch');

  // 原始规则、小局重算与评分配置
  const scoringConfigResp = await request(`/api/admin/events/${eventId}/scoring-config`, { headers: jsonHeaders(token) });
  const defaultScoringConfig = JSON.parse(JSON.stringify(scoringConfigResp.scoringConfig));
  assert(defaultScoringConfig.zones.simple && defaultScoringConfig.zones.vision && defaultScoringConfig.zones.step && defaultScoringConfig.zones.peg, 'scoring config zones missing');
  assert(defaultScoringConfig.zones.simple.ores.golf === 15 && defaultScoringConfig.zones.simple.ores.sandbag === 30 && defaultScoringConfig.zones.simple.ores.energy === 50, 'simple default ore values mismatch');
  assert(defaultScoringConfig.zones.vision.ores.golf === 15 && defaultScoringConfig.zones.vision.ores.sandbag === 30 && defaultScoringConfig.zones.vision.ores.energy === 50, 'vision default ore values mismatch');
  assert(defaultScoringConfig.zones.step.ores.golf === 15 && defaultScoringConfig.zones.step.ores.sandbag === 30 && defaultScoringConfig.zones.step.ores.energy === 50, 'step default ore values mismatch');
  assert(defaultScoringConfig.zones.peg.ores.golf === 0 && defaultScoringConfig.zones.peg.ores.sandbag === 0 && defaultScoringConfig.zones.peg.ores.energy === 50, 'peg default ore values mismatch');

  const tr02 = trainingMatches.find((m) => m.id === 'TR-02');
  const simpleRecalcPayload = {
    status: 'finished',
    resultStatus: 'official',
    reason: 'scoring config recalc seed',
    red: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 1 }] }),
    blue: gameSide()
  };
  await request(`/api/admin/matches/${tr02.dbId}/games/1`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify(simpleRecalcPayload) });
  let tr02Games = await request(`/api/admin/matches/${tr02.dbId}/games`, { headers: jsonHeaders(token) });
  assert(tr02Games.games[0].redFinalScore === 25, 'default simple score mismatch');
  const changedScoringConfig = JSON.parse(JSON.stringify(defaultScoringConfig));
  changedScoringConfig.zones.simple.ores.energy = 100;
  const changedConfigResp = await request(`/api/admin/events/${eventId}/scoring-config`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ scoringConfig: changedScoringConfig, reason: 'smoke recalc' }) });
  assert(changedConfigResp.ok && changedConfigResp.affectedMatches >= 1, 'scoring config update did not recalculate matches');
  tr02Games = await request(`/api/admin/matches/${tr02.dbId}/games`, { headers: jsonHeaders(token) });
  assert(tr02Games.games[0].redFinalScore === 50, 'scoring config change did not recalculate game score');
  await request(`/api/admin/events/${eventId}/scoring-config`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ scoringConfig: defaultScoringConfig, reason: 'restore defaults' }) });

  const ruleScoringConfig = JSON.parse(JSON.stringify(defaultScoringConfig));
  ruleScoringConfig.zones.simple.ores.energy = 100;
  ruleScoringConfig.zones.vision.ores.energy = 100;
  ruleScoringConfig.zones.step.ores.energy = 100;
  ruleScoringConfig.zones.peg.ores.energy = 100;
  await request(`/api/admin/events/${eventId}/scoring-config`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ scoringConfig: ruleScoringConfig, reason: 'raw rule tests' }) });

  const defaultUnlocked = await request(`/api/admin/matches/${tr02.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'default unlocked rule', red: gameSide({ entries: [{ zone: 'step', oreType: 'energy', quantity: 1 }, { zone: 'peg', oreType: 'energy', quantity: 1 }] }), blue: gameSide() })
  });
  assert(defaultUnlocked.game.redFinalScore === 350, 'default unlocked step and peg must score 350');
  assert(defaultUnlocked.game.red.entries.find((entry) => entry.zone === 'step').appliedMultiplier === 1.5 && defaultUnlocked.game.red.entries.find((entry) => entry.zone === 'peg').appliedMultiplier === 2, 'default unlocked multipliers mismatch');

  const visualUnlock = await request(`/api/admin/matches/${tr02.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'visual unlock rule', red: gameSide({ entries: [
      { zone: 'vision', levelCode: 'L1', oreType: 'energy', quantity: 1 }, { zone: 'vision', levelCode: 'L2', oreType: 'energy', quantity: 1 },
      { zone: 'vision', levelCode: 'L3', oreType: 'energy', quantity: 1 }, { zone: 'vision', levelCode: 'L4', oreType: 'energy', quantity: 1 },
      { zone: 'step', oreType: 'energy', quantity: 1 }, { zone: 'peg', oreType: 'energy', quantity: 1 }
    ] }), blue: gameSide() })
  });
  assert(visualUnlock.game.redFinalScore === 975, 'visual L1-L4 unlock score mismatch');
  const stepEntry = visualUnlock.game.red.entries.find((entry) => entry.zone === 'step');
  const pegEntry = visualUnlock.game.red.entries.find((entry) => entry.zone === 'peg');
  assert(stepEntry.appliedMultiplier === 1.5 && pegEntry.appliedMultiplier === 2, 'visual unlock multipliers mismatch');

  const simpleMode = await request(`/api/admin/matches/${tr02.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'simple downgrade rule', red: gameSide({ entries: [{ zone: 'simple', oreType: 'energy', quantity: 1 }, { zone: 'step', oreType: 'energy', quantity: 1 }, { zone: 'peg', oreType: 'energy', quantity: 1 }] }), blue: gameSide() })
  });
  assert(simpleMode.game.redFinalScore === 250, 'simple mode downgrade score mismatch');
  assert(simpleMode.game.red.entries.find((entry) => entry.zone === 'step').appliedMultiplier === 1 && simpleMode.game.red.entries.find((entry) => entry.zone === 'peg').appliedMultiplier === 1, 'simple mode multiplier mismatch');

  const yellowCard = await request(`/api/admin/matches/${tr02.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'yellow card rule', red: gameSide({ useSimple: true, yellowCards: 1, entries: [{ zone: 'simple', oreType: 'energy', quantity: 2 }] }), blue: gameSide() })
  });
  assert(yellowCard.game.redRawScore === 100 && yellowCard.game.redFinalScore === Math.floor(100 * (1 - 0.3) + 0.5), 'yellow card penalty formula mismatch');

  const overweight = await request(`/api/admin/matches/${tr02.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'vehicle inspection rule', red: gameSide({ useSimple: true, weightKg: 5, entries: [{ zone: 'simple', oreType: 'energy', quantity: 2 }] }), blue: gameSide() })
  });
  const expectedWeightScore = Math.floor(100 * (1 - 0.6 * Math.pow(0.25, 1.5)) + 0.5);
  assert(overweight.game.redFinalScore === expectedWeightScore, 'overweight penalty formula mismatch');

  const oversizeLwh = await request(`/api/admin/matches/${tr02.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'LWH inspection rule', red: gameSide({ useSimple: true, lengthMm: 380, widthMm: 500, heightMm: 350, entries: [{ zone: 'simple', oreType: 'energy', quantity: 2 }] }), blue: gameSide() })
  });
  const expectedDimScore = Math.floor(100 * (1 - 1.5 * Math.pow(0.25, 1.5)) + 0.5);
  assert(oversizeLwh.game.red.lengthMm === 380 && oversizeLwh.game.red.widthMm === 500 && oversizeLwh.game.red.heightMm === 350 && oversizeLwh.game.red.maxDimMm === 500, 'LWH fields must persist and derive maxDimMm');
  assert(oversizeLwh.game.redFinalScore === expectedDimScore, 'LWH oversize penalty formula mismatch');
  const lwhAudit = (await request(`/api/admin/matches/${tr02.dbId}/games`, { headers: jsonHeaders(token) })).audits.find((a) => a.entity_type === 'match_game' && a.reason === 'LWH inspection rule');
  const lwhAfter = lwhAudit ? JSON.parse(lwhAudit.after_json || '{}') : {};
  assert(lwhAfter.redLengthMm === 380 && lwhAfter.redWidthMm === 500 && lwhAfter.redHeightMm === 350 && lwhAfter.redMaxDimMm === 500, 'LWH fields must be saved in audit_log');

  const redCard = await request(`/api/admin/matches/${tr02.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'red card rule', red: gameSide({ useSimple: true, redCard: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 10 }] }), blue: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 1 }] }) })
  });
  assert(redCard.game.redFinalScore > redCard.game.blueFinalScore && redCard.game.winnerSide === 'blue', 'red card must force opponent win');

  await request(`/api/admin/matches/${tr02.dbId}/games/1?reason=clear-raw-rule-test`, { method: 'DELETE', headers: jsonHeaders(token) });
  await request(`/api/admin/events/${eventId}/scoring-config`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ scoringConfig: defaultScoringConfig, reason: 'restore defaults after raw tests' }) });

  // 0.9 分区原子录分（增量/覆盖）与独立状态变更，防止多人并发覆盖
  await request(`/api/admin/matches/${tr02.dbId}/games/1/section`, {
    method: 'PATCH', headers: jsonHeaders(token),
    body: JSON.stringify({ side: 'red', section: 'simple', entries: [{ oreType: 'golf', quantity: 2 }], reason: 'ref A +2 golf' })
  });
  await request(`/api/admin/matches/${tr02.dbId}/games/1/section`, {
    method: 'PATCH', headers: jsonHeaders(token),
    body: JSON.stringify({ side: 'red', section: 'vision', entries: [{ levelCode: 'L2', oreType: 'energy', quantity: 1 }], reason: 'ref B +1 L2 energy' })
  });
  await request(`/api/admin/matches/${tr02.dbId}/games/1/section`, {
    method: 'PATCH', headers: jsonHeaders(token),
    body: JSON.stringify({ side: 'blue', section: 'step', entries: [{ oreType: 'sandbag', quantity: 2 }], reason: 'ref C blue step' })
  });
  await request(`/api/admin/matches/${tr02.dbId}/games/1/section`, {
    method: 'PATCH', headers: jsonHeaders(token),
    body: JSON.stringify({ side: 'red', section: 'inspection', mode: 'overwrite', inspection: { weightKg: 3.8, lengthMm: 380, widthMm: 390, heightMm: 350 }, reason: 'ref D inspection' })
  });
  await request(`/api/admin/matches/${tr02.dbId}/games/1/section`, {
    method: 'PATCH', headers: jsonHeaders(token),
    body: JSON.stringify({ side: 'blue', section: 'penalty', mode: 'overwrite', penalty: { yellowCards: 1, redCard: false, manualAdjust: 5 }, reason: 'ref E penalty' })
  });
  const secDelta2 = await request(`/api/admin/matches/${tr02.dbId}/games/1/section`, {
    method: 'PATCH', headers: jsonHeaders(token),
    body: JSON.stringify({ side: 'red', section: 'simple', mode: 'delta', entries: [{ oreType: 'golf', quantity: 1 }], reason: 'ref A +1 more golf' })
  });
  assert(secDelta2.game.red.entries.find((e) => e.zone === 'simple' && e.oreType === 'golf').quantity === 3, 'delta section must accumulate quantity');
  assert(secDelta2.game.red.entries.find((e) => e.zone === 'vision' && e.levelCode === 'L2' && e.oreType === 'energy').quantity === 1, 'delta on simple must preserve vision');
  assert(secDelta2.game.red.weightKg === 3.8 && secDelta2.game.red.widthMm === 390, 'delta on simple must preserve inspection');
  assert(secDelta2.game.blue.entries.find((e) => e.zone === 'step' && e.oreType === 'sandbag').quantity === 2, 'red section patch must preserve blue entries');
  assert(secDelta2.game.blue.yellowCards === 1 && secDelta2.game.blue.manualAdjust === 5, 'red section patch must preserve blue penalty');
  const rejectInspectionDelta = await rawRequest(`/api/admin/matches/${tr02.dbId}/games/1/section`, {
    method: 'PATCH', headers: jsonHeaders(token),
    body: JSON.stringify({ side: 'red', section: 'inspection', mode: 'delta', inspection: { weightKg: 4 } })
  });
  assert(rejectInspectionDelta.response.status === 400, 'inspection must reject delta mode');
  const statusOnly = await request(`/api/admin/matches/${tr02.dbId}/games/1/status`, {
    method: 'PATCH', headers: jsonHeaders(token),
    body: JSON.stringify({ status: 'finished', reason: 'head ref finish G1' })
  });
  assert(statusOnly.game.status === 'finished' && statusOnly.game.red.entries.find((e) => e.zone === 'simple' && e.oreType === 'golf').quantity === 3, 'status patch must preserve all section data');
  await request(`/api/admin/matches/${tr02.dbId}/games/1?reason=clear-section-test`, { method: 'DELETE', headers: jsonHeaders(token) });

  // 1. 适应性训练零影响测试
  const tr01 = trainingMatches.find((m) => m.id === 'TR-01');
  await request(`/api/admin/matches/${tr01.dbId}/result`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({
      redScore: 999,
      blueScore: 888,
      status: 'finished',
      resultStatus: 'official',
      games: ['999:888'],
      redStats: { simple_score: 300, peg_score: 200, step_score: 200, vision_score: 299, vision_level: 5, golf_count: 9, sandbag_count: 9, energy_count: 9, bonus_score: 0, penalty_score: 0, total_score: 999 },
      blueStats: { simple_score: 288, peg_score: 200, step_score: 200, vision_score: 200, vision_level: 5, golf_count: 8, sandbag_count: 8, energy_count: 8, bonus_score: 0, penalty_score: 0, total_score: 888 },
      sourceRef: 'smoke-training'
    })
  });
  const afterTraining = await request(`/api/public/events/${eventId}/snapshot`);
  const summarizeStandings = (s) => JSON.stringify(s.TEAMS.map((t) => ({ id: t.id, p: t.points, o: t.opponentScore, d: t.diff, sf: t.scoreFor, sa: t.scoreAgainst })));
  assert(summarizeStandings(snapshot) === summarizeStandings(afterTraining), 'TRAINING match affected standings!');
  assert(JSON.stringify(snapshot.TEAM_STATS) === JSON.stringify(afterTraining.TEAM_STATS), 'TRAINING match affected 18 team stats!');

  const trainingIsolationBefore = await request(`/api/public/events/${eventId}/snapshot`);
  await request(`/api/admin/matches/${tr02.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'TRAINING game isolation', red: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 10 }] }), blue: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 1 }] }) })
  });
  const trainingIsolationAfter = await request(`/api/public/events/${eventId}/snapshot`);
  assert(summarizeStandings(trainingIsolationBefore) === summarizeStandings(trainingIsolationAfter), 'TRAINING match_game affected standings');
  assert(JSON.stringify(trainingIsolationBefore.TEAM_STATS) === JSON.stringify(trainingIsolationAfter.TEAM_STATS), 'TRAINING match_game affected 18 team stats');

  // 1.5 未指定双方的比赛禁止登记成绩或开赛
  const unassignedSwiss = swissMatches.find((m) => m.id === 'R1-M1');
  const rejectUnassignedGame = await rawRequest(`/api/admin/matches/${unassignedSwiss.dbId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', red: gameSide(), blue: gameSide() })
  });
  assert(rejectUnassignedGame.response.status === 400, 'unassigned match must reject game scoring');
  const rejectUnassignedResult = await rawRequest(`/api/admin/matches/${unassignedSwiss.dbId}/result`, {
    method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 1, blueScore: 0, status: 'finished', resultStatus: 'official' })
  });
  assert(rejectUnassignedResult.response.status === 400, 'unassigned match must reject direct result');
  const rejectUnassignedLive = await rawRequest(`/api/admin/matches/${unassignedSwiss.dbId}/status`, {
    method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ status: 'live' })
  });
  assert(rejectUnassignedLive.response.status === 400, 'unassigned match must reject live status');
  const firstTeamId = snapshot.TEAMS[0].dbId;
  const rejectSameTeamsPatch = await rawRequest(`/api/admin/matches/${unassignedSwiss.dbId}`, {
    method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ redTeamId: firstTeamId, blueTeamId: firstTeamId })
  });
  assert(rejectSameTeamsPatch.response.status === 400, 'match PATCH must reject identical red/blue teams');
  const rejectSameTeamsCreate = await rawRequest('/api/admin/matches', {
    method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ eventId, stageCode: 'SWISS', matchCode: 'DUP-TEST', redTeamId: firstTeamId, blueTeamId: firstTeamId })
  });
  assert(rejectSameTeamsCreate.response.status === 400, 'match POST must reject identical red/blue teams');

  // 2. 生成瑞士轮 R1 对阵 + 轮空
  const r1Gen = await request(`/api/admin/events/${eventId}/generate-swiss-round`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({ roundNo: 1, force: true })
  });
  assert(r1Gen.ok && r1Gen.roundNo === 1 && r1Gen.pairings.length === 6 && r1Gen.byeTeamKey, 'generate-swiss-round R1 failed');
  const byeByRound = { 1: r1Gen.byeTeamKey };

  // 3. 场中成绩登记：R1-M1 upcoming -> live + live_preview -> finished + official
  const r1m1 = r1Gen.pairings[0];
  await request(`/api/admin/matches/${r1m1.matchId}/status`, { method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ status: 'live' }) });
  await request(`/api/admin/matches/${r1m1.matchId}/result`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({ redScore: 55, blueScore: 44, status: 'live', resultStatus: 'live_preview', games: ['55:44'], sourceRef: 'smoke-live' })
  });
  const duringLive = await request(`/api/public/events/${eventId}/snapshot`);
  const liveSched = duringLive.MATCHES.find((m) => m.dbId === r1m1.matchId);
  assert(liveSched.status === 'live' && liveSched.redScore === 55 && liveSched.blueScore === 44, 'live_preview score not reflected');
  const r1LiveNode = duringLive.SWISS_FLOW_COLS.flat().find((n) => n.id === 'r1-00');
  assert(r1LiveNode.rows[0].a.result === 'live' && r1LiveNode.rows[0].b.result === 'live', 'live match bracket slots must have live result');
  assert(summarizeStandings(afterTraining) === summarizeStandings(duringLive), 'live_preview changed standings');
  assert(JSON.stringify(afterTraining.TEAM_STATS) === JSON.stringify(duringLive.TEAM_STATS), 'live_preview changed stats');

  // BO1 小局胜负比与原始局分聚合
  const r1m2 = r1Gen.pairings[1];
  const beforeBo1 = await request(`/api/public/events/${eventId}/snapshot`);
  const bo1Result = await request(`/api/admin/matches/${r1m2.matchId}/games/1`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({
      status: 'finished', resultStatus: 'official', reason: 'BO1 game smoke',
      red: gameSide({ useSimple: true, manualAdjust: -5, entries: [{ zone: 'simple', oreType: 'energy', quantity: 5 }] }),
      blue: gameSide({ useSimple: true, manualAdjust: -15, entries: [{ zone: 'simple', oreType: 'energy', quantity: 4 }] })
    })
  });
  assert(bo1Result.match.result.redScore === 1 && bo1Result.match.result.blueScore === 0, 'BO1 result must be 1:0 game ratio');
  const bo1Games = await request(`/api/admin/matches/${r1m2.matchId}/games`, { headers: jsonHeaders(token) });
  assert(bo1Games.games.some((game) => game.gameNo === 1 && game.redFinalScore === 120 && game.blueFinalScore === 85), 'BO1 game raw scores missing');
  const afterBo1 = await request(`/api/public/events/${eventId}/snapshot`);
  const bo1SnapshotMatch = afterBo1.MATCHES.find((match) => match.dbId === r1m2.matchId);
  assert(bo1SnapshotMatch.redScore === 1 && bo1SnapshotMatch.blueScore === 0 && bo1SnapshotMatch.games.some((game) => String(game).includes('120:85')), 'public BO1 game rollup mismatch');
  const bo1RedBefore = teamFromSnapshot(beforeBo1, r1m2.redTeamKey);
  const bo1BlueBefore = teamFromSnapshot(beforeBo1, r1m2.blueTeamKey);
  const bo1RedAfter = teamFromSnapshot(afterBo1, r1m2.redTeamKey);
  const bo1BlueAfter = teamFromSnapshot(afterBo1, r1m2.blueTeamKey);
  assert(bo1RedAfter.w === bo1RedBefore.w + 1 && bo1RedAfter.l === bo1RedBefore.l && bo1RedAfter.points === bo1RedBefore.points + 2, 'BO1 Swiss win standings mismatch');
  assert(bo1BlueAfter.l === bo1BlueBefore.l + 1 && bo1BlueAfter.w === bo1BlueBefore.w && bo1BlueAfter.points === bo1BlueBefore.points, 'BO1 Swiss loss standings mismatch');
  assert(bo1RedAfter.scoreFor === bo1RedBefore.scoreFor + 120 && bo1RedAfter.scoreAgainst === bo1RedBefore.scoreAgainst + 85 && bo1RedAfter.diff === bo1RedBefore.diff + 35, 'BO1 raw score aggregation mismatch');
  assert(bo1BlueAfter.scoreFor === bo1BlueBefore.scoreFor + 85 && bo1BlueAfter.scoreAgainst === bo1BlueBefore.scoreAgainst + 120 && bo1BlueAfter.diff === bo1BlueBefore.diff - 35, 'BO1 blue raw score aggregation mismatch');
  assert(afterBo1.TEAM_STATS[r1m2.redTeamKey].maxSingleScore === 120 && afterBo1.TEAM_STATS[r1m2.blueTeamKey].maxSingleScore === 85, 'TEAM_STATS match_game aggregation mismatch');

  // 单场赛制编辑 BO1 -> BO3、局签与删除回滚
  const bo3Patch = await request(`/api/admin/matches/${r1m2.matchId}`, { method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ boFormat: 'BO3' }) });
  assert(bo3Patch.boFormat === 'BO3', 'BO1 to BO3 match edit failed');
  await request(`/api/admin/matches/${r1m2.matchId}/games/1`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'BO3 G1', red: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 10 }] }), blue: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 1 }] }) }) });
  await request(`/api/admin/matches/${r1m2.matchId}/games/2`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'BO3 G2', red: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 1 }] }), blue: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 10 }] }) }) });
  const bo3G3 = await request(`/api/admin/matches/${r1m2.matchId}/games/3`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ status: 'finished', resultStatus: 'official', reason: 'BO3 G3', red: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 10 }] }), blue: gameSide({ useSimple: true, entries: [{ zone: 'simple', oreType: 'energy', quantity: 1 }] }) }) });
  assert(bo3G3.match.result.redScore === 2 && bo3G3.match.result.blueScore === 1 && bo3G3.match.status === 'finished' && bo3G3.match.result.resultStatus === 'official', 'BO3 rollup mismatch');
  const deleteG3 = await request(`/api/admin/matches/${r1m2.matchId}/games/3?reason=retest`, { method: 'DELETE', headers: jsonHeaders(token) });
  assert(deleteG3.match.result.redScore === 1 && deleteG3.match.result.blueScore === 1 && deleteG3.match.status === 'live', 'BO3 delete must roll back to live 1:1');
  const afterUnfinishedBo3 = await request(`/api/public/events/${eventId}/snapshot`);
  assert(afterUnfinishedBo3.TEAM_STATS[r1m2.redTeamKey].maxSingleScore === null && afterUnfinishedBo3.TEAM_STATS[r1m2.blueTeamKey].maxSingleScore === null, 'unfinished match must not enter TEAM_STATS');
  assert(teamFromSnapshot(afterUnfinishedBo3, r1m2.redTeamKey).points === 0 && teamFromSnapshot(afterUnfinishedBo3, r1m2.blueTeamKey).points === 0, 'unfinished match must not enter standings');
  const bo3Audits = (await request(`/api/admin/matches/${r1m2.matchId}/games`, { headers: jsonHeaders(token) })).audits.filter((audit) => audit.entity_type === 'match_game' && Number(audit.entity_id) === Number(r1m2.matchId));
  assert(bo3Audits.some((audit) => audit.action === 'create') && bo3Audits.some((audit) => audit.action === 'update') && bo3Audits.some((audit) => audit.action === 'delete'), 'match_game create/update/delete audits missing');
  assert(bo3Audits.every((audit) => Object.prototype.hasOwnProperty.call(audit, 'before_json') && Object.prototype.hasOwnProperty.call(audit, 'after_json')), 'match_game audit before/after fields missing');

  const redStats = { simple_score: 20, peg_score: 20, step_score: 12, vision_score: 30, vision_level: 4, golf_count: 3, sandbag_count: 2, energy_count: 1, bonus_score: 0, penalty_score: 0, total_score: 82 };
  const blueStats = { simple_score: 15, peg_score: 15, step_score: 10, vision_score: 20, vision_level: 3, golf_count: 2, sandbag_count: 1, energy_count: 1, bonus_score: 0, penalty_score: 0, total_score: 60 };
  await request(`/api/admin/matches/${r1m1.matchId}/result`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({ redScore: 82, blueScore: 60, status: 'finished', resultStatus: 'official', games: ['82:60'], redStats, blueStats, sourceRef: 'smoke-official' })
  });
  const afterR1m1 = await request(`/api/public/events/${eventId}/snapshot`);
  const expectedR1m1 = officialStandingsFromSnapshot(afterR1m1, byeByRound);
  for (const team of afterR1m1.TEAMS) {
    const exp = expectedR1m1.get(team.id);
    assert(team.points === exp.points && team.opponentScore === exp.opponentScore, `R1-M1 standings mismatch for ${team.id}`);
  }
  assert(afterR1m1.TEAM_STATS[r1m1.redTeamKey].maxSingleScore === 82, 'team stats missing R1-M1 red score');
  const r1Node = afterR1m1.SWISS_FLOW_COLS.flat().find((n) => n.id === 'r1-00');
  assert(r1Node.rows[0].a.result === 'win' && r1Node.rows[0].b.result === 'loss', 'Swiss flow R1-M1 did not update');

  // 4. 瑞士轮 R2 自动生成 + 手动修改队伍
  const r2Gen = await request(`/api/admin/events/${eventId}/generate-swiss-round`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({ roundNo: 2, force: true })
  });
  assert(r2Gen.ok && r2Gen.pairings.length === 6 && r2Gen.byeTeamKey, 'generate-swiss-round R2 failed');
  const seenR2 = new Set([r2Gen.byeTeamKey]);
  for (const p of r2Gen.pairings) {
    assert(!seenR2.has(p.redTeamKey) && !seenR2.has(p.blueTeamKey), 'duplicate team in R2');
    seenR2.add(p.redTeamKey);
    seenR2.add(p.blueTeamKey);
  }
  assert(seenR2.size === 13, 'R2 did not cover all 13 teams');
  const patchedR2 = await request(`/api/admin/matches/${r2Gen.pairings[0].matchId}`, {
    method: 'PATCH',
    headers: jsonHeaders(token),
    body: JSON.stringify({ redTeamKey: r2Gen.byeTeamKey })
  });
  assert(patchedR2.sourceRef === 'manual' && patchedR2.redTeamKey === r2Gen.byeTeamKey, 'manual edit on R2 failed');

  // 5. 淘汰赛推进 + 自动填下一场 + 手动修改
  const advanced = await request(`/api/admin/events/${eventId}/advance-ko`, { method: 'POST', headers: jsonHeaders(token) });
  assert(advanced.ok, 'advance-ko failed');
  const koSnap = await request(`/api/public/events/${eventId}/snapshot`);
  const qf1 = koSnap.MATCHES.find((m) => m.id === 'QF1');
  const qf2 = koSnap.MATCHES.find((m) => m.id === 'QF2');
  const qf3 = koSnap.MATCHES.find((m) => m.id === 'QF3');
  const qf4 = koSnap.MATCHES.find((m) => m.id === 'QF4');
  const rQf1 = await request(`/api/admin/matches/${qf1.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 2, blueScore: 0, status: 'finished', resultStatus: 'official', games: ['2:0'] }) });
  const rQf2 = await request(`/api/admin/matches/${qf2.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 1, blueScore: 2, status: 'finished', resultStatus: 'official', games: ['1:2'] }) });
  const rQf3 = await request(`/api/admin/matches/${qf3.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 2, blueScore: 1, status: 'finished', resultStatus: 'official', games: ['2:1'] }) });
  const rQf4 = await request(`/api/admin/matches/${qf4.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 0, blueScore: 2, status: 'finished', resultStatus: 'official', games: ['0:2'] }) });
  assert(rQf1.advancedMatches.includes('SF1') && rQf2.advancedMatches.includes('SF1'), 'QF1/QF2 did not advance SF1');
  assert(rQf3.advancedMatches.includes('SF2') && rQf4.advancedMatches.includes('SF2'), 'QF3/QF4 did not advance SF2');
  const midKo = await request(`/api/public/events/${eventId}/snapshot`);
  const sf1 = midKo.MATCHES.find((m) => m.id === 'SF1');
  const sf2 = midKo.MATCHES.find((m) => m.id === 'SF2');
  assert(sf1.red === qf1.red && sf1.blue === qf2.blue && sf2.red === qf3.red && sf2.blue === qf4.blue, 'SF teams mismatch');
  const rSf1 = await request(`/api/admin/matches/${sf1.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 2, blueScore: 0, status: 'finished', resultStatus: 'official', games: ['2:0'] }) });
  const rSf2 = await request(`/api/admin/matches/${sf2.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 1, blueScore: 2, status: 'finished', resultStatus: 'official', games: ['1:2'] }) });
  assert(rSf1.advancedMatches.includes('FIN') && rSf1.advancedMatches.includes('3RD') && rSf2.advancedMatches.includes('FIN') && rSf2.advancedMatches.includes('3RD'), 'SF did not advance FIN/3RD');
  const endKo = await request(`/api/public/events/${eventId}/snapshot`);
  const fin = endKo.MATCHES.find((m) => m.id === 'FIN');
  const third = endKo.MATCHES.find((m) => m.id === '3RD');
  assert(fin.red === sf1.red && fin.blue === sf2.blue && third.red === sf1.blue && third.blue === sf2.red, 'FIN/3RD mismatch');
  const patchedFin = await request(`/api/admin/matches/${fin.dbId}`, { method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ blueTeamKey: sf1.blue }) });
  assert(patchedFin.sourceRef === 'manual' && patchedFin.blueTeamKey === sf1.blue, 'manual edit on FIN failed');

  // 6. 队徽上传、覆盖、审计、改密、静态路由与防穿越
  const logo = await request(`/api/admin/teams/${afterR1m1.TEAMS[0].dbId}/logo`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ filename: 'logo.png', mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=' }) });
  assert(logo.ok && logo.logoUrl.startsWith('/uploads/logos/'), 'logo upload failed');
  const logoResponse = await rawRequest(logo.logoUrl);
  assert(logoResponse.response.status === 200 && logoResponse.response.headers.get('content-type') === 'image/png', 'logo serve failed');
  const overrideTarget = afterR1m1.TEAMS[0];
  const override = await request('/api/admin/overrides', { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ eventId, entityType: 'team_standing', entityId: overrideTarget.dbId, fieldPath: 'points', value: 99, reason: 'smoke override' }) });
  const overridden = await request(`/api/public/events/${eventId}/standings`);
  assert(overridden.standings.find((row) => row.id === overrideTarget.id).points === 99, 'override not applied');
  await request(`/api/admin/overrides/${override.id}`, { method: 'DELETE', headers: jsonHeaders(token) });
  const restored = await request(`/api/public/events/${eventId}/standings`);
  assert(restored.standings.find((row) => row.id === overrideTarget.id).points !== 99, 'override not removed');
  const audits = await request(`/api/admin/audit?eventId=${eventId}&limit=200`, { headers: jsonHeaders(token) });
  assert(audits.some((row) => row.entity_type === 'match_result') && audits.some((row) => row.entity_type === 'team_logo') && audits.some((row) => row.entity_type === 'override'), 'audit log incomplete');
  const changed = await request('/api/admin/auth/change-password', { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ currentPassword: 'pnx2027admin', newPassword: 'pnx2027admin-new' }) });
  assert(changed.user.usingDefaultPassword === false, 'password change failed');
  const adminPage = await rawRequest('/admin');
  assert(adminPage.response.status === 200 && String(adminPage.body).includes('<html'), 'admin route failed');
  const leadboardPage = await rawRequest('/leadboard');
  assert(leadboardPage.response.status === 200 && String(leadboardPage.body).includes('lb-stage'), 'public /leadboard route failed');
  const leadboardAuto = await request('/api/public/leadboard');
  assert(leadboardAuto.match && Array.isArray(leadboardAuto.games) && Array.isArray(leadboardAuto.matchList), 'public /api/public/leadboard failed');
  const pinnedRes = await request(`/api/admin/events/${eventId}/featured-match`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ matchId: r1m2.matchId })
  });
  assert(pinnedRes.ok && pinnedRes.featuredMatchId === r1m2.matchId, 'set featured match failed');
  const leadboardFeatured = await request(`/api/public/events/${eventId}/leadboard`);
  assert(leadboardFeatured.mode === 'admin_featured' && leadboardFeatured.match.dbId === r1m2.matchId && leadboardFeatured.games.length === 3, 'admin_featured leadboard mismatch');
  const leadboardUrlPin = await request(`/api/public/leadboard?match=TR-01`);
  assert(leadboardUrlPin.mode === 'url_pinned' && leadboardUrlPin.match.matchCode === 'TR-01', 'url_pinned leadboard mismatch');
  await request(`/api/admin/events/${eventId}/featured-match`, {
    method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ matchId: null })
  });
  const traversal = await rawRequest('/uploads/../server/db.js');
  assert([403, 404].includes(traversal.response.status), 'traversal not rejected');

  console.log('Smoke test passed');
} finally {
  child.kill();
  await delay(200);
  removePath(smokeDb);
  removePath(smokeUploads);
}
