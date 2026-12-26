# hkustgz PnX 校内赛赛程系统 · 前后端共享接口与数据契约

本文档是公开前台（`public/`）、管理后台（`public/admin.html`）与 Node.js 后端（`server/`）的唯一共享契约。后端必须严格按本契约实现，所有前端派生值均由后端基于原始事实数据、规则等级与有效覆盖实时计算。

---

## 1. 基础运行约束

- 运行环境：Node.js >= 22（当前 Node.js 24），**零第三方 npm 依赖**，仅使用 Node 内置模块（`node:http`、`node:sqlite`、`node:crypto`、`node:fs`、`node:path`、`node:url`）。
- 数据库：`data/competition.db`（支持 `process.env.DB_FILE` 覆盖，便于 `server/smoke-test.js` 隔离测试）。
- 上传目录：`data/uploads/logos/`（支持 `process.env.UPLOADS_DIR` 覆盖，对外映射 `/uploads/...`）。
- 默认端口：`process.env.PORT || 3000`。
- 默认管理员环境变量：
  - `ADMIN_USERNAME`（默认 `'admin'`）
  - `ADMIN_PASSWORD`（默认 `'pnx2027admin'`）
  - 初始化时若 `admin_users` 为空，自动创建该管理员并标记 `using_default_password`（当使用默认密码 `'pnx2027admin'` 且未通过修改密码更新时为 `1`）。
  - 密码存储：Node 内置 `crypto.scryptSync` + 16 字节随机盐，格式 `scrypt$<saltHex>$<hashHex>`，校验使用 `crypto.timingSafeEqual`。

---

## 2. 核心业务模型与计算口径

### 2.1 默认赛事
- `season`: `"2027"`
- `zone`: `"校内赛"`
- `name`: `"hkustgz PnX 校内赛"`
- `venue`: `"C3-101"`
- `timezone`: `"Asia/Shanghai"`
- `status`: `"published"`
- `scoring_rule_version`: `"swiss-v1"`

### 2.2 13 支校内赛队伍（与 `reference/rm27/校内赛名单.md` 和设计稿对齐）
种子数据中的 `team_key` 严格使用 `t01` ~ `t13`：

| `team_key` | `name` | `code` | `color` | `seed` |
| :--- | :--- | :--- | :--- | :--- |
| `t01` | `26` | `0026` | `#3b82f6` | 1 |
| `t02` | `Goooo` | `GOOO` | `#ef4444` | 2 |
| `t03` | `一点都队` | `YDDD` | `#f59e0b` | 3 |
| `t04` | `叫啥好呢` | `JSHN` | `#10b981` | 4 |
| `t05` | `广告招租位` | `ADZZ` | `#8b5cf6` | 5 |
| `t06` | `咕咕嘎嘎` | `GGGG` | `#06b6d4` | 6 |
| `t07` | `AAArm冠军批发` | `AARM` | `#ec4899` | 7 |
| `t08` | `flash` | `FLSH` | `#f97316` | 8 |
| `t09` | `^_^` | `SMIL` | `#6366f1` | 9 |
| `t10` | `axiom` | `AXIM` | `#14b8a6` | 10 |
| `t11` | `Amadeus` | `AMDS` | `#a855f7` | 11 |
| `t12` | `康神开播` | `KSKB` | `#84cc16` | 12 |
| `t13` | `代码写不队` | `CODE` | `#64748b` | 13 |

### 2.3 3 个比赛日与赛段
1. `12-27`（周日，适应性训练，`stageCode: "TRAINING"`）：
   - 13 场 BO1（`TR-01` ~ `TR-13`），场地 `C3-101`，时间 `'时间待定'`，**不计入瑞士轮积分榜**。
   - `TRAINING_FLOW_COLS`：分为 2 列，列 1 `tr-01-06`（第 1–6 场），列 2 `tr-07-13`（第 7–13 场）；`TRAINING_FLOW_EDGES: []`。
   - 对阵严格对齐设计稿 `TRAINING_PAIRINGS`：
     1. `t05` vs `t07`
     2. `t10` vs `t11`
     3. `t01` vs `t08`
     4. `t06` vs `t04`
     5. `t09` vs `t12`
     6. `t02` vs `t03`
     7. `t07` vs `t13`
     8. `t11` vs `t05`
     9. `t08` vs `t10`
     10. `t04` vs `t01`
     11. `t12` vs `t06`
     12. `t03` vs `t09`
     13. `t13` vs `t02`

