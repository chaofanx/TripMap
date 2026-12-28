# TripMap · 旅行攻略地图排程助手

[English](./README.md) | 简体中文

![TripMap 封面横幅](./docs/images/hero.jpg)

面向中国大陆旅行（单城游 / 多城联游）的「攻略转地图可视化排程」Web 应用。支持 1～5 个目的地城市联游、高德 GCJ-02 地图标点与路线估算、酒店同屏对比、航班/高铁信息关联、AI 辅助排程以及每日行程长图导出。

> **定位说明**：面向**自部署熟人小圈子**（邀请制多账号协作 + 行程按人隔离 + 脱敏公开只读分享 + 地图/AI 密钥管理员统一共享），适合部署在自己的 Vercel + PostgreSQL 上，支持 **Passkey（面容/指纹）**、**GitHub / Google 第三方登录** 与 **一次性邀请/找回链接**。

## 核心功能

![TripMap 地图可视化排程工作台示意](./docs/images/overview.jpg)

- **多城市联游（1～5 城）**：支持单城深度游或跨城联游（如潮汕、闽南、东北、滇西北等），支持多城并行 POI 搜索、按城切换地图视野以及跨城高铁 / 飞机弧线连线。
- **拖拽排程与自动连线**：候选地点池 + 按天日程表（Day 1 / Day 2 ...）拖拽排序，自动计算相邻节点间的距离与耗时（驾车/打车、公交地铁、步行、高铁/飞机），并给出每日游玩与通勤强度的“防特种兵”提示。
- **攻略批量识点**：粘贴单城或跨城攻略文本，批量提取地名并按城市上下文定位；支持景点、酒店、机场车站、美食、拍照点 5 类图标及「必去 / 备选」状态。
- **住宿同屏对比与开销统计**：支持多家备选酒店同屏开启 1km / 3km / 5km 距离参考圈对比位置，记录连住/换酒店与行李寄存备注，一键设为当日出发/返回点，并汇总住宿、交通、门票大致预算。
- **航班与高铁查询**：支持航班号时刻查询（可选 AirLabs / Aviationstack）与车次查询，关联到行程首尾或跨城节点。
- **AI 助手（可选）**：接入兼容 OpenAI Responses API 的大模型服务。整趟行程共用一个助手面板，切换页面不丢对话；它会读取当前页面，可跳转到其他页面，补全某天空档、按 Plan B 调整剩余行程、从攻略或截图提取地点/交通/预订、生成清单。所有改动先以预览卡片展示，确认后才写入。
- **分享、导出与移动端体验**：支持生成脱敏的公开只读分享链接（`/s/:token`），以及导出每日行程单长图（PNG）、Markdown 文本与 JSON 备份/导入；移动端提供独立底栏工作台，支持行程编辑、地图选点、记账分账、交通、预订与清单管理，并与 `/trip/:id/:section` 路径路由同步。

## 技术栈

- **前端**：React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + React Router 8 + HeroUI v3 + Lucide + Zod + Leaflet（高德瓦片 / JS API）+ `html-to-image`
- **后端**：共享 Hono 5 / Node HTTP 处理层（同时挂载于 Vite 开发中间件与 Vercel Serverless Function `api/index.ts`），集成 Better Auth、Zod 请求校验并内置按 IP 速率限制
- **数据库**：PostgreSQL + Prisma 7（`prisma-client` 生成器 + `@prisma/adapter-pg`，存储行程、系统配置与上传截图）
- **代码质量**：TypeScript + Biome（lint，`biome.json`）

## 快速开始（本地开发）

### 环境要求

- Node.js `26.x`（与 Vercel、`@types/node` 及直接加载 TypeScript 的测试一致）
- `pnpm`（项目声明为 `pnpm@10.11.1`）
- 一个 PostgreSQL 数据库（可使用本地 PostgreSQL、Prisma Postgres、Neon 或 Supabase）

### 1. 安装依赖

```bash
pnpm install
```

### 2. 配置环境变量

复制 `.env.example` 为 `.env.local` 并填入数据库连接串与访问口令：

```bash
cp .env.example .env.local
```

环境变量说明：

| 变量名 | 必填 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | 是 | PostgreSQL 连接字符串 |
| `DATABASE_URL_POOLED` | 否 | 连接池 URL（Serverless 环境优先使用） |
| `APP_ACCESS_CODE` | 首次初始化必填（生产） | 仅在首次创建管理员账号时用于校验部署者身份，防陌生人抢注；初始化后日常登录不再使用口令 |
| `BETTER_AUTH_SECRET` | 生产必填 | 使用 `openssl rand -hex 32` 独立生成，所有实例使用相同的值。开发时缺省则重启后会话失效 |
| `APP_ORIGIN` | 生产建议显式设置 | 站点公开地址，如 `https://tripmap.example.com`，用于校验请求来源、OAuth 和 Passkey。仅 Vercel 可回退到当前部署域名 |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_RP_NAME` | 否 | 通行密钥（Passkey）域名与显示名（缺省时自动使用站点域名） |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | 否 | 配置后自动开启 GitHub 一键登录/绑定（回调地址：`{APP_ORIGIN}/api/auth/callback/github`） |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 否 | 配置后自动开启 Google 一键登录/绑定（回调地址：`{APP_ORIGIN}/api/auth/callback/google`） |
| `ALLOW_UNAUTHENTICATED` | 否 | 设为 `true` 时允许生产环境在无 `APP_ACCESS_CODE` 下完成首次管理员初始化（不建议公开部署使用） |

### 3. 初始化数据库表结构

```bash
pnpm db:deploy
```

### 4. 启动开发服务器

```bash
pnpm dev
```

浏览器访问 `http://127.0.0.1:5173` 即可使用。

