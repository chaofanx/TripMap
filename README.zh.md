# TripMap · 旅行攻略地图排程助手

[English](./README.md) | 简体中文

![TripMap 封面横幅](./docs/images/hero.jpg)

面向中国大陆旅行（单城游 / 多城联游）的「攻略转地图可视化排程」Web 应用。支持地图排程、住宿与交通管理、多人协作、记账分账和 AI 辅助规划。

> **定位说明**：面向**自部署熟人小圈子**（邀请制多账号、按行程授权协作、可撤销的公开只读分享、管理员统一配置服务密钥），适合部署在自己的 Vercel + PostgreSQL 上，支持 **Passkey（面容/指纹）**、**GitHub / Google 第三方登录** 与 **一次性邀请/找回链接**。

## 核心功能

![TripMap 地图可视化排程工作台示意](./docs/images/overview.jpg)

- **多城市联游（1～5 城）**：支持单城深度游或跨城联游（如潮汕、闽南、东北、滇西北等），支持多城并行 POI 搜索、按城切换地图视野以及跨城高铁 / 飞机弧线连线。
- **拖拽排程与自动连线**：候选地点池 + 按天日程表（Day 1 / Day 2 ...）拖拽排序，自动计算相邻节点间的距离与耗时（驾车/打车、公交地铁、步行、高铁/飞机），并给出每日游玩与通勤强度的“防特种兵”提示。
- **攻略批量识点**：粘贴单城或跨城攻略文本，批量提取地名并按城市上下文定位；支持景点、酒店、机场车站、美食、拍照点 5 类图标及「必去 / 备选」状态。
- **住宿同屏对比与开销统计**：支持多家备选酒店同屏开启 1km / 3km / 5km 距离参考圈对比位置，记录连住/换酒店与行李寄存备注，一键设为当日出发/返回点，并汇总住宿、交通、门票大致预算。
- **航班与高铁查询**：支持航班与车次查询、订单文本解析及关联行程。查询不可用时提供参考估算，实际时刻以承运方为准。
- **AI 助手（可选）**：接入兼容 OpenAI Responses API 的大模型服务。整趟行程共用一个助手面板，切换页面不丢对话；它会读取当前页面，可跳转到其他页面，补全某天空档、按 Plan B 调整剩余行程、从攻略或截图提取地点/交通/预订、生成清单。所有改动先以预览卡片展示，确认后才写入。
- **协作与账本**：同行成员可参与地点投票、到达标记与行程编辑；支持多币种费用、分摊和结算、预订关联记账、分组清单及预约日历提醒（ICS）。
- **分享、导出与移动端体验**：可撤销的公开只读分享（`/s/:token`）、PNG 长图、A4 打印/另存 PDF、Markdown 复制与 JSON 备份/导入。移动端支持编辑，使用底栏切换地图、候选地点池、日程、费用等视图，与 `/trip/:id/:section` 路径同步。TripMap 需要联网，不提供离线 PWA。

## 技术栈

- **应用框架**：Next.js 16 App Router（RSC/SSR、Route Handlers、Server Actions）+ React 19 + TypeScript。
- **界面与地图**：Tailwind CSS v4 + HeroUI v3 + Lucide + Leaflet（高德瓦片 / JS API）+ `html-to-image`。
- **服务端**：Better Auth、Zod 请求校验、OpenAI SDK / AI SDK，按 IP 的数据库共享限流。
- **数据库**：PostgreSQL + Prisma 7（`prisma-client` 生成器 + `@prisma/adapter-pg`，存储行程、系统配置与上传截图）
- **代码质量与观测**：TypeScript + Biome；Vercel Web Analytics 与 Speed Insights（是否收集由部署配置决定）。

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

复制 `.env.example` 为 `.env.local`，填写数据库连接与初始化配置：

```bash
cp .env.example .env.local
```

环境变量说明：

| 变量名 | 必填 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` / `DATABASE_URL_POOLED` | 至少一个 | PostgreSQL 连接；运行时优先使用连接池 URL，也兼容 `POSTGRES_URL`、`PRISMA_DATABASE_URL` |
| `DIRECT_URL` | 否 | 迁移专用直连 URL；也支持 `DATABASE_URL_UNPOOLED`、`POSTGRES_URL_NON_POOLING`，使用连接池时建议配置直连 |
| `APP_ACCESS_CODE` | 首次初始化必填（生产） | 仅在首次创建管理员账号时用于校验部署者身份，防陌生人抢注；初始化后日常登录不再使用口令 |
| `BETTER_AUTH_SECRET` | 生产必填 | 使用 `openssl rand -hex 32` 独立生成，所有实例使用相同的值。开发时缺省则重启后会话失效 |
| `APP_ORIGIN` | 生产设置 | 站点公开地址，如 `https://tripmap.example.com`；用于来源校验、OAuth 和 Passkey。Vercel 可回退至部署域名；如设置 `BETTER_AUTH_URL`，它优先于此变量 |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_RP_NAME` | 否 | 通行密钥（Passkey）域名与显示名（默认使用站点域名和 TripMap 名称） |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | 否 | 配置后为已绑定账号开通 GitHub 登录/绑定（回调地址：`{APP_ORIGIN}/api/auth/callback/github`） |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 否 | 配置后为已绑定账号开通 Google 登录/绑定（回调地址：`{APP_ORIGIN}/api/auth/callback/google`） |
| `ALLOW_UNAUTHENTICATED` | 否 | 设为 `true` 时允许生产环境在无 `APP_ACCESS_CODE` 下完成首次管理员初始化（不建议公开部署使用） |