2. `12-28`（周一，瑞士轮积分赛，`stageCode: "SWISS"`）：
   - 5 轮，每轮 6 场 BO1 + 1 队轮空（`R1-M1` ~ `R5-M6`，轮空依次：`R1=t13`, `R2=t12`, `R3=t11`, `R4=t10`, `R5=t09`）。
   - 对阵与时间与设计稿 `SWISS_ROUNDS_RAW` 对齐。
   - 种子状态：R1 全部 6 场与 R2 全部 6 场为 `finished` + `result_status: 'official'`（含真实且数学一致的 `match_team_stats`）；R3-M1 为 `live` + `result_status: 'live_preview'`（46:41，用于演示实时预览但不计入正式积分榜）；其余为 `upcoming`。
   - **计分规则**：
     - 仅 `stageCode === 'SWISS'` 且 `result_status === 'official'` 的比赛计入正式积分榜。
     - 胜得 2 分，平得 1 分，负得 0 分。
     - 当某轮至少有 1 场 `result_status === 'official'` 的比赛时，该轮轮空队伍计 `bye += 1`、`points += 1`（轮空不计净胜分和累计得分）。
     - **真实对手分（Buchholz，`opponentScore`）**：某队在瑞士轮所有已正式完赛（`official`）场次中，每个交手对手当前瑞士轮总积分之和。
     - **排序规则**：`points DESC → opponentScore DESC → diff (scoreFor - scoreAgainst) DESC → scoreFor DESC → visionMaxLevel DESC → name ASC`。
     - 排名 `seed`（1–13）按上述排序实时赋予，前 8 名 `seed <= 8` 为晋级八强。
   - `SWISS_FLOW_COLS` 与 `SWISS_FLOW_EDGES`：
     - 保持 6 列拓扑结构（R1 `r1-00`、R2 `r2-10`/`r2-01`、R3 `r3-20`/`r3-11`/`r3-02`、R4 `r4-30`/`r4-21`/`r4-12`/`r4-03`、R5 `r5-40`/`r5-31`/`r5-22`/`r5-13`、结果列 `res-top8`/`res-out`）和全部 24 条胜/败有向边。
     - 每场 `rows[]` 动态关联对应 `SWISS` 比赛的 `red_team_id` / `blue_team_id` / `red_score` / `blue_score` / `status` / `result_status`（根据 `official` 反映 `win`/`loss`，`live` 或 `upcoming` 反映 `pending`，空位反映 `tbd`）。
     - 结果列 `res-top8`（`1st`~`8th`，`rankTone: 'gold'`）和 `res-out`（`9th`~`13th`，`rankTone: 'gray'`）反映实时排名队伍（当瑞士轮存在已完赛场次或使用实时排名时填充队伍，若全未完赛可留空 `tbd`）。

3. `12-29`（周二，八强淘汰赛，`stageCode: "KO"`）：
   - 8 场：`QF1`~`QF4`（BO3）、`SF1`~`SF2`（BO3）、`3RD`（BO3）、`FIN`（BO5）。
   - **固定节点 ID（铁律）**：`ko-qf1`, `ko-qf2`, `ko-qf3`, `ko-qf4`, `ko-sf1`, `ko-sf2`, `ko-fin`, `ko-3rd`（`public/scripts/bracket.js` 坐标映射依赖此 8 个固定 ID）。
   - `KO_FLOW_LAYOUT` 结构：
     - `banners`: `banner-qf`, `banner-sf`, `banner-fin`, `banner-3rd`
     - `matches`: 8 个节点，各自带 `id`, `matchId`, `dbId`, `col`, `order`, `no`, `a`, `b`
     - `edges`: 8 条边（QF1/2→SF1 win, QF3/4→SF2 win, SF1/2→FIN win, SF1/2→3RD loss）
   - 若比赛某方队伍尚未确定（`null`），槽位 `result: 'tbd'`、`teamId: null`、`placeholder: '待定（...）'`。

