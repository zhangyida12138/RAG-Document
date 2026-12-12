# RAG-Document

优先交付在线协作笔记。以飞书知识库的空间与目录组织、Notion 的块编辑体验为参考，让团队在同一棵目录树里管理文档和 Canvas 画板，并能用 Markdown 迁入和带走内容。RAG 与飞书数据同步排在协作产品稳定之后。

## 当前进度（2026-12-12）

本地协作版已可运行。使用 MySQL 8.4、Tiptap、Yjs、WebSocket 和 Canvas 2D。文档、画板和空间成员信息保存在 Docker 数据卷中。服务器部署、RAG 检索与飞书同步尚未交付。

- [本地验收记录、性能与限制](docs/local-acceptance.md)
- [产品路线与验收清单](docs/collaborative-notes.md)
- [Markdown 导入导出规则](docs/markdown.md)
- [Canvas 协作与性能测试](docs/canvas-performance.md)
- [认证设计](docs/auth-design.md) · [环境配置](docs/env-vars.md) · [服务端说明](apps/server/README.md)

## 本地开发（macOS / Windows PowerShell）

启动 Docker Desktop，Windows 选择 Linux 容器。推荐 Node.js 24，项目也安装了本地 Node 24 开发依赖。在仓库根目录执行：

```sh
npm ci
npm run local
```

首次自动生成根目录 .env，启动 MySQL 8.4，等待健康检查，建表并创建本地开发账号。打开 http://localhost:5173 ，登录信息见根目录 .env.login。后端地址为 http://127.0.0.1:3000 。后续只需 npm run local。启动前请确认 3307、3000、5173 端口空闲。

| 命令 | 用途 |
| --- | --- |
| `npm run db:up` | 仅启动 MySQL 并应用待执行的迁移 |
| `npm run test:mysql` | 测试本地库，清理本次生成的测试账号和笔记 |
| `npm run test:e2e` | 保持本地项目运行，使用本机 Chrome 验证双账号协作 |
| `npm run test:perf` | 在 Chrome 采样十万字输入和五千个画板对象的平移 |
| `npm run db:backup` | 生成 backups 目录下的 .sql.gz，包含账号和协作二进制 |
| `npm run db:verify` | 在独立的临时 MySQL 容器中试恢复最近一次本地备份，结束后移除临时容器 |
| `npm run db:stop` | 停止数据库，保留数据卷 |
| `npm run typecheck`、`npm test`、`npm run build:web` | 类型检查、单测和前端构建 |

Ctrl+C 停止前后端。数据库使用命名卷 mysql-data。不要执行 docker compose down -v，删除卷会丢失数据。保管好 .env 和 .env.login，两者均不提交 Git。已有 .env 时保留原文件，启动本地 Compose 需要留空 DATABASE_URL 并配置 MYSQL_PASSWORD。卷初始化后修改 .env 不会自动修改库内密码。

每台电脑独立安装依赖和初始化数据，Git 不同步数据库。换机需要已有笔记时需单独备份恢复。此 Compose 和开发账号仅供本地使用，勿用于生产部署。


## 常用操作

1. 点击「＋」新建页面，输入 / 打开块菜单，继续输入中文或英文筛选（如 /待办、/h2），方向键选择，Enter 确认，Esc 退出。选中文字后显示浮动工具条。Ctrl+K 或 ⌘K 查找当前空间的页面。
2. 点击左上角侧栏图标隐藏目录，也可以折叠「知识库」或单个父页面。右上角齿轮打开「设置」，可导入 .md，或搜索、勾选文档导出。默认选中当前文档，单篇下载 Markdown，多篇下载 ZIP。画板打开时还可在这里导出当前视口 PNG。右上角「•••」提供新建画板、复制链接、共享文档、会话与设备和回收站。
3. 通过「个人空间」切换器创建团队空间。手机上使用叠层图标。所有者从「管理空间成员」按注册邮箱授权，或生成一次性邀请码。对方注册并登录后，在空间切换器中选择「使用邀请码加入」。邀请码有效期为 24 小时。
4. 个人空间可单独共享一篇笔记或画板，子页面不继承分享。团队空间内按成员角色统一授权。链接本身不会授予权限。其他成员新建或更名后可用侧栏的刷新按钮更新列表。
5. 在协作文档中输入 `/画板` 并回车，可插入空白画板。双击缩略图或点右上角展开按钮进入全屏，按 Esc 返回。内嵌画板随文档保存、共享，Markdown 导出时仅保留「〔画板〕」占位。
6. 画板用 Shift 多选，按住空格拖动画布，滚轮或双指缩放。双击文字或便签可修改。独立画板可导出视口生成 PNG。
7. 「已同步」表示收到协作快照，「已保存」表示本次正文写入已获数据库提交确认。断网时保持页面打开，等重连后再刷新。

管理后台默认关闭。配置根目录 ADMIN_USER_ID 为指定账号 UUID 后重新启动服务，可在「•••」查看后台，停用其他账号并撤销其会话。管理员仍按空间角色访问内容。不要把开发账号、密钥或数据库备份交给其他人。
