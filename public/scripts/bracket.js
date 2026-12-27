/* ============================================================================
 * 文件：scripts/bracket.js
 * 用途：负责 Tab 1「树状赛程表」的节点面板渲染、自动居中布局、SVG 贝塞尔连线绘制、
 *       BFS 上下游流向高亮，以及画布拖拽平移/滚轮缩放/双指缩放/控件按钮绑定。
 * 启用时机：在 team-card.js 之后第 4 个加载，挂载到 window.ScheduleApp.bracket；
 *           页面初始化、切换适应性训练/瑞士轮/淘汰赛胶囊或切回「树状赛程表」Tab 时启用。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};
  const { data, state, teamCard } = window.ScheduleApp;

  /**
   * 渲染单个流程图队伍槽位 HTML（比分块 + 统一队徽 + 队名）；胜率块已整体移除。
   * 队徽统一调用 teamCard.renderTeamLogo()：已填队伍有 team.logo 时显示正方形图片，否则沿用当前缩写占位；空位显示 '?' 灰态占位。
   * - result === 'loss' 时队名附加 .is-loser（#9d9f9f 灰字），比分块使用灰色 #616161。
   * - result === 'win' 时比分块使用红/蓝高亮色，队名保持白色。
   * - result === 'tbd' 时显示待定占位与柔和灰描边。
   * 启用时机：buildFlowPanelHtml() 与后续淘汰赛渲染单场对阵时共同调用。
   */
  function buildSlotHtml(slot, matchId, nodeId) {
    const team = slot.teamId ? data.teamMap[slot.teamId] : null;
    const isTbd = !team || slot.result === 'tbd';
    const isLoss = slot.result === 'loss';
    const side = slot.side === 'blue' ? 'blue' : 'red';
    const scoreText = isTbd ? '-' : (slot.score ?? '-');

    const scoreCls = isTbd
      ? 'is-tbd'
      : (slot.result === 'win' || slot.result === 'live')
        ? (side === 'red' ? 'is-win-red' : 'is-win-blue')
        : isLoss
          ? 'is-loss'
          : 'is-pending';

    // 统一队徽接口：空位/待定传 null 保持 '?' 灰态占位，已填队伍交给 renderTeamLogo() 判断 team.logo 图片或默认占位。
    const logoHtml = teamCard.renderTeamLogo(isTbd ? null : team, {
      className: `scut-slot-logo${isTbd ? ' is-tbd' : ''}`
    });
    const displayName = isTbd ? (slot.placeholder || '待定') : team.name;
    const nameCls = isTbd ? 'is-tbd' : isLoss ? 'is-loser' : '';

    return `
      <div class="scut-slot-wrap"
           data-node-id="${nodeId}"
           data-match-id="${matchId || ''}"
           data-team-id="${team ? team.id : ''}">
        <div class="scut-slot-bar">
          <span class="scut-slot-score ${scoreCls}">${scoreText}</span>
          ${logoHtml}
          <span class="scut-slot-name ${nameCls}">${displayName}</span>
        </div>
      </div>
    `;
  }

  /**
   * 渲染晋级八强（金色）或未晋级（灰色）结果槽位 HTML。
   * 启用时机：瑞士轮最后一列 res-top8 / res-out 节点渲染时调用。
   */
  function buildResultSlotHtml(slot, nodeId) {
    const team = slot.teamId ? data.teamMap[slot.teamId] : null;
    const isTbd = !team;
    const rankCls = slot.rankTone === 'gold' ? 'is-rank-gold' : 'is-rank-gray';
    // 统一队徽接口：晋级结果槽位同样复用 renderTeamLogo()；未填队伍保持 '?' 灰态占位。
    const logoHtml = teamCard.renderTeamLogo(isTbd ? null : team, {
      className: `scut-slot-logo${isTbd ? ' is-tbd' : ''}`
    });
    const displayName = isTbd ? (slot.placeholder || '待定') : team.name;

    return `
      <div class="scut-slot-wrap"
           data-node-id="${nodeId}"
           data-match-id=""
           data-team-id="${team ? team.id : ''}">
        <div class="scut-slot-bar">
          <span class="scut-slot-score ${rankCls}">${slot.tag}</span>
          ${logoHtml}
          <span class="scut-slot-name ${isTbd ? 'is-tbd' : ''}">${displayName}</span>
        </div>
      </div>
    `;
  }

  /**
   * 构建单个流程图轮次/结果分组面板的 HTML 字符串（三色同纹理标题 + 2px 外线框 + 内部虚化）。
   * 启用时机：renderBracket() 生成瑞士轮 #bracket-nodes 内容时调用。
   */
  function buildFlowPanelHtml(node, width) {
    const theme = node.theme || 'teal';
    const themeCls = `scut-theme--${theme}`;
    let bodyHtml = '';

    if (node.slots) {
      bodyHtml = `<div class="scut-panel-slots">
        ${node.slots.map(s => buildResultSlotHtml(s, node.id)).join('')}
      </div>`;
    } else {
      const rowsHtml = (node.rows || []).map(r => {
        const isEmptyMatch = (!r.a.teamId && !r.b.teamId);
        return `
          <div class="scut-match-row"
               data-node-id="${node.id}"
               data-match-id="${r.matchId || ''}"
               data-empty-match="${isEmptyMatch ? '1' : '0'}">
            <div class="scut-match-no">${r.no}</div>
            <div class="scut-match-slots">
              ${buildSlotHtml(r.a, r.matchId, node.id)}
              ${buildSlotHtml(r.b, r.matchId, node.id)}
            </div>
          </div>
        `;
      }).join('');

      const byeHtml = node.byeRow ? (() => {
        const bTeam = node.byeRow.teamId ? data.teamMap[node.byeRow.teamId] : null;
        return `
          <div class="scut-match-row" data-node-id="${node.id}" data-match-id="" data-empty-match="${bTeam ? '0' : '1'}">
            <div class="scut-match-no">${node.byeRow.no}</div>
            <div class="scut-match-slots">
              <div class="scut-slot-wrap" data-node-id="${node.id}" data-match-id="" data-team-id="${bTeam ? bTeam.id : ''}">
                <div class="scut-slot-bar">
                  <span class="scut-slot-score is-rank-gold" style="width:32px;min-width:32px;">${node.byeRow.tag}</span>
                  <span class="scut-slot-name ${bTeam ? '' : 'is-tbd'}">${node.byeRow.text}</span>
                </div>
              </div>
            </div>
          </div>
        `;
      })() : '';

      bodyHtml = `<div class="scut-panel-rows">${rowsHtml}${byeHtml}</div>`;
    }

    return `
      <div class="scut-group-panel flow-node ${themeCls}" data-flow-id="${node.id}" style="width:${width}px;">
        <div class="scut-panel-header">${node.title}</div>
        <div class="scut-panel-body">${bodyHtml}</div>
      </div>
    `;
  }

  /**
   * 清理上一次高亮残留的所有状态类。
   * 启用时机：applyFlowHighlight() 开头统一复位。
   */
  function clearFlowHighlightClasses() {
    document.querySelectorAll('#bracket-nodes .flow-node').forEach(el => {
      el.classList.remove('is-flow-active', 'is-flow-related', 'is-flow-dimmed', 'is-related-box', 'is-future-box', 'is-selected-match');
    });
    document.querySelectorAll('#bracket-nodes .scut-match-row').forEach(el => {
      el.classList.remove('is-selected-match');
    });
    document.querySelectorAll('#bracket-nodes .scut-slot-wrap').forEach(el => {
      el.classList.remove('is-selected-player');
    });
    document.querySelectorAll('#bracket-svg .flow-edge').forEach(edge => {
      edge.classList.remove('is-win-hl', 'is-loss-hl', 'is-team-path-hl', 'is-future-hl', 'is-flow-dimmed');
    });
  }

  /**
   * 执行双模式悬停/锁定高亮（悬停即刻生效，点击可锁定）：
   * - 情况 A（target.mode === 'empty'，未填队伍槽位/全空比赛）：
   *   仅高亮当前比赛金色框，以及该比赛直接前序、后续的比赛/比赛框与关联连线。
   * - 情况 B（target.mode === 'team'，已填入队伍）：
   *   高亮当前比赛金色框 + 该队在所有轮次/晋级淘汰组中出现的全部白色外发光槽位（图 7）
   *   + 该队已走过的路径连线 + 从其最新/当前节点沿下游 BFS 可达的后续比赛框。
   * 启用时机：鼠标悬停/移出、点击锁定/解锁、点击空白画布或 renderBracket() 末尾调用。
   */
  function applyFlowHighlight() {
    const target = state.lockedBracketTarget || state.hoverBracketTarget;
    clearFlowHighlightClasses();

    if (!target) {
      document.body.classList.remove('has-flow-focus');
      return;
    }

    document.body.classList.add('has-flow-focus');
    const nodesWrap = document.getElementById('bracket-nodes');
    if (!nodesWrap) return;

    // 1. 当前比赛金色框（瑞士轮高亮比赛行，淘汰赛高亮单场卡片）
    if (target.matchId) {
      nodesWrap.querySelectorAll(`.scut-match-row[data-match-id="${target.matchId}"]`).forEach(el => {
        el.classList.add('is-selected-match');
      });
      if (state.activeStage === 'KO') {
        nodesWrap.querySelectorAll(`.scut-ko-match[data-flow-id="${target.nodeId}"]`).forEach(el => {
          el.classList.add('is-selected-match');
        });
      }
    }

    if (target.mode === 'empty') {
      // ---------- 情况 A：未填队伍，只高亮当前比赛与直接前序/后续比赛框 ----------
      const relatedNodeIds = new Set([target.nodeId]);
      const adjIds = new Set();

      state.flowGraphEdges.forEach(e => {
        if (e.to === target.nodeId) {
          relatedNodeIds.add(e.from);
          adjIds.add(e.from);
        }
        if (e.from === target.nodeId) {
          relatedNodeIds.add(e.to);
          adjIds.add(e.to);
        }
      });

      nodesWrap.querySelectorAll('.flow-node').forEach(el => {
        const fid = el.dataset.flowId;
        if (fid === target.nodeId) {
          el.classList.add('is-flow-active', 'is-flow-related');
        } else if (adjIds.has(fid)) {
          el.classList.add('is-related-box', 'is-flow-related');
        } else {
          el.classList.add('is-flow-dimmed');
        }
      });

      document.querySelectorAll('#bracket-svg .flow-edge').forEach(edge => {
        const from = edge.dataset.from;
        const to = edge.dataset.to;
        const type = edge.dataset.type;
        if (from === target.nodeId || to === target.nodeId) {
          edge.classList.add(type === 'loss' ? 'is-loss-hl' : 'is-win-hl');
        } else {
          edge.classList.add('is-flow-dimmed');
        }
      });
      return;
    }

    // ---------- 情况 B：已填队伍，高亮全路径所有槽位 + 已走连线 + 后续比赛框 ----------
    const teamNodeIds = new Set();
    nodesWrap.querySelectorAll(`.scut-slot-wrap[data-team-id="${target.teamId}"]`).forEach(slotEl => {
      slotEl.classList.add('is-selected-player');
      if (slotEl.dataset.nodeId) teamNodeIds.add(slotEl.dataset.nodeId);
    });
    if (target.nodeId) teamNodeIds.add(target.nodeId);

    // 仅从该队当前最晚/末端节点（即其出边未再指向队伍已占节点）出发做下游 BFS，
    // 计算「之后的比赛框」，避免从历史已通过的早期轮次误向无关败者组扩散。
    const frontierNodes = [...teamNodeIds].filter(nid => {
      const hasNextInPath = state.flowGraphEdges.some(e => e.from === nid && teamNodeIds.has(e.to));
      return !hasNextInPath;
    });

    const futureNodeIds = new Set();
    const visited = new Set(teamNodeIds);
    const queue = [...frontierNodes];
    while (queue.length) {
      const cur = queue.shift();
      state.flowGraphEdges.forEach(e => {
        if (e.from === cur && !visited.has(e.to)) {
          visited.add(e.to);
          futureNodeIds.add(e.to);
          queue.push(e.to);
        }
      });
    }

    nodesWrap.querySelectorAll('.flow-node').forEach(el => {
      const fid = el.dataset.flowId;
      if (teamNodeIds.has(fid)) {
        el.classList.add('is-flow-related');
        if (fid === target.nodeId) el.classList.add('is-flow-active');
      } else if (futureNodeIds.has(fid)) {
        el.classList.add('is-flow-related', 'is-future-box');
      } else {
        el.classList.add('is-flow-dimmed');
      }
    });

    document.querySelectorAll('#bracket-svg .flow-edge').forEach(edge => {
      const from = edge.dataset.from;
      const to = edge.dataset.to;
      if (teamNodeIds.has(from) && teamNodeIds.has(to)) {
        edge.classList.add('is-team-path-hl');
      } else if ((teamNodeIds.has(from) || futureNodeIds.has(from)) && futureNodeIds.has(to)) {
        edge.classList.add('is-future-hl');
      } else {
        edge.classList.add('is-flow-dimmed');
      }
    });
  }

  /**
   * 根据事件目标元素解析双模式高亮对象（优先识别队伍槽位，其次识别整场比赛行）。
   * 启用时机：#bracket-nodes 委托的 pointerover / click 回调中调用。
   */
  function resolveBracketTarget(eventTarget) {
    const slot = eventTarget.closest('.scut-slot-wrap');
    if (slot) {
      const nodeId = slot.dataset.nodeId || slot.closest('.flow-node')?.dataset.flowId || '';
      const matchId = slot.dataset.matchId || '';
      const teamId = slot.dataset.teamId || '';
      if (teamId) {
        return { mode: 'team', teamId, matchId, nodeId };
      }
      return { mode: 'empty', teamId: null, matchId, nodeId };
    }

    const row = eventTarget.closest('.scut-match-row');
    if (row) {
      const nodeId = row.dataset.nodeId || row.closest('.flow-node')?.dataset.flowId || '';
      const matchId = row.dataset.matchId || '';
      const isEmpty = row.dataset.emptyMatch === '1';
      if (isEmpty) {
        return { mode: 'empty', teamId: null, matchId, nodeId };
      }
      const firstFilled = row.querySelector('.scut-slot-wrap[data-team-id]:not([data-team-id=""])');
      if (firstFilled) {
        return { mode: 'team', teamId: firstFilled.dataset.teamId, matchId, nodeId };
      }
      return { mode: 'empty', teamId: null, matchId, nodeId };
    }

    return null;
  }

  /**
   * 判断两个高亮目标是否等价，用于避免指针在同一槽位内部子元素间移动时重复触发重绘。
   */
  function isSameBracketTarget(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return a.mode === b.mode && a.teamId === b.teamId && a.matchId === b.matchId && a.nodeId === b.nodeId;
  }

  /**
   * 在 #bracket-nodes 上绑定一次性的事件委托（悬停高亮 + 点击锁定），杜绝重复绑定与闪烁抖动。
   * 启用时机：bindBracketControls() 初始化时调用一次。
   */
  function bindBracketNodeDelegation() {
    const nodesWrap = document.getElementById('bracket-nodes');
    if (!nodesWrap || nodesWrap.dataset.hlBound === '1') return;
    nodesWrap.dataset.hlBound = '1';

    nodesWrap.addEventListener('pointerover', (e) => {
      const target = resolveBracketTarget(e.target);
      if (isSameBracketTarget(target, state.hoverBracketTarget)) return;
      state.hoverBracketTarget = target;
      applyFlowHighlight();
    });

    nodesWrap.addEventListener('pointerleave', () => {
      if (!state.hoverBracketTarget) return;
      state.hoverBracketTarget = null;
      applyFlowHighlight();
    });

    nodesWrap.addEventListener('click', (e) => {
      if (state.bracketJustDragged) return;
      const target = resolveBracketTarget(e.target);
      if (!target) return;
      e.stopPropagation();
      state.lockedBracketTarget = isSameBracketTarget(target, state.lockedBracketTarget) ? null : target;
      applyFlowHighlight();
    });
  }

  /**
   * 渲染淘汰赛阶段专用布局（对齐图 1 group=5：列标题只出现一次 + 单场无外框 + 直角折线）。
   * 启用时机：state.activeStage === 'KO' 且 renderBracket() 被调用时执行。
   */
  function renderKoBracket() {
    const stage = document.getElementById('bracket-stage');
    const svg = document.getElementById('bracket-svg');
    const nodesWrap = document.getElementById('bracket-nodes');
    if (!stage || !svg || !nodesWrap) return;

    const layout = data.KO_FLOW_LAYOUT;
    state.flowGraphEdges = layout.edges;
    state.flowGraphNodes = layout.matches;

    const matchW = 290;
    const matchH = 71;
    const gapX = 96;
    const qfGapY = 26;
    const padX = 64;
    const padTop = 92;
    const padBottom = 64;

    const colX = [
      padX,
      padX + (matchW + gapX),
      padX + (matchW + gapX) * 2
    ];

    // 计算每一场淘汰赛坐标（SF 严格对齐上下两场 QF 中点，FIN / 3RD 错落排布于右侧）
    const qfY = [0, 1, 2, 3].map(i => padTop + i * (matchH + qfGapY));
    const posMap = {
      'ko-qf1': { x: colX[0], y: qfY[0] },
      'ko-qf2': { x: colX[0], y: qfY[1] },
      'ko-qf3': { x: colX[0], y: qfY[2] },
      'ko-qf4': { x: colX[0], y: qfY[3] },
      'ko-sf1': { x: colX[1], y: Math.round((qfY[0] + qfY[1]) / 2) },
      'ko-sf2': { x: colX[1], y: Math.round((qfY[2] + qfY[3]) / 2) },
      'ko-fin': { x: colX[2], y: Math.round((qfY[0] + qfY[1]) / 2) },
      'ko-3rd': { x: colX[2], y: Math.round((qfY[2] + qfY[3]) / 2) }
    };

    const totalH = qfY[3] + matchH + padBottom;
    state.bracketStageW = colX[2] + matchW + padX;
    state.bracketStageH = totalH;

    stage.style.width = `${state.bracketStageW}px`;
    stage.style.height = `${state.bracketStageH}px`;
    nodesWrap.style.width = `${state.bracketStageW}px`;
    nodesWrap.style.height = `${state.bracketStageH}px`;
    svg.setAttribute('width', String(state.bracketStageW));
    svg.setAttribute('height', String(state.bracketStageH));
    svg.setAttribute('viewBox', `0 0 ${state.bracketStageW} ${state.bracketStageH}`);

    // 渲染每列顶部单次出现的青蓝横幅
    const bannersHtml = layout.banners.map(b => {
      const targetPos = posMap[b.alignWith];
      const bx = targetPos ? targetPos.x : colX[b.col];
      const by = targetPos ? targetPos.y + b.offsetY : padTop - 50;
      return `
        <div class="scut-col-banner scut-theme--${b.theme}"
             style="left:${bx}px;top:${by}px;width:${matchW}px;">
          ${b.title}
        </div>
      `;
    }).join('');

    // 渲染 8 场无外框淘汰赛单场节点
    const matchesHtml = layout.matches.map(m => {
      const p = posMap[m.id];
      const isEmptyMatch = (!m.a.teamId && !m.b.teamId);
      return `
        <div class="scut-ko-match flow-node"
             data-flow-id="${m.id}"
             style="left:${p.x}px;top:${p.y}px;width:${matchW}px;">
          <div class="scut-match-row"
               data-node-id="${m.id}"
               data-match-id="${m.matchId}"
               data-empty-match="${isEmptyMatch ? '1' : '0'}">
            <div class="scut-match-no">${m.no}</div>
            <div class="scut-match-slots">
              ${buildSlotHtml(m.a, m.matchId, m.id)}
              ${buildSlotHtml(m.b, m.matchId, m.id)}
            </div>
          </div>
        </div>
      `;
    }).join('');

    nodesWrap.innerHTML = bannersHtml + matchesHtml;

    // 精确测量每个淘汰赛节点中心坐标，绘制直角折线（对齐图 1）
    const rectMap = {};
    nodesWrap.querySelectorAll('.scut-ko-match').forEach(el => {
      const id = el.dataset.flowId;
      const p = posMap[id];
      const h = el.offsetHeight || matchH;
      rectMap[id] = {
        leftX: p.x,
        rightX: p.x + matchW,
        centerY: Math.round(p.y + h / 2)
      };
    });

    const pathsHtml = layout.edges.map(edge => {
      const src = rectMap[edge.from];
      const dst = rectMap[edge.to];
      if (!src || !dst) return '';
      const x1 = src.rightX;
      const y1 = src.centerY;
      const x2 = dst.leftX;
      const y2 = dst.centerY;
      // 败者去往季军赛的折线轻微错开中轴，避免与冠军赛胜者线完全重叠
      const midX = edge.type === 'loss'
        ? Math.round(x1 + (x2 - x1) * 0.36)
        : Math.round(x1 + (x2 - x1) * 0.56);
      const cls = edge.type === 'loss' ? 'flow-edge edge-loss' : 'flow-edge edge-win';
      return `<path class="${cls}" data-from="${edge.from}" data-to="${edge.to}" data-type="${edge.type}" d="M ${x1} ${y1} H ${midX} V ${y2} H ${x2}" />`;
    }).join('');
    svg.innerHTML = pathsHtml;

    applyFlowHighlight();
  }

  /**
   * 渲染树状赛程表全部节点面板：适应性训练与瑞士轮共用分组线框面板布局
   * （适应性训练直接复用 TRAINING_FLOW_COLS 与空连线集合，无新增渲染分支），
   * 淘汰赛走图 1 单列横幅+直角折线布局。
   * 启用时机：页面初始化、window load 事件及切换「适应性训练 / 瑞士轮 / 淘汰赛阶段」胶囊时调用。
   */
  function renderBracket() {
    const stage = document.getElementById('bracket-stage');
    const svg = document.getElementById('bracket-svg');
    const nodesWrap = document.getElementById('bracket-nodes');
    if (!stage || !svg || !nodesWrap) return;

    if (state.activeStage === 'KO') {
      renderKoBracket();
      return;
    }

    // 适应性训练（TRAINING）与瑞士轮（SWISS）共用下方全部面板渲染、定位与连线逻辑，仅数据源不同。
    const isTraining = state.activeStage === 'TRAINING';
    const cols = isTraining ? data.TRAINING_FLOW_COLS : data.SWISS_FLOW_COLS;
    state.flowGraphEdges = isTraining ? data.TRAINING_FLOW_EDGES : data.SWISS_FLOW_EDGES;
    state.flowGraphNodes = cols.flat();

    // 分组面板尺寸与列间距沿用瑞士轮现有取值；淘汰赛已在 renderKoBracket() 中单独布局。
    const panelW = 286;
    const gapX = 46;
    const gapY = 22;
    const padX = 56;
    const padTop = 58;
    const padBottom = 56;

    // 先渲染所有节点面板到 DOM，以便精确测量每个面板实际高度
    nodesWrap.innerHTML = cols.map(col =>
      col.map(node => buildFlowPanelHtml(node, panelW)).join('')
    ).join('');

    const nodeEls = {};
    nodesWrap.querySelectorAll('.flow-node').forEach(el => {
      nodeEls[el.dataset.flowId] = el;
    });

    // 计算每列总高度并找出最高列，用于所有列垂直居中对齐
    const colHeights = cols.map(col => {
      const heights = col.map(node => {
        const el = nodeEls[node.id];
        return (el && el.offsetHeight) ? el.offsetHeight : 120;
      });
      const total = heights.reduce((sum, h) => sum + h, 0);
      return total + Math.max(0, col.length - 1) * gapY;
    });
    const maxColH = Math.max(...colHeights, 320);

    state.bracketStageW = padX * 2 + cols.length * panelW + Math.max(0, cols.length - 1) * gapX;
    state.bracketStageH = padTop + maxColH + padBottom;

    stage.style.width = `${state.bracketStageW}px`;
    stage.style.height = `${state.bracketStageH}px`;
    nodesWrap.style.width = `${state.bracketStageW}px`;
    nodesWrap.style.height = `${state.bracketStageH}px`;
    svg.setAttribute('width', String(state.bracketStageW));
    svg.setAttribute('height', String(state.bracketStageH));
    svg.setAttribute('viewBox', `0 0 ${state.bracketStageW} ${state.bracketStageH}`);

    // 按列定位面板并记录面板主体（避开顶部 32px 标题栏）边界
    const nodeRects = {};
    cols.forEach((col, cIdx) => {
      const x = padX + cIdx * (panelW + gapX);
      let y = padTop + (maxColH - colHeights[cIdx]) / 2;
      col.forEach(node => {
        const el = nodeEls[node.id];
        const h = (el && el.offsetHeight) ? el.offsetHeight : 120;
        if (el) {
          el.style.left = `${x}px`;
          el.style.top = `${y}px`;
        }
        const headerH = 38;
        const bodyH = Math.max(36, h - headerH);
        nodeRects[node.id] = {
          x,
          y,
          w: panelW,
          h,
          leftX: x,
          rightX: x + panelW,
          bodyTop: y + headerH,
          bodyH,
          centerY: y + headerH + bodyH / 2
        };
        y += h + gapY;
      });
    });

    // 统计每个节点的出边与入边并按对端纵坐标排序，均匀分配端口避免连线重叠
    const outMap = {};
    const inMap = {};
    state.flowGraphEdges.forEach((edge, idx) => {
      if (!nodeRects[edge.from] || !nodeRects[edge.to]) return;
      (outMap[edge.from] ||= []).push({ edge, idx });
      (inMap[edge.to] ||= []).push({ edge, idx });
    });

    const outPortY = {};
    Object.entries(outMap).forEach(([id, items]) => {
      const rect = nodeRects[id];
      items.sort((a, b) => nodeRects[a.edge.to].centerY - nodeRects[b.edge.to].centerY);
      const span = Math.min(rect.bodyH * 0.56, Math.max(0, items.length - 1) * 18);
      items.forEach((item, i) => {
        const ratio = items.length === 1 ? 0.5 : i / (items.length - 1);
        outPortY[item.idx] = rect.centerY - span / 2 + span * ratio;
      });
    });

    const inPortY = {};
    Object.entries(inMap).forEach(([id, items]) => {
      const rect = nodeRects[id];
      items.sort((a, b) => nodeRects[a.edge.from].centerY - nodeRects[b.edge.from].centerY);
      const span = Math.min(rect.bodyH * 0.56, Math.max(0, items.length - 1) * 18);
      items.forEach((item, i) => {
        const ratio = items.length === 1 ? 0.5 : i / (items.length - 1);
        inPortY[item.idx] = rect.centerY - span / 2 + span * ratio;
      });
    });

    // 渲染平滑三次贝塞尔连线（胜者实线 / 败者虚线）
    const pathsHtml = state.flowGraphEdges.map((edge, idx) => {
      const src = nodeRects[edge.from];
      const dst = nodeRects[edge.to];
      if (!src || !dst) return '';
      const x1 = src.rightX;
      const x2 = dst.leftX;
      const y1 = outPortY[idx] ?? src.centerY;
      const y2 = inPortY[idx] ?? dst.centerY;
      const dx = Math.max(24, (x2 - x1) * 0.5);
      const cls = edge.type === 'loss' ? 'flow-edge edge-loss' : 'flow-edge edge-win';
      return `<path class="${cls}" data-from="${edge.from}" data-to="${edge.to}" data-type="${edge.type}" d="M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}" />`;
    }).join('');
    svg.innerHTML = pathsHtml;
    applyFlowHighlight();
  }

  /**
   * 将当前 panX/panY/scale 应用到 #bracket-stage 并更新右侧百分比读数。
   * 防模糊策略：使用取整后的 left/top 位移配合纯 2D transform: scale(...)，
   * 避免 translate3d 触发 GPU 3D 位图缓存导致节点选中后缩放文字与连线发虚。
   * 启用时机：每次平移、缩放或自适应视口计算完成后调用。
   */
  function updateBracketTransform() {
    const stage = document.getElementById('bracket-stage');
    const readout = document.getElementById('zoom-level');
    if (stage) {
      stage.style.left = `${Math.round(state.panX)}px`;
      stage.style.top = `${Math.round(state.panY)}px`;
      stage.style.transform = `scale(${state.scale})`;
    }
    if (readout) {
      readout.textContent = `${Math.round(state.scale * 100)}%`;
    }
  }

  /**
   * 按当前视口尺寸自动计算缩放比例与居中偏移量（顶部避开 99px 固定虚化栏，右侧预留缩放控制坞宽度）。
   * 启用时机：首屏加载、切回树状赛程表、切换赛段、点击自适应/重置按钮及窗口 resize 时调用。
   */
  function fitBracketToViewport() {
    const viewport = document.getElementById('bracket-viewport');
    if (!viewport) return;
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    if (!vw || !vh) return;

    // 顶部固定通栏虚化带总高（55px 导航行 + 44px 赛段胶囊行），自适应居中时避开该区域
    const topInset = 99;
    const usableW = Math.max(240, vw - 56);
    const usableH = Math.max(240, vh - topInset);
    const fitScale = Math.min((usableW - 24) / state.bracketStageW, (usableH - 28) / state.bracketStageH, 1.05);
    state.scale = Math.max(0.35, Math.min(1.5, fitScale));
    state.panX = Math.round((usableW - state.bracketStageW * state.scale) / 2);
    state.panY = Math.round(topInset + Math.max(8, (usableH - state.bracketStageH * state.scale) / 2));
    updateBracketTransform();
  }

  /**
   * 以指定视口坐标 (cx, cy) 为锚点缩放到目标比例，保持指针下画布内容不偏移。
   * 启用时机：鼠标滚轮缩放、触控双指捏合缩放、点击右侧放大/缩小按钮时调用。
   */
  function zoomAroundPoint(targetScale, cx, cy) {
    const clamped = Math.max(0.35, Math.min(1.85, targetScale));
    if (clamped === state.scale) return;
    const worldX = (cx - state.panX) / state.scale;
    const worldY = (cy - state.panY) / state.scale;
    state.scale = clamped;
    state.panX = cx - worldX * state.scale;
    state.panY = cy - worldY * state.scale;
    updateBracketTransform();
  }

  /**
   * 绑定画布鼠标拖拽、空白点击解锁、滚轮缩放、触摸拖拽/双指缩放及右侧缩放按钮事件。
   * 启用时机：app.js init() 初始化时调用一次（窗口 resize 监听由 app.js 统一分发）。
   */
  function bindBracketControls() {
    const viewport = document.getElementById('bracket-viewport');
    if (!viewport) return;

    bindBracketNodeDelegation();

    let isDragging = false;
    let dragMoved = false;
    let startX = 0;
    let startY = 0;
    let startPanX = 0;
    let startPanY = 0;

    // 鼠标拖拽平移
    viewport.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      isDragging = true;
      dragMoved = false;
      startX = e.clientX;
      startY = e.clientY;
      startPanX = state.panX;
      startPanY = state.panY;
      viewport.classList.add('is-grabbing');
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 4) dragMoved = true;
      state.panX = startPanX + dx;
      state.panY = startPanY + dy;
      updateBracketTransform();
    });

    window.addEventListener('mouseup', () => {
      if (!isDragging) return;
      isDragging = false;
      viewport.classList.remove('is-grabbing');
      if (dragMoved) {
        state.bracketJustDragged = true;
        setTimeout(() => { state.bracketJustDragged = false; }, 60);
      }
    });

    // 点击空白画布解除路径/槽位锁定
    viewport.addEventListener('click', (e) => {
      if (state.bracketJustDragged) return;
      if (!e.target.closest('.scut-slot-wrap, .scut-match-row, .flow-node') && (state.lockedFlowId || state.lockedBracketTarget)) {
        state.lockedFlowId = null;
        state.lockedBracketTarget = null;
        applyFlowHighlight();
      }
    });

    // 滚轮以指针位置为中心缩放
    viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAroundPoint(state.scale * factor, cx, cy);
    }, { passive: false });

    // 触摸单指拖拽与双指缩放
    let touchDragging = false;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartPanX = 0;
    let touchStartPanY = 0;
    let pinchStartDist = 0;
    let pinchStartScale = 1;

    viewport.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        touchDragging = true;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        touchStartPanX = state.panX;
        touchStartPanY = state.panY;
      } else if (e.touches.length === 2) {
        touchDragging = false;
        pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        pinchStartScale = state.scale;
      }
    }, { passive: true });

    viewport.addEventListener('touchmove', (e) => {
      if (e.touches.length === 1 && touchDragging) {
        e.preventDefault();
        state.panX = touchStartPanX + (e.touches[0].clientX - touchStartX);
        state.panY = touchStartPanY + (e.touches[0].clientY - touchStartY);
        updateBracketTransform();
      } else if (e.touches.length === 2 && pinchStartDist > 0) {
        e.preventDefault();
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const rect = viewport.getBoundingClientRect();
        const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        zoomAroundPoint(pinchStartScale * (dist / pinchStartDist), cx, cy);
      }
    }, { passive: false });

    viewport.addEventListener('touchend', () => {
      touchDragging = false;
      pinchStartDist = 0;
    }, { passive: true });

    // 右侧浮动缩放控件
    document.getElementById('zoom-fit')?.addEventListener('click', () => fitBracketToViewport());
    document.getElementById('zoom-reset')?.addEventListener('click', () => fitBracketToViewport());
    document.getElementById('zoom-in')?.addEventListener('click', () => {
      zoomAroundPoint(state.scale * 1.15, viewport.clientWidth / 2, viewport.clientHeight / 2);
    });
    document.getElementById('zoom-out')?.addEventListener('click', () => {
      zoomAroundPoint(state.scale / 1.15, viewport.clientWidth / 2, viewport.clientHeight / 2);
    });
  }

  window.ScheduleApp.bracket = {
    buildFlowPanelHtml,
    applyFlowHighlight,
    renderBracket,
    updateBracketTransform,
    fitBracketToViewport,
    zoomAroundPoint,
    bindBracketControls
  };
})();
