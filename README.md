# PnX 2027 纳灵杯 · 校内赛追踪平台

一个零第三方 npm 依赖的 Node.js + SQLite 单体比赛追踪应用，支持本地运行与 Docker 容器部署，提供深海蓝毛玻璃风格的公开赛程站与同风格管理后台。

## 目录结构

- `public/`：公开前台（`/`）与同风格管理后台（`/admin`），零构建原生模块化静态资源
  - `index.html`：树状赛程表（适应性训练 / 瑞士轮 / 淘汰赛）、赛程表（三日切换）、队伍积分榜（真实 Buchholz 对手分）、关键数据榜单（6 组 18 项指标）
  - `admin.html`：工作台、比赛录分与 18 项明细录入、赛程拓扑与一键推进八强、队伍与队徽上传、规则与等级、临时覆盖与审计日志
- `server/`：Node.js 24 原生 HTTP + `node:sqlite` 后端服务（鉴权、实时派生计算、队徽上传、审计与缓存）
- `docs/api-contract.md`：前后端共享接口与数据口径契约
- `reference/rm27/`：本届（RM27）赛事资料（规则手册、13 队名单、赛程 PDF），便于按届归档（如后续 `reference/rm28/`）
- `data/`：运行时 SQLite 数据库与上传队徽目录（已由 `.gitignore` 排除，Docker 通过卷持久化）

## 环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3000` | 服务监听端口 |
| `ADMIN_USERNAME` | `admin` | 默认初始化管理员账号 |
| `ADMIN_PASSWORD` | `pnx2027admin` | 默认初始化管理员密码（后台会提示修改默认密码） |
| `DB_FILE` | `data/competition.db` | SQLite 数据库文件路径 |
| `UPLOADS_DIR` | `data/uploads` | 上传静态文件根目录（队徽存入 `logos/` 子目录） |
| `TZ` | `Asia/Shanghai` | 时区 |

## 本地运行

需要 Node.js 22+（推荐 Node.js 24）：

```bash
npm start
```

开发模式：

```bash
npm run dev
```

独立执行种子初始化（幂等）：

```bash
npm run seed
```

自动化冒烟测试（使用隔离测试库与临时上传目录）：

```bash
npm test
```

## Docker 部署

容器内部监听 `3000`，默认映射宿主机 `6054` 端口（对接 FRP 公网域名 `https://competition.hkustgzpnx.com/`）：

```bash
mkdir -p data/uploads/logos
docker compose up -d --build
```

查看状态与健康检查：

```bash
docker compose ps
curl http://127.0.0.1:6054/api/health
```

## 核心计算与数据规则

- 适应性训练（`12-27`，13 场 BO1）不计入瑞士轮积分榜。
- 瑞士轮（`12-28`，5 轮 30 场 BO1 + 轮空）仅统计 `result_status = 'official'` 的比赛：胜 2 分、平 1 分、负 0 分；轮空队伍在当轮存在正式完赛场次时计 1 分（不计净胜分）。
- **对手分**采用真实 Buchholz 口径（已正式完赛对手的瑞士轮总积分之和）。
- 默认排序：`积分 DESC → 对手分 DESC → 净胜分 DESC → 累计得分 DESC → 视觉最高等级 DESC → 队名 ASC`。
- 18 项关键数据指标均由后端从 `match_team_stats`（`official` 场次）实时聚合计算，所有手动覆盖通过软删除实现可撤销。
