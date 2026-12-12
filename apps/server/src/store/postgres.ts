/**
 * PostgreSQL 适配器（pg.Pool）。字段名与 infra/migrations/0001_users_sessions.sql、
 * 0002_notes.sql、0003_note_tree.sql 一致。
 * 邮箱唯一冲突（SQLSTATE 23505）映射为 EmailTakenError，其余错误原样抛出。
 */

import { randomUUID } from 'node:crypto';
import { planMove } from './tree.ts';
import { Pool } from 'pg';
import { EmailTakenError } from './types.ts';
import type {
  ArchiveNoteInput,
  CreateNoteInput,
  CreateSessionInput,
  CreateUserInput,
  MoveNoteInput,
  NoteRecord,
  NoteStore,
  SessionRecord,
  SessionStore,
  Stores,
  UpdateNoteInput,
  UserRecord,
  UserStatus,
  UserStore,
} from './types.ts';

const USER_COLUMNS = 'id, email, password_hash, display_name, status, created_at, updated_at';
const SESSION_COLUMNS =
  'id, user_id, token_digest, device_label, user_agent, created_at, last_used_at, expires_at, revoked_at';
const NOTE_COLUMNS = 'id, owner_id, title, content, parent_id, sort_order, created_at, updated_at, archived_at';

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

type NoteRow = {
  id: string;
  owner_id: string;
  title: string;
  content: string;
  parent_id: string | null;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
};

const UNIQUE_VIOLATION = '23505';
/** 非法 uuid 文本（例如 /api/notes/abc 直接透传）按「不存在」处理，不能冒成 500。 */
const INVALID_TEXT_REPRESENTATION = '22P02';

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

function isInvalidTextRepresentation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === INVALID_TEXT_REPRESENTATION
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

function toNoteRecord(row: NoteRow): NoteRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    content: row.content,
    parentId: row.parent_id,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

/** 同级顺序：sort_order → created_at → id，与 listNotesByOwner 的 order by 完全一致。 */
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

  const notes: NoteStore = {
    async createNote(input: CreateNoteInput): Promise<NoteRecord> {
      // sort_order 取顶层同级最大值 +1（含归档行，避免与既有顺序撞车）
      const result = await pool.query<NoteRow>(
        `insert into notes (id, owner_id, title, content, parent_id, sort_order, created_at, updated_at)
         values ($1, $2, $3, $4, null,
                 (select coalesce(max(sort_order), -1) + 1
                    from notes where owner_id = $2 and parent_id is null),
                 $5, $5)
         returning ${NOTE_COLUMNS}`,
        [randomUUID(), input.ownerId, input.title, input.content, input.createdAt],
      );
      const row = result.rows[0];
      if (row === undefined) throw new Error('插入笔记失败：没有返回行');
      return toNoteRecord(row);
    },

    async listNotesByOwner(ownerId: string): Promise<NoteRecord[]> {
      // 树顺序：先按同级 sort_order，再用 created_at / id 兜底保证稳定
      const result = await pool.query<NoteRow>(
        `select ${NOTE_COLUMNS} from notes
         where owner_id = $1 and archived_at is null
         order by sort_order asc, created_at asc, id asc`,
        [ownerId],
      );
      return result.rows.map(toNoteRecord);
    },

    async findNoteById(ownerId: string, id: string): Promise<NoteRecord | undefined> {
      try {
        const result = await pool.query<NoteRow>(
          `select ${NOTE_COLUMNS} from notes where id = $1 and owner_id = $2`,
          [id, ownerId],
        );
        const row = result.rows[0];
        return row === undefined ? undefined : toNoteRecord(row);
      } catch (error) {
        if (isInvalidTextRepresentation(error)) return undefined;
        throw error;
      }
    },

    async updateNote(input: UpdateNoteInput): Promise<NoteRecord | undefined> {
      // coalesce 实现「只改传入字段」；updated_at 用 greatest 保证严格递增，
      // 同一毫秒内连续保存也会前进 1ms，前端不会看成「没变化」。
      try {
        const result = await pool.query<NoteRow>(
          `update notes
              set title = coalesce($3::text, title),
                  content = coalesce($4::text, content),
                  updated_at = greatest($5::timestamptz, updated_at + interval '1 millisecond')
            where id = $1 and owner_id = $2
            returning ${NOTE_COLUMNS}`,
          [input.id, input.ownerId, input.title ?? null, input.content ?? null, input.updatedAt],
        );
        const row = result.rows[0];
        return row === undefined ? undefined : toNoteRecord(row);
      } catch (error) {
        if (isInvalidTextRepresentation(error)) return undefined;
        throw error;
      }
    },

    async moveNote(input: MoveNoteInput): Promise<NoteRecord | undefined> {
      const client = await pool.connect();
      try {
        await client.query('begin');
        // 锁住本人的整棵树：重排只在本人范围内发生，粒度足够小又能挡住并发拖拽交叉写
        const locked = await client.query<NoteRow>(
          `select ${NOTE_COLUMNS} from notes where owner_id = $1 for update`,
          [input.ownerId],
        );
        const rows = locked.rows.map(toNoteRecord);
        const plan = planMove(rows, input);
        if (!plan) {
          await client.query('rollback');
          return undefined;
        }
        const { note, orders } = plan;
        // 被移动行无条件写回 parent_id / sort_order；updated_at 用 greatest 保证严格递增
        const movedResult = await client.query<NoteRow>(
          `update notes
              set parent_id = $2,
                  sort_order = $3,
                  updated_at = greatest($4::timestamptz, updated_at + interval '1 millisecond')
            where id = $1
            returning ${NOTE_COLUMNS}`,
          [note.id, input.parentId, orders.get(note.id) ?? 0, input.updatedAt],
        );
        // 同级其余行只更新真正变化的 sort_order，且不刷新 updated_at
        for (const row of rows) {
          if (row.id === note.id) continue;
          const nextOrder = orders.get(row.id);
          if (nextOrder === undefined || nextOrder === row.sortOrder) continue;
          await client.query('update notes set sort_order = $2 where id = $1', [row.id, nextOrder]);
        }

        await client.query('commit');
        const movedRow = movedResult.rows[0];
        return movedRow === undefined ? undefined : toNoteRecord(movedRow);
      } catch (error) {
        try {
          await client.query('rollback');
        } catch {
          // 连接已断开时回滚也会失败：保留原始错误更重要
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async archiveNote(input: ArchiveNoteInput): Promise<NoteRecord | undefined> {
      // 单条 update 同时承担权限与幂等：非本人 / 已归档时 returning 为空 → 路由 404
      try {
        const result = await pool.query<NoteRow>(
          `update notes
              set archived_at = $3,
                  updated_at = greatest($3::timestamptz, updated_at + interval '1 millisecond')
            where id = $1 and owner_id = $2 and archived_at is null
            returning ${NOTE_COLUMNS}`,
          [input.id, input.ownerId, input.archivedAt],
        );
        const row = result.rows[0];
        return row === undefined ? undefined : toNoteRecord(row);
      } catch (error) {
        if (isInvalidTextRepresentation(error)) return undefined;
        throw error;
      }
    },
  };

  return {
    users,
    sessions,
    notes,
    async close(): Promise<void> {
      await pool.end();
    },
  };
}