### 3. 初始化数据库表结构

```bash
pnpm db:deploy
```

### 4. 启动开发服务器

```bash
pnpm dev
```

浏览器访问 `http://127.0.0.1:5173`，首次访问按页面提示创建管理员。测试 Passkey 时请统一使用 `http://localhost:5173`，避免切换域名导致凭证不匹配。

## 部署到 Vercel

1. 将本仓库 Fork 或导入到 Vercel。
2. 在 Vercel 项目中配置 PostgreSQL 连接变量。运行时可用连接池 URL，迁移建议使用 `DIRECT_URL` 直连。
3. 设置 `APP_ACCESS_CODE`（首次初始化）、`BETTER_AUTH_SECRET` 和 `APP_ORIGIN`。
4. Vercel 执行 `pnpm build:vercel`。应用构建、类型检查、Biome 和回归测试全部通过后，仅生产环境会运行 `prisma migrate deploy`。检查或迁移失败时不会发布新版本。
5. Preview 不会自动迁移数据库；本地或独立测试库使用 `pnpm db:deploy`。新迁移须兼容仍在运行的上一版应用，Vercel 回滚不撤销数据库变更。

### 旧版升级（仅已有旧库时）

- 先备份 PostgreSQL，再升级。旧认证版本需先在过渡提交 `6f83390` 完成密码登录并重新绑定第三方账号与通行密钥，确认 Better Auth 登录正常后，再升级到移除旧认证结构的版本。
- 原先通过 `db push` 创建的数据库，仅在表结构与 `0000_baseline` 完全一致时登记迁移基线；失败请检查 `pnpm exec prisma migrate status` 及结构差异，切勿重置旧库。空库会按顺序应用迁移。

## 服务配置（可选）

管理员打开 **「账号设置 → 服务配置」**，按需填写密钥并测试连接：

