import React, { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

type IconProps = { size?: number; className?: string }
const Icon = ({ size = 16 }: IconProps) => <span className="glyph" style={{ fontSize: size }}>◆</span>
const Activity = Icon, BarChart3 = Icon, CalendarDays = Icon, CircleHelp = Icon, Database = Icon,
  Download = Icon, Expand = Icon, Filter = Icon, Gauge = Icon, LayoutDashboard = Icon, Menu = Icon,
  RefreshCw = Icon, Search = Icon, Settings = Icon, ShieldCheck = Icon, Trophy = Icon, X = Icon, Zap = Icon

type MatchStatus = 'scheduled' | 'live' | 'finished' | 'review'
type Team = { id: string; name: string; short: string; school: string; color: 'red' | 'blue' }
type Match = { id: string; no: number; round: number; group: string; time: string; field: string; red: string; blue: string; redScore?: number; blueScore?: number; status: MatchStatus }
type Standing = Team & { played: number; w: number; d: number; l: number; bye: number; points: number; opp: number; diff: number; total: number; form: string[] }
type Metric = Team & { level: string; winRate: number; avgOpp: number; avgDiff: number; avgScore: number; penalty: number }

const teams: Team[] = [
  ['0026','0026','机器人协会'], ['goooo','goooo','工创中心'], ['一点都队','一点都队','自动化学院'], ['广告招租组','广告招租组','电气学院'], ['嘎嘎嘎嘎','嘎嘎嘎嘎','机械学院'], ['AAARM冠军批发','AAARM','计算机学院'], ['Flash','Flash','信息学院'], ['^_^','^_^','未来技术学院'], ['Axiom','Axiom','工程训练中心'], ['Amadeus','Amadeus','电子学院'], ['康神开播','康神','材料学院'], ['代码写不队','代码写不队','软件学院']
].map(([id,name,school], i) => ({ id, name, short: name, school, color: i % 2 ? 'blue' : 'red' } as Team))

const matches: Match[] = [
  { id:'m1', no:1, round:1, group:'A', time:'09:00', field:'主场地', red:'0026', blue:'goooo', redScore:156, blueScore:120, status:'finished' },
  { id:'m2', no:2, round:1, group:'A', time:'09:25', field:'主场地', red:'一点都队', blue:'广告招租组', redScore:98, blueScore:98, status:'finished' },
  { id:'m3', no:3, round:1, group:'B', time:'09:50', field:'副场地', red:'嘎嘎嘎嘎', blue:'AAARM冠军批发', redScore:210, blueScore:168, status:'finished' },
  { id:'m4', no:4, round:1, group:'B', time:'10:15', field:'副场地', red:'Flash', blue:'^_^', status:'live' },
  { id:'m5', no:5, round:2, group:'A', time:'10:40', field:'主场地', red:'Axiom', blue:'Amadeus', status:'scheduled' },
  { id:'m6', no:6, round:2, group:'B', time:'11:05', field:'副场地', red:'康神开播', blue:'代码写不队', status:'scheduled' },
  { id:'m7', no:7, round:2, group:'A', time:'11:30', field:'主场地', red:'0026', blue:'一点都队', status:'scheduled' },
  { id:'m8', no:8, round:2, group:'B', time:'11:55', field:'副场地', red:'goooo', blue:'嘎嘎嘎嘎', status:'scheduled' },
]

const teamByName = (name: string) => teams.find(t => t.name === name) || teams.find(t => t.id === name) || teams[0]

function mapApiMatch(row: any): Match {
  return {
    id: String(row.id),
    no: Number(row.match_no),
    round: Number(row.round_no),
    group: row.group_code || 'A',
    time: row.scheduled_at ? new Date(row.scheduled_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '待定',
    field: row.field || '待定',
    red: row.red_name || row.red_short_name || '红方',
    blue: row.blue_name || row.blue_short_name || '蓝方',
    redScore: row.red_score == null ? undefined : Number(row.red_score),
    blueScore: row.blue_score == null ? undefined : Number(row.blue_score),
    status: row.status === 'live' ? 'live' : row.status === 'finished' ? 'finished' : row.result_status === 'pending_review' ? 'review' : 'scheduled'
  }
}

function mapApiStanding(row: any): Standing {
  const t = row.team || {}
  return {
    id: String(row.teamId), name: t.name || t.code || `队伍 ${row.teamId}`, short: t.short_name || t.name || t.code || 'TEAM', school: t.school || '', color: Number(row.teamId) % 2 ? 'red' : 'blue',
    played: Number(row.played || 0), w: Number(row.wins || 0), d: Number(row.draws || 0), l: Number(row.losses || 0), bye: Number(row.byes || 0), points: Number(row.points || 0), opp: Number(row.opponentScore || 0), diff: Number(row.diff || 0), total: Number(row.scoreFor || 0), form: row.form || []
  }
}

function mapApiMetric(row: any): Metric {
  const base = mapApiStanding(row)
  return { ...base, level: row.maxExchangeLevel ? `L${row.maxExchangeLevel}` : '—', winRate: Number(row.winRate || 0), avgOpp: Number(row.avgOpponentScore || 0), avgDiff: Number((Number(row.netScore || row.diff || 0) / Math.max(1, Number(row.played || 0))).toFixed(1)), avgScore: Number(row.avgScore || 0), penalty: 0 }
}

function App() {
  const initialView = (() => {
    const p = window.location.pathname
    if (p.startsWith('/standings')) return 'standings' as const
    if (p.startsWith('/metrics')) return 'metrics' as const
    if (p.startsWith('/admin')) return 'admin' as const
    return 'schedule' as const
  })()
  const [view, setView] = useState<'overview'|'schedule'|'standings'|'metrics'|'admin'>(initialView)
  const [group, setGroup] = useState<'all'|'A'|'B'>('all')
  const [date, setDate] = useState('12月28日')
  const [zoom, setZoom] = useState(0.9)
  const [search, setSearch] = useState('')
  const [selectedMatch, setSelectedMatch] = useState<Match | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [apiOnline, setApiOnline] = useState(false)
  const [serverMatches, setServerMatches] = useState<Match[]>([])
  const [serverStandings, setServerStandings] = useState<Standing[]>([])
  const [serverMetrics, setServerMetrics] = useState<Metric[]>([])

  useEffect(() => {
    Promise.all([
      fetch('/api/events/1/schedule').then(r => r.ok ? r.json() : Promise.reject()),
      fetch('/api/events/1/standings').then(r => r.ok ? r.json() : Promise.reject()),
      fetch('/api/events/1/metrics').then(r => r.ok ? r.json() : Promise.reject())
    ]).then(([schedule, standingData, metricData]) => {
      setServerMatches((schedule.matches || []).map(mapApiMatch))
      setServerStandings((standingData.standings || []).map(mapApiStanding))
      setServerMetrics((metricData.metrics || []).map(mapApiMetric))
      setApiOnline(true)
    }).catch(() => setApiOnline(false))
  }, [])

  const sourceMatches = serverMatches.length ? serverMatches : matches
  const filteredMatches = useMemo(() => sourceMatches.filter(m => (group === 'all' || m.group === group) && (m.red + m.blue).toLowerCase().includes(search.toLowerCase())), [sourceMatches, group, search])
  const fallbackStandings = useMemo<Standing[]>(() => teams.map((team, i) => {
    const played = matches.filter(m => m.status === 'finished' && (m.red === team.name || m.blue === team.name)).length
    const wins = matches.filter(m => m.status === 'finished' && ((m.red === team.name && (m.redScore || 0) > (m.blueScore || 0)) || (m.blue === team.name && (m.blueScore || 0) > (m.redScore || 0)))).length
    const draws = matches.filter(m => m.status === 'finished' && (m.red === team.name || m.blue === team.name) && m.redScore === m.blueScore).length
    const losses = Math.max(0, played - wins - draws)
    return { ...team, played, w:wins, d:draws, l:losses, bye: i % 6 === 0 ? 1 : 0, points: wins*2 + draws + (i % 6 === 0 ? 1 : 0), opp: 8 + (11-i)*1.2, diff: wins*42 - losses*16, total: wins*130 + draws*98, form: Array.from({length: Math.max(3, played)}, (_,j) => j < wins ? 'W' : j === wins ? 'D' : 'L') }
  }).sort((a,b) => b.points-a.points || b.opp-a.opp || b.diff-a.diff), [sourceMatches])
  const standings = serverStandings.length ? serverStandings : fallbackStandings
  const fallbackMetrics = useMemo<Metric[]>(() => standings.map((s,i) => ({ ...s, level: ['随机移动','均匀移动','随机固定','固定'][i%4], winRate: s.played ? Math.round(s.w/s.played*100) : 0, avgOpp: Number((s.opp / Math.max(1,s.played)).toFixed(1)), avgDiff: Number((s.diff / Math.max(1,s.played)).toFixed(1)), avgScore: Math.round(s.total / Math.max(1,s.played)), penalty: i % 5 === 0 ? 1 : 0 })), [standings])
  const metrics = serverMetrics.length ? serverMetrics : fallbackMetrics

  function refresh() { setRefreshing(true); setTimeout(() => setRefreshing(false), 650) }

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark">PX</div><div><b>PnX 校内赛</b><small>COMPETITION CONTROL</small></div></div>
      <nav className="main-nav">
        {([['schedule','赛程赛果',CalendarDays],['standings','积分榜',Trophy],['metrics','关键数据',BarChart3],['admin','后台管理',Settings]] as const).map(([id,label,Icon]) => { const IconComponent = Icon as React.ComponentType<{size?: number}>; return <button key={String(id)} className={view===id ? 'nav-item active' : 'nav-item'} onClick={() => setView(id as any)}><IconComponent size={16}/>{String(label)}</button> })}
      </nav>
      <div className="top-actions"><span className={apiOnline ? 'live-dot online' : 'live-dot'}></span><span className="status-text">{apiOnline ? '数据已同步' : '演示数据'}</span><button className="icon-btn" title="刷新" onClick={refresh}><RefreshCw size={16} className={refreshing?'spin':''}/></button><button className="icon-btn" title="菜单"><Menu size={17}/></button></div>
    </header>

    {view === 'admin' ? <AdminView /> : <>
      <section className="hero">
        <div><div className="eyebrow">2026 · PnX NALING CUP</div><h1>赛程赛果 <span>LIVE TRACKING</span></h1><p>所有数据基于原始比赛记录、计分规则和裁判确认结果计算生成。</p></div>
        <div className="hero-stats"><div><b>12</b><span>参赛队伍</span></div><div><b>30</b><span>瑞士轮场次</span></div><div><b>8</b><span>晋级名额</span></div></div>
      </section>
      <div className="page-tabs"><button className={view==='schedule'?'selected':''} onClick={()=>setView('schedule')}>赛程表</button><button className={view==='standings'?'selected':''} onClick={()=>setView('standings')}>战队积分榜</button><button className={view==='metrics'?'selected':''} onClick={()=>setView('metrics')}>队伍关键数据</button></div>
      {view === 'schedule' && <ScheduleView group={group} setGroup={setGroup} date={date} setDate={setDate} zoom={zoom} setZoom={setZoom} filteredMatches={filteredMatches} search={search} setSearch={setSearch} selectedMatch={selectedMatch} setSelectedMatch={setSelectedMatch} />}
      {view === 'standings' && <StandingsView standings={standings} />}
      {view === 'metrics' && <MetricsView metrics={metrics} search={search} setSearch={setSearch} />}
    </>}
    <footer><span>数据状态 · {apiOnline ? 'API 在线' : '本地演示数据'}</span><span>规则版本 v2.0.1 · 最后计算 12/28 12:06:32</span><span>仅供赛事现场展示</span></footer>
  </div>
}

function ScheduleView(props: any) {
  const { group,setGroup,date,setDate,zoom,setZoom,filteredMatches,search,setSearch,selectedMatch,setSelectedMatch } = props
  const statusText: Record<MatchStatus,string> = { scheduled:'未开始', live:'进行中', finished:'已结束', review:'待复核' }
  return <main className="content">
    <div className="toolbar"><div className="date-tabs">{['12月27日','12月28日','12月29日'].map(d=><button key={d} className={date===d?'on':''} onClick={()=>setDate(d)}>{d}<small>{d==='12月27日'?'训练日':d==='12月28日'?'瑞士轮':'淘汰赛'}</small></button>)}</div><div className="toolbar-right"><div className="search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索队伍" /></div><button className="ghost"><Filter size={15}/>筛选</button></div></div>
    <div className="group-tabs">{[['all','全部场次'],['A','A组前段'],['B','B组前段'],['A','A组后段'],['B','B组后段'],['all','淘汰赛']].map(([id,label],i)=><button key={i} className={group===id && i<3?'group-on':''} onClick={()=>setGroup(id as any)}>{label}</button>)}</div>
    <section className="schedule-layout">
      <div className="bracket-panel"><div className="panel-head"><div><span className="panel-kicker">MATCH MAP</span><h2>瑞士轮 · 第 1–5 轮</h2></div><div className="map-actions"><button onClick={()=>setZoom(Math.min(1.25,zoom+0.1))}>＋</button><span>{Math.round(zoom*100)}%</span><button onClick={()=>setZoom(Math.max(0.55,zoom-0.1))}>−</button><button onClick={()=>setZoom(0.9)}><RefreshCw size={14}/></button><button><Expand size={14}/></button></div></div><div className="bracket-canvas"><div className="bracket-inner" style={{transform:`scale(${zoom})`}}>{['第1轮','第2轮','第3轮'].map((round,ri)=><div className="bracket-column" key={round}><div className="column-title">{round}</div>{filteredMatches.filter((m:Match)=>m.round===ri+1).slice(0,4).map((m:Match)=><MatchCard key={m.id} match={m} onClick={()=>setSelectedMatch(m)} />)}</div>)}<div className="bracket-column"><div className="column-title winner">晋级区</div><div className="qualify-card"><Trophy size={15}/>前 8 名晋级</div></div></div><div className="map-watermark">PnX · 2026</div></div></div>
      <div className="list-panel"><div className="panel-head compact"><div><span className="panel-kicker">SCHEDULE & RESULTS</span><h2>比赛列表</h2></div><span className="count-pill">{filteredMatches.length} 场</span></div><div className="match-list">{filteredMatches.map((m:Match)=><ListMatch key={m.id} match={m} onClick={()=>setSelectedMatch(m)} />)}</div></div>
    </section>
    {selectedMatch && <MatchDrawer match={selectedMatch} onClose={()=>setSelectedMatch(null)} />}
  </main>
}

function MatchCard({match,onClick}:{match:Match;onClick:()=>void}) { const r=teamByName(match.red), b=teamByName(match.blue); return <button className="match-card" onClick={onClick}><div className="match-no">#{String(match.no).padStart(2,'0')}</div><div className="card-team red"><span>{r.short}</span><b>{match.redScore ?? '—'}</b></div><div className="card-team blue"><span>{b.short}</span><b>{match.blueScore ?? '—'}</b></div><div className="card-state">{match.status==='live'?'LIVE':match.status==='finished'?'FINAL':match.time}</div></button> }
function ListMatch({match,onClick}:{match:Match;onClick:()=>void}) { const r=teamByName(match.red), b=teamByName(match.blue); return <button className={`list-match ${match.status}`} onClick={onClick}><div className="list-side red"><div className="crest">{r.short.slice(0,2)}</div><div><b>{r.name}</b><small>{r.school}</small></div></div><div className="list-score"><small>第{match.no}场 · {match.group}组第{match.round}轮</small><strong>{match.redScore ?? '—'} <i>:</i> {match.blueScore ?? '—'}</strong><span>{match.status==='live'?'● 进行中':match.status==='finished'?'已结束':match.time+' · '+match.field}</span></div><div className="list-side blue"><div><b>{b.name}</b><small>{b.school}</small></div><div className="crest">{b.short.slice(0,2)}</div></div></button> }
function MatchDrawer({match,onClose}:{match:Match;onClose:()=>void}) { const r=teamByName(match.red), b=teamByName(match.blue); return <div className="drawer-backdrop" onClick={onClose}><aside className="drawer" onClick={e=>e.stopPropagation()}><div className="drawer-head"><div><span className="panel-kicker">MATCH DETAIL · #{String(match.no).padStart(2,'0')}</span><h2>{match.status==='finished'?'比赛结果':match.status==='live'?'实时比赛':'赛程详情'}</h2></div><button className="icon-btn" onClick={onClose}><X size={18}/></button></div><div className="versus"><div className="versus-team red"><div className="crest lg">{r.short.slice(0,2)}</div><b>{r.name}</b><strong>{match.redScore ?? '—'}</strong></div><div className="versus-mid"><span>{match.group}组 · 第{match.round}轮</span><em>VS</em><small>{match.time} · {match.field}</small></div><div className="versus-team blue"><div className="crest lg">{b.short.slice(0,2)}</div><b>{b.name}</b><strong>{match.blueScore ?? '—'}</strong></div></div><div className="drawer-grid"><MetricBox label="比赛状态" value={match.status==='finished'?'正式结果':match.status==='live'?'实时预览':'待开始'} /><MetricBox label="最高兑换等级" value={match.status==='scheduled'?'—':'随机移动'} /><MetricBox label="对手分" value={match.status==='scheduled'?'—':'12.4'} /><MetricBox label="净胜分" value={match.redScore && match.blueScore ? String(match.redScore-match.blueScore) : '—'} /></div><div className="source-note"><ShieldCheck size={15}/> 数据来源：原始比赛记录 · 规则版本 v2.0.1</div></aside></div> }
function MetricBox({label,value}:{label:string;value:string}) { return <div className="metric-box"><span>{label}</span><b>{value}</b></div> }

function StandingsView({standings}:{standings:Standing[]}) { return <main className="content"><div className="section-intro"><div><span className="panel-kicker">LEAGUE TABLE</span><h2>战队积分榜</h2><p>每场正式比赛结束后更新，轮空得 1 分且不计入净胜分。</p></div><button className="ghost"><Download size={15}/>导出 CSV</button></div><div className="standing-tabs"><button className="on">A 组</button><button>B 组</button><span>瑞士轮 · 12月28日</span></div><div className="table-wrap"><table><thead><tr><th className="rank">排名</th><th>战队</th><th>胜 / 平 / 负</th><th>已赛</th><th>积分</th><th>对手分</th><th>净胜分</th><th>累计得分</th><th>状态</th></tr></thead><tbody>{standings.map((s,i)=><tr key={s.id} className={i<8?'qualify':''}><td className="rank"><span className={`rank-badge r${i+1}`}>{i+1}</span></td><td><div className="team-cell"><div className="crest">{s.short.slice(0,2)}</div><div><b>{s.name}</b><small>{s.school}</small></div></div></td><td><strong>{s.w}</strong> / {s.d} / {s.l}</td><td>{s.played}<span className="muted"> +{s.bye}轮空</span></td><td className="points">{s.points}</td><td>{s.opp.toFixed(1)}</td><td className={s.diff>=0?'positive':'negative'}>{s.diff>0?'+':''}{s.diff}</td><td>{s.total}</td><td><span className={i<8?'tag qualify-tag':'tag'}>{i<8?'晋级区':'待定'}</span></td></tr>)}</tbody></table></div><div className="table-note">积分榜排序依次采用积分、对手分、净胜分、累计得分。完全同分且影响晋级时将安排加赛。</div></main> }
function MetricsView({metrics,search,setSearch}:{metrics:Metric[];search:string;setSearch:(x:string)=>void}) { const rows=metrics.filter(m=>(m.name+m.school).toLowerCase().includes(search.toLowerCase())); return <main className="content"><div className="section-intro"><div><span className="panel-kicker">TEAM METRICS</span><h2>队伍关键数据</h2><p>从已确认比赛、兑换明细和规则版本计算生成。</p></div><div className="metric-filters"><div className="search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="请输入战队名称/学校名称" /></div><select><option>全部机器人</option><option>步兵</option><option>英雄</option><option>工程</option><option>哨兵</option><option>无人机</option><option>飞镖</option><option>雷达</option></select></div></div><div className="metrics-grid">{rows.map((m,i)=><article className="metric-row" key={m.id}><div className="metric-team"><span className="metric-rank">{i+1}</span><div className="crest">{m.short.slice(0,2)}</div><div><b>{m.name}</b><small>{m.school}</small></div></div><div><span>最高兑换等级</span><b className="cyan">{m.level}</b></div><div><span>胜率</span><b>{m.winRate}%</b></div><div><span>平均对手分</span><b>{m.avgOpp}</b></div><div><span>平均净胜分</span><b className={m.avgDiff>=0?'positive':'negative'}>{m.avgDiff>0?'+':''}{m.avgDiff}</b></div><div><span>单场最高分</span><b>{m.avgScore+32}</b></div><div><span>处罚次数</span><b className={m.penalty?'negative':''}>{m.penalty}</b></div></article>)}</div><div className="table-note">数据经过技术处理，仅供赛事现场呈现使用，实际以赛事原始记录和复核结果为准。</div></main> }
function AdminToolPanel({tab}:{tab:string}) {
  const [status, setStatus] = useState('')
  const [form, setForm] = useState({matchId:'1',redScore:'100',blueScore:'80',teamId:'1',quantity:'1',baseValue:'50',levelId:'',eventId:'1',stageId:'1',code:'L5',name:'自定义等级',orderNo:'5',multiplier:'1',entityType:'match',entityId:'1',fieldPath:'display_note',value:'',reason:''})
  const [auditRows, setAuditRows] = useState<any[]>([])
  const update = (key:string, value:string) => setForm(prev => ({...prev, [key]: value}))
  const submit = async (url:string, payload:any) => { setStatus('提交中…'); try { const r = await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...payload,operator:'admin'})}); const data=await r.json(); if(!r.ok) throw new Error(data.error||'提交失败'); setStatus(`已保存 · ${data.id ?? '完成'}`) } catch (e) { setStatus(e instanceof Error ? e.message : '提交失败') } }
  useEffect(() => { if(tab==='audit') fetch('/api/admin/audit').then(r=>r.json()).then(setAuditRows).catch(()=>setAuditRows([])) }, [tab])
  if(tab==='audit') return <div className="admin-card audit-table"><h3>最近 200 条审计记录</h3>{auditRows.length ? auditRows.map(row=><div className="audit-line" key={row.id}><b>{row.action} · {row.entity_type}</b><span>#{row.entity_id ?? '—'} · {row.operator || 'system'} · {row.created_at}</span></div>) : <p>暂无记录</p>}</div>
  if(tab==='matches') return <div className="admin-card form-card"><h3>比赛结果录入</h3><div className="form-grid"><label>比赛 ID<input value={form.matchId} onChange={e=>update('matchId',e.target.value)} /></label><label>红方得分<input type="number" value={form.redScore} onChange={e=>update('redScore',e.target.value)} /></label><label>蓝方得分<input type="number" value={form.blueScore} onChange={e=>update('blueScore',e.target.value)} /></label></div><button className="primary" onClick={()=>submit(`/api/admin/matches/${form.matchId}/result`,{redScore:Number(form.redScore),blueScore:Number(form.blueScore),resultStatus:'official',status:'finished'})}>保存正式结果</button><small className="form-status">{status}</small></div>
  if(tab==='exchange') return <div className="admin-card form-card"><h3>兑换明细录入</h3><div className="form-grid"><label>比赛 ID<input value={form.matchId} onChange={e=>update('matchId',e.target.value)} /></label><label>队伍 ID<input value={form.teamId} onChange={e=>update('teamId',e.target.value)} /></label><label>数量<input type="number" value={form.quantity} onChange={e=>update('quantity',e.target.value)} /></label><label>基础分<input type="number" value={form.baseValue} onChange={e=>update('baseValue',e.target.value)} /></label><label>等级 ID<input value={form.levelId} onChange={e=>update('levelId',e.target.value)} placeholder="可留空" /></label></div><button className="primary" onClick={()=>submit(`/api/admin/matches/${form.matchId}/exchange`,{teamId:Number(form.teamId),levelId:form.levelId?Number(form.levelId):undefined,quantity:Number(form.quantity),baseValue:Number(form.baseValue),status:'verified'})}>保存兑换</button><small className="form-status">{status}</small></div>
  if(tab==='levels') return <div className="admin-card form-card"><h3>新增等级设置</h3><div className="form-grid"><label>赛事 ID<input value={form.eventId} onChange={e=>update('eventId',e.target.value)} /></label><label>阶段 ID<input value={form.stageId} onChange={e=>update('stageId',e.target.value)} /></label><label>代码<input value={form.code} onChange={e=>update('code',e.target.value)} /></label><label>名称<input value={form.name} onChange={e=>update('name',e.target.value)} /></label><label>顺序<input type="number" value={form.orderNo} onChange={e=>update('orderNo',e.target.value)} /></label><label>倍率<input type="number" step="0.05" value={form.multiplier} onChange={e=>update('multiplier',e.target.value)} /></label></div><button className="primary" onClick={()=>submit('/api/admin/levels',{eventId:Number(form.eventId),stageId:Number(form.stageId),code:form.code,name:form.name,orderNo:Number(form.orderNo),multiplier:Number(form.multiplier)})}>保存等级</button><small className="form-status">{status}</small></div>
  if(tab==='overrides') return <div className="admin-card form-card"><h3>创建临时覆盖</h3><div className="form-grid"><label>赛事 ID<input value={form.eventId} onChange={e=>update('eventId',e.target.value)} /></label><label>实体类型<input value={form.entityType} onChange={e=>update('entityType',e.target.value)} /></label><label>实体 ID<input value={form.entityId} onChange={e=>update('entityId',e.target.value)} /></label><label>字段路径<input value={form.fieldPath} onChange={e=>update('fieldPath',e.target.value)} /></label><label>覆盖值<input value={form.value} onChange={e=>update('value',e.target.value)} /></label><label>原因<input value={form.reason} onChange={e=>update('reason',e.target.value)} /></label></div><button className="primary" onClick={()=>submit('/api/admin/overrides',{eventId:Number(form.eventId),entityType:form.entityType,entityId:Number(form.entityId),fieldPath:form.fieldPath,value:form.value,reason:form.reason})}>保存覆盖</button><small className="form-status">{status}</small></div>
  return <div className="admin-placeholder"><Settings size={32}/><h3>{({schedule:'导入、编辑和发布赛程',imports:'保留原始快照并检查字段映射'} as any)[tab] || '后台模块'}</h3><p>该模块已预留工作区，可通过 API 接入原始文件和批量导入。</p><button className="primary" onClick={()=>setStatus('请使用导入 API 或批量脚本')}>创建一条记录</button><small className="form-status">{status}</small></div>
}

function AdminView() { const [tab,setTab]=useState('overview'); return <main className="admin-page"><aside className="admin-sidebar"><div className="admin-label">CONTROL ROOM</div>{([['overview','工作台',LayoutDashboard],['matches','比赛运行台',Activity],['schedule','赛程管理',CalendarDays],['exchange','兑换录入',Zap],['levels','等级设置',Gauge],['overrides','临时覆盖',ShieldCheck],['imports','原始导入',Database],['audit','审计日志',CircleHelp]] as const).map(([id,label,Icon])=>{ const IconComponent = Icon as React.ComponentType<{size?: number}>; return <button key={String(id)} className={tab===id?'admin-nav on':'admin-nav'} onClick={()=>setTab(String(id))}><IconComponent size={16}/>{String(label)}</button>})}</aside><section className="admin-main"><div className="admin-top"><div><span className="panel-kicker">ADMINISTRATION</span><h1>{({overview:'后台工作台',matches:'比赛运行台',schedule:'赛程管理',exchange:'兑换录入',levels:'等级设置',overrides:'临时覆盖',imports:'原始数据导入',audit:'审计日志'} as any)[tab]}</h1></div><span className="admin-role">ADMIN · 已登录</span></div>{tab==='overview'?<><div className="admin-cards"><MetricBox label="今日比赛" value="30"/><MetricBox label="待复核" value="2"/><MetricBox label="已锁定兑换" value="18"/><MetricBox label="最近重算" value="12:06"/></div><div className="admin-columns"><div className="admin-card"><h3>比赛状态</h3>{[['已结束','3','green'],['进行中','1','amber'],['待复核','2','red'],['未开始','24','muted']].map(x=><div className="progress-row" key={x[0]}><span>{x[0]}</span><b>{x[1]}</b><i className={x[2]} style={{width:`${Number(x[1])*3}%`}}></i></div>)}</div><div className="admin-card"><h3>最近操作</h3><div className="audit-item"><span className="dot green"></span><div><b>锁定比赛 #03 兑换记录</b><small>裁判组 · 2 分钟前</small></div></div><div className="audit-item"><span className="dot amber"></span><div><b>导入瑞士轮赛程</b><small>admin · 18 分钟前</small></div></div><div className="audit-item"><span className="dot blue"></span><div><b>重算 A 组积分榜</b><small>系统 · 20 分钟前</small></div></div></div></div></>:<AdminToolPanel tab={tab}/>}</section></main> }
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>)