### 2.4 18 项关键数据指标（`STATS_GROUPS` & `TEAM_STATS`）
每场单队原始统计表 `match_team_stats` 字段：
- `simple_score`（简单区得分）
- `peg_score`（插杆区得分）
- `step_score`（台阶区得分）
- `vision_score`（视觉自动兑换区得分）
- `vision_level`（视觉自动兑换等级，0–5）
- `golf_count`（高尔夫球兑换次数）
- `sandbag_count`（沙包兑换次数）
- `energy_count`（能量单元兑换次数）
- `bonus_score`（奖励分）
- `penalty_score`（扣分）
- `total_score`（单局总分，保存时若未显式传入，默认 `simple_score + peg_score + step_score + vision_score + bonus_score - penalty_score`）

聚合口径：仅统计 `result_status === 'official'` 的比赛（默认优先统计瑞士轮与淘汰赛，排除适应性训练除非显式配置）。每支队伍产出 18 项指标（无有效场次时均为 `null`）：

| 分组 `key` (`label`) | 指标 `key` | `label` | `decimals` | 计算口径 |
| :--- | :--- | :--- | :--- | :--- |
| `overall` (`综合表现`) | `maxSingleScore` | 最高单局得分 | 0 | `MAX(total_score)` |
| `overall` (`综合表现`) | `avgScore` | 局均得分 | 1 | `AVG(total_score)` |
| `visionLevel` (`视觉自动兑换等级`) | `visionMaxLevel` | 最高等级 | 0 | `MAX(vision_level)` |
| `visionLevel` (`视觉自动兑换等级`) | `visionAvgLevel` | 平均等级 | 1 | `AVG(vision_level)` |
| `maxArea` (`区域最高得分`) | `maxSimple` | 简单区 | 0 | `MAX(simple_score)` |
| `maxArea` (`区域最高得分`) | `maxPeg` | 插杆区 | 0 | `MAX(peg_score)` |
| `maxArea` (`区域最高得分`) | `maxStep` | 台阶区 | 0 | `MAX(step_score)` |
| `maxArea` (`区域最高得分`) | `maxVision` | 视觉自动兑换区 | 0 | `MAX(vision_score)` |
| `avgArea` (`区域平均得分`) | `avgSimple` | 简单区 | 1 | `AVG(simple_score)` |
| `avgArea` (`区域平均得分`) | `avgPeg` | 插杆区 | 1 | `AVG(peg_score)` |
| `avgArea` (`区域平均得分`) | `avgStep` | 台阶区 | 1 | `AVG(step_score)` |
| `avgArea` (`区域平均得分`) | `avgVision` | 视觉自动兑换区 | 1 | `AVG(vision_score)` |
| `avgExchange` (`局均兑换次数`) | `golfAvg` | 高尔夫球 | 1 | `AVG(golf_count)` |
| `avgExchange` (`局均兑换次数`) | `sandbagAvg` | 沙包 | 1 | `AVG(sandbag_count)` |
| `avgExchange` (`局均兑换次数`) | `energyAvg` | 能量单元 | 1 | `AVG(energy_count)` |
| `maxExchange` (`最高兑换次数`) | `golfMax` | 高尔夫球 | 0 | `MAX(golf_count)` |
| `maxExchange` (`最高兑换次数`) | `sandbagMax` | 沙包 | 0 | `MAX(sandbag_count)` |
| `maxExchange` (`最高兑换次数`) | `energyMax` | 能量单元 | 0 | `MAX(energy_count)` |

### 2.5 手动覆盖（`overrides`）
- 覆盖只追加/软删除（`deleted_at`），不直接篡改原始表。
- 支持 `entity_type`:
  - `'match'`（`entity_id` 为 `matches.id`）：可覆盖 `time_slot`、`status`、`arena`、`display_note`、`red_score`、`blue_score` 等展示字段。
  - `'team_standing'`（`entity_id` 为 `teams.id`）：可覆盖 `points`、`opponentScore`、`diff`、`w`、`l`、`bye` 等字段。
  - `'team_stat'`（`entity_id` 为 `teams.id`）：可覆盖任意 18 项指标键名（如 `maxSingleScore`）。
- 凡被有效覆盖命中的实体均标记 `isOverridden: true`。

