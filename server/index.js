import { db, migrate, audit, parseJson, json, now } from './db.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

migrate();
const root = path.resolve(import.meta.dirname, '..');
const publicDir = path.join(root, 'public');
const PORT = Number(process.env.PORT || 3000);

function seedIfEmpty() {
  if (db.prepare('SELECT id FROM events LIMIT 1').get()) return;
  const event = db.prepare(`INSERT INTO events(year,name,venue,status,scoring_rule_version) VALUES(?,?,?,?,?)`).run(2026, 'PnX 校内赛', '校内赛场馆', 'published', 'swiss-v1');
  const eventId = Number(event.lastInsertRowid);
  const stage = db.prepare(`INSERT INTO stages(event_id,type,name,order_no,group_code,rules_json) VALUES(?,?,?,?,?,?)`).run(eventId, 'swiss', '瑞士轮', 1, 'A', JSON.stringify({ rounds: 5, advance: 8, winPoints: 2, drawPoints: 1, byePoints: 1 }));
  const stageId = Number(stage.lastInsertRowid);
  db.prepare(`INSERT INTO stages(event_id,type,name,order_no,group_code,rules_json) VALUES(?,?,?,?,?,?)`).run(eventId, 'knockout', '八强淘汰', 2, null, JSON.stringify({ formats: ['BO3','BO5'] }));
  const names = ['0026','goooo','一点都队','广告招租组','嘎嘎嘎嘎','AAARM冠军批发','Flash','^_^','Axiom','Amadeus','康神开播','代码写不队'];
  const ids=[]; const it=db.prepare(`INSERT INTO teams(event_id,code,name,school,short_name,seed) VALUES(?,?,?,?,?,?)`);
  names.forEach((name,i)=>ids.push(Number(it.run(eventId,name,name,'PnX 校内队',name,i+1).lastInsertRowid)));
  const lv=[['L1','固定',1,1],['L2','随机固定',2,1.25],['L3','均匀移动',3,1.75],['L4','随机移动',4,2.25]];
  const il=db.prepare(`INSERT INTO levels(event_id,stage_id,code,name,order_no,multiplier,threshold) VALUES(?,?,?,?,?,?,?)`); lv.forEach(x=>il.run(eventId,stageId,...x));
  const im=db.prepare(`INSERT INTO matches(event_id,stage_id,group_code,round_no,match_no,scheduled_at,field,format,red_team_id,blue_team_id) VALUES(?,?,?,?,?,?,?,?,?,?)`);
  let no=1; for(let round=1;round<=5;round++) for(let m=0;m<6;m++){const a=(m*2+round-1)%ids.length,b=(a+1)%ids.length;const dt=new Date(Date.UTC(2026,11,28,8+(round-1)*2+Math.floor(m/3),(m%3)*20));im.run(eventId,stageId,'A',round,no++,dt.toISOString(),`场地${(m%3)+1}`,'BO1',ids[a],ids[b]);}
  audit('seed','event',eventId,null,{eventId,teams:names.length,matches:30});
}
seedIfEmpty();

const q = (sql, params=[]) => db.prepare(sql).all(...params);
const one = (sql, params=[]) => db.prepare(sql).get(...params);
const run = (sql, params=[]) => db.prepare(sql).run(...params);
const hash = (value) => crypto.createHash('sha1').update(JSON.stringify(value)).digest('hex');

