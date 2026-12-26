/* ============================================================================
 * 文件：scripts/state.js
 * 用途：集中保存前端全部运行时交互状态与树状画布平移缩放状态。
 * 启用时机：在 data.js 之后第 2 个加载，挂载为 window.ScheduleApp.state；
 *           各业务模块在用户交互与重绘期间共享读写此对象。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};

  window.ScheduleApp.state = {
    // 当前激活的主导航视图：'bracket' | 'schedule' | 'standings' | 'stats'；切换顶部 Tab 时更新。
    activeTab: 'bracket',
    // 当前树状赛程表赛段：'TRAINING'（适应性训练）| 'SWISS'（瑞士轮）| 'KO'（淘汰赛阶段）；点击左上赛段胶囊时更新。
    activeStage: 'SWISS',
    // 当前赛程表选中的日期键：'12-27'（适应性训练 · 13 场 BO1）| '12-28'（瑞士轮积分赛）| '12-29'（八强淘汰赛）；点击日期切换栏时更新。
    activeDateKey: '12-28',
    // 原 hoverTeamId / lockedTeamId 已移除：赛程表、积分榜、数据榜单不再记录队伍悬停/锁定状态，
    // 因此不会触发跨页队伍高亮，也不再显示底部队伍浮窗；启用时机：不再启用。
    // 队伍积分榜当前排序字段：'points' | 'w' | 'diff'；点击积分榜表头时更新。
    sortKey: 'points',
    // 队伍积分榜排序方向：'desc' | 'asc'；重复点击同一表头时翻转。
    sortDir: 'desc',
    // 队伍关键数据榜单当前排序列键名（对应 STATS_GROUPS 内的指标 key）；点击指标表头时更新。
    activeMetric: 'maxSingleScore',

    // 树状流程图当前悬停节点 ID（兼容保留）；鼠标移入/移出 .flow-node 时更新。
    hoverFlowId: null,
    // 树状流程图当前点击锁定节点 ID（兼容保留）；点击节点或空白画布、切换赛段时更新。
    lockedFlowId: null,
    // 双模式悬停高亮当前目标：{ mode: 'team' | 'empty', teamId, matchId, nodeId }；
    // 悬停队伍槽位/比赛行时即时更新，移出画布节点时置空。
    hoverBracketTarget: null,
    // 双模式点击锁定高亮目标（结构同 hoverBracketTarget）；点击槽位/比赛行锁定，再次点击或点空白画布解除。
    lockedBracketTarget: null,
    // 当前赛段扁平化后的流程图节点集合；renderBracket() 每次渲染时重建。
    flowGraphNodes: [],
    // 当前赛段流程图有向边集合；renderBracket() 渲染与 applyFlowHighlight() BFS 遍历时读取。
    flowGraphEdges: [],
    // 树状流程图画布逻辑宽度（px）；renderBracket() 按列数与间距计算后更新。
    bracketStageW: 1920,
    // 树状流程图画布逻辑高度（px）；renderBracket() 测量最高列高度后更新。
    bracketStageH: 880,
    // 树状流程图当前水平平移偏移量（px）；拖拽画布、缩放或自适应视口时更新。
    panX: 0,
    // 树状流程图当前垂直平移偏移量（px）；拖拽画布、缩放或自适应视口时更新。
    panY: 0,
    // 树状流程图当前缩放比例（默认 0.82，范围 0.35~1.85）；缩放或自适应视口时更新。
    scale: 0.82,
    // 标记刚完成一次画布拖拽操作，用于在随后 60ms 内抑制误触发节点/画布点击。
    bracketJustDragged: false
  };
})();
