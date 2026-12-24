# @ragdoc/server

本地 MySQL 版包含账号、空间、文档树与协作 WebSocket。按[仓库首页](../../README.md)运行 npm run local。MySQL 迁移在 infra/mysql，当前通过 schema_migrations 记录已执行的文件。以下保留基础认证和旧版适配器的使用说明。

## 运行

Node ≥ 24（当前实测 v26.10.0），直接用 Node 原生类型擦除运行 `.ts`，不需要 tsx/ts-node。

```bash
npm install                 # 仓库根目录，装 workspaces 依赖
npm run dev                 # 开发：node --watch，默认 3000 端口，内存存储
npm test                    # node:test，无需数据库
npm run typecheck           # tsc 全仓校验
npm run smoke               # 内存存储的真实 HTTP 冒烟：健康检查→CSRF→注册→登录→受保护接口→登出
```

连接 PostgreSQL（仅基础个人笔记功能）：

```bash
npm run migrate             # 需要先设置 DATABASE_URL，按顺序执行 infra/migrations/*.sql
set DATABASE_URL=postgres://user:pass@127.0.0.1:5432/ragdoc
npm start
```

`DATABASE_URL` 与 `MYSQL_PASSWORD` 均缺省时自动退回内存存储（进程退出即丢数据，仅用于本地与测试），启动时会有一行 warn。

## 最小配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `NODE_ENV` | `development` | `production` 时强制要求 `SESSION_SECRET`，并默认开启 Secure Cookie |
| `DATABASE_URL` | 空 | 空则用内存存储 |
| `SESSION_SECRET` | 开发用固定值 | 会话令牌 HMAC 密钥；生产必须显式提供 |
| `CSRF_SECRET` | `<SESSION_SECRET>:csrf` | CSRF 签名密钥，可独立配置 |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:3000` | 逗号分隔；状态变更请求的 Origin 白名单 |
| `COOKIE_SECURE` | `NODE_ENV==='production'` | 强制 Secure Cookie |
| `TRUST_PROXY` | `false` | 为 true 时才信任 `X-Forwarded-For` 的第一个地址；仅在前置反代后开启 |
| `SESSION_TTL_DAYS` | `7` | 会话绝对有效期（天） |

限流阈值（登录 IP / 登录账号 / 注册 IP）定义在 `src/config.ts`，测试通过 `createApp({ config })` 注入，不写死。

## 接口

| 方法 | 路径 | 认证 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | 否 | `{ "status": "ok" }` |
| GET | `/api/auth/csrf` | 否 | 下发签名双提交令牌：响应体 `{ csrfToken }` + 非 HttpOnly Cookie `rag_csrf` |
| POST | `/api/auth/register` | CSRF | `{ email, password, displayName }` → `201 { user }`，同时建立会话 |
| POST | `/api/auth/login` | CSRF | `{ email, password }` → `200 { user }`，建立新会话（多端各自独立） |
| POST | `/api/auth/logout` | 会话 + CSRF | 撤销当前会话并清除 Cookie → `200 { ok: true }` |
| GET | `/api/auth/session` | 会话 | `200 { user, session }`；无/过期/已撤销/账号停用 → `401 UNAUTHENTICATED` |
| GET | `/api/notes` | 会话 | 受保护示例资源，用于验证鉴权接线 |

状态变更请求（POST/PUT/PATCH/DELETE）必须同时满足：

- `X-CSRF-Token` 与 `rag_csrf` Cookie 完全一致，且签名校验通过，否则 `403 CSRF_INVALID`
- 若带 `Origin` 头，必须在 `ALLOWED_ORIGINS` 内，否则 `403 ORIGIN_NOT_ALLOWED`

统一错误体：`{ "error": { "code": "EMAIL_TAKEN", "message": "...", "details": [...] } }`，错误码常量在 `@ragdoc/contracts` 的 `ERROR_CODES`。

## 冒烟示例（cmd / PowerShell）

```bat
curl.exe -c jar.txt -s http://127.0.0.1:3000/api/auth/csrf
:: 从响应体 csrfToken 取出后：
curl.exe -b jar.txt -c jar.txt -H "Content-Type: application/json" -H "X-CSRF-Token: <csrfToken>" ^
  -d "{\"email\":\"ada@example.com\",\"password\":\"correct-horse-battery\",\"displayName\":\"Ada\"}" ^
  http://127.0.0.1:3000/api/auth/register
curl.exe -b jar.txt http://127.0.0.1:3000/api/notes
```

## 安全实现要点

- 密码：`node:crypto` scrypt（ln=15, r=8, p=1, salt 16B, dkLen 32，maxmem 64MiB），存储格式 `scrypt$ln=15,r=8,p=1$<salt>$<hash>`，校验用 `timingSafeEqual`；参数随哈希串保存，便于日后提高成本。
- 会话：令牌 = 32 字节随机数 base64url，只在 Cookie `rag_sid`（HttpOnly / SameSite=Lax / Secure）中出现；库中只存 `HMAC-SHA256(SESSION_SECRET, token)` 摘要。
- 登录：邮箱不存在时也执行一次 scrypt（dummy hash），避免用响应时间枚举账号；失败统一 `401 INVALID_CREDENTIALS`。
- 限流：登录按 IP 与按账号各 10 次/15 分钟，注册按 IP 5 次/小时，超限 `429 RATE_LIMITED` + `Retry-After`，判断在 scrypt 之前。

## 本轮未做

- `apps/web` 登录/注册界面（Mantine 页面），及会话列表 / 撤销指定设备 / 退出全部设备接口。
- 邀请码注册、空间权限、实时协作。
- PostgreSQL 适配器与迁移脚本已实现且通过类型检查，但**本机无 psql、Docker 守护进程未运行，未对真实数据库执行过**。