function eventIdFrom(reqPath) { const m=reqPath.match(/^\/api\/events\/(\d+)/); return m?Number(m[1]):1; }
function getCanonicalResult(matchId) { return one(`SELECT * FROM match_results WHERE match_id=? AND is_canonical=1`, [matchId]); }
function getOverrides(eventId, entityType, entityId) { return q(`SELECT * FROM overrides WHERE event_id=? AND entity_type=? AND entity_id=? AND deleted_at IS NULL AND (valid_from IS NULL OR valid_from<=?) AND (valid_to IS NULL OR valid_to>=?) ORDER BY priority DESC, id DESC`, [eventId,entityType,entityId,now(),now()]); }
function applyOverrides(row,eventId,type,id) { const out={...row}; for(const o of getOverrides(eventId,type,id)){ try { out[o.field_path]=JSON.parse(o.override_value); } catch { out[o.field_path]=o.override_value; } out.isOverridden=true; } return out; }
function standings(eventId, stageId, groupCode) {
  const teams=q(`SELECT * FROM teams WHERE event_id=? AND status='active' ORDER BY seed`,[eventId]);
  const matches=q(`SELECT m.*,r.red_score,r.blue_score,r.winner_team_id,r.result_status FROM matches m LEFT JOIN match_results r ON r.match_id=m.id AND r.is_canonical=1 WHERE m.event_id=? AND (? IS NULL OR m.stage_id=?) AND (? IS NULL OR m.group_code=?)`,[eventId,stageId??null,stageId??null,groupCode??null,groupCode??null]);
  const map=new Map(teams.map(t=>[t.id,{teamId:t.id,team:t,played:0,wins:0,draws:0,losses:0,byes:0,points:0,scoreFor:0,scoreAgainst:0,opponentScore:0,exchangeTotal:0,maxExchangeLevel:0,form:[]} ]));
  for(const m of matches){ if(!m.result_status || m.result_status!=='official') continue; const red=map.get(m.red_team_id), blue=map.get(m.blue_team_id); if(!red||!blue) continue; red.played++;blue.played++; red.scoreFor+=m.red_score;red.scoreAgainst+=m.blue_score;blue.scoreFor+=m.blue_score;blue.scoreAgainst+=m.red_score; if(Number(m.red_score)===Number(m.blue_score)){red.draws++;blue.draws++;red.points++;blue.points++;red.form.push('D');blue.form.push('D')} else if(Number(m.red_score)>Number(m.blue_score)){red.wins++;blue.losses++;red.points+=2;red.form.push('W');blue.form.push('L')} else {blue.wins++;red.losses++;blue.points+=2;blue.form.push('W');red.form.push('L')} }
  // Opponent score follows Buchholz-style scoring: sum each opponent's match points.
  for(const m of matches){ if(!m.result_status || m.result_status!=='official') continue; const red=map.get(m.red_team_id), blue=map.get(m.blue_team_id); if(red&&blue){ red.opponentScore += blue.points; blue.opponentScore += red.points; } }
  for(const x of map.values()){const ex=q(`SELECT e.total_value,l.order_no FROM exchanges e LEFT JOIN levels l ON l.id=e.level_id WHERE e.match_id IN (SELECT id FROM matches WHERE event_id=? AND (? IS NULL OR stage_id=?)) AND e.team_id=? AND e.status IN ('verified','locked')`,[eventId,stageId??null,stageId??null,x.teamId]); x.exchangeTotal=ex.reduce((s,e)=>s+Number(e.total_value||0),0); x.maxExchangeLevel=ex.reduce((s,e)=>Math.max(s,Number(e.order_no||0)),0); x.diff=x.scoreFor-x.scoreAgainst; }
  return [...map.values()].sort((a,b)=>b.points-a.points || b.opponentScore-a.opponentScore || b.diff-a.diff || b.scoreFor-a.scoreFor || b.maxExchangeLevel-a.maxExchangeLevel || String(a.team.name).localeCompare(String(b.team.name))).map((x,i)=>({...x,rank:i+1}));
}
function metrics(eventId, stageId) { return standings(eventId,stageId).map(x=>({...x,winRate:x.played?Number((x.wins/x.played*100).toFixed(1)):0,avgOpponentScore:x.played?Number((x.opponentScore/x.played).toFixed(2)):0,avgScore:x.played?Number((x.scoreFor/x.played).toFixed(2)):0,netScore:x.diff})); }
function send(res,status,data,headers={}) { const body=JSON.stringify(data); res.writeHead(status,{'content-type':'application/json; charset=utf-8','access-control-allow-origin':'*',...headers});res.end(body); }
async function body(req){let s='';for await(const c of req)s+=c;try{return s?JSON.parse(s):{}}catch{return {}}}
function serveStatic(req,res){ let p=decodeURIComponent(new URL(req.url,'http://localhost').pathname); if(p==='/'||p==='/index.html')p='/index.html'; let f=path.join(publicDir,p); if(!f.startsWith(publicDir)) return send(res,403,{error:'forbidden'}); if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){ if(!path.extname(p)) { f=path.join(publicDir,'index.html'); } else { return send(res,404,{error:'not found'}); } } const ext=path.extname(f); const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};res.writeHead(200,{'content-type':types[ext]||'application/octet-stream'});fs.createReadStream(f).pipe(res); }