### 2.6 数据版本号（`version`）
- `dataVersion` 为赛事所有原始表、结果修订、统计明细、轮空、覆盖及队伍信息综合生成的 SHA-1 短哈希（或全量快照 `input_hash`），每次任意写操作都会实时变化（同时更新 `calculation_cache` 或使缓存失效）。

---

## 3. 公开 API 端点

### `GET /api/health`
返回：`{ ok: true, time: "<ISO>", version: "2.0.0" }`

### `GET /api/public/bootstrap`
可选查询参数：`?eventId=`
返回：
```json
{
  "events": [
    {
      "id": 1,
      "season": "2027",
      "zone": "校内赛",
      "name": "hkustgz PnX 校内赛",
      "venue": "C3-101",
      "status": "published",
      "ruleVersion": "swiss-v1",
      "dataVersion": "<sha1>"
    }
  ],
  "defaultEventId": 1,
  "serverTime": "<ISO>"
}
```

### `GET /api/public/events/:eventId/snapshot`
返回公开前端全部 4 个视图所需的完整快照：
```json
{
  "event": { "id": 1, "season": "2027", "zone": "校内赛", "name": "hkustgz PnX 校内赛", "venue": "C3-101", "ruleVersion": "swiss-v1", "status": "published" },
  "version": "<sha1>",
  "calculatedAt": "<ISO>",
  "SCHEDULE_DATES": [
    { "key": "12-27", "short": "12-27", "week": "周日", "label": "12月27日（周日）", "sub": "适应性训练" },
    { "key": "12-28", "short": "12-28", "week": "周一", "label": "12月28日（周一）", "sub": "瑞士轮积分赛" },
    { "key": "12-29", "short": "12-29", "week": "周二", "label": "12月29日（周二）", "sub": "八强淘汰赛" }
  ],
  "TEAMS": [
    {
      "id": "t01",
      "dbId": 1,
      "name": "26",
      "code": "0026",
      "logo": "",
      "school": "PnX 校内队",
      "color": "#3b82f6",
      "w": 2,
      "d": 0,
      "l": 0,
      "bye": 0,
      "opponentScore": 4,
      "diff": 80,
      "scoreFor": 200,
      "scoreAgainst": 120,
      "points": 4,
      "seed": 1,
      "visionMaxLevel": 5,
      "avgScore": 100,
      "totalDamage": 0,
      "kills": 0,
      "totalEcon": 0,
      "isOverridden": false
    }
  ],
  "MATCHES": [
    {
      "id": "R1-M1",
      "dbId": 14,
      "date": "12-28",
      "dateLabel": "12月28日",
      "time": "09:00-09:12",
      "stage": "瑞士轮 · R1",
      "stageCode": "SWISS",
      "roundNo": 1,
      "bo": "BO1",
      "arena": "C3-101",
      "red": "t12",
      "blue": "t01",
      "redScore": 62,
      "blueScore": 98,
      "status": "finished",
      "resultStatus": "official",
      "games": ["62:98"],
      "isOverridden": false
    }
  ],
  "TRAINING_FLOW_COLS": [...],
  "TRAINING_FLOW_EDGES": [],
  "SWISS_FLOW_COLS": [...],
  "SWISS_FLOW_EDGES": [...],
  "KO_FLOW_LAYOUT": { "banners": [...], "matches": [...], "edges": [...] },
  "STATS_GROUPS": [...],
  "TEAM_STATS": { "t01": { "maxSingleScore": 98, "avgScore": 100.0, ... } }
}
```
注：
- `MATCHES[].red` / `blue` 使用 `team_key`（如 `"t01"`），未定时为 `null`；同时可附带 `redPlaceholder` / `bluePlaceholder`。
- `TEAMS` 按 `seed` 升序排列。

### 子接口（均返回 `{ eventId, version, calculatedAt, ... }`）
- `GET /api/public/events/:eventId/bracket?stage=TRAINING|SWISS|KO`
- `GET /api/public/events/:eventId/schedule?date=12-27|12-28|12-29`
- `GET /api/public/events/:eventId/standings`
- `GET /api/public/events/:eventId/stats`

---

## 4. 管理后台 API 端点

除 `POST /api/admin/auth/login` 外，所有 `/api/admin/*` 接口均须通过鉴权（未登录返回 `401 { error: "unauthorized" }`）。
鉴权同时支持：
- Cookie：`pnx_session=<token>`（`HttpOnly; SameSite=Lax; Path=/`）
- Header：`Authorization: Bearer <token>`

