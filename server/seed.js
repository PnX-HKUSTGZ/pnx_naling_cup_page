import { db, migrate, audit } from './db.js';
migrate();
const existing = db.prepare('SELECT id FROM events LIMIT 1').get();
if (existing) { console.log(`Database already seeded with event ${existing.id}`); process.exit(0); }
const event = db.prepare(`INSERT INTO events(year,name,venue,status,scoring_rule_version) VALUES(?,?,?,?,?)`).run(2026, 'PnX 校内赛', '校内赛场馆', 'published', 'swiss-v1');
const eventId = Number(event.lastInsertRowid);
const stage = db.prepare(`INSERT INTO stages(event_id,type,name,order_no,group_code,rules_json) VALUES(?,?,?,?,?,?)`).run(eventId, 'swiss', '瑞士轮', 1, 'A', JSON.stringify({ rounds: 5, advance: 8, winPoints: 2, drawPoints: 1, byePoints: 1 }));
const stageId = Number(stage.lastInsertRowid);
const knockout = db.prepare(`INSERT INTO stages(event_id,type,name,order_no,group_code,rules_json) VALUES(?,?,?,?,?,?)`).run(eventId, 'knockout', '八强淘汰', 2, null, JSON.stringify({ formats: ['BO3','BO5'] }));
const teams = ['0026','goooo','一点都队','广告招租组','嘎嘎嘎嘎','AAARM冠军批发','Flash','^_^','Axiom','Amadeus','康神开播','代码写不队'];
const teamIds = [];
const insertTeam = db.prepare(`INSERT INTO teams(event_id,code,name,school,short_name,seed) VALUES(?,?,?,?,?,?)`);
for (let i=0;i<teams.length;i++) { const r=insertTeam.run(eventId, teams[i], teams[i], 'PnX 校内队', teams[i], i+1); teamIds.push(Number(r.lastInsertRowid)); }
const levelDefs = [['L1','固定',1,1.0],['L2','随机固定',2,1.25],['L3','均匀移动',3,1.75],['L4','随机移动',4,2.25]];
const insertLevel = db.prepare(`INSERT INTO levels(event_id,stage_id,code,name,order_no,multiplier,threshold) VALUES(?,?,?,?,?,?,?)`);
for (const [code,name,order,mult] of levelDefs) insertLevel.run(eventId, stageId, code, name, order, mult, order);
const insertMatch = db.prepare(`INSERT INTO matches(event_id,stage_id,group_code,round_no,match_no,scheduled_at,field,format,red_team_id,blue_team_id) VALUES(?,?,?,?,?,?,?,?,?,?)`);
let matchNo=1;
for (let round=1;round<=5;round++) {
  for (let m=0;m<6;m++) {
    const a=(m*2 + round-1)%teams.length, b=(a+1)%teams.length;
    const dt = new Date(Date.UTC(2026,11,28,8 + (round-1)*2 + Math.floor(m/3), (m%3)*20));
    insertMatch.run(eventId, stageId, 'A', round, matchNo++, dt.toISOString(), `场地${(m%3)+1}`, 'BO1', teamIds[a], teamIds[b]);
  }
}
audit('seed','event',eventId,null,{eventId,teams:teams.length,matches:30});
console.log(`Seeded event ${eventId} with ${teams.length} teams and 30 matches`);