const server=http.createServer(async(req,res)=>{ try { const url=new URL(req.url,'http://localhost'); const p=url.pathname; if(req.method==='OPTIONS'){res.writeHead(204,{'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-allow-headers':'content-type'});return res.end();}
  if(!p.startsWith('/api/')) return serveStatic(req,res);
  if(req.method==='GET'&&p==='/api/health') return send(res,200,{ok:true,time:now()});
  if(req.method==='GET'&&p==='/api/events') return send(res,200,q('SELECT * FROM events ORDER BY year DESC,id DESC'));
  if(req.method==='GET'&&/^\/api\/events\/\d+$/.test(p)){const id=eventIdFrom(p);const e=one('SELECT * FROM events WHERE id=?',[id]);if(!e)return send(res,404,{error:'event not found'});e.stages=q('SELECT * FROM stages WHERE event_id=? ORDER BY order_no',[id]).map(s=>({...s,rules:parseJson(s.rules_json)}));return send(res,200,e);}
  if(req.method==='GET'&&p.match(/^\/api\/events\/\d+\/schedule$/)){const id=eventIdFrom(p);const stageId=url.searchParams.get('stage')?Number(url.searchParams.get('stage')):null;const group=url.searchParams.get('group');let rows=q(`SELECT m.*, rt.name red_name,rt.short_name red_short_name,rt.logo_url red_logo,bt.name blue_name,bt.short_name blue_short_name,bt.logo_url blue_logo,r.red_score,r.blue_score,r.winner_team_id,r.result_status FROM matches m JOIN teams rt ON rt.id=m.red_team_id JOIN teams bt ON bt.id=m.blue_team_id LEFT JOIN match_results r ON r.match_id=m.id AND r.is_canonical=1 WHERE m.event_id=? AND (? IS NULL OR m.stage_id=?) AND (? IS NULL OR m.group_code=?) ORDER BY m.round_no,m.match_no`,[id,stageId,stageId,group,group]);rows=rows.map(r=>applyOverrides(r,id,'match',r.id));return send(res,200,{eventId:id,matches:rows});}
  if(req.method==='GET'&&p.match(/^\/api\/events\/\d+\/standings$/)){const id=eventIdFrom(p);const stageId=url.searchParams.get('stage')?Number(url.searchParams.get('stage')):null;const group=url.searchParams.get('group');return send(res,200,{eventId:id,standings:standings(id,stageId,group)});}
  if(req.method==='GET'&&p.match(/^\/api\/events\/\d+\/metrics$/)){const id=eventIdFrom(p);const stageId=url.searchParams.get('stage')?Number(url.searchParams.get('stage')):null;return send(res,200,{eventId:id,metrics:metrics(id,stageId)});}
  if(req.method==='GET'&&p.match(/^\/api\/events\/\d+\/teams$/)){const id=eventIdFrom(p);return send(res,200,q('SELECT * FROM teams WHERE event_id=? ORDER BY seed',[id]));}
  if(req.method==='GET'&&p.match(/^\/api\/events\/\d+\/levels$/)){const id=eventIdFrom(p);return send(res,200,q('SELECT * FROM levels WHERE event_id=? AND active=1 ORDER BY order_no',[id]));}
  if(req.method==='GET'&&p.match(/^\/api\/matches\/\d+$/)){const id=Number(p.split('/').pop());const m=one(`SELECT m.*,e.name event_name,s.name stage_name,rt.name red_name,bt.name blue_name FROM matches m JOIN events e ON e.id=m.event_id JOIN stages s ON s.id=m.stage_id LEFT JOIN teams rt ON rt.id=m.red_team_id LEFT JOIN teams bt ON bt.id=m.blue_team_id WHERE m.id=?`,[id]);if(!m)return send(res,404,{error:'match not found'});m.result=getCanonicalResult(id);m.exchanges=q(`SELECT e.*,l.code level_code,l.name level_name,l.order_no FROM exchanges e LEFT JOIN levels l ON l.id=e.level_id WHERE e.match_id=? ORDER BY e.team_id,e.id`,[id]);m.overrides=getOverrides(m.event_id,'match',id);return send(res,200,m);}
  if(req.method==='POST'&&p.match(/^\/api\/admin\/matches\/\d+\/result$/)){const id=Number(p.split('/')[4]);const b=await body(req);run('UPDATE match_results SET is_canonical=0 WHERE match_id=?',[id]);const match=one('SELECT * FROM matches WHERE id=?',[id]);const winner=b.redScore>b.blueScore?match.red_team_id:b.blueScore>b.redScore?match.blue_team_id:null;const r=run(`INSERT INTO match_results(match_id,red_score,blue_score,winner_team_id,result_status,source_ref,is_canonical) VALUES(?,?,?,?,?,?,1)`,[id,Number(b.redScore||0),Number(b.blueScore||0),winner,b.resultStatus||'official',b.sourceRef||'manual']);run(`UPDATE matches SET status=? WHERE id=?`,[b.status||'finished',id]);audit('create','match_result',Number(r.lastInsertRowid),null,b,b.operator||'admin');return send(res,201,{ok:true,id:Number(r.lastInsertRowid)});}
  if(req.method==='POST'&&p.match(/^\/api\/admin\/matches\/\d+\/exchange$/)){const id=Number(p.split('/')[4]);const b=await body(req);const level=b.levelId?one('SELECT * FROM levels WHERE id=?',[b.levelId]):null;const total=Number(b.quantity||0)*Number(b.baseValue||0)*Number(b.multiplier||level?.multiplier||1);const r=run(`INSERT INTO exchanges(match_id,team_id,level_id,category,quantity,base_value,multiplier,total_value,status,source_ref) VALUES(?,?,?,?,?,?,?,?,?,?)`,[id,b.teamId,b.levelId||null,b.category||'visual',Number(b.quantity||0),Number(b.baseValue||0),Number(b.multiplier||level?.multiplier||1),total,b.status||'verified',b.sourceRef||'manual']);audit('create','exchange',Number(r.lastInsertRowid),null,{...b,totalValue:total},b.operator||'admin');return send(res,201,{ok:true,id:Number(r.lastInsertRowid),totalValue:total});}
  if(req.method==='POST'&&p==='/api/admin/levels'){const b=await body(req);const r=run(`INSERT INTO levels(event_id,stage_id,code,name,order_no,multiplier,threshold) VALUES(?,?,?,?,?,?,?)`,[b.eventId,b.stageId||null,b.code,b.name,Number(b.orderNo||0),Number(b.multiplier||1),b.threshold??null]);audit('create','level',Number(r.lastInsertRowid),null,b,b.operator||'admin');return send(res,201,{ok:true,id:Number(r.lastInsertRowid)});}
  if(req.method==='POST'&&p==='/api/admin/overrides'){const b=await body(req);const r=run(`INSERT INTO overrides(event_id,entity_type,entity_id,field_path,override_value,priority,valid_from,valid_to,reason,operator) VALUES(?,?,?,?,?,?,?,?,?,?)`,[b.eventId,b.entityType,b.entityId,b.fieldPath,typeof b.value==='string'?b.value:JSON.stringify(b.value),Number(b.priority||100),b.validFrom||null,b.validTo||null,b.reason||'',b.operator||'admin']);audit('create','override',Number(r.lastInsertRowid),null,b,b.operator||'admin');return send(res,201,{ok:true,id:Number(r.lastInsertRowid)});}
  if(req.method==='POST'&&p==='/api/admin/recompute'){const b=await body(req);const id=Number(b.eventId||1);const st=standings(id,b.stageId||null,b.group||null);const payload={standings:st,metrics:metrics(id,b.stageId||null)};const key=`event:${id}:stage:${b.stageId||'all'}:group:${b.group||'all'}`;run(`INSERT INTO calculation_cache(cache_key,event_id,payload_json,input_hash,calculated_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json,input_hash=excluded.input_hash,calculated_at=CURRENT_TIMESTAMP`,[key,id,JSON.stringify(payload),hash(payload)]);return send(res,200,{ok:true,key,inputHash:hash(payload),calculatedAt:now()});}
  if(req.method==='GET'&&p==='/api/admin/audit') return send(res,200,q('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200'));
  return send(res,404,{error:'route not found'});
 } catch(err){ console.error(err); return send(res,500,{error:err.message}); }});
server.listen(PORT,()=>console.log(`PnX tracker listening on http://localhost:${PORT}`));