### 4.1 鉴权
- `POST /api/admin/auth/login`
  - 请求：`{ username, password }`
  - 响应：`200 { ok: true, token, user: { id, username, role, usingDefaultPassword } }` 并 `Set-Cookie`
- `POST /api/admin/auth/logout` → `200 { ok: true }` 并清除 Cookie
- `GET /api/admin/auth/me` → `200 { user: { id, username, role, usingDefaultPassword } }`
- `POST /api/admin/auth/change-password`
  - 请求：`{ currentPassword, newPassword }`（新密码至少 6 位）
  - 响应：`200 { ok: true, user }`（清除 `using_default_password`）

### 4.2 工作台
- `GET /api/admin/events/:eventId/dashboard`
  - 返回：`{ event, version, calculatedAt, summary: { totalMatches, finishedMatches, liveMatches, pendingReviewMatches, upcomingMatches, totalTeams, activeOverrides }, stageProgress: [{ stageCode, name, total, finished, live, pendingReview }], liveAndReviewMatches: [...], topStandings: [...], recentAudits: [...] }`

### 4.3 赛事与兑换等级
- `GET /api/admin/events`
- `POST /api/admin/events`
- `PATCH /api/admin/events/:eventId`（支持 `season`, `zone`, `name`, `venue`, `status`, `scoringRuleVersion`）
- `GET /api/admin/events/:eventId/levels`
- `POST /api/admin/levels`
- `PATCH /api/admin/levels/:id`
- `DELETE /api/admin/levels/:id`

### 4.4 队伍与队徽
- `GET /api/admin/events/:eventId/teams`
- `POST /api/admin/teams`（可自动生成 `team_key` 如 `t14`）
- `PATCH /api/admin/teams/:teamId`（支持 `name`, `code`, `school`, `shortName`, `color`, `seed`, `status`, `logoUrl`）
- `DELETE /api/admin/teams/:teamId`（支持软停用 `status='inactive'` 或无关联时删除；若存在比赛引用建议返回 `409` 或支持 `?soft=1` 停用）
- `POST /api/admin/teams/:teamId/logo`
  - 支持 JSON：`{ filename, mimeType, dataBase64 }`（允许带或不带 `data:image/...;base64,` 前缀）
  - 支持类型：`image/png`, `image/jpeg`, `image/webp`, `image/svg+xml`, `image/gif`
  - 最大大小：`2MB`（解码后字节数校验）
  - 存储到 `data/uploads/logos/team-<teamId>-<timestamp>.<ext>`，更新 `teams.logo_url = '/uploads/logos/...'`，写审计日志
  - 返回：`200 { ok: true, logoUrl, team }`

### 4.5 赛程、结果、18 项明细与拓扑
- `GET /api/admin/events/:eventId/matches`（支持 `?stage=TRAINING|SWISS|KO&date=12-27&status=`）
  - 每项包含：`dbId`, `matchCode`, `stageCode`, `dateKey`, `timeSlot`, `roundNo`, `matchNo`, `displayNo`, `boFormat`, `arena`, `bracketNodeId`, `bracketOrder`, `redTeamDbId`, `blueTeamDbId`, `redTeamKey`, `blueTeamKey`, `redName`, `blueName`, `redLogo`, `blueLogo`, `redPlaceholder`, `bluePlaceholder`, `status`, `result`（canonical 结果含 `redScore`, `blueScore`, `resultStatus`, `games`）, `redStats`, `blueStats`, `overrides`
- `POST /api/admin/matches`
- `PATCH /api/admin/matches/:matchId`
- `DELETE /api/admin/matches/:matchId`
- `PATCH /api/admin/matches/:matchId/status` `{ status }`（`upcoming` / `live` / `pending_review` / `finished`）
- `POST /api/admin/matches/:matchId/result`
  - 请求体：
    ```json
    {
      "redScore": 98,
      "blueScore": 62,
      "status": "finished",
      "resultStatus": "official",
      "games": ["98:62"],
      "redStats": {
        "simple_score": 20, "peg_score": 18, "step_score": 15, "vision_score": 45,
        "vision_level": 4, "golf_count": 3, "sandbag_count": 2, "energy_count": 1,
        "bonus_score": 0, "penalty_score": 0, "total_score": 98
      },
      "blueStats": { ... },
      "sourceRef": "admin",
      "reason": ""
    }
    ```
  - 行为：在事务中将旧 canonical 结果置为 `0`，插入新修订（`is_canonical = 1`），upsert `match_team_stats`（红蓝各一条），更新 `matches.status`，刷新/失效缓存，写入 `audit_log`。
  - 同时兼容 `redScore`/`blueScore` 未传 `redStats`/`blueStats` 时仅保存比分。
  - 响应：`200 { ok: true, matchId, resultId, version }`
