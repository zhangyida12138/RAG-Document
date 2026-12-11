-- 0002: 文档（笔记）表（对应 .agents/skills/rag-document-notes/references/delivery.md 开发顺序 1）
-- 主键仍由应用侧 crypto.randomUUID() 生成，风格对齐 0001。
-- 正文以 text 存储（协作阶段的 Yjs 二进制另表承接，此处保留纯文本投影）。
-- archived_at 非空表示已归档：列表默认不可见，行本身保留，便于后续恢复。

create table if not exists notes (
  id uuid primary key,
  owner_id uuid not null references users (id) on delete cascade,
  title text not null,
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

-- 列表查询：按 owner 过滤 + 未归档 + updated_at 倒序
create index if not exists notes_owner_updated_at_idx on notes (owner_id, updated_at desc);
create index if not exists notes_owner_archived_at_idx on notes (owner_id, archived_at);
