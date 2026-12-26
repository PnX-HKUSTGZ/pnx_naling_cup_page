/* ============================================================================
 * 文件：scripts/data.js
 * 用途：维护赛事基础静态兜底数据（仅含 13 支队伍名录、3 个比赛日、13 场适应性训练对阵
 *       与空白的瑞士轮/淘汰赛/指标骨架）以及后端实时快照注水接口 hydrateFromSnapshot()。
 *       所有正式赛果、积分榜、18 项关键数据均由后端 API 实时驱动。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};

  const BASE_TEAMS = [
    { id: 't01', name: '26',            code: '0026', logo: '', color: '#3b82f6', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 1,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't02', name: 'Goooo',         code: 'GOOO', logo: '', color: '#ef4444', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 2,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't03', name: '一点都队',       code: 'YDDD', logo: '', color: '#f59e0b', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 3,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't04', name: '叫啥好呢',       code: 'JSHN', logo: '', color: '#10b981', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 4,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't05', name: '广告招租位',     code: 'ADZZ', logo: '', color: '#8b5cf6', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 5,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't06', name: '咕咕嘎嘎',       code: 'GGGG', logo: '', color: '#06b6d4', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 6,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't07', name: 'AAArm冠军批发',  code: 'AARM', logo: '', color: '#ec4899', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 7,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't08', name: 'flash',         code: 'FLSH', logo: '', color: '#f97316', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 8,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't09', name: '^_^',           code: 'SMIL', logo: '', color: '#6366f1', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 9,  totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't10', name: 'axiom',         code: 'AXIM', logo: '', color: '#14b8a6', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 10, totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't11', name: 'Amadeus',       code: 'AMDS', logo: '', color: '#a855f7', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 11, totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't12', name: '康神开播',       code: 'KSKB', logo: '', color: '#84cc16', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 12, totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null },
    { id: 't13', name: '代码写不队',     code: 'CODE', logo: '', color: '#64748b', w: 0, d: 0, l: 0, bye: 0, diff: 0, opponentScore: 0, scoreFor: 0, scoreAgainst: 0, points: 0, seed: 13, totalDamage: 0, kills: 0, totalEcon: 0, runeActive: 0, avgScore: null }
  ];

  const SCHEDULE_DATES = [
    { key: '12-27', short: '12-27', week: '周日', label: '12月27日（周日）', sub: '适应性训练' },
    { key: '12-28', short: '12-28', week: '周一', label: '12月28日（周一）', sub: '瑞士轮积分赛' },
    { key: '12-29', short: '12-29', week: '周二', label: '12月29日（周二）', sub: '八强淘汰赛' }
  ];

  const TRAINING_PAIRINGS = [
    ['t05', 't07'], ['t10', 't11'], ['t01', 't08'], ['t06', 't04'], ['t09', 't12'], ['t02', 't03'],
    ['t07', 't13'], ['t11', 't05'], ['t08', 't10'], ['t04', 't01'], ['t12', 't06'], ['t03', 't09'], ['t13', 't02']
  ];

  const TRAINING_TIMES = [
    '19:30-19:42', '19:45-19:57', '20:00-20:12', '20:15-20:27', '20:30-20:42', '20:45-20:57',
    '21:15-21:27', '21:30-21:42', '21:45-21:57', '22:00-22:12', '22:15-22:27', '22:30-22:42', '22:45-22:57'
  ];

  const TRAINING_MATCHES = TRAINING_PAIRINGS.map(([red, blue], idx) => ({
    id: `TR-${String(idx + 1).padStart(2, '0')}`,
    date: '12-27',
    dateLabel: '12月27日',
    time: TRAINING_TIMES[idx] || '时间待定',
    stage: '适应性训练 · BO1',
    stageCode: 'TRAINING',
    bo: 'BO1',
    arena: 'C3-101',
    red,
    blue,
    redScore: null,
    blueScore: null,
    status: 'upcoming',
    games: ['待开赛'],
    stats: { kills: [0, 0], dmg: [0, 0], econ: [0, 0], rune: [0, 0] }
  }));

  const TEAMS = BASE_TEAMS.map(t => ({ ...t }));
  const teamMap = Object.fromEntries(TEAMS.map(t => [t.id, t]));
  const seededIds = TEAMS.map(t => t.id);

  const SWISS_ROUNDS_RAW = [];
  const SWISS_MATCHES = [];
  const KO_MATCHES = [];
  const MATCHES = [...TRAINING_MATCHES];

  const buildTrainingFlowPanel = (id, title, matches, startNo) => ({
    id,
    title,
    theme: 'teal',
    rows: matches.map((m, i) => ({
      matchId: m.id,
      no: String(startNo + i).padStart(2, '0'),
      a: { side: 'red', teamId: m.red, score: '-', result: 'pending' },
      b: { side: 'blue', teamId: m.blue, score: '-', result: 'pending' }
    }))
  });

  const TRAINING_FLOW_COLS = [
    [buildTrainingFlowPanel('tr-01-06', '适应性训练 BO1 · 第 1–6 场', TRAINING_MATCHES.slice(0, 6), 1)],
    [buildTrainingFlowPanel('tr-07-13', '适应性训练 BO1 · 第 7–13 场', TRAINING_MATCHES.slice(6), 7)]
  ];
  const TRAINING_FLOW_EDGES = [];

  const SWISS_FLOW_COLS = [];
  const SWISS_FLOW_EDGES = [];
  const KO_FLOW_LAYOUT = {
    banners: [
      { id: 'banner-qf', title: '8进4 BO3', theme: 'teal', col: 0, alignWith: 'ko-qf1', offsetY: -50 },
      { id: 'banner-sf', title: '半决赛 BO3', theme: 'teal', col: 1, alignWith: 'ko-sf1', offsetY: -50 },
      { id: 'banner-fin', title: '冠军争夺战 BO5', theme: 'teal', col: 2, alignWith: 'ko-fin', offsetY: -46 },
      { id: 'banner-3rd', title: '季军争夺战 BO3', theme: 'teal', col: 2, alignWith: 'ko-3rd', offsetY: -46 }
    ],
    matches: [],
    edges: []
  };
  const KO_FLOW_COLS = [];
  const KO_FLOW_EDGES = [];

  const STATS_GROUPS = [
    { key: 'overall', label: '综合表现', columns: [
      { key: 'maxSingleScore', label: '最高单局得分', fullLabel: '最高单局得分', decimals: 0 },
      { key: 'avgScore', label: '局均得分', fullLabel: '局均得分', decimals: 1 }
    ]},
    { key: 'visionLevel', label: '视觉自动兑换等级', columns: [
      { key: 'visionMaxLevel', label: '最高等级', fullLabel: '视觉自动兑换最高等级', decimals: 0 },
      { key: 'visionAvgLevel', label: '平均等级', fullLabel: '视觉自动兑换平均等级', decimals: 1 }
    ]},
    { key: 'maxArea', label: '区域最高得分', columns: [
      { key: 'maxSimple', label: '简单区', fullLabel: '简单区最高得分', decimals: 0 },
      { key: 'maxPeg', label: '插杆区', fullLabel: '插杆区最高得分', decimals: 0 },
      { key: 'maxStep', label: '台阶区', fullLabel: '台阶区最高得分', decimals: 0 },
      { key: 'maxVision', label: '视觉自动兑换区', fullLabel: '视觉自动兑换区最高得分', decimals: 0 }
    ]},
    { key: 'avgArea', label: '区域平均得分', columns: [
      { key: 'avgSimple', label: '简单区', fullLabel: '简单区平均得分', decimals: 1 },
      { key: 'avgPeg', label: '插杆区', fullLabel: '插杆区平均得分', decimals: 1 },
      { key: 'avgStep', label: '台阶区', fullLabel: '台阶区平均得分', decimals: 1 },
      { key: 'avgVision', label: '视觉自动兑换区', fullLabel: '视觉自动兑换区平均得分', decimals: 1 }
    ]},
    { key: 'avgExchange', label: '局均兑换次数', columns: [
      { key: 'golfAvg', label: '高尔夫球', fullLabel: '高尔夫球局均兑换次数', decimals: 1 },
      { key: 'sandbagAvg', label: '沙包', fullLabel: '沙包局均兑换次数', decimals: 1 },
      { key: 'energyAvg', label: '能量单元', fullLabel: '能量单元局均兑换次数', decimals: 1 }
    ]},
    { key: 'maxExchange', label: '最高兑换次数', columns: [
      { key: 'golfMax', label: '高尔夫球', fullLabel: '高尔夫球最高兑换次数', decimals: 0 },
      { key: 'sandbagMax', label: '沙包', fullLabel: '沙包最高兑换次数', decimals: 0 },
      { key: 'energyMax', label: '能量单元', fullLabel: '能量单元最高兑换次数', decimals: 0 }
    ]}
  ];

  const TEAM_STATS = {};

  function hydrateFromSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return false;
    const target = window.ScheduleApp.data;
    if (!target) return false;

    if (snapshot.event) target.event = snapshot.event;
    if (snapshot.version !== undefined) target.version = snapshot.version;
    if (snapshot.calculatedAt) target.calculatedAt = snapshot.calculatedAt;

    if (Array.isArray(snapshot.SCHEDULE_DATES)) {
      target.SCHEDULE_DATES = snapshot.SCHEDULE_DATES;
    }

    if (Array.isArray(snapshot.TEAMS)) {
      const normalizedTeams = snapshot.TEAMS.map(t => ({
        ...t,
        logo: typeof t.logo === 'string' ? t.logo : (typeof t.logoUrl === 'string' ? t.logoUrl : ''),
        w: Number(t.w ?? 0),
        d: Number(t.d ?? 0),
        l: Number(t.l ?? 0),
        bye: Number(t.bye ?? 0),
        diff: Number(t.diff ?? 0),
        opponentScore: Number(t.opponentScore ?? 0),
        scoreFor: Number(t.scoreFor ?? 0),
        scoreAgainst: Number(t.scoreAgainst ?? 0),
        points: Number(t.points ?? 0),
        seed: Number(t.seed ?? 99),
        visionMaxLevel: Number(t.visionMaxLevel ?? 0),
        totalDamage: Number(t.totalDamage ?? 0),
        kills: Number(t.kills ?? 0),
        totalEcon: Number(t.totalEcon ?? 0),
        avgScore: t.avgScore === null || t.avgScore === undefined ? null : Number(t.avgScore)
      }));
      target.BASE_TEAMS = normalizedTeams;
      target.TEAMS = normalizedTeams;
      target.teamMap = Object.fromEntries(normalizedTeams.map(t => [t.id, t]));
      target.seededIds = [...normalizedTeams]
        .sort((a, b) => a.seed - b.seed)
        .map(t => t.id);
    }

    if (Array.isArray(snapshot.MATCHES)) {
      target.MATCHES = snapshot.MATCHES;
      target.TRAINING_MATCHES = snapshot.MATCHES.filter(m => m.stageCode === 'TRAINING' || m.date === '12-27');
      target.SWISS_MATCHES = snapshot.MATCHES.filter(m => m.stageCode === 'SWISS' || m.date === '12-28');
      target.KO_MATCHES = snapshot.MATCHES.filter(m => m.stageCode === 'KO' || m.date === '12-29');
    }

    if (Array.isArray(snapshot.TRAINING_FLOW_COLS)) target.TRAINING_FLOW_COLS = snapshot.TRAINING_FLOW_COLS;
    if (Array.isArray(snapshot.TRAINING_FLOW_EDGES)) target.TRAINING_FLOW_EDGES = snapshot.TRAINING_FLOW_EDGES;
    if (Array.isArray(snapshot.SWISS_FLOW_COLS)) target.SWISS_FLOW_COLS = snapshot.SWISS_FLOW_COLS;
    if (Array.isArray(snapshot.SWISS_FLOW_EDGES)) target.SWISS_FLOW_EDGES = snapshot.SWISS_FLOW_EDGES;
    if (snapshot.KO_FLOW_LAYOUT && typeof snapshot.KO_FLOW_LAYOUT === 'object') {
      target.KO_FLOW_LAYOUT = snapshot.KO_FLOW_LAYOUT;
      target.KO_FLOW_EDGES = snapshot.KO_FLOW_LAYOUT.edges || [];
    }
    if (Array.isArray(snapshot.STATS_GROUPS)) target.STATS_GROUPS = snapshot.STATS_GROUPS;
    if (snapshot.TEAM_STATS && typeof snapshot.TEAM_STATS === 'object') target.TEAM_STATS = snapshot.TEAM_STATS;

    return true;
  }

  window.ScheduleApp.data = {
    event: null,
    version: null,
    calculatedAt: null,
    BASE_TEAMS,
    SCHEDULE_DATES,
    SWISS_ROUNDS_RAW,
    SWISS_MATCHES,
    TRAINING_PAIRINGS,
    TRAINING_MATCHES,
    TEAMS,
    teamMap,
    seededIds,
    KO_MATCHES,
    MATCHES,
    SWISS_FLOW_COLS,
    SWISS_FLOW_EDGES,
    TRAINING_FLOW_COLS,
    TRAINING_FLOW_EDGES,
    KO_FLOW_LAYOUT,
    KO_FLOW_COLS,
    KO_FLOW_EDGES,
    STATS_GROUPS,
    TEAM_STATS,
    hydrateFromSnapshot
  };
})();
