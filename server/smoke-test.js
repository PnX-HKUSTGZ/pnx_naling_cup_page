import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = 3101;
const base = `http://127.0.0.1:${port}`;
const smokeDb = path.join(process.cwd(), 'data', 'smoke-test.db');
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(`${smokeDb}${suffix}`); } catch {}
}
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), DB_FILE: smokeDb },
  stdio: ['ignore', 'pipe', 'pipe']
});
child.stderr.on('data', (data) => process.stderr.write(data));

async function request(pathname, options) {
  for (let i = 0; i < 30; i += 1) {
    try {
      const response = await fetch(`${base}${pathname}`, options);
      const body = await response.json();
      if (!response.ok) throw new Error(`${pathname} ${response.status}: ${JSON.stringify(body)}`);
      return body;
    } catch (error) {
      if (i === 29) throw error;
      await delay(100);
    }
  }
}

try {
  const health = await request('/api/health');
  if (!health.ok) throw new Error('health check failed');

  const events = await request('/api/events');
  if (!events.length) throw new Error('no seeded event');
  const eventId = events[0].id;

  const teams = await request(`/api/events/${eventId}/teams`);
  if (teams.length !== 12) throw new Error('expected 12 seeded teams');
  const levels = await request(`/api/events/${eventId}/levels`);
  if (levels.length < 4) throw new Error('expected seeded exchange levels');

  const staticPage = await fetch(`${base}/schedule`);
  if (!staticPage.ok || !(await staticPage.text()).includes('root')) throw new Error('static SPA route failed');

  const schedule = await request(`/api/events/${eventId}/schedule?group=A`);
  if (schedule.matches.length !== 30) throw new Error(`expected 30 matches, got ${schedule.matches.length}`);

  const standingsBefore = await request(`/api/events/${eventId}/standings`);
  if (standingsBefore.standings.length !== 12) throw new Error('expected 12 teams in standings');

  const matchId = schedule.matches[0].id;
  const match = await request(`/api/matches/${matchId}`);
  if (!match.red_team_id || !match.blue_team_id) throw new Error('match teams missing');

  await request(`/api/admin/matches/${matchId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redScore: 100, blueScore: 80, resultStatus: 'official', operator: 'smoke-test' })
  });

  const afterResult = await request(`/api/events/${eventId}/standings`);
  const redRow = afterResult.standings.find((row) => row.teamId === match.red_team_id);
  if (!redRow || redRow.points < 2) throw new Error('result did not update standings');

  await request(`/api/admin/matches/${matchId}/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ teamId: match.red_team_id, quantity: 2, baseValue: 50, multiplier: 1.25, status: 'verified', operator: 'smoke-test' })
  });

  await request('/api/admin/overrides', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ eventId, entityType: 'match', entityId: matchId, fieldPath: 'display_note', value: 'smoke', reason: 'smoke test', operator: 'smoke-test' })
  });

  const recompute = await request('/api/admin/recompute', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ eventId })
  });
  if (!recompute.ok || !recompute.inputHash) throw new Error('recompute failed');

  const audit = await request('/api/admin/audit');
  if (!audit.some((row) => row.operator === 'smoke-test')) throw new Error('audit log missing');

  console.log('Smoke test passed');
} finally {
  child.kill();
  await delay(100);
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(`${smokeDb}${suffix}`); } catch {}
  }
}
