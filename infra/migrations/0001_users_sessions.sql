-- 0001: 账号与会话基础表（对应 .agents/skills/rag-document-notes/references/accounts-collaboration.md）
-- 主键由应用侧 crypto.randomUUID() 生成，避免依赖 pgcrypto 扩展。
-- email 统一存小写规范化值，唯一索引即可实现大小写不敏感的唯一性。

create table if not exists users (
  id uuid primary key,
  email text not null,
  password_hash text not null,
  display_name text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint users_status_check check (status in ('active', 'disabled'))
);

create unique index if not exists users_email_unique on users (email);

create table if not exists sessions (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  -- 只存令牌摘要（HMAC-SHA256 十六进制），原始令牌仅存在于客户端 Cookie
  token_digest text not null,
  device_label text,
  user_agent text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create unique index if not exists sessions_token_digest_unique on sessions (token_digest);
create index if not exists sessions_user_id_idx on sessions (user_id);
create index if not exists sessions_expires_at_idx on sessions (expires_at);
