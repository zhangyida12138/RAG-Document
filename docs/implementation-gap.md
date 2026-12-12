> 历史快照（2026-12-10）。此文保留当时的差距分析，后续已增加个人文档树和编辑功能。当前计划见[在线协作笔记路线](collaborative-notes.md)。

# 实现差集：文档要求 vs 代码现状

> 生成时间：2026-12-10 · 依据本轮实际读到的文档与代码（非历史记忆）。
> 文档来源：
> - `AGENTS.md:3`（指向 skill）
> - `.agents/skills/rag-document-notes/SKILL.md`
> - `.agents/skills/rag-document-notes/references/{accounts-collaboration,interface,delivery}.md`
> - `docs/auth-design.md`（§1–§8，含验收用例清单）
> - `README.md`（快速开始 / 当前实现范围）

## 1. 文档声明的实现目标

按 `references/delivery.md` 的仓库边界与开发顺序，目标分为五块：

| 文档来源 | 目标 | 验收标准（文档原文要点） |
| --- | --- | --- |
| delivery.md 仓库边界 | `apps/web` 页面布局、文档树、编辑、快捷键、会话与管理界面 | 浏览器可用，非占位页 |
| delivery.md 仓库边界 | `apps/server` REST、会话、权限、WebSocket 协作与持久化 | REST 契约与 `packages/contracts` 一致；持久化到 PostgreSQL |
| delivery.md 仓库边界 | `packages/contracts` 两端共享契约与校验 | 服务端与前端共用同一套校验，无重复实现 |
| delivery.md 仓库边界 | `infra` 放 Compose / 迁移 | 4 核 4 GB / 40 GB 单机可起 |
| delivery.md 开发顺序 1 | 文档主路径：登录 → 新建、编辑、确认保存 → 重启后读取 | 重启服务后内容仍在 |
| delivery.md 开发顺序 2 | 实时协作（Yjs + WebSocket） | 两个客户端同文档可见对方改动 |
| delivery.md 开发顺序 3 | 权限管理（邀请、空间权限） | 非成员不可读写他人空间 |
| delivery.md 开发顺序 4 | 交互（快捷键、查找、命令面板） | 见 `references/interface.md` |
| delivery.md 开发顺序 5 | 4 GB 内存实测 | 同机跑通主路径且内存可控 |
| accounts-collaboration.md | 多端独立会话、令牌摘要入库、Cookie 安全属性、状态变更校验来源 + CSRF、登录限速、撤销设备、停用账号撤销会话 | `docs/auth-design.md:99-111` 的 11 条用例 |
| interface.md | Mantine 唯一组件库；Tiptap + Yjs 编辑器；桌面可折叠侧栏 + 居中正文；移动端抽屉；磨砂玻璃（低配降级） | 布局与降级策略落地 |

## 2. 代码现状（本轮实测）

已实现（可直接引用文件）：

| 能力 | 位置 |
| --- | --- |
| 环境校验 / 配置集中注入 | `apps/server/src/config.ts` |
| HTTP 组装、CSRF、Origin 校验、路由挂载、限流 | `apps/server/src/app.ts` |
| Cookie / JSON / 错误响应 / 路由表 | `apps/server/src/http/{cookies,json,errors,router,context}.ts` |
| 认证 REST：CSRF、注册、登录、登出、当前会话 | `apps/server/src/routes/auth.ts` |
| 密码哈希与令牌摘要 | `apps/server/src/auth/`（`password.ts` / `token.ts` / `session.ts` 等） |
| 存储契约 + 内存适配器 + PostgreSQL 适配器 | `apps/server/src/store/{types,memory,postgres}.ts` |
| 迁移 0001（users / sessions） | `infra/migrations/0001_users_sessions.sql` |
| 共享契约与校验（邮箱、密码、显示名、错误码、CSRF 头名） | `packages/contracts/src/index.ts` |
| 前端登录页、会话态守卫、404、占位工作区 | `apps/web/src/{main.tsx,app/router.tsx,features/auth/*,pages/*}` |
| 服务端测试 | `apps/server/test/*`（`node:test`，内存适配器） |

