# AGENTS.md

TripMap 是一个面向中国大陆旅行的攻略地图排程 Web 应用（**Next.js 16 App Router** + RSC/SSR + Native Route Handlers & Server Actions + Prisma 7 / PostgreSQL）。面向自部署熟人小圈子（邀请制多账号协作 + 脱敏公开只读分享），遵循 AGPL-3.0。离线 PWA 已移除，仅在线运行；保留 `public/sw.js` 以注销旧 Service Worker 并清理旧缓存。

## 常用命令

```bash
pnpm dev        # 本地开发（127.0.0.1:5173，Next.js dev）
pnpm build      # prisma generate && next build
pnpm start      # 启动生产构建（127.0.0.1:5173）
pnpm typecheck  # next typegen && tsc --noEmit
pnpm lint       # Biome 检查
pnpm lint:fix   # Biome 自动修复
pnpm test       # Node 原生测试（tests/*.test.mjs）
pnpm verify     # build && typecheck && lint && test
pnpm db:deploy  # 应用已提交的 Prisma 迁移（本地/独立测试库）
pnpm test:e2e   # pnpm build 后用本机 Chrome 运行浏览器回归
```

- 包管理器为 `pnpm`（`packageManager: pnpm@10.11.1`），Node 目标版本为 `26.x`（`engines.node`）。
- 改动后运行 `pnpm verify`；涉及页面交互时补充 `pnpm test:e2e`。生产部署执行 `pnpm build:vercel`，通过验证后才迁移数据库。
- 发现测试失败时，查明原因、修复并重新验证，包括改动前已存在的失败。保留测试覆盖和有效断言。遇到需要用户决定的取舍时，说明影响并询问用户。

## 项目结构

- `src/app/`：Next.js 16 App Router 路由树：
  - `layout.tsx` & `globals.css`：根布局（读取 `tripmap-theme` Cookie 做 SSR 主题一致化 + `Providers`）与 Tailwind v4 + HeroUI 样式入口。
  - `(auth)/login` & `(auth)/invite/[code]`：独立未登录 SSR 路由组，避免加载工作台、地图和管理端交互模块。
  - `(public)/s/[token]`：免登录公开只读分享页，RSC 使用 `projectPublicTrip` 白名单直出 + `generateMetadata` 动态 OG + 按需地图/克隆岛（保留攻略备注，分享前需核对内容）。
  - `(app)/`：鉴权保护路由组，未登录由服务端 `requireServerSession()` 直接 307 跳转 `/login`：
    - `page.tsx`：首页，仅查询轻量 `TripSummaryDTO` 列表，绝不下发所有行程完整 JSON。
    - `trip/[tripId]/layout.tsx`：单行程鉴权 + 统一 CSS 响应式 `TripShell`（桌面 `hidden lg:flex` 顶栏 + 移动 `lg:hidden` 顶/底栏，零 `useViewport` JS 分支）。
    - `trip/[tripId]/{plan,bookings,transports,lists,costs}/page.tsx`：SSR 深链入口；行程内 tab/pane/subview 切换由 `TripShell` 直接渲染对应交互岛并配合 History API（`pushState`/`replaceState`）实现零 RSC 往返即时切换（地图 `TripMapCanvas` 与 Recharts `CostsView` 通过 `next/dynamic(..., { ssr: false })` 懒加载）；`/map`、`/pool`、`/hotels` 重定向兼容旧深链。
  - `api/**`：原生 Web Standard Route Handlers（AI 流式对话、LLM、高德代理、交通与天气/汇率查询、城市封面、图片上传、行程快照保存、Passkey/OAuth 回调与公开分享图片代理）。
  - `uploads/[filename]/route.ts`：严格鉴权私有图片代理（`Cache-Control: private, no-store`）。
- `src/actions/`：Server Actions（`auth` / `trips` / `workspace` / `collaboration` / `shares` / `account`），按操作验登录态、角色权限与 Zod 校验，结合 DB 限流与 `revalidatePath`。
- `src/proxy.ts`：AI 爬虫 UA 拦截与 `/api/*` 非 GET 同源 Origin 校验。
- `src/components/`：页面交互岛与复用组件；所有使用 React hooks 或 `@heroui/react` 交互控件的组件必须标注 `'use client'`。
- `server/`：Web Standard 服务端核心与领域模块（`auth.ts`、`betterAuth.ts`、`oauth.ts`、`passkey.ts`、`rateLimit.ts`、`routeUtils.ts`、`nextAuth.ts`、`storage.ts`、`schemas.ts`、`tripCollaboration.ts`、`tripShare.ts`、`tripChanges.ts`、`microChange.ts`、`expenseChange.ts`、`cityCover.ts`、`services/{weather,exchange}.ts`）。相对导入统一使用 `.ts` 扩展名以同时兼容 Turbopack 与 Node 原生加载。
- `server/generated/prisma/`：Prisma 生成产物，**不要手改**，已被 gitignore 和 Biome 忽略。

## 约定与注意事项

- **RSC / Client 边界**：`@heroui/react` 基于 React Aria，交互控件必须放在 `'use client'` 组件内；页面主体内容、鉴权、脱敏、天气/汇率/摘要查询尽量留在 RSC。
- **API Key 安全**：`sanitizeConfigForClient` 对管理员也**绝不**回传纯服务端 API Key（`amapWebServiceKey`、`airlabsApiKey`、`aviationstackKey`、`llmApiKey`、`unsplashAccessKey`）明文，仅返回 `*Configured` 与 `*Hint`；保存时留空保留原值，仅显式传 `clear*Key` 才清空。只有浏览器高德 JS 地图必需的 `amapJsKey` / `amapSecurityCode` 下发给客户端。
- **安全与部署**：生产环境设置 `BETTER_AUTH_SECRET`、`APP_ORIGIN` 与首次初始化的 `APP_ACCESS_CODE`；不要提交 `.env` / `.env.local`。全站安全响应头、CSP、`productionBrowserSourceMaps: false` 与 noindex 在 `next.config.ts` 中维护；`vercel.json` 保留 `fluid: true`、`buildCommand` 与 AI 爬虫边缘拦截。
- **数据库迁移**：提交 `prisma/migrations` 中的新迁移，禁止改动已发布的迁移 SQL 或冻结基线；不要用 `db:push` 更新生产数据库。运行时优先连接池，迁移优先 `DIRECT_URL`；`pnpm verify` 本身不迁移。
- **私有上传**：绝不能把上传文件写入 `public/`，必须经 `/uploads/[filename]/route.ts` 鉴权返回；公开分享图片必须经 `/api/public/shares/[token]/image/[imageId]` 白名单校验。
- **代码风格**：Biome 只做 lint，formatter 关闭；遵循现有 2 空格缩进与单引号风格。
- **提交与推送**：使用 Conventional Commits 前缀（`feat` / `fix` / `chore` / `docs` / `style` / `refactor` / `test`）。每次完成代码改动并通过验证（`pnpm verify`，涉及页面交互时含 `pnpm test:e2e`）后，直接提交并 `git push` 到当前远端分支，除非用户明确要求暂不提交或仅做方案设计。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
