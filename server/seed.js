import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, migrate, audit } from './db.js';
import { ensureDefaultAdmin } from './auth.js';
import { SOURCE_DATA } from './source-data.js';
import { advanceKoFromStandings } from './calculator.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const TEAM_SCHOOL = 'PnX 校内队';

function teamIdMap(eventId) {
  return new Map(db.prepare('SELECT id, team_key FROM teams WHERE event_id=?').all(eventId).map((row) => [row.team_key, Number(row.id)]));
}

function insertStats(matchId, teamId, score, ordinal) {
  const total = Number(score || 0);
  const simple = Math.floor(total * 0.25);
  const peg = Math.floor(total * 0.20);
  const step = Math.floor(total * 0.15);
  const vision = total - simple - peg - step;
  const visionLevel = total > 0 ? Math.min(5, 1 + (ordinal % 5)) : 0;
  const golf = ordinal % 4;
  const sandbag = (ordinal + 1) % 4;
  const energy = ordinal % 3;
  db.prepare(`INSERT INTO match_team_stats
    (match_id,team_id,simple_score,peg_score,step_score,vision_score,vision_level,
     golf_count,sandbag_count,energy_count,bonus_score,penalty_score,total_score)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(matchId, teamId, simple, peg, step, vision, visionLevel, golf, sandbag, energy, 0, 0, total);
}

function insertResult(matchId, redTeamId, blueTeamId, redScore, blueScore, resultStatus, games, sourceRef = 'seed') {
  const winner = Number(redScore) === Number(blueScore)
    ? null
    : Number(redScore) > Number(blueScore) ? redTeamId : blueTeamId;
  const result = db.prepare(`INSERT INTO match_results
    (match_id,red_score,blue_score,winner_team_id,games_json,result_status,source_ref,is_canonical)
    VALUES(?,?,?,?,?,?,?,1)`)
    .run(matchId, Number(redScore || 0), Number(blueScore || 0), winner, JSON.stringify(games || []), resultStatus, sourceRef);
  return Number(result.lastInsertRowid);
}

function insertNode(eventId, stageCode, nodeId, title, colNo, orderNo, slotCount, theme = 'teal') {
  db.prepare(`INSERT INTO bracket_nodes(event_id,stage_code,node_id,title,theme,col_no,order_no,slot_count,slots_json,meta_json)
              VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(eventId, stageCode, nodeId, title, theme, colNo, orderNo, slotCount, '[]', '{}');
}

function insertEdge(eventId, stageCode, from, to, type, orderNo) {
  db.prepare(`INSERT INTO bracket_edges(event_id,stage_code,from_node_id,to_node_id,edge_type,order_no)
              VALUES(?,?,?,?,?,?)`).run(eventId, stageCode, from, to, type, orderNo);
}

function seedTopology(eventId) {
  insertNode(eventId, 'TRAINING', 'tr-01-06', '适应性训练 BO1 · 第 1–6 场', 0, 0, 6);
  insertNode(eventId, 'TRAINING', 'tr-07-13', '适应性训练 BO1 · 第 7–13 场', 1, 0, 7);
  const swissNodes = [
    ['r1-00', '瑞士轮第一轮 · 0-0', 0, 0, 6],
    ['r2-10', '瑞士轮第二轮 · 1-0', 1, 0, 3], ['r2-01', '瑞士轮第二轮 · 0-1 / 轮空', 1, 1, 3],
    ['r3-20', '瑞士轮第三轮 · 2-0', 2, 0, 2], ['r3-11', '瑞士轮第三轮 · 1-1', 2, 1, 3], ['r3-02', '瑞士轮第三轮 · 0-2', 2, 2, 1],
    ['r4-30', '瑞士轮第四轮 · 3-0', 3, 0, 1], ['r4-21', '瑞士轮第四轮 · 2-1', 3, 1, 2], ['r4-12', '瑞士轮第四轮 · 1-2', 3, 2, 2], ['r4-03', '瑞士轮第四轮 · 0-3', 3, 3, 1],
    ['r5-40', '瑞士轮第五轮 · 4-0', 4, 0, 1], ['r5-31', '瑞士轮第五轮 · 3-1', 4, 1, 2], ['r5-22', '瑞士轮第五轮 · 2-2', 4, 2, 2], ['r5-13', '瑞士轮第五轮 · 1-3', 4, 3, 1],
    ['res-top8', '晋级八强 · 第 1–8 名', 5, 0, 8, 'gold'], ['res-out', '未晋级 · 第 9–13 名', 5, 1, 5, 'gray']
  ];
  swissNodes.forEach((node) => insertNode(eventId, 'SWISS', ...node));
  const swissEdges = [
    ['r1-00', 'r2-10', 'win'], ['r1-00', 'r2-01', 'loss'], ['r2-10', 'r3-20', 'win'], ['r2-10', 'r3-11', 'loss'],
    ['r2-01', 'r3-11', 'win'], ['r2-01', 'r3-02', 'loss'], ['r3-20', 'r4-30', 'win'], ['r3-20', 'r4-21', 'loss'],
    ['r3-11', 'r4-21', 'win'], ['r3-11', 'r4-12', 'loss'], ['r3-02', 'r4-12', 'win'], ['r3-02', 'r4-03', 'loss'],
    ['r4-30', 'r5-40', 'win'], ['r4-30', 'r5-31', 'loss'], ['r4-21', 'r5-31', 'win'], ['r4-21', 'r5-22', 'loss'],
    ['r4-12', 'r5-22', 'win'], ['r4-12', 'r5-13', 'loss'], ['r4-03', 'r5-13', 'win'], ['r5-40', 'res-top8', 'win'],
    ['r5-31', 'res-top8', 'win'], ['r5-22', 'res-top8', 'win'], ['r5-22', 'res-out', 'loss'], ['r5-13', 'res-out', 'loss']
  ];
  swissEdges.forEach((edge, index) => insertEdge(eventId, 'SWISS', ...edge, index));
  const koNodes = [
    ['ko-qf1', 'QF1', 0, 0, 1], ['ko-qf2', 'QF2', 0, 1, 1], ['ko-qf3', 'QF3', 0, 2, 1], ['ko-qf4', 'QF4', 0, 3, 1],
    ['ko-sf1', 'SF1', 1, 0, 1], ['ko-sf2', 'SF2', 1, 1, 1], ['ko-fin', 'FIN', 2, 0, 1], ['ko-3rd', '3RD', 2, 1, 1]
  ];
  koNodes.forEach(([nodeId, title, col, order, count]) => insertNode(eventId, 'KO', nodeId, title, col, order, count));
  const koEdges = [
    ['ko-qf1', 'ko-sf1', 'win'], ['ko-qf2', 'ko-sf1', 'win'], ['ko-qf3', 'ko-sf2', 'win'], ['ko-qf4', 'ko-sf2', 'win'],
    ['ko-sf1', 'ko-fin', 'win'], ['ko-sf2', 'ko-fin', 'win'], ['ko-sf1', 'ko-3rd', 'loss'], ['ko-sf2', 'ko-3rd', 'loss']
  ];
  koEdges.forEach((edge, index) => insertEdge(eventId, 'KO', ...edge, index));
}

export function seedIfEmpty() {
  migrate();
  const existing = db.prepare('SELECT id FROM events ORDER BY id LIMIT 1').get();
  if (existing) {
    console.log(`Database already seeded with event ${existing.id}`);
    ensureDefaultAdmin();
    return Number(existing.id);
  }

  db.exec('BEGIN IMMEDIATE');
  let eventId;
  try {
    const event = db.prepare(`INSERT INTO events(season,year,zone,name,venue,timezone,status,scoring_rule_version)
                              VALUES(?,?,?,?,?,?,?,?)`)
      .run('2027', 2027, '校内赛', '2027 纳灵杯 · 校内赛', 'C3-101', 'Asia/Shanghai', 'published', 'swiss-v1');
    eventId = Number(event.lastInsertRowid);

    const days = [
      ['12-27', '12-27', '周日', '12月27日（周日）', '适应性训练', 0],
      ['12-28', '12-28', '周一', '12月28日（周一）', '瑞士轮积分赛', 1],
      ['12-29', '12-29', '周二', '12月29日（周二）', '八强淘汰赛', 2]
    ];
    const insertDay = db.prepare('INSERT INTO schedule_days(event_id,date_key,short,week,label,sub,order_no) VALUES(?,?,?,?,?,?,?)');
    days.forEach((day) => insertDay.run(eventId, ...day));

    const stages = [
      ['TRAINING', 'training', '适应性训练', 1, null, { format: 'BO1' }],
      ['SWISS', 'swiss', '瑞士轮积分赛', 2, 'A', { rounds: 5, advance: 8, winPoints: 2, drawPoints: 1, byePoints: 1 }],
      ['KO', 'knockout', '八强淘汰赛', 3, null, { formats: ['BO3', 'BO5'] }]
    ];
    const insertStage = db.prepare(`INSERT INTO stages(event_id,stage_code,type,name,order_no,group_code,rules_json)
                                    VALUES(?,?,?,?,?,?,?)`);
    const stageIds = new Map();
    stages.forEach(([code, type, name, order, group, rules]) => {
      const result = insertStage.run(eventId, code, type, name, order, group, JSON.stringify(rules));
      stageIds.set(code, Number(result.lastInsertRowid));
    });

    const insertTeam = db.prepare(`INSERT INTO teams(event_id,team_key,code,name,school,short_name,logo_url,color,seed,status,total_damage,kills,total_econ,rune_active,avg_score)
                                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const teamIds = new Map();
    SOURCE_DATA.BASE_TEAMS.forEach((team, index) => {
      const result = insertTeam.run(eventId, team.id, team.code, team.name, TEAM_SCHOOL, team.name, team.logo || '', team.color, index + 1, 'active', team.totalDamage, team.kills, team.totalEcon, team.runeActive, team.avgScore);
      teamIds.set(team.id, Number(result.lastInsertRowid));
    });

    const levels = [
      ['L1', '固定', 1, 1, 0], ['L2', '随机固定', 2, 1.25, 1], ['L3', '均匀移动', 3, 1.75, 2],
      ['L4', '随机移动', 4, 2.25, 3], ['L5', '高级视觉', 5, 2.75, 4]
    ];
    const insertLevel = db.prepare(`INSERT INTO levels(event_id,stage_id,code,name,order_no,multiplier,threshold)
                                    VALUES(?,?,?,?,?,?,?)`);
    levels.forEach(([code, name, order, multiplier, threshold]) => insertLevel.run(eventId, stageIds.get('TRAINING'), code, name, order, multiplier, threshold));

    const insertMatch = db.prepare(`INSERT INTO matches
      (event_id,stage_id,match_code,group_code,date_key,time_slot,round_no,match_no,display_no,bo_format,arena,bracket_node_id,bracket_order,red_team_id,blue_team_id,red_placeholder,blue_placeholder,status,source_ref)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

    SOURCE_DATA.TRAINING_PAIRINGS.forEach(([redKey, blueKey], index) => {
      const code = `TR-${String(index + 1).padStart(2, '0')}`;
      insertMatch.run(eventId, stageIds.get('TRAINING'), code, null, '12-27', '时间待定', 0, index + 1, String(index + 1).padStart(2, '0'), 'BO1', 'C3-101', null, index, teamIds.get(redKey), teamIds.get(blueKey), null, null, 'upcoming', 'seed');
    });

    const swissByes = [];
    let swissMatchNo = 1;
    for (const round of SOURCE_DATA.SWISS_ROUNDS_RAW) {
      swissByes.push([round.round, teamIds.get(round.bye)]);
      for (const sourceMatch of round.matches) {
        const status = sourceMatch.status === 'finished' ? 'finished' : sourceMatch.status === 'live' ? 'live' : 'upcoming';
        const code = sourceMatch.id;
        const inserted = insertMatch.run(eventId, stageIds.get('SWISS'), code, 'A', '12-28', sourceMatch.time, round.round, swissMatchNo, String(swissMatchNo).padStart(2, '0'), 'BO1', 'C3-101', null, swissMatchNo - 1, teamIds.get(sourceMatch.red), teamIds.get(sourceMatch.blue), null, null, status, 'seed');
        const matchId = Number(inserted.lastInsertRowid);
        if (round.round <= 2 && sourceMatch.status === 'finished') {
          insertResult(matchId, teamIds.get(sourceMatch.red), teamIds.get(sourceMatch.blue), sourceMatch.redScore, sourceMatch.blueScore, 'official', [`${sourceMatch.redScore}:${sourceMatch.blueScore}`]);
          insertStats(matchId, teamIds.get(sourceMatch.red), sourceMatch.redScore, swissMatchNo);
          insertStats(matchId, teamIds.get(sourceMatch.blue), sourceMatch.blueScore, swissMatchNo + 1);
        } else if (code === 'R3-M1') {
          insertResult(matchId, teamIds.get(sourceMatch.red), teamIds.get(sourceMatch.blue), sourceMatch.redScore, sourceMatch.blueScore, 'live_preview', [`进行中 (${sourceMatch.redScore}:${sourceMatch.blueScore})`], 'seed-live-preview');
        }
        swissMatchNo += 1;
      }
    }
    const insertBye = db.prepare('INSERT INTO swiss_round_byes(event_id,round_no,team_id,bye_points) VALUES(?,?,?,?)');
    swissByes.forEach(([roundNo, teamId]) => insertBye.run(eventId, roundNo, teamId, 1));

    const koTimes = {
      QF1: '08:50-09:26', QF2: '09:30-10:06', QF3: '10:10-10:46', QF4: '10:50-11:26',
      SF1: '13:30-14:06', SF2: '14:12-14:48', '3RD': '15:06-15:42', FIN: '15:48-16:48'
    };
    const koDefs = [
      ['QF1', 'BO3', 1, 1, 31, 0], ['QF2', 'BO3', 1, 2, 32, 1], ['QF3', 'BO3', 1, 3, 33, 2], ['QF4', 'BO3', 1, 4, 34, 3],
      ['SF1', 'BO3', 2, 5, 35, 0], ['SF2', 'BO3', 2, 6, 36, 1], ['3RD', 'BO3', 3, 7, 37, 1], ['FIN', 'BO5', 3, 8, 38, 0]
    ];
    for (const [code, bo, roundNo, matchNo, displayNo, bracketOrder] of koDefs) {
      const placeholderA = code === 'SF1' ? '待定（QF1 胜者）' : code === 'SF2' ? '待定（QF3 胜者）' : code === '3RD' ? '待定（SF1 败者）' : code === 'FIN' ? '待定（SF1 胜者）' : null;
      const placeholderB = code === 'SF1' ? '待定（QF2 胜者）' : code === 'SF2' ? '待定（QF4 胜者）' : code === '3RD' ? '待定（SF2 败者）' : code === 'FIN' ? '待定（SF2 胜者）' : null;
      insertMatch.run(eventId, stageIds.get('KO'), code, null, '12-29', koTimes[code], roundNo, matchNo, String(displayNo), bo, 'C3-101', `ko-${code.toLowerCase() === '3rd' ? '3rd' : code.toLowerCase()}`, bracketOrder, null, null, placeholderA, placeholderB, 'upcoming', 'seed');
    }

    seedTopology(eventId);
    audit('seed', 'event', eventId, null, { eventId, teams: SOURCE_DATA.BASE_TEAMS.length, trainingMatches: 13, swissMatches: 30, koMatches: 8 }, 'system', 'default event seeded', eventId);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }

  // Fill QF1/QF2/QF3/QF4 from the live R1+R2 standings after the seed is committed.
  advanceKoFromStandings(eventId, 'system');
  ensureDefaultAdmin();
  console.log(`Seeded event ${eventId} with 13 teams, 13 training matches, 30 Swiss matches and 8 KO matches`);
  return eventId;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  seedIfEmpty();
}
