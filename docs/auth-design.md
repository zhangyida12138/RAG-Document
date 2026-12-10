# 基本登录注册：设计与接口契约

范围：账号注册、登录、登出、当前会话查询、一个受保护接口示例，以及用户/会话数据模型。
不做（本轮）：邀请码、空间权限、实时协作、`apps/web` 页面。

依据：`.agents/skills/rag-document-notes/references/accounts-collaboration.md`（独立会话、令牌摘要入库、Cookie 安全属性、状态变更校验来源 + CSRF、登录限速）、`references/delivery.md`（仓库边界：`apps/server` 负责 REST 与会话，`packages/contracts` 放共享契约，`infra` 放 Compose/迁移）。

## 1. 技术选型与取舍

| 决策 | 选择 | 理由 |
| --- | --- | --- |
| 凭证载体 | 服务端会话 + HttpOnly Cookie，不用 JWT | 文档要求"撤销指定设备/退出全部设备/停用即撤销"；服务端会话天然可撤销，JWT 需要额外黑名单 |
| 密码哈希 | `node:crypto` scrypt（N=2^15, r=8, p=1, dkLen=32） | 无原生编译依赖，4 核 4G 目标机可直接部署；参数随哈希串存储，便于日后升级 |
| 会话令牌 | 32 字节随机数，DB 只存 HMAC-SHA256 摘要 | 数据库泄露无法直接冒用会话（文档明确要求"数据库保存令牌摘要"） |
| CSRF | 签名双提交（`rag_csrf` Cookie + `X-CSRF-Token` 头）+ Origin 校验 | 无状态、不查库；签名可防子域注入 Cookie 的纯双提交绕过 |
| 运行框架 | 仅 Node 内置 `node:http`，自写极简路由 | 认证闭环不需要 Web 框架；运行时依赖只有 `pg` |
| 存储 | 仓库接口 + PostgreSQL 与内存两个适配器 | 本机无 psql、Docker 守护进程未运行，测试与本地开发必须能无库跑通；生产用 PG |
| 语言/运行 | TypeScript ESM，Node 原生类型擦除直接运行 `.ts` | Node ≥ 24，无需 tsx/ts-node 构建链；`erasableSyntaxOnly` 保证可擦除 |

## 2. 文件清单

```
package.json                     # npm workspaces（apps/*、packages/*）与聚合脚本
tsconfig.base.json              # 严格模式 + nodenext + erasableSyntaxOnly
packages/contracts/src/index.ts # 请求/响应类型、错误码、字段校验（已实现）
apps/server/package.json        # 依赖 pg / @types/pg，scripts: dev|start|test|typecheck|migrate|smoke
apps/server/src/config.ts       # 读取并校验环境变量
apps/server/src/http/cookies.ts # Cookie 解析与序列化
apps/server/src/http/json.ts    # 请求体读取（大小上限）与 JSON 响应
apps/server/src/http/router.ts  # 方法 + 路径路由表
apps/server/src/http/errors.ts  # HttpError（status + code + message + details）
apps/server/src/security/password.ts     # scrypt 哈希与校验
apps/server/src/security/session-token.ts# 令牌生成与摘要
apps/server/src/security/csrf.ts         # CSRF 令牌签发与校验
apps/server/src/security/rate-limit.ts   # 固定窗口限流
apps/server/src/store/types.ts           # UserRecord/SessionRecord 与仓储接口
apps/server/src/store/memory.ts          # 内存适配器（测试/无 PG 本地）
apps/server/src/store/postgres.ts        # pg 适配器
apps/server/src/store/index.ts           # 按 DATABASE_URL 选择适配器
apps/server/src/routes/auth.ts           # 注册/登录/登出/当前会话/CSRF
apps/server/src/routes/notes.ts          # 受保护示例接口
apps/server/src/app.ts                   # 组装：createApp({ env }) → http.Server
apps/server/src/index.ts                 # 进程入口与优雅退出
apps/server/src/scripts/migrate.ts       # 顺序执行 infra/migrations/*.sql
apps/server/test/*.test.ts               # node:test 用例
apps/server/test/smoke.ts                # 真实 HTTP 端到端冒烟脚本
infra/migrations/0001_users_sessions.sql # users / sessions 建表
```

## 3. HTTP 契约

统一错误响应：`{ "error": { "code": string, "message": string, "details"?: [{ "field": string, "message": string }] } }`

| 方法 | 路径 | 请求 | 成功 | 失败 |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | — | 200 `{ status: "ok" }` | — |
| GET | `/api/auth/csrf` | — | 200 `{ csrfToken }` + `Set-Cookie: rag_csrf` | — |
| POST | `/api/auth/register` | `{ email, password, displayName? }` | 201 `{ user }` + `Set-Cookie: rag_sid` | 400 `VALIDATION_ERROR` / 409 `EMAIL_TAKEN` / 403 `CSRF_INVALID` `ORIGIN_NOT_ALLOWED` / 429 `RATE_LIMITED` |
| POST | `/api/auth/login` | `{ email, password }` | 200 `{ user }` + `Set-Cookie: rag_sid` | 400 `VALIDATION_ERROR` / 401 `INVALID_CREDENTIALS` / 403 `ACCOUNT_DISABLED` `CSRF_INVALID` `ORIGIN_NOT_ALLOWED` / 429 `RATE_LIMITED` |
| POST | `/api/auth/logout` | — | 200 `{ ok: true }` + 清除 Cookie | 401 `UNAUTHENTICATED` / 403 `CSRF_INVALID` `ORIGIN_NOT_ALLOWED` |
| GET | `/api/auth/session` | — | 200 `{ user, session: { id, createdAt, lastUsedAt, expiresAt } }` | 401 `UNAUTHENTICATED` |
| GET | `/api/notes` | — | 200 `{ notes: [] }`（受保护示例） | 401 `UNAUTHENTICATED` |

