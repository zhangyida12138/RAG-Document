/**
 * 存储层契约：UserStore / SessionStore 两个接口 + 记录类型。
 * 适配器（memory / postgres）都必须满足这里的行为约定。
 */

export type UserStatus = 'active' | 'disabled';

export type UserRecord = {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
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

/** 邮箱唯一约束冲突（PG 侧由 SQLSTATE 23505 映射而来）。 */
export class EmailTakenError extends Error {
  readonly email: string;

  constructor(email: string) {
    super(`邮箱已被注册：${email}`);
    this.name = 'EmailTakenError';
    this.email = email;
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

export type Stores = {
  users: UserStore;
  sessions: SessionStore;
  close(): Promise<void>;
};
