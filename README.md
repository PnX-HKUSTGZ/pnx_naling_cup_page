# PnX 校内赛追踪平台

一个无需 Docker 的单体比赛追踪应用，提供赛程、比赛结果、积分榜、队伍关键数据和后台录入接口。

## 运行环境

- Node.js 22 或更高版本（当前开发环境使用 Node.js 24）
- Windows、Linux 或 macOS
- SQLite 使用 Node.js 内置 `node:sqlite`，无需单独安装数据库服务

## 启动

```bash
npm start
```

默认地址是 `http://localhost:3000`。首次启动会自动创建 `data/competition.db` 并写入演示赛事、12 支队伍、5 轮 30 场瑞士轮赛程和兑换等级。

也可以显式执行种子脚本

```bash
npm run seed
```

种子脚本具有幂等性，检测到已有赛事后不会重复插入。需要重新生成演示库时，先停止服务并删除 `data/competition.db`，再运行 `npm run seed`。

开发模式

```bash
npm run dev
```

## 页面

- `/` 赛事总览
- `/schedule` 赛程图和直播式列表
- `/standings` 队伍积分榜
- `/metrics` 队伍关键数据
- `/matches/:id` 比赛详情
- `/admin` 后台操作入口

## API

公开接口

- `GET /api/health`
- `GET /api/events`
- `GET /api/events/:eventId`
- `GET /api/events/:eventId/schedule?stage=&group=`
- `GET /api/events/:eventId/standings?stage=&group=`
- `GET /api/events/:eventId/metrics?stage=`
- `GET /api/matches/:matchId`

后台接口（当前版本使用轻量的 operator 字段，后续可接入登录和角色权限）

- `POST /api/admin/matches/:matchId/result`
- `POST /api/admin/matches/:matchId/exchange`
- `POST /api/admin/levels`
- `POST /api/admin/overrides`
- `POST /api/admin/recompute`
- `GET /api/admin/audit`

所有公开派生值由原始比赛结果、兑换记录、等级设置和有效覆盖计算得到。`calculation_cache` 只负责加速，不能作为事实来源。

## 前端构建

```bash
npm run build:web
```

构建产物会输出到根目录 `public/`，由同一个 Node 进程提供。

## 快速验收

启动服务后，在另一个终端执行

```bash
npm test
```

测试脚本会检查健康接口、赛事、赛程、积分榜、关键数据、比赛详情、结果录入、兑换录入、临时覆盖、重算和审计日志。

## 数据目录

- `data/competition.db` SQLite 数据库
- `server/schema.sql` 表结构
- `server/seed.js` 演示种子
- `reference/` 规则手册、赛程和队伍名单

运行时数据库、日志和构建产物已在 `.gitignore` 中排除。生产部署只需复制项目目录，安装 Node.js 后运行 `npm start`。建议定期备份 `data/competition.db`，重大规则变更前先复制一份数据库文件。

## 赛制说明

种子数据按当前校内赛资料建立，包含 12 支名单队伍和 5 轮瑞士轮。资料中存在“13 队”与名单“12 队”的冲突，正式发布前需在后台确认最终队伍数量并重新校验轮空与场次。

当前积分计算使用胜 2 分、平 1 分、负 0 分。正式比赛结果使用 `resultStatus=official` 才进入积分榜。比赛处于 live 或 pending_review 时只用于预览。

前端静态资源构建

```bash
npm run build:web
```

该命令将 React/Vite 构建结果输出到根目录 `public/`，由 Node 服务直接提供。