## 部署到 Vercel

1. 将本仓库 Fork 或导入到 Vercel。
2. 在 Vercel 项目中绑定或填入 PostgreSQL 数据库连接变量（`DATABASE_URL` / `DATABASE_URL_POOLED`）。
3. 设置 `APP_ACCESS_CODE`、`BETTER_AUTH_SECRET` 和 `APP_ORIGIN`。从旧认证版本升级时，先备份数据库，在过渡版本 `6f83390` 完成密码登录并重新绑定第三方账号和通行密钥。确认所有用户均可通过 Better Auth 登录后，再部署当前版本并同步数据库。当前版本会移除旧认证表和旧密码字段。
4. Vercel 执行 `pnpm build:vercel`。应用构建、类型检查、Biome 和回归测试全部通过后，仅生产环境会运行 `prisma migrate deploy`。检查或迁移失败时不会发布新版本。
5. 首次升级前请备份数据库。对于以前通过 `db push` 创建的库，部署脚本仅在表结构与 `0000_baseline` 完全一致时登记基线。若检查失败，请运行 `pnpm exec prisma migrate status` 并核对差异，保留原有数据。空库会直接应用全部迁移。
6. 本地或独立测试库使用 `pnpm db:deploy`。新迁移应兼容仍在运行的上一版应用。回滚 Vercel 版本不会撤销数据库变更。

## 应用内 API Key 配置（可选但推荐）

进入应用右上角 **「API 数据源」**，按需配置以下密钥（均保存在你自己的数据库中）：

- **高德地图（推荐）**：
  - **Web 服务 Key**：用于服务端高德 POI 精准搜索、逆地理编码及驾车/步行/公交路线耗时计算（未配置时搜索会回退到 OpenStreetMap Nominatim）。
  - **Web 端 JS API Key + 安全密钥**（可选）：用于在浏览器端兜底高德 JS SDK 搜索与定位。
- **LLM 模型（可选）**：填写兼容 OpenAI Responses API（`/v1/models`、`/v1/responses`）的 `base_url`、`api_key` 与模型名称，开启 AI 助手（模型需支持流式输出与函数调用；小票与火车票识别另需支持 JSON 模式）。`api_key` 仅保留在后端数据库，不会明文返回前端。
- **航班查询（可选）**：填写 AirLabs 或 Aviationstack 免费 API Key，用于输入航班号自动获取起降时间与航站楼。

## 安全提示

- 本项目采用**熟人邀请制账号体系**：首次访问创建管理员账号（自动接管原有 `default` 工作区历史行程），之后由管理员在右上角账号菜单中生成一次性邀请链接发给熟人；成员之间行程数据隔离，高德/航班/AI 密钥由管理员统一配置共享（普通成员不可查看或修改后端密钥）。
- 支持 **Passkey（面容/指纹）**、**GitHub / Google OAuth** 与 **密码兜底**，并支持管理员为忘记密码的成员一键发送 24 小时一次性快捷登录链接。
- 生产环境在首次初始化管理员前需设置高强度 `APP_ACCESS_CODE`，切勿将 `.env` / `.env.local` 提交到版本库。
- 图片上传接口（`/api/upload`）将图片存储在 PostgreSQL `UploadedFile` 表中，单张二进制图片上限 4 MiB。仅上传者和关联行程的成员可直接读取。在线访问时重新校验权限，离线凭证最多缓存 24 小时。公开只读分享接口（`/s/:token`）经过严格白名单脱敏，不会直接裸露 `/uploads/*`。
- 后端对登录、LLM、上传、保存配置及第三方 API 代理等接口通过 PostgreSQL 在各实例间共享按 IP 的固定窗口限流计数（见 `server/rateLimit.ts`），并由 `vercel.json` 与 API 响应统一设置 CSP、HSTS、X-Frame-Options、X-Content-Type-Options 等安全响应头。

## 常用脚本

```bash
pnpm dev        # 启动本地开发服务（含 API 中间件）
pnpm build      # 生成 Prisma Client、类型检查并构建前端产物
pnpm typecheck  # 仅执行 TypeScript 类型检查
pnpm test       # 运行回归测试（node --test tests/*.test.mjs，需 Node 26.x）
pnpm test:e2e   # 先执行 pnpm build，再用本机 Chrome 测试工作台（占用 5187 端口，使用独立内存数据库）
pnpm lint       # 使用 Biome 检查代码（biome lint .）
pnpm lint:fix   # 自动修复可修复的 lint 问题
pnpm verify     # 按部署顺序运行检查、测试和构建
pnpm db:deploy  # 应用已提交的数据库迁移
```

## License

[AGPL-3.0](./LICENSE)
