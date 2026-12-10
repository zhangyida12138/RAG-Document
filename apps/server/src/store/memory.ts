/** 内存适配器：测试与「本机没有 PostgreSQL」时的本地开发用。 */

import { randomUUID } from 'node:crypto';
import { EmailTakenError } from './types.ts';
import type {
  CreateSessionInput,
  CreateUserInput,
  SessionRecord,
  SessionStore,
  Stores,
  UserRecord,
  UserStatus,
  UserStore,
} from './types.ts';

function copyUser(user: UserRecord): UserRecord {
  return { ...user };
}

function copySession(session: SessionRecord): SessionRecord {
  return { ...session };
}

export function createMemoryStores(): Stores {
  const usersById = new Map<string, UserRecord>();
  const userIdByEmail = new Map<string, string>();
  const sessionsById = new Map<string, SessionRecord>();
  const sessionIdByDigest = new Map<string, string>();

  const users: UserStore = {
    async create(input: CreateUserInput): Promise<UserRecord> {
      if (userIdByEmail.has(input.email)) {
        throw new EmailTakenError(input.email);
      }
      const now = new Date();
      const user: UserRecord = {
        id: randomUUID(),
        email: input.email,
        passwordHash: input.passwordHash,
        displayName: input.displayName,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };
      usersById.set(user.id, user);
      userIdByEmail.set(user.email, user.id);
      return copyUser(user);
    },

    async findByEmail(email: string): Promise<UserRecord | undefined> {
      const id = userIdByEmail.get(email);
      if (id === undefined) return undefined;
      const user = usersById.get(id);
      return user === undefined ? undefined : copyUser(user);
    },

    async findById(id: string): Promise<UserRecord | undefined> {
      const user = usersById.get(id);
      return user === undefined ? undefined : copyUser(user);
    },

    async updateStatus(id: string, status: UserStatus, updatedAt: Date): Promise<void> {
      const user = usersById.get(id);
      if (user === undefined) return;
      user.status = status;
      user.updatedAt = updatedAt;
    },
  };

  const sessions: SessionStore = {
    async create(input: CreateSessionInput): Promise<SessionRecord> {
      if (sessionIdByDigest.has(input.tokenDigest)) {
        throw new Error('会话令牌摘要冲突');
      }
      const session: SessionRecord = {
        id: randomUUID(),
        userId: input.userId,
        tokenDigest: input.tokenDigest,
        deviceLabel: input.deviceLabel ?? null,
        userAgent: input.userAgent ?? null,
        createdAt: input.createdAt,
        lastUsedAt: input.createdAt,
        expiresAt: input.expiresAt,
        revokedAt: null,
      };
      sessionsById.set(session.id, session);
      sessionIdByDigest.set(session.tokenDigest, session.id);
      return copySession(session);
    },

    async findByTokenDigest(tokenDigest: string): Promise<SessionRecord | undefined> {
      const id = sessionIdByDigest.get(tokenDigest);
      if (id === undefined) return undefined;
      const session = sessionsById.get(id);
      return session === undefined ? undefined : copySession(session);
    },

    async touchLastUsed(id: string, at: Date): Promise<void> {
      const session = sessionsById.get(id);
      if (session === undefined) return;
      session.lastUsedAt = at;
    },

    async revoke(id: string, at: Date): Promise<void> {
      const session = sessionsById.get(id);
      if (session === undefined) return;
      session.revokedAt = at;
    },
  };

  return {
    users,
    sessions,
    async close(): Promise<void> {
      usersById.clear();
      userIdByEmail.clear();
      sessionsById.clear();
      sessionIdByDigest.clear();
    },
  };
}
