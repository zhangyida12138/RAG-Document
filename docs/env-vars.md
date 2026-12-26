> 本地开发优先使用 [MySQL Compose 启动说明](../README.md)。npm run local 自动生成 MYSQL_PASSWORD、MYSQL_PORT（默认 3307）和 SESSION_SECRET。库名与用户名均为 ragdoc。显式 DATABASE_URL（mysql:// 或 postgres://）优先，仅在两种配置均缺失时使用内存。以下手动示例保留 PostgreSQL 用法。

# 环境变量清单与 `.env` 使用说明

> 依据本轮实际读到的代码：`apps/server/src/config.ts:66-100`（`loadConfig`）、`apps/server/src/scripts/migrate.ts`、`apps/web/vite.config.ts`。
>
> 仓库根目录已提供可直接复制的模板：`.env.example`（`Copy-Item .env.example .env`）。
> 全仓检索 `process.env` / `import.meta.env` / `Bun.env` 的读取点，除此之外没有别的环境变量。

## 1. 变量清单

| 变量 | 读取方 | 默认值 | 必填 | 示例 |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | `apps/server/src/config.ts:67` | `development` | 否 | `development` |
| `PORT` | `config.ts:82` | `3000` | 否 | `3000` |
| `MYSQL_PORT` | Compose、服务端 | 3307 | 否 | 3307 |
| `MYSQL_PASSWORD` | Compose、服务端 | 首次自动生成 | 本地 MySQL 必填 | 不要写入 Git |
| `ADMIN_USER_ID` | 服务端 | 空，关闭后台 | 否 | 已有用户 UUID |
| `OAUTH_CLIENTS` | 服务端、生产 Compose | `[]` | 否 | 公开客户端 JSON 数组，可按应用限制 `services` 和 `scopes`，见[接入指南](agent-integration.md)。首个 `ALLOWED_ORIGINS` 用作签发方与原文地址 |
| `DATABASE_URL` | `config.ts:85`、`scripts/migrate.ts` | 空（优先使用 MYSQL_PASSWORD） | 否（生产持久化必填） | `postgres://ragdoc:ragdoc@127.0.0.1:5432/ragdoc` |
| `SESSION_SECRET` | `config.ts:70-74` | 开发固定值 `dev-session-secret-do-not-use-in-production` | **生产必填** | 32 字节随机串 |
| `CSRF_SECRET` | `config.ts:75` | `"<SESSION_SECRET>:csrf"` | 否 | 32 字节随机串 |
| `ALLOWED_ORIGINS` | `config.ts:77` | `http://localhost:5173,http://localhost:3000` | 否 | 同上 |
| `COOKIE_SECURE` | `config.ts:89` | 生产 `true` / 开发 `false` | 否 | `false` |
| `TRUST_PROXY` | `config.ts:90` | `false` | 否 | `false` |
| `SESSION_TTL_DAYS` | `config.ts:79` | `7` | 否 | `7` |
| `RAGDOC_SERVER_ORIGIN` | `apps/web/vite.config.ts`（Vite 开发代理） | `http://127.0.0.1:3000` | 否 | `http://127.0.0.1:3000` |

取值规则（`config.ts:41-64`）：

- 空串等于未设置（`readString` 会 `trim` 后判 `length === 0` 返回 `undefined`）。
- 布尔项接受 `true/false/1/0/yes/no`，其它值启动时抛错。
- 整数项必须 `>= 0`，否则启动时抛错。
- `NODE_ENV=production` 且未给 `SESSION_SECRET` → 启动直接抛错。

## 2. `.env` 的加载方式（易踩坑）

`.env` 不会被自动加载：`apps/server/src/index.ts` 直接 `loadConfig(process.env)`，没有 dotenv。

原先 `apps/server/package.json` 的 `dev` / `start` / `migrate` 脚本也没有带 `--env-file`，因此把 `.env` 放在根目录是**静默无效**的。已改为显式读取根目录 `.env`：

```json
"dev": "node --env-file-if-exists=../../.env --watch src/index.ts",
"start": "node --env-file-if-exists=../../.env src/index.ts",
"migrate": "node --env-file-if-exists=../../.env src/scripts/migrate.ts"
```