- `GET /api/admin/events/:eventId/swiss-byes`
- `PUT /api/admin/events/:eventId/swiss-byes` `{ byes: [{ roundNo: 1, teamId: <dbId or teamKey> }] }`
- `GET /api/admin/events/:eventId/bracket-config`
- `PUT /api/admin/events/:eventId/bracket-config`（保存节点标题/顺序/边配置）
- `POST /api/admin/events/:eventId/generate-swiss-round`
  - 请求：`{ roundNo?: number, force?: boolean }`（`roundNo` 缺省时取“前序轮次已全部 `official` 的下一轮”）
  - 行为：依据当前瑞士轮正式积分榜（`points DESC → opponentScore DESC → diff DESC → scoreFor DESC → visionMaxLevel DESC → name ASC`）为目标轮次自动计算轮空与 6 场对阵：
    - 轮空：从未轮空过的队伍中选取当前排名最低者（若全部轮空过则取最低者），写入 `swiss_round_byes`。
    - 配对：剩余 12 队按积分/战绩分段回溯配对，优先避免与历史已交手对手重复对阵，并平衡红/蓝方场次；写入 `R{roundNo}-M1..M6` 的 `red_team_id`、`blue_team_id` 及对应 `bracket_node_id`，记录 `audit_log` 并刷新 `version`。
  - 返回：`200 { ok: true, roundNo, byeTeamId, byeTeamKey, byeTeamName, pairings: [...], version }`
- `POST /api/admin/events/:eventId/advance-ko`
  - 按当前瑞士轮正式积分榜前 8 名自动填充 `QF1`(1v8), `QF2`(4v5), `QF3`(2v7), `QF4`(3v6) 的红蓝队，并依据已正式完赛的 QF/SF 自动推进胜者到 SF/FIN、败者到 3RD。
  - 同时：当 `POST /api/admin/matches/:matchId/result` 保存 **KO 赛段** 的 `status === 'finished'` 且 `resultStatus === 'official'` 成绩时，后端自动将该场胜者/败者推进至下游比赛（QF1→SF1 红、QF2→SF1 蓝、QF3→SF2 红、QF4→SF2 蓝、SF1 胜→FIN 红、SF2 胜→FIN 蓝、SF1 败→3RD 红、SF2 败→3RD 蓝）。
  - 返回：`200 { ok: true, updatedMatches: [...], version }`

### 4.6 覆盖、重算与审计
- `GET /api/admin/events/:eventId/overrides`（支持 `?includeDeleted=1`）
- `POST /api/admin/overrides` `{ eventId, entityType, entityId, fieldPath, value, priority, validFrom, validTo, reason }`
- `DELETE /api/admin/overrides/:id`（软删除：`deleted_at = CURRENT_TIMESTAMP`，记录审计）
- `POST /api/admin/recompute` `{ eventId }` → `{ ok: true, eventId, inputHash, version, calculatedAt }`
- `GET /api/admin/audit`（查询参数：`eventId`, `entityType`, `limit=100`）

---

## 5. 静态路由规则
- `/uploads/*` → 从 `UPLOADS_DIR`（默认 `data/uploads/`）提供静态文件，严格校验规范化路径前缀防止目录穿越。
- `/admin`、`/admin/`、`/admin/*`（无文件扩展名）→ 返回 `public/admin.html`。
- `/`、`/index.html` → 返回 `public/index.html`。
- 其他静态文件 → 从 `public/` 提供，正确设置 Content-Type（含 `.html`, `.js`, `.mjs`, `.css`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.svg`, `.gif`, `.ico`, `.json`, `.woff2`）。
