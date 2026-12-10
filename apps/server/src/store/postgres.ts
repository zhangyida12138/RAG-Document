/**
 * PostgreSQL 适配器（pg.Pool）。字段名与 infra/migrations/0001_users_sessions.sql 一致。
 * 邮箱唯一冲突（SQLSTATE 23505）映射为 EmailTakenError，其余错误原样抛出。
 */

import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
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

const USER_COLUMNS = 'id, email, password_hash, display_name, status, created_at, updated_at';
const SESSION_COLUMNS =
  'id, user_id, token_digest, device_label, user_agent, created_at, last_used_at, expires_at, revoked_at';

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  status: string;
  created_at: Date;
  updated_at: Date;
};

type SessionRow = {
  id: string;
  user_id: string;
  token_digest: string;
  device_label: string | null;
  user_agent: string | null;
  created_at: Date;
  last_used_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
};

const UNIQUE_VIOLATION = '23505';

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

function toUserRecord(row: UserRow): UserRecord {
  const status: UserStatus = row.status === 'disabled' ? 'disabled' : 'active';
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    displayName: row.display_name,
    status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSessionRecord(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tokenDigest: row.token_digest,
    deviceLabel: row.device_label,
    userAgent: row.user_agent,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  };
}

export function createPostgresStores(connectionString: string): Stores {
  const pool = new Pool({ connectionString });

  const users: UserStore = {
    async create(input: CreateUserInput): Promise<UserRecord> {
      try {
        const result = await pool.query<UserRow>(
          `insert into users (id, email, password_hash, display_name, status, created_at, updated_at)
           values ($1, $2, $3, $4, 'active', now(), now())
           returning ${USER_COLUMNS}`,
          [randomUUID(), input.email, input.passwordHash, input.displayName],
        );
        const row = result.rows[0];
        if (row === undefined) throw new Error('插入用户失败：没有返回行');
        return toUserRecord(row);
      } catch (error) {
        if (isUniqueViolation(error)) throw new EmailTakenError(input.email);
        throw error;
      }
    },

    async findByEmail(email: string): Promise<UserRecord | undefined> {
      const result = await pool.query<UserRow>(
        `select ${USER_COLUMNS} from users where email = $1`,
        [email],
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toUserRecord(row);
    },

    async findById(id: string): Promise<UserRecord | undefined> {
      const result = await pool.query<UserRow>(`select ${USER_COLUMNS} from users where id = $1`, [id]);
      const row = result.rows[0];
      return row === undefined ? undefined : toUserRecord(row);
    },

    async updateStatus(id: string, status: UserStatus, updatedAt: Date): Promise<void> {
      await pool.query('update users set status = $2, updated_at = $3 where id = $1', [id, status, updatedAt]);
    },
  };

  const sessions: SessionStore = {
    async create(input: CreateSessionInput): Promise<SessionRecord> {
      const result = await pool.query<SessionRow>(
        `insert into sessions (id, user_id, token_digest, device_label, user_agent, created_at, last_used_at, expires_at)
         values ($1, $2, $3, $4, $5, $6, $6, $7)
         returning ${SESSION_COLUMNS}`,
        [
          randomUUID(),
          input.userId,
          input.tokenDigest,
          input.deviceLabel ?? null,
          input.userAgent ?? null,
          input.createdAt,
          input.expiresAt,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) throw new Error('插入会话失败：没有返回行');
      return toSessionRecord(row);
    },

    async findByTokenDigest(tokenDigest: string): Promise<SessionRecord | undefined> {
      const result = await pool.query<SessionRow>(
        `select ${SESSION_COLUMNS} from sessions where token_digest = $1`,
        [tokenDigest],
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toSessionRecord(row);
    },

    async touchLastUsed(id: string, at: Date): Promise<void> {
      await pool.query('update sessions set last_used_at = $2 where id = $1', [id, at]);
    },

    async revoke(id: string, at: Date): Promise<void> {
      await pool.query('update sessions set revoked_at = $2 where id = $1 and revoked_at is null', [id, at]);
    },
  };

  return {
    users,
    sessions,
    async close(): Promise<void> {
      await pool.end();
    },
  };
}
