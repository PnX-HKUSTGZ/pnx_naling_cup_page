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

function officialStandingsFromSnapshot(snapshot) {
  const rows = new Map(snapshot.TEAMS.map((team) => [team.id, { points: 0, scoreFor: 0, scoreAgainst: 0, opponentScore: 0 }]));
  const official = snapshot.MATCHES.filter((match) => match.stageCode === 'SWISS' && match.resultStatus === 'official');
  for (const match of official) {
    const red = rows.get(match.red); const blue = rows.get(match.blue);
    if (!red || !blue) continue;
    red.scoreFor += Number(match.redScore); red.scoreAgainst += Number(match.blueScore);
    blue.scoreFor += Number(match.blueScore); blue.scoreAgainst += Number(match.redScore);
    if (Number(match.redScore) > Number(match.blueScore)) red.points += 2;
    else if (Number(match.blueScore) > Number(match.redScore)) blue.points += 2;
    else { red.points += 1; blue.points += 1; }
  }
  const officialRounds = new Set(official.map((match) => Number(match.roundNo)));
  const byeTeams = { 1: 't13', 2: 't12', 3: 't11', 4: 't10', 5: 't09' };
  for (const [round, teamId] of Object.entries(byeTeams)) if (officialRounds.has(Number(round))) rows.get(teamId).points += 1;
  for (const match of official) {
    rows.get(match.red).opponentScore += rows.get(match.blue).points;
    rows.get(match.blue).opponentScore += rows.get(match.red).points;
  }
  return rows;
}

