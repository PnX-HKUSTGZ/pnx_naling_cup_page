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
  assert(summarizeStandings(afterTraining) === summarizeStandings(duringLive), 'live_preview changed standings');
  assert(JSON.stringify(afterTraining.TEAM_STATS) === JSON.stringify(duringLive.TEAM_STATS), 'live_preview changed stats');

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
  const traversal = await rawRequest('/uploads/../server/db.js');
  assert([403, 404].includes(traversal.response.status), 'traversal not rejected');

  console.log('Smoke test passed');
} finally {
  child.kill();
  await delay(200);
  removePath(smokeDb);
  removePath(smokeUploads);
}