- 注册成功即建立会话（少一次往返），密码 ≥ 10 字符、≤ 200；邮箱按小写规范化，长度 ≤ 254。
- 登录失败统一返回 401 `INVALID_CREDENTIALS`，不区分"邮箱不存在"与"密码错误"；账号停用返回 403 `ACCOUNT_DISABLED`。
- 未知路径 404 `NOT_FOUND`，已注册路径方法不符 405 `METHOD_NOT_ALLOWED`。

## 4. 会话与 CSRF

- `rag_sid`：原始令牌；`HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`，生产（`COOKIE_SECURE=true` 或 `NODE_ENV=production`）追加 `Secure`。
- 服务端只存 `token_digest = HMAC-SHA256(SESSION_SECRET, token)`（hex）。会话 7 天绝对有效期；`last_used_at` 超过 60 秒才更新，避免每请求写库。
- `rag_csrf`：`<nonce>.<sig>`，`nonce` 为 16 字节 base64url，`sig = base64url(HMAC-SHA256(CSRF_SECRET, nonce)[0..16])`；**非 HttpOnly**（前端需读取后回填请求头），同样 `SameSite=Lax`。
- 状态变更请求（POST/PUT/PATCH/DELETE）：`X-CSRF-Token` 必须与 `rag_csrf` Cookie 一致且签名有效，否则 403 `CSRF_INVALID`；若带 `Origin` 头，必须命中 `ALLOWED_ORIGINS`，否则 403 `ORIGIN_NOT_ALLOWED`（无 Origin 的非浏览器客户端仍需通过 CSRF 校验）。

## 5. 限流

固定窗口计数器（进程内存）：`login:ip` 10 次/15 分钟、`login:account` 10 次/15 分钟、`register:ip` 5 次/小时。超限返回 429 `RATE_LIMITED` 并带 `Retry-After`。限流检查放在 scrypt 之前，避免哈希成为放大器。多实例部署时需换共享存储（当前单实例部署单元，见 delivery.md）。

## 6. 数据模型

`users`：`id uuid pk`、`email text not null` + 唯一索引、`password_hash text not null`、`display_name text not null`、`status text check in ('active','disabled')`、`created_at`、`updated_at`。
`sessions`：`id uuid pk`、`user_id uuid fk→users on delete cascade`、`token_digest text not null` + 唯一索引、`device_label`、`user_agent`、`created_at`、`last_used_at`、`expires_at`、`revoked_at`；`user_id`、`expires_at` 建索引。

主键由 `crypto.randomUUID()` 在应用侧生成，不依赖 `pgcrypto`。

## 7. 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `NODE_ENV` | `development` | `production` 时强制要求 `SESSION_SECRET` |
| `DATABASE_URL` | 空 | 为空则用内存存储（重启即丢失，仅本地/测试） |
| `SESSION_SECRET` | 开发默认值 | 会话令牌摘要与服务端密钥派生；生产必须显式提供 |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:3000` | 逗号分隔允许的 Origin |
| `COOKIE_SECURE` | 生产为 true | 本地 http 调试可关 |
| `TRUST_PROXY` | `false` | 为 true 时才采信 `X-Forwarded-For` 取客户端 IP |
| `SESSION_TTL_DAYS` | `7` | 会话绝对有效期 |

## 8. 测试用例（`node:test`，内存适配器）

1. 注册成功：201、下发 `rag_sid`、DB 中存的是摘要且与 Cookie 值不相等。
2. 重复邮箱（大小写不同）→ 409 `EMAIL_TAKEN`。
3. 弱密码 / 非法邮箱 → 400 `VALIDATION_ERROR` 且 `details` 指向字段。
4. 登录密码错误、邮箱不存在 → 401 `INVALID_CREDENTIALS`（两者响应一致）。
5. 未登录访问 `/api/notes` → 401 `UNAUTHENTICATED`；带会话 → 200。
6. 缺少 `X-CSRF-Token` → 403 `CSRF_INVALID`；伪造/篡改令牌 → 403。
7. 非法 `Origin` → 403 `ORIGIN_NOT_ALLOWED`。
8. 连续登录失败超过阈值 → 429 `RATE_LIMITED` 且带 `Retry-After`。
9. 登出后同一 Cookie 访问 `/api/auth/session` → 401，且 Cookie 被清除。
10. 停用账号登录 → 403 `ACCOUNT_DISABLED`。
11. 哈希/令牌单元测试：同一密码两次哈希不同、校验通过；摘要不可逆（同令牌同密钥稳定、换密钥不同）。