try {
  const health = await request('/api/health');
  assert(health.ok && health.version === '2.0.0', 'health check failed');
  const bootstrap = await request('/api/public/bootstrap');
  assert(bootstrap.events.length === 1, 'expected one seeded event');
  const eventId = bootstrap.defaultEventId;
  const snapshot = await request(`/api/public/events/${eventId}/snapshot`);
  assert(snapshot.TEAMS.length === 13, 'expected 13 teams');
  assert(snapshot.SCHEDULE_DATES.length === 3, 'expected 3 dates');
  assert(snapshot.MATCHES.filter((match) => match.stageCode === 'TRAINING').length === 13, 'expected 13 training matches');
  assert(snapshot.MATCHES.filter((match) => match.stageCode === 'SWISS').length === 30, 'expected 30 Swiss matches');
  assert(snapshot.MATCHES.filter((match) => match.stageCode === 'KO').length === 8, 'expected 8 KO matches');
  assert(snapshot.KO_FLOW_LAYOUT.matches.length === 8, 'expected 8 KO nodes');
  assert(JSON.stringify(snapshot.KO_FLOW_LAYOUT.matches.map((match) => match.id)) === JSON.stringify(['ko-qf1', 'ko-qf2', 'ko-qf3', 'ko-qf4', 'ko-sf1', 'ko-sf2', 'ko-fin', 'ko-3rd']), 'fixed KO node ids missing');
  assert(snapshot.KO_FLOW_LAYOUT.edges.length === 8, 'expected 8 KO edges');
  assert(Array.isArray(snapshot.TRAINING_FLOW_COLS) && snapshot.TRAINING_FLOW_COLS.length === 2 && snapshot.TRAINING_FLOW_COLS.every((col) => Array.isArray(col) && col.length === 1), 'TRAINING_FLOW_COLS must be 2D array of columns');
  assert(snapshot.SWISS_FLOW_COLS.flat().find((n) => n.id === 'res-out')?.theme === 'gray', 'res-out panel must use gray theme');
  const statKeys = snapshot.STATS_GROUPS.flatMap((group) => group.columns.map((column) => column.key));
  assert(statKeys.length === 18, 'expected 18 stat definitions');
  for (const team of snapshot.TEAMS) for (const key of statKeys) assert(Object.hasOwn(snapshot.TEAM_STATS[team.id], key), `missing stat ${team.id}.${key}`);
  const rawBefore = officialStandingsFromSnapshot(snapshot);
  for (const team of snapshot.TEAMS) {
    const expected = rawBefore.get(team.id);
    assert(team.points === expected.points, `points mismatch for ${team.id}`);
    assert(team.opponentScore === expected.opponentScore, `Buchholz mismatch for ${team.id}`);
    assert(team.diff === expected.scoreFor - expected.scoreAgainst, `diff mismatch for ${team.id}`);
  }

  const unauth = await rawRequest('/api/admin/events');
  assert(unauth.response.status === 401, 'admin endpoint should require auth');
  const login = await request('/api/admin/auth/login', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ username: 'admin', password: 'pnx2027admin' }) });
  assert(login.ok && login.user.usingDefaultPassword === true && login.token, 'default login failed');
  const token = login.token;
  const me = await request('/api/admin/auth/me', { headers: jsonHeaders(token) });
  assert(me.user.username === 'admin', 'auth/me failed');
  const dashboard = await request(`/api/admin/events/${eventId}/dashboard`, { headers: jsonHeaders(token) });
  assert(dashboard.summary.totalMatches === 51 && dashboard.summary.totalTeams === 13, 'dashboard summary mismatch');

  const target = snapshot.MATCHES.find((match) => match.id === 'R3-M1');
  const redStats = { simple_score: 15, peg_score: 15, step_score: 10, vision_score: 26, vision_level: 4, golf_count: 2, sandbag_count: 1, energy_count: 1, bonus_score: 0, penalty_score: 0, total_score: 66 };
  const blueStats = { simple_score: 10, peg_score: 10, step_score: 8, vision_score: 13, vision_level: 3, golf_count: 1, sandbag_count: 2, energy_count: 0, bonus_score: 0, penalty_score: 1, total_score: 40 };
  const result = await request(`/api/admin/matches/${target.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 66, blueScore: 40, status: 'finished', resultStatus: 'official', games: ['66:40'], redStats, blueStats, sourceRef: 'smoke-test' }) });
  assert(result.ok && result.matchId === target.dbId && result.matchCode === 'R3-M1', 'result write failed');
  const after = await request(`/api/public/events/${eventId}/snapshot`);
  const expectedAfter = officialStandingsFromSnapshot(after);
  for (const team of after.TEAMS) {
    const expected = expectedAfter.get(team.id);
    assert(team.points === expected.points && team.opponentScore === expected.opponentScore, `post-result standings mismatch for ${team.id}`);
  }
  assert(after.version !== snapshot.version, 'dataVersion did not change');
  const updatedNode = after.SWISS_FLOW_COLS.flat().find((node) => node.rows?.some((row) => row.matchId === 'R3-M1'));
  const updatedRow = updatedNode.rows.find((row) => row.matchId === 'R3-M1');
  assert(updatedRow.a.result === 'win' && updatedRow.b.result === 'loss', 'Swiss flow result did not update');
  assert(after.TEAM_STATS[target.red].maxSingleScore === 66, 'team stats did not include entered result');
  assert(redStats.simple_score + redStats.peg_score + redStats.step_score + redStats.vision_score + redStats.bonus_score - redStats.penalty_score === redStats.total_score, 'red stats formula mismatch');
  assert(blueStats.simple_score + blueStats.peg_score + blueStats.step_score + blueStats.vision_score + blueStats.bonus_score - blueStats.penalty_score === blueStats.total_score, 'blue stats formula mismatch');

  const logo = await request(`/api/admin/teams/${after.TEAMS[0].dbId}/logo`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ filename: 'logo.png', mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=' }) });
  assert(logo.ok && logo.logoUrl.startsWith('/uploads/logos/'), 'logo upload failed');
  const logoResponse = await rawRequest(logo.logoUrl);
  assert(logoResponse.response.status === 200 && logoResponse.response.headers.get('content-type') === 'image/png', 'uploaded logo is not served as PNG');
  const advanced = await request(`/api/admin/events/${eventId}/advance-ko`, { method: 'POST', headers: jsonHeaders(token) });
  assert(advanced.ok, 'advance-ko failed');
  const koAfter = await request(`/api/public/events/${eventId}/bracket?stage=KO`);
  assert(koAfter.matches.filter((match) => match.a.teamId && match.b.teamId).length >= 4, 'KO QF pairings were not advanced');

  // 1. 适应性训练零影响测试（完赛 + 高额明细与等级 5 不得影响积分榜与 18 项指标）
  const beforeTraining = await request(`/api/public/events/${eventId}/snapshot`);
  const tr01 = beforeTraining.MATCHES.find((match) => match.id === 'TR-01');
  assert(tr01, 'TR-01 missing');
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
  assert(summarizeStandings(beforeTraining) === summarizeStandings(afterTraining), 'TRAINING match affected standings!');
  assert(JSON.stringify(beforeTraining.TEAM_STATS) === JSON.stringify(afterTraining.TEAM_STATS), 'TRAINING match affected 18 team stats!');

  // 2. 场中成绩登记：upcoming -> live + live_preview (积分榜不变) -> finished + official (积分榜与统计更新)
  const r3m2 = afterTraining.MATCHES.find((match) => match.id === 'R3-M2');
  assert(r3m2, 'R3-M2 missing');
  await request(`/api/admin/matches/${r3m2.dbId}/status`, { method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ status: 'live' }) });
  await request(`/api/admin/matches/${r3m2.dbId}/result`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({ redScore: 55, blueScore: 44, status: 'live', resultStatus: 'live_preview', games: ['55:44'], sourceRef: 'smoke-live' })
  });
  const duringLive = await request(`/api/public/events/${eventId}/snapshot`);
  const liveSched = duringLive.MATCHES.find((match) => match.id === 'R3-M2');
  assert(liveSched.status === 'live' && liveSched.redScore === 55 && liveSched.blueScore === 44, 'live_preview score not reflected in schedule');
  assert(summarizeStandings(afterTraining) === summarizeStandings(duringLive), 'live_preview unexpectedly changed official standings');
  assert(JSON.stringify(afterTraining.TEAM_STATS) === JSON.stringify(duringLive.TEAM_STATS), 'live_preview unexpectedly changed official team stats');

  await request(`/api/admin/matches/${r3m2.dbId}/result`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({
      redScore: 82,
      blueScore: 60,
      status: 'finished',
      resultStatus: 'official',
      games: ['82:60'],
      redStats: { simple_score: 20, peg_score: 20, step_score: 12, vision_score: 30, vision_level: 4, golf_count: 3, sandbag_count: 2, energy_count: 1, bonus_score: 0, penalty_score: 0, total_score: 82 },
      blueStats: { simple_score: 15, peg_score: 15, step_score: 10, vision_score: 20, vision_level: 3, golf_count: 2, sandbag_count: 1, energy_count: 1, bonus_score: 0, penalty_score: 0, total_score: 60 },
      sourceRef: 'smoke-official'
    })
  });
  const afterR3m2 = await request(`/api/public/events/${eventId}/snapshot`);
  const expectedR3m2 = officialStandingsFromSnapshot(afterR3m2);
  for (const team of afterR3m2.TEAMS) {
    const exp = expectedR3m2.get(team.id);
    assert(team.points === exp.points && team.opponentScore === exp.opponentScore, `R3-M2 official standings mismatch for ${team.id}`);
  }

  // 3. 瑞士轮按赛制填写下一轮 + 手动修改队伍
  const swissGen = await request(`/api/admin/events/${eventId}/generate-swiss-round`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({ roundNo: 4, force: true })
  });
  assert(swissGen.ok && swissGen.roundNo === 4 && swissGen.pairings.length === 6 && swissGen.byeTeamId, 'generate-swiss-round failed');
  const seenSwissTeams = new Set([swissGen.byeTeamKey]);
  for (const pair of swissGen.pairings) {
    assert(!seenSwissTeams.has(pair.redTeamKey) && !seenSwissTeams.has(pair.blueTeamKey), 'duplicate team in generated Swiss round');
    seenSwissTeams.add(pair.redTeamKey);
    seenSwissTeams.add(pair.blueTeamKey);
  }
  assert(seenSwissTeams.size === 13, 'generated Swiss round did not cover all 13 teams');

  const firstR4 = swissGen.pairings[0];
  const patchedR4 = await request(`/api/admin/matches/${firstR4.matchId}`, {
    method: 'PATCH',
    headers: jsonHeaders(token),
    body: JSON.stringify({ redTeamKey: swissGen.byeTeamKey })
  });
  assert(patchedR4.sourceRef === 'manual' && patchedR4.redTeamKey === swissGen.byeTeamKey, 'manual edit on Swiss match did not persist or mark manual');

  // 4. 淘汰赛按赛制自动推进下一场 + 手动修改队伍
  const koSnapBefore = await request(`/api/public/events/${eventId}/snapshot`);
  const qf1 = koSnapBefore.MATCHES.find((match) => match.id === 'QF1');
  const qf2 = koSnapBefore.MATCHES.find((match) => match.id === 'QF2');
  const qf3 = koSnapBefore.MATCHES.find((match) => match.id === 'QF3');
  const qf4 = koSnapBefore.MATCHES.find((match) => match.id === 'QF4');
  const rQf1 = await request(`/api/admin/matches/${qf1.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 2, blueScore: 0, status: 'finished', resultStatus: 'official', games: ['2:0'] }) });
  assert(rQf1.advancedMatches.includes('SF1'), 'QF1 did not auto-advance SF1');
  const rQf2 = await request(`/api/admin/matches/${qf2.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 1, blueScore: 2, status: 'finished', resultStatus: 'official', games: ['1:2'] }) });
  assert(rQf2.advancedMatches.includes('SF1'), 'QF2 did not auto-advance SF1');
  const rQf3 = await request(`/api/admin/matches/${qf3.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 2, blueScore: 1, status: 'finished', resultStatus: 'official', games: ['2:1'] }) });
  assert(rQf3.advancedMatches.includes('SF2'), 'QF3 did not auto-advance SF2');
  const rQf4 = await request(`/api/admin/matches/${qf4.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 0, blueScore: 2, status: 'finished', resultStatus: 'official', games: ['0:2'] }) });
  assert(rQf4.advancedMatches.includes('SF2'), 'QF4 did not auto-advance SF2');

  const midKo = await request(`/api/public/events/${eventId}/snapshot`);
  const sf1 = midKo.MATCHES.find((match) => match.id === 'SF1');
  const sf2 = midKo.MATCHES.find((match) => match.id === 'SF2');
  assert(sf1.red === qf1.red && sf1.blue === qf2.blue, 'SF1 auto-filled teams mismatch');
  assert(sf2.red === qf3.red && sf2.blue === qf4.blue, 'SF2 auto-filled teams mismatch');

  const rSf1 = await request(`/api/admin/matches/${sf1.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 2, blueScore: 0, status: 'finished', resultStatus: 'official', games: ['2:0'] }) });
  assert(rSf1.advancedMatches.includes('FIN') && rSf1.advancedMatches.includes('3RD'), 'SF1 did not auto-advance FIN/3RD');
  const rSf2 = await request(`/api/admin/matches/${sf2.dbId}/result`, { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ redScore: 1, blueScore: 2, status: 'finished', resultStatus: 'official', games: ['1:2'] }) });
  assert(rSf2.advancedMatches.includes('FIN') && rSf2.advancedMatches.includes('3RD'), 'SF2 did not auto-advance FIN/3RD');

  const endKo = await request(`/api/public/events/${eventId}/snapshot`);
  const fin = endKo.MATCHES.find((match) => match.id === 'FIN');
  const third = endKo.MATCHES.find((match) => match.id === '3RD');
  assert(fin.red === sf1.red && fin.blue === sf2.blue, 'FIN auto-filled winners mismatch');
  assert(third.red === sf1.blue && third.blue === sf2.red, '3RD auto-filled losers mismatch');

  const patchedFin = await request(`/api/admin/matches/${fin.dbId}`, { method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ blueTeamKey: sf1.blue }) });
  assert(patchedFin.sourceRef === 'manual' && patchedFin.blueTeamKey === sf1.blue, 'manual edit on FIN failed');
  const finKoBracket = await request(`/api/public/events/${eventId}/bracket?stage=KO`);
  assert(finKoBracket.matches.find((match) => match.id === 'ko-fin').b.teamId === sf1.blue, 'KO bracket did not reflect manual FIN edit');

  const overrideTarget = after.TEAMS[0];
  const override = await request('/api/admin/overrides', { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ eventId, entityType: 'team_standing', entityId: overrideTarget.dbId, fieldPath: 'points', value: 99, reason: 'smoke override' }) });
  const overridden = await request(`/api/public/events/${eventId}/standings`);
  const overriddenRow = overridden.standings.find((row) => row.id === overrideTarget.id);
  assert(overriddenRow.points === 99 && overriddenRow.isOverridden === true, 'override was not applied');
  await request(`/api/admin/overrides/${override.id}`, { method: 'DELETE', headers: jsonHeaders(token) });
  const restored = await request(`/api/public/events/${eventId}/standings`);
  assert(restored.standings.find((row) => row.id === overrideTarget.id).points !== 99, 'override was not removed');

  const audits = await request(`/api/admin/audit?eventId=${eventId}&limit=200`, { headers: jsonHeaders(token) });
  assert(audits.some((row) => row.entity_type === 'match_result') && audits.some((row) => row.entity_type === 'team_logo') && audits.some((row) => row.entity_type === 'override'), 'audit log is incomplete');
  const changed = await request('/api/admin/auth/change-password', { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ currentPassword: 'pnx2027admin', newPassword: 'pnx2027admin-new' }) });
  assert(changed.user.usingDefaultPassword === false, 'password change did not clear default flag');
  const oldLogin = await rawRequest('/api/admin/auth/login', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ username: 'admin', password: 'pnx2027admin' }) });
  assert(oldLogin.response.status === 401, 'old password still works');
  const newLogin = await request('/api/admin/auth/login', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ username: 'admin', password: 'pnx2027admin-new' }) });
  assert(newLogin.user.usingDefaultPassword === false, 'new login flag mismatch');
  const adminPage = await rawRequest('/admin');
  assert(adminPage.response.status === 200 && String(adminPage.body).includes('<html'), 'admin static route failed');
  const traversal = await rawRequest('/uploads/../server/db.js');
  assert([403, 404].includes(traversal.response.status), 'uploads traversal was not rejected');
  console.log('Smoke test passed');
} finally {
  child.kill();
  await delay(200);
  removePath(smokeDb);
  removePath(smokeUploads);
}
