/**
 * 存储层契约：UserStore / SessionStore / NoteStore + 记录类型。
 * 适配器（memory / postgres / mysql）都必须满足这里的行为约定。
 */

export type UserStatus = 'active' | 'disabled';

export type UserRecord = {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
  avatarKey?: string | null;
  bio?: string | null;
  status: UserStatus;
  createdAt: Date;
  updatedAt: Date;
};

export type SessionRecord = {
  id: string;
  userId: string;
  tokenDigest: string;
  deviceLabel: string | null;
  userAgent: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
};

export type CreateUserInput = {
  /** 必须是已规范化（小写、去空白）的邮箱。 */
  email: string;
  passwordHash: string;
  displayName: string;
};

export type CreateSessionInput = {
  userId: string;
  /** 只允许传摘要，原始令牌永不入库。 */
  tokenDigest: string;
  deviceLabel?: string | null;
  userAgent?: string | null;
  createdAt: Date;
  expiresAt: Date;
};

export type NoteRecord = {
  name?: string;
  id: string;
  ownerId: string;
  title: string;
  content: string;
  /** 父文档 id；null 表示顶层文档。 */
  parentId: string | null;
  /** 同父级内的顺序（密排 0..n-1）。 */
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
};

export type CreateNoteInput = {
  parentId?: string | null;
  spaceId?: string | null;
  ownerId: string;
  title: string;
  content: string;
  createdAt: Date;
};

export type UpdateNoteInput = {
  ownerId: string;
  id: string;
  /** 缺省表示该字段保持不变。 */
  title?: string;
  content?: string;
  /** 调用方时钟；适配器必须保证写入值严格大于旧 updated_at（单调递增）。 */
  updatedAt: Date;
};

/** 文档树移动：把 id 挂到 parentId 下的第 index 位（parentId 为 null 即顶层）。 */
export type MoveNoteInput = {
  ownerId: string;
  id: string;
  parentId: string | null;
  /** 越界由适配器 clamp 到 0..目标父级子节点数。 */
  index: number;
  /** 调用方时钟；只有被移动行会刷新 updated_at（同级重排不算内容变更）。 */
  updatedAt: Date;
};

/** 邮箱唯一约束冲突（PG 侧由 SQLSTATE 23505 映射而来）。 */
export class EmailTakenError extends Error {
  readonly email: string;

  constructor(email: string) {
    super(`邮箱已被注册：${email}`);
    this.name = 'EmailTakenError';
    this.email = email;
  }
}

/** 文档树移动的非法情形分类，路由层统一映射 400 NOTE_TREE_INVALID。 */
export type NoteTreeInvalidReason = 'parent-missing' | 'parent-archived' | 'cycle' | 'too-deep';

/**
 * 移动非法：父级不存在 / 已归档 / 移到自身或自身后代之下 / 层级超过 NOTE_MAX_DEPTH。
 * message 直接给中文，路由层原样回给前端；reason 供日志与测试断言。
 */
export class NoteTreeInvalidError extends Error {
  readonly reason: NoteTreeInvalidReason;

  constructor(reason: NoteTreeInvalidReason, message: string) {
    super(message);
    this.name = 'NoteTreeInvalidError';
    this.reason = reason;
  }
}

export interface UserStore {
  create(input: CreateUserInput): Promise<UserRecord>;
  findByEmail(email: string): Promise<UserRecord | undefined>;
  findById(id: string): Promise<UserRecord | undefined>;
  updateStatus(id: string, status: UserStatus, updatedAt: Date): Promise<void>;
}

export interface SessionStore {
  create(input: CreateSessionInput): Promise<SessionRecord>;
  findByTokenDigest(tokenDigest: string): Promise<SessionRecord | undefined>;
  touchLastUsed(id: string, at: Date): Promise<void>;
  revoke(id: string, at: Date): Promise<void>;
}

/** 删除（软删除）：写 archived_at，列表不再返回该行，行本身保留。 */
export type ArchiveNoteInput = {
  ownerId: string;
  id: string;
  /** 调用方时钟。 */
  archivedAt: Date;
};

/**
 * 笔记存储。写操作默认要求所有权，MySQL 同时检查团队空间编辑权限。
 * 共享列表与详情在 MySQL 路由中按登录用户和空间关系读取。
 * 归档（archived_at 非空）的记录不进列表，但按 id 读取与保存仍可见。
 */
export interface NoteStore {
  createNote(input: CreateNoteInput): Promise<NoteRecord>;
  /** 仅本人 + 未归档，按 sort_order、created_at、id 升序（前端按 parentId 还原树）。 */
  listNotesByOwner(ownerId: string): Promise<NoteRecord[]>;
  findNoteById(ownerId: string, id: string): Promise<NoteRecord | undefined>;
  /** 更新 title/content 并刷新 updated_at；不存在或非本人返回 undefined。 */
  updateNote(input: UpdateNoteInput): Promise<NoteRecord | undefined>;
  /**
   * 文档树移动：摘出原父级、插入目标父级第 index 位，并把两级的子节点密排 0..n-1。
   * 目标文档不存在 / 非本人 / 已归档 → undefined（路由映射 404）；
   * 父级非法（不存在、已归档、自身、自身后代）或层级超过 NOTE_MAX_DEPTH → 抛 NoteTreeInvalidError。
   */
  moveNote(input: MoveNoteInput): Promise<NoteRecord | undefined>;
  /**
   * 删除（软删除）：置 archived_at 并刷新 updated_at。
   * 不存在 / 非本人 / 已归档 → undefined（路由映射 404，不泄露他人文档是否存在）。
   */
  archiveNote(input: ArchiveNoteInput): Promise<NoteRecord | undefined>;
}

export type Stores = {
  mysql?: import('mysql2/promise').Pool;
  users: UserStore;
  sessions: SessionStore;
  notes: NoteStore;
  close(): Promise<void>;
};
