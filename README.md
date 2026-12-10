# RAG-Document
使用RAG的方式打开飞书Document

## 快速开始

```bash
npm install
npm run typecheck   # tsc 全仓校验（packages/contracts + apps/server）
npm test            # node:test，29 个用例，不需要数据库
npm run dev         # 启动认证服务，默认 http://127.0.0.1:3000
npm run smoke       # 真实 HTTP 冒烟：CSRF → 注册 → 登录 → 受保护接口 → 登出
```

登录注册的接口契约与设计取舍见 [`docs/auth-design.md`](docs/auth-design.md)，服务端细节见 [`apps/server/README.md`](apps/server/README.md)。

当前实现范围：账号注册、登录、登出、当前会话、一个受保护接口示例；`apps/web` 页面尚未实现。