未实现（差集）：

| 文档要求 | 现状证据 | 差距 |
| --- | --- | --- |
| 文档主路径：新建 / 编辑 / 保存 / 重启后读取 | `apps/server/src/routes/notes.ts:1`（注释：本轮不做笔记功能，只验证会话有效）；`apps/web/src/pages/WorkspacePage.tsx`（占位页，仅退出登录） | 缺 notes 数据模型、迁移、Store 方法、REST 端点、文档树与编辑器 UI |
| 会话列表 / 撤销指定设备 / 退出全部设备 | `apps/server/src/routes/auth.ts` 只有注册/登录/登出/session；`docs/auth-design.md` 范围明确写"本轮不做" | 缺 `GET /api/auth/sessions`、`DELETE /api/auth/sessions/:id`、`POST /api/auth/logout-all` |
| 邀请注册 / 空间权限 | 无 `spaces` 相关代码与迁移 | 缺数据模型与授权中间层 |
| 实时协作（Tiptap + Yjs + WebSocket） | `apps/web/package.json:6-13` 无 tiptap/yjs；`apps/server/package.json:6-9` 无 ws | 缺依赖、协议、房间管理、持久化合并 |
| 快捷键 / 查找 / 命令面板 | 前端无快捷键实现 | 缺 `references/interface.md` 的按键表落地 |
| 部署 Compose + 4 GB 实测 | `infra/` 只有 `migrations/0001_users_sessions.sql` | 缺 `infra/compose.yaml`、环境样例、内存预算验证 |
| 磨砂玻璃降级 | 前端主题里无 `backdrop-filter` 降级分支 | 缺 `prefers-reduced-transparency` / 低配检测 |

## 3. 实现项拆分与依赖顺序

| 序号 | 实现项 | 依赖 | 主要落地文件 |
| --- | --- | --- | --- |
| P0 | notes 数据模型 + 迁移 0002 + Store 契约（memory/postgres）+ REST CRUD + 契约校验 | 无 | `packages/contracts/src/index.ts`、`apps/server/src/store/*`、`apps/server/src/routes/notes.ts`、`infra/migrations/0002_notes.sql` |
| P1 | 前端文档主路径：文档树侧栏 + 编辑器 + 保存状态 + 移动端抽屉 | P0 | `apps/web/src/api/notes.ts`、`apps/web/src/pages/WorkspacePage.tsx`、`apps/web/src/features/notes/*` |
| P2 | 会话管理（列表 / 撤销设备 / 退出全部） | P0（复用会话读取） | `apps/server/src/routes/auth.ts`、`apps/web/src/features/auth/SessionPanel.tsx` |
| P3 | 实时协作（Yjs + WebSocket 房间） | P0、P1 | `apps/server/src/collab/*`、`apps/web/src/features/notes/collab.ts` |
| P4 | 空间与邀请权限 | P2、P3 | 新迁移 + 授权中间层 |
| P5 | 快捷键 / 查找 / 命令面板 | P1 | `apps/web/src/features/shortcuts/*` |
| P6 | 单机部署与 4 GB 实测 | P0–P1 | `infra/compose.yaml`、`docs/deploy.md` |

本轮执行范围：**P0 + P1**（文档顺序第 1 条"文档主路径"），其余按上表依赖顺序排后续。

## 4. 本轮验收方式

- `npm run typecheck`（`packages/contracts` + `apps/server` + `apps/web`）通过。
- `npm test`（`node:test`，内存适配器）全部通过，且新增用例覆盖：
  - 未登录访问 notes → 401；登录后新建 → 201，列表可见；
  - 只有作者可改 / 删他人文档 → 403（或 404，按实现约定其一并测试固定）；
  - 标题/正文超长 → 400 `VALIDATION_ERROR`；
  - 缺失 CSRF → 403 `CSRF_INVALID`；
  - 内存适配器下"重启"（新建 app 实例 + 同一 store 实例）后仍能读取。
- 前端 `npm run build`（`apps/web`）通过。
