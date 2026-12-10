---
name: rag-document-notes
description: 在 RAG-Document 仓库设计、实现和验证在线笔记，包括多端登录、空间权限、实时协作、快捷键、界面和单机部署。
---

# 在线笔记开发

面向同一账号多端使用和多人共享。部署目标为 4 核、4 GB 内存、40 GB 系统盘。默认采用 React、TypeScript、Vite、Mantine、Tiptap、Yjs、Hocuspocus、Node.js 和 PostgreSQL。浏览器通过同一个域名访问应用、REST API 和 WebSocket。

- 做登录、空间、邀请、后台和文档 API 时，阅读 [账号与协作](references/accounts-collaboration.md)。
- 做布局、编辑器、快捷键或移动端时，阅读 [界面与交互](references/interface.md)。
- 做部署、验收或准备接入本地 RAG 时，阅读 [交付与部署](references/delivery.md)。

先打通登录、创建文档、两端同时编辑、重连和重启后复读，再补齐共享与管理操作。修改权限时同时检查 REST、WebSocket 和列表查询。修改编辑器时检查同步、落盘、重连和历史资料的可读性。新增通用组件前先检查 Mantine 与已有组件，编辑内核使用 Tiptap 扩展。

服务端负责身份、权限和持久化。Yjs 二进制状态是正文的权威表示，纯文本或 Markdown 是导出投影。已落盘和已同步分别反馈。本地 RAG、模型密钥、飞书和 Langfuse 独立部署。