- `--env-file-if-exists`：文件不存在时不报错，方便"没写 .env 也能跑"。Node 需 ≥ 22.9（`package.json` 声明 `>=24`，本机实测 v26.10.0）。
- `../../.env` 是相对 `apps/server` 的路径（`npm run dev` 在 workspace 内执行，cwd = `apps/server`），所以 **`.env` 必须放在仓库根目录**。
- `npm test`、`npm run smoke` 没有加该参数：`apps/server/test/smoke.ts:20-25` 自己构造配置对象，测试不应受 `.env` 影响（否则本机 `DATABASE_URL` 会让内存适配器用例失败）。
- `RAGDOC_SERVER_ORIGIN` 由 `vite.config.ts` 从**进程环境**读取，`.env` 里的同名项不会生效，需要在 shell 里设置（或改掉 `PORT` 时同步设置）。

## 3. 可直接照抄的 `.env.example`

```dotenv
# =============================================================================
# RAG-Document 环境变量模板 · 复制到【仓库根目录】并命名为 .env
#   PowerShell: Copy-Item .env.example .env
# .env 已被 .gitignore 忽略；留空 = 使用代码默认值；每行 KEY=VALUE，等号两边不加空格
# =============================================================================

# --- 1) 运行环境 -----------------------------------------------------------
NODE_ENV=development
PORT=3000

# --- 2) 数据存储 -----------------------------------------------------------
# 未配置 MYSQL_PASSWORD 且 DATABASE_URL 留空时使用内存存储
# 用 PostgreSQL（先 npm run migrate 建表）：
# DATABASE_URL=postgres://ragdoc:ragdoc@127.0.0.1:5432/ragdoc
DATABASE_URL=

# --- 3) 密钥（生产必改）----------------------------------------------------
# 生成随机值：node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
SESSION_SECRET=dev-only-session-secret-change-before-deploy
# 留空则自动派生为 "<SESSION_SECRET>:csrf"
CSRF_SECRET=

# --- 4) 跨域白名单 ---------------------------------------------------------
ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3000
OAUTH_CLIENTS=[]

# --- 5) Cookie 与反向代理 --------------------------------------------------
# 本地 http 调试必须 false，否则浏览器不保存会话 Cookie（表现为登录后又变未登录）
COOKIE_SECURE=false
# 只有部署在 Nginx/Caddy 之后才设 true，否则客户端可伪造 X-Forwarded-For 绕过登录限流
TRUST_PROXY=false

# --- 6) 会话生命周期 -------------------------------------------------------
SESSION_TTL_DAYS=7

# --- 7) 前端开发代理（读进程环境，不读 .env，默认值即下面这行）-------------
# RAGDOC_SERVER_ORIGIN=http://127.0.0.1:3000
```

## 4. 创建 `.env` 时的注意事项

1. **位置**：仓库根目录 `F:\data\github\02\RAG-Document\.env`（不是 `apps/server/.env`）。
2. **改端口要成对改**：`PORT=3001` 时，`npm run dev:web` 前要 `$env:RAGDOC_SERVER_ORIGIN='http://127.0.0.1:3001'`，否则前端 `/api` 代理仍打 3000。
3. **`COOKIE_SECURE` 别在本地设 true**：http 下浏览器会丢弃 `Secure` Cookie，登录态直接失效。
4. **生产三件套**：`NODE_ENV=production` + 真实 `SESSION_SECRET` + 独立 `CSRF_SECRET`，并把 `ALLOWED_ORIGINS` 换成真实域名（否则状态变更请求全 403）。
5. `DATABASE_URL` 和 `MYSQL_PASSWORD` 都留空时会使用内存存储。OAuth 与外部文档读取需要 MySQL，配置后先执行 `npm run migrate`。
6. `.env` 不要提交（`.gitignore` 已含 `.env`）；`.env.example` 只放占位值。

## 5. 本轮验证记录（2026-12-11，Node v26.10.0）

| 验证点 | 命令 | 结果 |
| --- | --- | --- |
| `--env-file` 在本机确实加载变量 | `node --env-file=<临时文件> -e "console.log(process.env.PORT)"`（临时文件内容 `PORT=3999`） | 输出 `3999` |
| `../../.env` 相对路径能解析 | 在 `apps/server` 下 `node --env-file-if-exists=../../.env -e ...` | 无报错；因根 `.env` 为空输出 `unset` |
| start 脚本可正常起服务 | 在 `apps/server` 下 `node --env-file-if-exists=../../.env src/index.ts` | `[server] 监听 http://127.0.0.1:3000 (env=development, store=memory)` |

未验证：真实 PostgreSQL 连接串下的启动与迁移（本机无数据库实例）。
