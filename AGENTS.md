# AGENTS.md

TripMap 是一个面向中国大陆旅行的攻略地图排程 Web 应用（React 前端 + Hono / Node HTTP API 层 + Prisma/PostgreSQL）。面向自部署熟人小圈子（邀请制多账号协作 + 脱敏公开只读分享），遵循 AGPL-3.0。

## 常用命令

```bash
pnpm dev        # 本地开发（127.0.0.1:5173，同时通过 Vite 中间件挂载 API）
pnpm build      # prisma generate && tsc -b && vite build
pnpm typecheck  # tsc --noEmit
pnpm lint       # Biome 检查
pnpm lint:fix   # Biome 自动修复
pnpm db:push    # 同步 Prisma schema 到数据库
```

- 包管理器为 `pnpm`（`packageManager: pnpm@10.11.1`），Node 需 `26.x`（与 Vercel 及 `@types/node` 对齐）。
- 改动后至少运行 `pnpm typecheck`、`pnpm lint` 与 `pnpm build` 验证。
- `pnpm test` 运行 `tests/*.test.mjs` 中的回归测试，使用 Node `26.x` 直接加载 TypeScript。

## 项目结构

- `src/App.tsx`：路由（`react-router`，`/`、`/trip/:tripId/*`、`/invite/:code` 与免登录公开分享 `/s/:token`）与视图懒加载入口。
- `src/components/`：页面与弹窗组件。通用控件直接从 `@heroui/react` 导入，`src/components/ui/` 封装项目共用的弹窗、确认操作与选择器。
- `src/services/`：前端 API 调用与外部服务封装；`src/types/trip.ts` 为核心数据类型。
- `server/apiHandler.ts`：唯一的 Hono API 路由入口，按域挂载 `server/routes/*`（含公开只读分享 `shares.ts` 与鉴权后核心/外部代理路由）；`server/schemas.ts` 为 Zod 校验 schema；`server/storage.ts` 为数据读写；`server/auth.ts` + `server/betterAuth.ts` + `server/authRoutes.ts` 负责 Better Auth / Passkey / OAuth 与邀请体系；`server/tripCollaboration.ts` 与 `server/tripShare.ts` 负责协作与公开分享脱敏投影；`server/rateLimit.ts` 为限流。
- `server/apiPlugin.ts`：在 Vite dev 中挂载 `apiHandler`；`api/index.ts` 为 Vercel Serverless 入口。
- `server/generated/prisma/`：Prisma 生成产物，**不要手改**，已被 gitignore 和 Biome 忽略。

## 约定与注意事项

- **API 变更**：路由和参数校验集中在 `server/apiHandler.ts` + `server/schemas.ts`，所有响应统一带上安全响应头；修改请求体/查询参数时用 Zod 校验。
- **数据模型**：变更 `prisma/schema.prisma` 后运行 `pnpm db:push`；后端使用 Prisma 7 的 `prisma-client` 生成器与 `@prisma/adapter-pg`。
- **安全**：生产环境必须设置 `BETTER_AUTH_SECRET`、`APP_ORIGIN` 与首次初始化的 `APP_ACCESS_CODE`；不要提交 `.env` / `.env.local`，不要打印或明文返回任何 API Key；公开只读分享接口必须严格白名单脱敏，严禁裸开 `/uploads/*`。
- **前端**：路径别名 `@/*` → `src/*`；样式使用 Tailwind CSS v4，禁止随手引入未经确认的重型 UI 依赖；新弹窗等非首屏组件按现有方式 `lazy()` 加载。
- **代码风格**：Biome 只做 lint，formatter 关闭；遵循现有 2 空格缩进与单引号风格。
- **部署**：`vercel.json` 已包含 `/api/*`、`/uploads/*` 与 SPA fallback 重写及 CSP/HSTS 等安全头，改动时保持三者一致。
- **提交**：使用 Conventional Commits 前缀（`feat` / `fix` / `chore` / `docs` / `style` / `refactor`）；用户通常期望验证后自动 commit 并 push。
