/* ============================================================================
 * 文件：scripts/data.js
 * 用途：集中维护赛事全部基础静态数据、实时派生战绩/积分/种子数据、
 *       树状流程图节点与连线拓扑、以及队伍关键数据榜单的分组指标与占位数据。
 * 启用时机：页面底部第 1 个脚本加载，立即计算派生数据并挂载到 window.ScheduleApp.data，
 *           供后续所有渲染与交互模块只读消费。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};

  // -------------------------------------------------------------------------
  // 1. 基础数据：13 支参赛队伍（字段说明见下）
  //    - id: 队伍唯一主键，用于赛程引用、高亮匹配与弹窗定位
  //    - name: 队伍显示名称，在卡片、榜单与弹窗中展示
  //    - code: 队伍英文/缩写短代码，用于徽章占位与辅助标识
  //    - logo: 队徽图片地址（统一队徽接口；相对路径 / 绝对 URL / data URL 均可，建议 1:1 正方形图片）。
  //            空字符串或缺省时沿用当前默认占位徽章（code 前两位大写）；配置后卡片与树状槽位统一显示正方形图片，
  //            图片加载失败时自动回退到该占位徽章。启用时机：team-card.js renderTeamLogo() 每次渲染队徽时读取。
  //    - color: 队伍主识别色（预留扩展字段）
  //    - totalDamage: 总伤害（HP），用于同分同净胜分次级排序与战队弹窗统计
  //    - kills: 击杀数（次），用于战队弹窗统计
  //    - totalEcon: 总经济（金币），用于战队弹窗统计
  //    - runeActive: 能量机关激活次数（预留字段）
  //    - avgScore: 场均得分（旧字段，供其他模块兼容读取）
  //    注：Tab 4 的队伍关键数据使用下方独立的 STATS_GROUPS 与 TEAM_STATS，不读取以上旧字段。
  // 启用时机：脚本加载初始化 TEAMS 与 teamMap 时消费。
  // -------------------------------------------------------------------------
  const BASE_TEAMS = [
    { id: 't01', name: '26',            code: '0026', logo: '', color: '#3b82f6', totalDamage: 468200, kills: 41, totalEcon: 189400, runeActive: 7, avgScore: 102 },
    { id: 't02', name: 'Goooo',         code: 'GOOO', logo: '', color: '#ef4444', totalDamage: 432600, kills: 38, totalEcon: 176200, runeActive: 6, avgScore: 96 },
    { id: 't03', name: '一点都队',       code: 'YDDD', logo: '', color: '#f59e0b', totalDamage: 415800, kills: 35, totalEcon: 171500, runeActive: 6, avgScore: 92 },
    { id: 't04', name: '叫啥好呢',       code: 'JSHN', logo: '', color: '#10b981', totalDamage: 388900, kills: 32, totalEcon: 162800, runeActive: 5, avgScore: 88 },
    { id: 't05', name: '广告招租位',     code: 'ADZZ', logo: '', color: '#8b5cf6', totalDamage: 374200, kills: 30, totalEcon: 158400, runeActive: 5, avgScore: 84 },
    { id: 't06', name: '咕咕嘎嘎',       code: 'GGGG', logo: '', color: '#06b6d4', totalDamage: 361500, kills: 29, totalEcon: 154100, runeActive: 4, avgScore: 81 },
    { id: 't07', name: 'AAArm冠军批发',  code: 'AARM', logo: '', color: '#ec4899', totalDamage: 348300, kills: 27, totalEcon: 149600, runeActive: 4, avgScore: 79 },
    { id: 't08', name: 'flash',         code: 'FLSH', logo: '', color: '#f97316', totalDamage: 332700, kills: 26, totalEcon: 143200, runeActive: 4, avgScore: 76 },
    { id: 't09', name: '^_^',           code: 'SMIL', logo: '', color: '#6366f1', totalDamage: 298400, kills: 22, totalEcon: 132700, runeActive: 3, avgScore: 71 },
    { id: 't10', name: 'axiom',         code: 'AXIM', logo: '', color: '#14b8a6', totalDamage: 276900, kills: 20, totalEcon: 125400, runeActive: 3, avgScore: 67 },
    { id: 't11', name: 'Amadeus',       code: 'AMDS', logo: '', color: '#a855f7', totalDamage: 254100, kills: 18, totalEcon: 118900, runeActive: 2, avgScore: 63 },
    { id: 't12', name: '康神开播',       code: 'KSKB', logo: '', color: '#84cc16', totalDamage: 228600, kills: 15, totalEcon: 109300, runeActive: 2, avgScore: 58 },
    { id: 't13', name: '代码写不队',     code: 'CODE', logo: '', color: '#64748b', totalDamage: 196500, kills: 13, totalEcon: 98200,  runeActive: 1, avgScore: 54 }
  ];

  // -------------------------------------------------------------------------
  // 2. 赛程日期切换栏配置（SCHEDULE_DATES，三个比赛日）
  //    - key: 与比赛对象 date 字段匹配的键名，用于筛选当日赛程
  //    - short: 日期切换栏主文案（月-日）
  //    - week: 星期文案
  //    - label: 完整中文日期文案（预留）
  //    - sub: 当日赛段副标题
  //    12-27 为适应性训练日：共 13 场 BO1 训练赛，对阵见下方 TRAINING_MATCHES。
  // 启用时机：赛程表视图 renderDateSwitcher() 渲染日期切换栏、renderSchedule() 按 activeDateKey 筛选当日赛程时启用。
  // -------------------------------------------------------------------------
  const SCHEDULE_DATES = [
    { key: '12-27', short: '12-27', week: '周日', label: '12月27日（周日）', sub: '适应性训练' },
    { key: '12-28', short: '12-28', week: '周一', label: '12月28日（周一）', sub: '瑞士轮积分赛' },
    { key: '12-29', short: '12-29', week: '周二', label: '12月29日（周二）', sub: '八强淘汰赛' }
  ];

  // -------------------------------------------------------------------------
  // 3. 5 轮瑞士轮原始对阵（循环轮转法生成）
  //    - round: 瑞士轮轮次编号（1~5）
  //    - bye: 当轮轮空队伍 ID；当该轮至少有 1 场 finished 时计入轮空 1 分
  //    - matches: 该轮对局列表，每项包含 id / time / red / blue / status /
  //               redScore / blueScore / dmg / kills / econ / rune
  // 启用时机：脚本初始化生成 SWISS_MATCHES 与汇总 TEAMS 实时战绩积分时启用。
  // -------------------------------------------------------------------------
  const SWISS_ROUNDS_RAW = [
    {
      round: 1, bye: 't13',
      matches: [
        { id: 'R1-M1', time: '09:00-09:12', red: 't12', blue: 't01', status: 'finished', redScore: 62, blueScore: 98,  dmg: [38200, 61400], kills: [3, 6], econ: [16800, 22400], rune: [0, 1] },
        { id: 'R1-M2', time: '09:12-09:24', red: 't11', blue: 't02', status: 'finished', redScore: 54, blueScore: 92,  dmg: [34100, 58800], kills: [2, 6], econ: [15200, 21900], rune: [0, 1] },
        { id: 'R1-M3', time: '09:24-09:36', red: 't10', blue: 't03', status: 'finished', redScore: 66, blueScore: 88,  dmg: [41200, 55300], kills: [3, 5], econ: [17300, 20800], rune: [0, 1] },
        { id: 'R1-M4', time: '09:36-09:48', red: 't09', blue: 't04', status: 'finished', redScore: 71, blueScore: 84,  dmg: [44600, 51900], kills: [4, 5], econ: [18100, 20100], rune: [1, 1] },
        { id: 'R1-M5', time: '09:48-10:00', red: 't08', blue: 't05', status: 'finished', redScore: 78, blueScore: 81,  dmg: [47800, 49200], kills: [4, 4], econ: [19200, 19600], rune: [0, 1] },
        { id: 'R1-M6', time: '10:00-10:12', red: 't07', blue: 't06', status: 'finished', redScore: 85, blueScore: 73,  dmg: [52400, 45900], kills: [5, 4], econ: [20400, 18700], rune: [1, 0] }
      ]
    },
    {
      round: 2, bye: 't12',
      matches: [
        { id: 'R2-M1', time: '10:42-10:54', red: 't11', blue: 't13', status: 'finished', redScore: 76, blueScore: 68,  dmg: [46100, 41800], kills: [4, 3], econ: [18600, 17200], rune: [1, 0] },
        { id: 'R2-M2', time: '10:54-11:06', red: 't10', blue: 't01', status: 'finished', redScore: 58, blueScore: 102, dmg: [36400, 64800], kills: [2, 7], econ: [16100, 23600], rune: [0, 2] },
        { id: 'R2-M3', time: '11:06-11:18', red: 't09', blue: 't02', status: 'finished', redScore: 64, blueScore: 95,  dmg: [39800, 60200], kills: [3, 6], econ: [17000, 22300], rune: [0, 1] },
        { id: 'R2-M4', time: '11:18-11:30', red: 't08', blue: 't03', status: 'finished', redScore: 72, blueScore: 90,  dmg: [44300, 56900], kills: [3, 5], econ: [18200, 21400], rune: [1, 1] },
        { id: 'R2-M5', time: '13:30-13:42', red: 't07', blue: 't04', status: 'finished', redScore: 79, blueScore: 86,  dmg: [48500, 53400], kills: [4, 5], econ: [19500, 20700], rune: [0, 1] },
        { id: 'R2-M6', time: '13:42-13:54', red: 't06', blue: 't05', status: 'finished', redScore: 83, blueScore: 77,  dmg: [51600, 47900], kills: [5, 4], econ: [20100, 19100], rune: [1, 0] }
      ]
    },
    {
      round: 3, bye: 't11',
      matches: [
        { id: 'R3-M1', time: '14:42-14:54', red: 't10', blue: 't12', status: 'live',     redScore: 46, blueScore: 41,  dmg: [29400, 26800], kills: [3, 2], econ: [12600, 11800], rune: [1, 0] },
        { id: 'R3-M2', time: '14:54-15:06', red: 't09', blue: 't13', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R3-M3', time: '15:06-15:18', red: 't08', blue: 't01', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R3-M4', time: '15:18-15:30', red: 't07', blue: 't02', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R3-M5', time: '15:30-15:42', red: 't06', blue: 't03', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R3-M6', time: '15:42-15:54', red: 't05', blue: 't04', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] }
      ]
    },
    {
      round: 4, bye: 't10',
      matches: [
        { id: 'R4-M1', time: '16:42-16:54', red: 't09', blue: 't11', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R4-M2', time: '16:54-17:06', red: 't08', blue: 't12', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R4-M3', time: '17:06-17:18', red: 't07', blue: 't13', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R4-M4', time: '17:18-17:30', red: 't06', blue: 't01', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R4-M5', time: '19:30-19:42', red: 't05', blue: 't02', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R4-M6', time: '19:42-19:54', red: 't04', blue: 't03', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] }
      ]
    },
    {
      round: 5, bye: 't09',
      matches: [
        { id: 'R5-M1', time: '20:36-20:48', red: 't08', blue: 't10', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R5-M2', time: '20:48-21:00', red: 't07', blue: 't11', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R5-M3', time: '21:00-21:12', red: 't06', blue: 't12', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R5-M4', time: '21:12-21:24', red: 't05', blue: 't13', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R5-M5', time: '21:24-21:36', red: 't04', blue: 't01', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] },
        { id: 'R5-M6', time: '21:36-21:48', red: 't03', blue: 't02', status: 'upcoming', redScore: null, blueScore: null, dmg: [0, 0], kills: [0, 0], econ: [0, 0], rune: [0, 0] }
      ]
    }
  ];

  // -------------------------------------------------------------------------
  // 4. 标准化瑞士轮比赛对象数组（供赛程表与分析弹窗统一读取）
  //    - date / dateLabel: 所属日期键与展示文案
  //    - stage / bo / arena: 赛段、赛制、场地信息
  //    - games: 小局比分/状态标签数组
  //    - stats: { kills, dmg, econ, rune } 红蓝双边对比数组
  // 启用时机：初始化合并为 MATCHES，在赛程表与弹窗渲染时读取。
  // -------------------------------------------------------------------------
  const SWISS_MATCHES = SWISS_ROUNDS_RAW.flatMap(rObj =>
    rObj.matches.map(m => ({
      id: m.id,
      date: '12-28',
      dateLabel: '12月28日',
      time: m.time,
      stage: `瑞士轮 · R${rObj.round}`,
      bo: 'BO1',
      arena: 'C3-101',
      red: m.red,
      blue: m.blue,
      redScore: m.redScore,
      blueScore: m.blueScore,
      status: m.status,
      games: m.status === 'finished'
        ? [`${m.redScore}:${m.blueScore}`]
        : m.status === 'live'
          ? [`进行中 (${m.redScore}:${m.blueScore})`]
          : ['待开赛'],
      stats: { kills: m.kills, dmg: m.dmg, econ: m.econ, rune: m.rune }
    }))
  );

  // -------------------------------------------------------------------------
  // 4b. 12月27日 适应性训练赛程（13 场 BO1）
  //     - 对阵顺序与红蓝方严格按《适应性训练》赛程表；原表中间的「场地检查 / 设备调试」
  //       是场地流程行而非对局，已跳过不收录。
  //     - TRAINING_PAIRINGS 每项 [红方, 蓝方]，队伍引用既有 TEAMS 主键（t01~t13），
  //       不新增重复队伍，也不改动瑞士轮 / 淘汰赛数据。
  //     - 队名写法以本赛程表为准：上方 BASE_TEAMS 已同步为 26 / Goooo / 广告招租位 / 咕咕嘎嘎 /
  //       AAArm冠军批发 / flash / axiom，全站所有视图（含瑞士轮槽位、积分榜）统一展示同一队名。
  //     - 训练赛为独立赛段：不计入 TEAMS 的 w/l/bye/diff/points/seed（积分榜只统计瑞士轮）。
  //     - 原表未给出具体开赛时间，time 记为「时间待定」；全部 BO1、尚未开赛。
  // 启用时机：赛程表「12-27」日期筛选、树状赛程表「适应性训练」赛段渲染时读取。
  // -------------------------------------------------------------------------
  const TRAINING_PAIRINGS = [
    ['t05', 't07'], // 广告招租位 vs AAArm冠军批发
    ['t10', 't11'], // axiom vs Amadeus
    ['t01', 't08'], // 26 vs flash
    ['t06', 't04'], // 咕咕嘎嘎 vs 叫啥好呢
    ['t09', 't12'], // ^_^ vs 康神开播
    ['t02', 't03'], // Goooo vs 一点都队
    // 原表此处为「场地检查 / 设备调试」，不是对局，跳过不计入场次
    ['t07', 't13'], // AAArm冠军批发 vs 代码写不队
    ['t11', 't05'], // Amadeus vs 广告招租位
    ['t08', 't10'], // flash vs axiom
    ['t04', 't01'], // 叫啥好呢 vs 26
    ['t12', 't06'], // 康神开播 vs 咕咕嘎嘎
    ['t03', 't09'], // 一点都队 vs ^_^
    ['t13', 't02']  // 代码写不队 vs Goooo
  ];

  const TRAINING_MATCHES = TRAINING_PAIRINGS.map(([red, blue], idx) => ({
    id: `TR-${String(idx + 1).padStart(2, '0')}`,
    date: '12-27',
    dateLabel: '12月27日',
    time: '时间待定',
    stage: '适应性训练 · BO1',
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

  // -------------------------------------------------------------------------
  // 5. 派生队伍战绩数组与字典映射
  //    追加动态字段：
  //    - w / l / bye: 已结束轮次累计胜场 / 负场 / 轮空次数
  //    - diff: 累计净胜分（自身得分 - 对手得分）
  //    - points: 总积分（胜2分 / 平1分 / 负0分 / 轮空1分）
  //    - seed: 按积分→净胜分→总伤害降序计算的当前实时排名（1~13）
  // 启用时机：脚本加载时一次性计算，供积分榜、数据榜、队伍卡片、弹窗及淘汰赛对阵读取。
  // -------------------------------------------------------------------------
  const TEAMS = BASE_TEAMS.map(t => ({ ...t, w: 0, l: 0, bye: 0, diff: 0, points: 0, seed: 1 }));
  const teamMap = Object.fromEntries(TEAMS.map(t => [t.id, t]));

  SWISS_ROUNDS_RAW.forEach(rObj => {
    const hasFinishedInRound = rObj.matches.some(m => m.status === 'finished');
    if (hasFinishedInRound && rObj.bye && teamMap[rObj.bye]) {
      teamMap[rObj.bye].bye += 1;
      teamMap[rObj.bye].points += 1;
    }
    rObj.matches.forEach(m => {
      if (m.status !== 'finished') return;
      const r = teamMap[m.red];
      const b = teamMap[m.blue];
      if (!r || !b) return;
      r.diff += (m.redScore - m.blueScore);
      b.diff += (m.blueScore - m.redScore);
      if (m.redScore > m.blueScore) {
        r.w += 1;
        r.points += 2;
        b.l += 1;
      } else if (m.blueScore > m.redScore) {
        b.w += 1;
        b.points += 2;
        r.l += 1;
      } else {
        r.points += 1;
        b.points += 1;
      }
    });
  });

  // 按当前实时瑞士轮积分、净胜分、总伤害赋予种子排名 seed（1~13）
  [...TEAMS]
    .sort((a, b) => b.points - a.points || b.diff - a.diff || b.totalDamage - a.totalDamage)
    .forEach((t, idx) => { t.seed = idx + 1; });

  // 当前按种子排名从小到大排列的队伍 ID 数组；用于自动填充八强淘汰赛对阵双方。
  const seededIds = [...TEAMS].sort((a, b) => a.seed - b.seed).map(t => t.id);

  // -------------------------------------------------------------------------
  // 6. 12月29日 八强淘汰赛赛程（严格对应《校内赛赛程.pdf》第 4 页时间）
  // 启用时机：赛程表切换至「12-29」及战队弹窗查询相关赛程时启用。
  // -------------------------------------------------------------------------
  const KO_MATCHES = [
    { id: 'QF1', time: '08:50-09:26', stage: '淘汰赛 · QF1', bo: 'BO3', red: seededIds[0], blue: seededIds[7] },
    { id: 'QF2', time: '09:30-10:06', stage: '淘汰赛 · QF2', bo: 'BO3', red: seededIds[3], blue: seededIds[4] },
    { id: 'QF3', time: '10:10-10:46', stage: '淘汰赛 · QF3', bo: 'BO3', red: seededIds[1], blue: seededIds[6] },
    { id: 'QF4', time: '10:50-11:26', stage: '淘汰赛 · QF4', bo: 'BO3', red: seededIds[2], blue: seededIds[5] },
    { id: 'SF1', time: '13:30-14:06', stage: '淘汰赛 · SF1', bo: 'BO3', red: seededIds[0], blue: seededIds[3] },
    { id: 'SF2', time: '14:12-14:48', stage: '淘汰赛 · SF2', bo: 'BO3', red: seededIds[1], blue: seededIds[2] },
    { id: '3RD', time: '15:06-15:42', stage: '淘汰赛 · 季军赛', bo: 'BO3', red: seededIds[3], blue: seededIds[2] },
    { id: 'FIN', time: '15:48-16:48', stage: '淘汰赛 · 冠军赛', bo: 'BO5', red: seededIds[0], blue: seededIds[1] }
  ].map(m => ({
    ...m,
    date: '12-29',
    dateLabel: '12月29日',
    arena: 'C3-101',
    redScore: null,
    blueScore: null,
    status: 'upcoming',
    games: ['待前序对局确认'],
    stats: { kills: [0, 0], dmg: [0, 0], econ: [0, 0], rune: [0, 0] }
  }));

  // 全部比赛列表（赛程表渲染数据源）：按日期顺序合并 12-27 适应性训练、12-28 瑞士轮、12-29 淘汰赛。
  // 原比赛分析弹窗使用的 matchMap 已随该弹窗一起移除。
  // 启用时机：赛程表初始化 renderSchedule() 时读取。
  const MATCHES = [...TRAINING_MATCHES, ...SWISS_MATCHES, ...KO_MATCHES];

  // -------------------------------------------------------------------------
  // 7. 树状流程图数据：瑞士轮展示样例（SWISS_FLOW_COLS）与有向流向边（SWISS_FLOW_EDGES）
  //    配色规则（严格遵守需求）：
  //    - theme: 'teal'（青蓝色，图 2）用于所有对局组（R1~R5）
  //    - theme: 'gold'（金色，图 3）仅用于晋级组（晋级八强 · 第 1–8 名）
  //    - theme: 'gray'（灰色，图 4）仅用于未晋级组（未晋级 · 第 9–13 名）
  //    槽位字段说明：
  //    - side: 'red' | 'blue' 阵营侧别，决定比分块与槽位的红/蓝语义色
  //    - teamId: 关联 TEAMS 主键（null 表示空位 TBD，驱动双模式悬停高亮判断）
  //    - score: 本场比分（未开赛/TBD 为 '-'）
  //    - result: 'win'（白字+红/蓝比分块）| 'loss'（#9d9f9f 灰字+灰比分块）| 'pending'（已填未开赛）| 'tbd'（未填队伍）
  //    - placeholder: 未填队伍时的提示文案
  //    启用时机：activeStage === 'SWISS' 且渲染树状赛程表时启用。
  // -------------------------------------------------------------------------
  const SWISS_FLOW_COLS = [
    [
      {
        id: 'r1-00', title: '瑞士轮第一轮 · 0-0', theme: 'teal',
        rows: [
          { matchId: 'sw-01', no: '01', a: { side: 'red', teamId: 't01', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't12', score: 0, result: 'loss' } },
          { matchId: 'sw-02', no: '02', a: { side: 'red', teamId: 't11', score: 0, result: 'loss' }, b: { side: 'blue', teamId: 't02', score: 2, result: 'win' } },
          { matchId: 'sw-03', no: '03', a: { side: 'red', teamId: 't03', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't10', score: 1, result: 'loss' } },
          { matchId: 'sw-04', no: '04', a: { side: 'red', teamId: 't09', score: 0, result: 'loss' }, b: { side: 'blue', teamId: 't04', score: 2, result: 'win' } },
          { matchId: 'sw-05', no: '05', a: { side: 'red', teamId: 't08', score: 1, result: 'loss' }, b: { side: 'blue', teamId: 't05', score: 2, result: 'win' } },
          { matchId: 'sw-06', no: '06', a: { side: 'red', teamId: 't07', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't06', score: 1, result: 'loss' } }
        ],
        byeRow: { no: '空', teamId: 't13', tag: '轮空', text: '代码写不队（计 1 分）' }
      }
    ],
    [
      {
        id: 'r2-10', title: '瑞士轮第二轮 · 1-0', theme: 'teal',
        rows: [
          { matchId: 'sw-07', no: '07', a: { side: 'red', teamId: 't01', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't07', score: 0, result: 'loss' } },
          { matchId: 'sw-08', no: '08', a: { side: 'red', teamId: 't05', score: 1, result: 'loss' }, b: { side: 'blue', teamId: 't02', score: 2, result: 'win' } },
          { matchId: 'sw-09', no: '09', a: { side: 'red', teamId: 't03', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't04', score: 0, result: 'loss' } }
        ]
      },
      {
        id: 'r2-01', title: '瑞士轮第二轮 · 0-1 / 轮空', theme: 'teal',
        rows: [
          { matchId: 'sw-10', no: '10', a: { side: 'red', teamId: 't06', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't13', score: 0, result: 'loss' } },
          { matchId: 'sw-11', no: '11', a: { side: 'red', teamId: 't08', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't11', score: 1, result: 'loss' } },
          { matchId: 'sw-12', no: '12', a: { side: 'red', teamId: 't12', score: 0, result: 'loss' }, b: { side: 'blue', teamId: 't09', score: 2, result: 'win' } }
        ],
        byeRow: { no: '空', teamId: 't10', tag: '轮空', text: 'Axiom（计 1 分）' }
      }
    ],
    [
      {
        id: 'r3-20', title: '瑞士轮第三轮 · 2-0', theme: 'teal',
        rows: [
          { matchId: 'sw-13', no: '13', a: { side: 'red', teamId: 't01', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't03', score: 1, result: 'loss' } },
          { matchId: 'sw-14', no: '14', a: { side: 'red', teamId: 't02', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't06', score: 0, result: 'loss' } }
        ]
      },
      {
        id: 'r3-11', title: '瑞士轮第三轮 · 1-1', theme: 'teal',
        rows: [
          { matchId: 'sw-15', no: '15', a: { side: 'red', teamId: 't04', score: 2, result: 'win' },     b: { side: 'blue', teamId: 't09', score: 0, result: 'loss' } },
          { matchId: 'sw-16', no: '16', a: { side: 'red', teamId: 't05', score: '-', result: 'pending' }, b: { side: 'blue', teamId: 't08', score: '-', result: 'pending' } },
          { matchId: 'sw-17', no: '17', a: { side: 'red', teamId: 't07', score: 2, result: 'win' },     b: { side: 'blue', teamId: 't10', score: 1, result: 'loss' } }
        ]
      },
      {
        id: 'r3-02', title: '瑞士轮第三轮 · 0-2', theme: 'teal',
        rows: [
          { matchId: 'sw-18', no: '18', a: { side: 'red', teamId: 't12', score: 0, result: 'loss' }, b: { side: 'blue', teamId: 't11', score: 2, result: 'win' } }
        ],
        byeRow: { no: '空', teamId: 't13', tag: '轮空', text: '代码写不队（未定）' }
      }
    ],
    [
      {
        id: 'r4-30', title: '瑞士轮第四轮 · 3-0', theme: 'teal',
        rows: [
          { matchId: 'sw-19', no: '19', a: { side: 'red', teamId: 't01', score: 2, result: 'win' }, b: { side: 'blue', teamId: 't02', score: 1, result: 'loss' } }
        ]
      },
      {
        id: 'r4-21', title: '瑞士轮第四轮 · 2-1', theme: 'teal',
        rows: [
          { matchId: 'sw-20', no: '20', a: { side: 'red', teamId: 't03', score: '-', result: 'pending' }, b: { side: 'blue', teamId: 't04', score: '-', result: 'pending' } },
          { matchId: 'sw-21', no: '21', a: { side: 'red', teamId: 't07', score: '-', result: 'pending' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（16 胜者）' } }
        ]
      },
      {
        id: 'r4-12', title: '瑞士轮第四轮 · 1-2', theme: 'teal',
        rows: [
          { matchId: 'sw-22', no: '22', a: { side: 'red', teamId: 't09', score: '-', result: 'pending' }, b: { side: 'blue', teamId: 't11', score: '-', result: 'pending' } },
          { matchId: 'sw-23', no: '23', a: { side: 'red', teamId: null, score: '-', result: 'tbd', placeholder: '待定（16 败者）' }, b: { side: 'blue', teamId: 't10', score: '-', result: 'pending' } }
        ]
      },
      {
        id: 'r4-03', title: '瑞士轮第四轮 · 0-3', theme: 'teal',
        rows: [
          { matchId: 'sw-24', no: '24', a: { side: 'red', teamId: 't12', score: 0, result: 'loss' }, b: { side: 'blue', teamId: 't13', score: 2, result: 'win' } }
        ]
      }
    ],
    [
      {
        id: 'r5-40', title: '瑞士轮第五轮 · 4-0', theme: 'teal',
        rows: [
          { matchId: 'sw-25', no: '25', a: { side: 'red', teamId: 't01', score: '-', result: 'pending' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（3-1 高分）' } }
        ]
      },
      {
        id: 'r5-31', title: '瑞士轮第五轮 · 3-1', theme: 'teal',
        rows: [
          { matchId: 'sw-26', no: '26', a: { side: 'red', teamId: 't02', score: '-', result: 'pending' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（20 胜者）' } },
          { matchId: 'sw-27', no: '27', a: { side: 'red', teamId: null, score: '-', result: 'tbd', placeholder: '待定（21 胜者）' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（2-2 高分）' } }
        ]
      },
      {
        id: 'r5-22', title: '瑞士轮第五轮 · 2-2', theme: 'teal',
        rows: [
          { matchId: 'sw-28', no: '28', a: { side: 'red', teamId: null, score: '-', result: 'tbd', placeholder: '待定（20 败者）' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（22 胜者）' } },
          { matchId: 'sw-29', no: '29', a: { side: 'red', teamId: null, score: '-', result: 'tbd', placeholder: '待定（21 败者）' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（23 胜者）' } }
        ]
      },
      {
        id: 'r5-13', title: '瑞士轮第五轮 · 1-3', theme: 'teal',
        rows: [
          { matchId: 'sw-30', no: '30', a: { side: 'red', teamId: null, score: '-', result: 'tbd', placeholder: '待定（22 败者）' }, b: { side: 'blue', teamId: 't13', score: '-', result: 'pending' } }
        ]
      }
    ],
    [
      {
        id: 'res-top8', title: '晋级八强 · 第 1–8 名', theme: 'gold',
        slots: [
          { tag: '1st', rankTone: 'gold', teamId: 't01' },
          { tag: '2nd', rankTone: 'gold', teamId: 't02' },
          { tag: '3rd', rankTone: 'gold', teamId: null, placeholder: '待定（晋级名额）' },
          { tag: '4th', rankTone: 'gold', teamId: null, placeholder: '待定（晋级名额）' },
          { tag: '5th', rankTone: 'gold', teamId: null, placeholder: '待定（晋级名额）' },
          { tag: '6th', rankTone: 'gold', teamId: null, placeholder: '待定（晋级名额）' },
          { tag: '7th', rankTone: 'gold', teamId: null, placeholder: '待定（晋级名额）' },
          { tag: '8th', rankTone: 'gold', teamId: null, placeholder: '待定（晋级名额）' }
        ]
      },
      {
        id: 'res-out', title: '未晋级 · 第 9–13 名', theme: 'gray',
        slots: [
          { tag: '9th',  rankTone: 'gray', teamId: null, placeholder: '待定（淘汰名额）' },
          { tag: '10th', rankTone: 'gray', teamId: null, placeholder: '待定（淘汰名额）' },
          { tag: '11th', rankTone: 'gray', teamId: null, placeholder: '待定（淘汰名额）' },
          { tag: '12th', rankTone: 'gray', teamId: 't12' },
          { tag: '13th', rankTone: 'gray', teamId: null, placeholder: '待定（淘汰名额）' }
        ]
      }
    ]
  ];

  // 瑞士轮节点间的胜者/败者有向连接定义；用于绘制 SVG 连线与高亮上下游。
  const SWISS_FLOW_EDGES = [
    { from: 'r1-00', to: 'r2-10', type: 'win' },
    { from: 'r1-00', to: 'r2-01', type: 'loss' },
    { from: 'r2-10', to: 'r3-20', type: 'win' },
    { from: 'r2-10', to: 'r3-11', type: 'loss' },
    { from: 'r2-01', to: 'r3-11', type: 'win' },
    { from: 'r2-01', to: 'r3-02', type: 'loss' },
    { from: 'r3-20', to: 'r4-30', type: 'win' },
    { from: 'r3-20', to: 'r4-21', type: 'loss' },
    { from: 'r3-11', to: 'r4-21', type: 'win' },
    { from: 'r3-11', to: 'r4-12', type: 'loss' },
    { from: 'r3-02', to: 'r4-12', type: 'win' },
    { from: 'r3-02', to: 'r4-03', type: 'loss' },
    { from: 'r4-30', to: 'r5-40', type: 'win' },
    { from: 'r4-30', to: 'r5-31', type: 'loss' },
    { from: 'r4-21', to: 'r5-31', type: 'win' },
    { from: 'r4-21', to: 'r5-22', type: 'loss' },
    { from: 'r4-12', to: 'r5-22', type: 'win' },
    { from: 'r4-12', to: 'r5-13', type: 'loss' },
    { from: 'r4-03', to: 'r5-13', type: 'win' },
    { from: 'r5-40', to: 'res-top8', type: 'win' },
    { from: 'r5-31', to: 'res-top8', type: 'win' },
    { from: 'r5-22', to: 'res-top8', type: 'win' },
    { from: 'r5-22', to: 'res-out',  type: 'loss' },
    { from: 'r5-13', to: 'res-out',  type: 'loss' }
  ];

  // -------------------------------------------------------------------------
  // 7b. 树状流程图数据：适应性训练赛段（TRAINING_FLOW_COLS）
  //     - 完全复用瑞士轮分组面板（buildFlowPanelHtml）与槽位（buildSlotHtml）渲染：
  //       每场沿用「上红下蓝」双槽位；训练赛没有淘汰/晋级流向，TRAINING_FLOW_EDGES 为空数组。
  //     - 13 场依原表顺序分为两栏展示：第 1–6 场（原表场地检查之前）与第 7–13 场（之后），
  //       两栏只是排版分栏，不表示轮次或晋级关系。
  //     - 槽位 result 统一为 'pending'（未开赛）：比分占位 '-'、队名保持白色。
  //     - no 为两位场次序号，与赛程表「第 N 场」一一对应。
  // 启用时机：activeStage === 'TRAINING'（点击最左侧「适应性训练」胶囊）并渲染树状赛程表时启用。
  // -------------------------------------------------------------------------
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

  // 适应性训练为独立训练赛段，没有胜者/败者流向连线。
  const TRAINING_FLOW_EDGES = [];

  // -------------------------------------------------------------------------
  // 8. 树状流程图数据：八强淘汰赛布局（对齐图 1 schedule.scutbot.cn/2026/618?group=5）
  //    规则：
  //    - 列标题仅在每列顶部出现 1 次，且全部复用青蓝色纹理（theme: 'teal'）
  //    - 每场比赛为独立无外框卡片，之间使用直角折线连接
  //    - 前端样例完整覆盖：已完赛（败方灰字）、已填未开赛、半填含 TBD、全空 TBD（用于空位悬停高亮）
  // 启用时机：activeStage === 'KO'（点击「淘汰赛阶段」胶囊）并渲染树状赛程表时启用。
  // -------------------------------------------------------------------------
  const KO_FLOW_LAYOUT = {
    // 各列顶部独立横幅配置（仅出现一次，复用 title_bg.png 青蓝纹理）
    banners: [
      { id: 'banner-qf', title: '8进4 BO3', theme: 'teal', col: 0, alignWith: 'ko-qf1', offsetY: -50 },
      { id: 'banner-sf', title: '半决赛 BO3', theme: 'teal', col: 1, alignWith: 'ko-sf1', offsetY: -50 },
      { id: 'banner-fin', title: '冠军争夺战 BO5', theme: 'teal', col: 2, alignWith: 'ko-fin', offsetY: -46 },
      { id: 'banner-3rd', title: '季军争夺战 BO3', theme: 'teal', col: 2, alignWith: 'ko-3rd', offsetY: -46 }
    ],
    // 独立无外框比赛节点（col 决定所在列）
    matches: [
      { id: 'ko-qf1', matchId: 'ko-qf1', col: 0, order: 0, no: '31', a: { side: 'red', teamId: 't01', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't08', score: 0, result: 'loss' } },
      { id: 'ko-qf2', matchId: 'ko-qf2', col: 0, order: 1, no: '32', a: { side: 'red', teamId: 't05', score: 1, result: 'loss' }, b: { side: 'blue', teamId: 't04', score: 2, result: 'win' } },
      { id: 'ko-qf3', matchId: 'ko-qf3', col: 0, order: 2, no: '33', a: { side: 'red', teamId: 't02', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't07', score: 0, result: 'loss' } },
      { id: 'ko-qf4', matchId: 'ko-qf4', col: 0, order: 3, no: '34', a: { side: 'red', teamId: 't03', score: '-', result: 'pending' }, b: { side: 'blue', teamId: 't06', score: '-', result: 'pending' } },
      { id: 'ko-sf1', matchId: 'ko-sf1', col: 1, order: 0, no: '35', a: { side: 'red', teamId: 't01', score: 2, result: 'win' },  b: { side: 'blue', teamId: 't04', score: 1, result: 'loss' } },
      { id: 'ko-sf2', matchId: 'ko-sf2', col: 1, order: 1, no: '36', a: { side: 'red', teamId: 't02', score: '-', result: 'pending' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（34 胜者）' } },
      { id: 'ko-fin', matchId: 'ko-fin', col: 2, order: 0, no: '38', a: { side: 'red', teamId: 't01', score: '-', result: 'pending' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（36 胜者）' } },
      { id: 'ko-3rd', matchId: 'ko-3rd', col: 2, order: 1, no: '37', a: { side: 'red', teamId: null, score: '-', result: 'tbd', placeholder: '待定（35 败者）' }, b: { side: 'blue', teamId: null, score: '-', result: 'tbd', placeholder: '待定（36 败者）' } }
    ],
    // 淘汰赛有向直角折线连接
    edges: [
      { from: 'ko-qf1', to: 'ko-sf1', type: 'win' },
      { from: 'ko-qf2', to: 'ko-sf1', type: 'win' },
      { from: 'ko-qf3', to: 'ko-sf2', type: 'win' },
      { from: 'ko-qf4', to: 'ko-sf2', type: 'win' },
      { from: 'ko-sf1', to: 'ko-fin', type: 'win' },
      { from: 'ko-sf2', to: 'ko-fin', type: 'win' },
      { from: 'ko-sf1', to: 'ko-3rd', type: 'loss' },
      { from: 'ko-sf2', to: 'ko-3rd', type: 'loss' }
    ]
  };

  // 兼容保留旧淘汰赛引用常量（供其他潜在调试只读）
  const KO_FLOW_COLS = [];
  const KO_FLOW_EDGES = KO_FLOW_LAYOUT.edges;

  // -------------------------------------------------------------------------
  // 9. 队伍关键数据榜单：分组指标定义与 13 支战队的前端占位数据
  //    - STATS_GROUPS: 两级表头分组。label 为分组标题；columns[].label 为二级列名，
  //      fullLabel 为完整指标名（用于无障碍与排序提示），decimals 决定数值展示小数位。
  //    - TEAM_STATS: 以队伍 ID 为主键、指标 key 为字段的纯前端占位数据。
  //    参考 RoboMaster 直播页「机器人关键数据」的横向对比表格式，但仅以战队为单位、不设兵种与搜索。
  //    启用时机：stats.js 首次渲染表头与每次切换排序列时读取。
  // -------------------------------------------------------------------------
  const STATS_GROUPS = [
    {
      key: 'overall',
      label: '综合表现',
      columns: [
        { key: 'maxSingleScore', label: '最高单局得分', fullLabel: '最高单局得分', decimals: 0 },
        { key: 'avgScore',       label: '局均得分',     fullLabel: '局均得分',     decimals: 1 }
      ]
    },
    {
      key: 'visionLevel',
      label: '视觉自动兑换等级',
      columns: [
        { key: 'visionMaxLevel', label: '最高等级', fullLabel: '视觉自动兑换最高等级', decimals: 0 },
        { key: 'visionAvgLevel', label: '平均等级', fullLabel: '视觉自动兑换平均等级', decimals: 1 }
      ]
    },
    {
      key: 'maxArea',
      label: '区域最高得分',
      columns: [
        { key: 'maxSimple', label: '简单区',         fullLabel: '简单区最高得分',         decimals: 0 },
        { key: 'maxPeg',    label: '插杆区',         fullLabel: '插杆区最高得分',         decimals: 0 },
        { key: 'maxStep',   label: '台阶区',         fullLabel: '台阶区最高得分',         decimals: 0 },
        { key: 'maxVision', label: '视觉自动兑换区', fullLabel: '视觉自动兑换区最高得分', decimals: 0 }
      ]
    },
    {
      key: 'avgArea',
      label: '区域平均得分',
      columns: [
        { key: 'avgSimple', label: '简单区',         fullLabel: '简单区平均得分',         decimals: 1 },
        { key: 'avgPeg',    label: '插杆区',         fullLabel: '插杆区平均得分',         decimals: 1 },
        { key: 'avgStep',   label: '台阶区',         fullLabel: '台阶区平均得分',         decimals: 1 },
        { key: 'avgVision', label: '视觉自动兑换区', fullLabel: '视觉自动兑换区平均得分', decimals: 1 }
      ]
    },
    {
      key: 'avgExchange',
      label: '局均兑换次数',
      columns: [
        { key: 'golfAvg',     label: '高尔夫球', fullLabel: '高尔夫球局均兑换次数', decimals: 1 },
        { key: 'sandbagAvg',  label: '沙包',     fullLabel: '沙包局均兑换次数',     decimals: 1 },
        { key: 'energyAvg',   label: '能量单元', fullLabel: '能量单元局均兑换次数', decimals: 1 }
      ]
    },
    {
      key: 'maxExchange',
      label: '最高兑换次数',
      columns: [
        { key: 'golfMax',    label: '高尔夫球', fullLabel: '高尔夫球最高兑换次数', decimals: 0 },
        { key: 'sandbagMax', label: '沙包',     fullLabel: '沙包最高兑换次数',     decimals: 0 },
        { key: 'energyMax',  label: '能量单元', fullLabel: '能量单元最高兑换次数', decimals: 0 }
      ]
    }
  ];

  const TEAM_STATS = {
    t01: { maxSingleScore: 3480, avgScore: 1864.5, visionMaxLevel: 5, visionAvgLevel: 4.6, maxSimple: 860, maxPeg: 740, maxStep: 680, maxVision: 1200, avgSimple: 512.6, avgPeg: 402.4, avgStep: 368.2, avgVision: 581.3, golfAvg: 3.8, sandbagAvg: 2.9, energyAvg: 1.8, golfMax: 7, sandbagMax: 6, energyMax: 4 },
    t02: { maxSingleScore: 3325, avgScore: 1788.2, visionMaxLevel: 5, visionAvgLevel: 4.4, maxSimple: 815, maxPeg: 760, maxStep: 650, maxVision: 1100, avgSimple: 488.4, avgPeg: 436.7, avgStep: 352.1, avgVision: 511.0, golfAvg: 3.5, sandbagAvg: 2.4, energyAvg: 2.7, golfMax: 6, sandbagMax: 5, energyMax: 6 },
    t03: { maxSingleScore: 3210, avgScore: 1736.8, visionMaxLevel: 5, visionAvgLevel: 4.7, maxSimple: 790, maxPeg: 675, maxStep: 635, maxVision: 1110, avgSimple: 470.2, avgPeg: 378.5, avgStep: 340.6, avgVision: 547.5, golfAvg: 3.4, sandbagAvg: 2.6, energyAvg: 2.4, golfMax: 6, sandbagMax: 5, energyMax: 5 },
    t04: { maxSingleScore: 3095, avgScore: 1664.1, visionMaxLevel: 4, visionAvgLevel: 3.9, maxSimple: 940, maxPeg: 570, maxStep: 540, maxVision: 1045, avgSimple: 548.6, avgPeg: 310.4, avgStep: 286.5, avgVision: 518.6, golfAvg: 3.1, sandbagAvg: 2.8, energyAvg: 1.6, golfMax: 7, sandbagMax: 6, energyMax: 3 },
    t05: { maxSingleScore: 2970, avgScore: 1608.6, visionMaxLevel: 5, visionAvgLevel: 4.1, maxSimple: 690, maxPeg: 540, maxStep: 500, maxVision: 1240, avgSimple: 392.1, avgPeg: 286.8, avgStep: 258.9, avgVision: 670.8, golfAvg: 4.2, sandbagAvg: 2.1, energyAvg: 1.9, golfMax: 8, sandbagMax: 4, energyMax: 4 },
    t06: { maxSingleScore: 2860, avgScore: 1545.3, visionMaxLevel: 4, visionAvgLevel: 3.8, maxSimple: 700, maxPeg: 600, maxStep: 560, maxVision: 1000, avgSimple: 420.6, avgPeg: 331.2, avgStep: 303.8, avgVision: 489.7, golfAvg: 4.0, sandbagAvg: 2.3, energyAvg: 1.7, golfMax: 9, sandbagMax: 5, energyMax: 4 },
    t07: { maxSingleScore: 2760, avgScore: 1482.7, visionMaxLevel: 4, visionAvgLevel: 3.6, maxSimple: 880, maxPeg: 500, maxStep: 445, maxVision: 935, avgSimple: 466.7, avgPeg: 280.6, avgStep: 240.4, avgVision: 495.0, golfAvg: 3.6, sandbagAvg: 3.3, energyAvg: 1.4, golfMax: 7, sandbagMax: 7, energyMax: 3 },
    t08: { maxSingleScore: 2655, avgScore: 1416.9, visionMaxLevel: 4, visionAvgLevel: 3.5, maxSimple: 650, maxPeg: 555, maxStep: 520, maxVision: 930, avgSimple: 386.3, avgPeg: 304.5, avgStep: 279.1, avgVision: 447.0, golfAvg: 3.3, sandbagAvg: 2.2, energyAvg: 2.0, golfMax: 6, sandbagMax: 4, energyMax: 4 },
    t09: { maxSingleScore: 2510, avgScore: 1360.4, visionMaxLevel: 3, visionAvgLevel: 2.9, maxSimple: 535, maxPeg: 435, maxStep: 730, maxVision: 810, avgSimple: 292.8, avgPeg: 228.7, avgStep: 401.4, avgVision: 437.5, golfAvg: 3.0, sandbagAvg: 2.7, energyAvg: 1.5, golfMax: 10, sandbagMax: 6, energyMax: 4 },
    t10: { maxSingleScore: 2405, avgScore: 1298.5, visionMaxLevel: 4, visionAvgLevel: 3.3, maxSimple: 600, maxPeg: 500, maxStep: 470, maxVision: 835, avgSimple: 354.2, avgPeg: 278.6, avgStep: 256.1, avgVision: 409.6, golfAvg: 3.2, sandbagAvg: 2.0, energyAvg: 1.2, golfMax: 7, sandbagMax: 4, energyMax: 3 },
    t11: { maxSingleScore: 2290, avgScore: 1242.2, visionMaxLevel: 3, visionAvgLevel: 2.8, maxSimple: 575, maxPeg: 480, maxStep: 445, maxVision: 790, avgSimple: 338.9, avgPeg: 266.4, avgStep: 245.0, avgVision: 391.9, golfAvg: 2.8, sandbagAvg: 1.8, energyAvg: 1.1, golfMax: 5, sandbagMax: 4, energyMax: 2 },
    t12: { maxSingleScore: 2180, avgScore: 1175.6, visionMaxLevel: 3, visionAvgLevel: 2.6, maxSimple: 548, maxPeg: 456, maxStep: 423, maxVision: 753, avgSimple: 321.5, avgPeg: 252.3, avgStep: 231.8, avgVision: 370.0, golfAvg: 2.5, sandbagAvg: 1.6, energyAvg: 1.0, golfMax: 5, sandbagMax: 3, energyMax: 2 },
    t13: { maxSingleScore: 2045, avgScore: 1108.3, visionMaxLevel: 3, visionAvgLevel: 2.3, maxSimple: 520, maxPeg: 430, maxStep: 395, maxVision: 700, avgSimple: 303.8, avgPeg: 238.1, avgStep: 218.7, avgVision: 347.7, golfAvg: 2.2, sandbagAvg: 1.4, energyAvg: 0.8, golfMax: 4, sandbagMax: 3, energyMax: 2 }
  };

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
        avgScore: t.avgScore === null || t.avgScore === undefined ? 0 : Number(t.avgScore)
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

    if (Array.isArray(snapshot.TRAINING_FLOW_COLS)) {
      target.TRAINING_FLOW_COLS = snapshot.TRAINING_FLOW_COLS;
    }
    if (Array.isArray(snapshot.TRAINING_FLOW_EDGES)) {
      target.TRAINING_FLOW_EDGES = snapshot.TRAINING_FLOW_EDGES;
    }
    if (Array.isArray(snapshot.SWISS_FLOW_COLS)) {
      target.SWISS_FLOW_COLS = snapshot.SWISS_FLOW_COLS;
    }
    if (Array.isArray(snapshot.SWISS_FLOW_EDGES)) {
      target.SWISS_FLOW_EDGES = snapshot.SWISS_FLOW_EDGES;
    }
    if (snapshot.KO_FLOW_LAYOUT && typeof snapshot.KO_FLOW_LAYOUT === 'object') {
      target.KO_FLOW_LAYOUT = snapshot.KO_FLOW_LAYOUT;
      target.KO_FLOW_EDGES = snapshot.KO_FLOW_LAYOUT.edges || [];
    }
    if (Array.isArray(snapshot.STATS_GROUPS)) {
      target.STATS_GROUPS = snapshot.STATS_GROUPS;
    }
    if (snapshot.TEAM_STATS && typeof snapshot.TEAM_STATS === 'object') {
      target.TEAM_STATS = snapshot.TEAM_STATS;
    }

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