- **高德地图**：Web 服务 Key 用于服务端 POI 搜索、逆地理编码、天气及路线查询；选填 Web 端 JS API Key 和安全密钥，用于浏览器 SDK 搜索与定位。未配置时可尝试 Nominatim 搜索或内置城市坐标，路线时长为估算。
- **航班时刻**：选填 AirLabs 或 Aviationstack API Key；查询结果为计划时刻，实际以航司为准。
- **LLM 模型**：配置兼容 OpenAI Responses API 的 `base_url`、`api_key` 与模型（`/v1/models`、`/v1/responses`）。助手需要流式输出和函数调用；小票、车票等结构化识别需要 JSON 模式，截图识别还需图片输入能力。
- **联网搜索**：在「LLM 模型」选填[百度千帆搜索 API Key](https://cloud.baidu.com/doc/qianfan/s/nmweljpt3)。可在助手中查攻略，或从当日设置打开「发现附近活动」「行程巡检」。补全空档时助手也会尝试联网核对活动和景区公告。搜索词可能包含城市、日期和景点名，所有成员共用额度，逐站巡检可能产生多次调用。请对照来源确认场次、预约和临时变更。
- **Jev 智能判断（System One）**：在「LLM 模型」下的 Jev 设置中填写独立的 [TypeSafe 密钥](https://console.typesafe.ai/)。默认地址为 `https://api.typesafe.ai/v1`，模型为 `jev-1.16.0`。可手填模型名称和兼容 [System One](https://docs.typesafe.ai/api/system-one) 的 HTTPS 基础地址，系统自动追加 `/systemone`。更换地址时请重新填写或清除密钥。所有成员共用额度：
  - **文本能力（配置密钥后默认开启）**：账单分类与一键重分类（`Choice` + 伴生 `Noul` 拒识）、账单导入语义查重与预订关联提示、批量导入与 AI 排程 POI 候选消歧及 OSM 回退类别修正、每日日程风险静默核查（结果哈希缓存，并入站点风险徽章）、联网搜索/活动发现/景区巡检的结果筛选与风险标签（在仅配置千帆搜索 + Jev、未配置 LLM 时提供零 LLM「快速巡检」弹窗）、公开分享备注隐私自检（本地正则 + Jev `Noul`，仅提醒不阻断）、城市封面候选元数据评分（`Score`），以及小票识图分类校准。账单与查重仅发送去除链接、邮箱和 6 位以上号码后的脱敏文本（仍可能含个人姓名）；分享自检最多发送 40 条公开备注。
  - **实验性图像与 Box 定位（默认关闭）**：勾选「启用实验性图像与 Box 定位（Danger-Zone）」后，请求将携带 `TypeSafe-Danger-Zone-Images: true`（需 Jev 1.14+，失败或网关不支持时自动静默降级），用于小票预筛（`Images + Noul`）、金额/日期核对与缩略图区域框高亮（`Images + Box + Noul`），以及城市封面实图评分（`Images + Noul + Score`）。
- **封面图**：默认尝试维基百科 / Wikimedia；选填 Unsplash Access Key，之后回退至高德 POI 或默认占位图。

服务端密钥存储在数据库，前端仅显示是否配置和提示；高德浏览器 SDK 所需的 JS Key、安全密钥例外。第三方额度与访问条件以服务商为准。

## 安全提示

- 本项目采用**熟人邀请制账号体系**：首次访问创建管理员账号（自动接管原有 `default` 工作区历史行程），之后由管理员在右上角账号菜单中生成一次性邀请链接发给熟人；未获授权的成员不能访问他人的私有行程；站点成员可以通过同行邀请加入指定行程。
- 支持 **Passkey（面容/指纹）**、**GitHub / Google OAuth** 与 **密码兜底**，并支持管理员为忘记密码的成员一键发送 24 小时一次性快捷登录链接。
- 生产环境在首次初始化管理员前需设置高强度 `APP_ACCESS_CODE`，切勿将 `.env` / `.env.local` 提交到版本库。
- 图片上传接口（`/api/upload`）将图片存储在 PostgreSQL `UploadedFile` 表中，单张二进制图片上限 4 MiB。仅上传者和关联行程的成员可直接读取。私有图片响应不缓存；分享中选中的已上传地点攻略图通过受控代理读取，不直接暴露 `/uploads/*`。
- 后端对登录、LLM、上传、保存配置及第三方 API 代理等接口通过 PostgreSQL 在各实例间共享按 IP 的固定窗口限流计数（见 `server/rateLimit.ts`），全站安全响应头由 `next.config.ts` 设置，API 鉴权与缓存规则由服务端处理。
- 公开分享保留路线、地点和日程备注；不包含真实账单、预订记录、同行账号等私有字段。持链接者可访问，请先检查备注和所选图片是否适合公开。
- 启用 AI 后，相关行程上下文及你提交的文本/图片会发送给配置的模型服务，请勿提交不必要的敏感信息。启用访问统计前请核对分享/邀请 URL 等敏感路径的采集范围。

## 好用旅记联动（可选）

需要在部署端设置 `USEFUL_TRAVELOGUE_API_URL` 为受信任的新版 UsefulTravelogueServer HTTPS API 基础地址（末尾为 `/api/v1`；仅本地非生产环境允许 HTTP 回环地址）。完成对应数据库迁移后，行程创建者可在 **费用 → 好用旅记** 中主动生成 5 分钟有效的二维码，由微信小程序账本创建者扫码并确认；也可使用小程序账本创建者生成的一次性授权码备用。关联后可手动同步已确认的停靠点。两边的出行起止日期必须一致。

同步只发送行程名称、日期、已排定地点名称/地址、GCJ-02 经纬度、时段、HH:mm 开始时间（明确时间段只保留起始时间）和日内顺序，不发送攻略备注、预订图片、消费或同行人数据。候选地点不会导入；已同步停靠点按稳定编号更新，不会自动删除账本日程，移除的行程项需在小程序手动检查。TripMap 账本仍可独立使用。

二维码在本地生成，只包含扫描短码，不包含查询凭证或关联令牌。关闭弹窗只停止轮询，不取消扫码授权，重新打开可恢复状态。切换授权码方式或删除行程前需完成或取消扫码关联。扫码过期后请先核对最终状态；若原服务不可达，应在小程序确认未关联或已撤销后再解除本地扫码。

授权凭证保存在服务端独立表中，不随分享、导出或复制行程传播；请保护数据库访问权限。解除关联不会删除已同步的数据。更换服务地址前请先撤销全部旧关联；服务地址变化后，旧凭证绝不会发送到新服务。删除已关联行程前需要解除关联。

可运行 `pnpm build && pnpm test:e2e:travelogue` 检查本地浏览器联动流程；需要 OpenSSL 和 Chrome（或配置 `CHROMIUM_EXECUTABLE`），只使用本地模拟服务器与独立测试库。

## 常用脚本

```bash
pnpm dev        # 启动 Next.js 开发服务器（包含 Route Handlers）
pnpm build      # 生成 Prisma Client 并构建 Next.js 应用
pnpm start      # 运行本地生产构建
pnpm typecheck  # 生成 Next.js 类型并执行 TypeScript 检查
pnpm test       # 运行回归测试（node --test tests/*.test.mjs，需 Node 26.x）
pnpm test:e2e   # 先执行 pnpm build，再用本机 Chrome 测试工作台（占用 5187 端口，使用独立内存数据库）
pnpm lint       # 使用 Biome 检查代码（biome lint .）
pnpm lint:fix   # 自动修复可修复的 lint 问题
pnpm verify     # 构建 → 类型检查 → lint → 回归测试
pnpm db:deploy  # 应用已提交的数据库迁移
```

## 许可证

[AGPL-3.0](./LICENSE)
