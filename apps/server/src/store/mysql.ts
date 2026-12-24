import { audienceJoins, canRead } from './visibility.ts';
import { errors } from '../http/errors.ts';
import { randomUUID } from 'node:crypto';
import { createPool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import {
  EmailTakenError,
  type Stores,
  type UserRecord,
  type NoteRecord,
  type SessionRecord,
} from './types.ts';
import { treeOwner, insertNode, moveNode } from './nodes.ts';

const user =
  `id,email,password_hash AS passwordHash,display_name AS displayName,status,created_at AS createdAt,updated_at AS updatedAt,
  (SELECT avatar_key FROM user_avatars WHERE user_id=users.id) AS avatarKey,
  (SELECT bio FROM user_profiles WHERE user_id=users.id) AS bio`;
const session = `id,user_id AS userId,token_digest AS tokenDigest,device_label AS deviceLabel,
  user_agent AS userAgent,created_at AS createdAt,last_used_at AS lastUsedAt,
  expires_at AS expiresAt,revoked_at AS revokedAt`;
const note = `n.id,n.owner_id AS ownerId,n.title,n.content,k.name,k.parent_id AS parentId,k.sort_order AS sortOrder,
  n.created_at AS createdAt,n.updated_at AS updatedAt,n.archived_at AS archivedAt
  FROM notes n JOIN knowledge_nodes k ON k.note_id=n.id`;
const advance = 'GREATEST(CAST(? AS DATETIME(3)),TIMESTAMPADD(MICROSECOND,1000,updated_at))';

export function createMysqlStores(uri: string): Stores {
  const pool = createPool({ uri, timezone: 'Z', charset: 'utf8mb4', connectionLimit: 8 });
  type DB = typeof pool | PoolConnection;
  async function select<T>(db: DB, sql: string, params: (string | null)[]): Promise<T[]> {
    const [rows] = await db.execute<(RowDataPacket & T)[]>(sql, params);
    return rows;
  }
  async function transaction<T>(run: (db: PoolConnection) => Promise<T>) {
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      const result = await run(db);
      await db.commit();
      return result;
    } catch (err) {
      await db.rollback();
      throw err;
    } finally {
      db.release();
    }
  }
  const find = async (db: DB, owner: string, id: string) =>
    (await select<NoteRecord>(db, `SELECT ${note} WHERE n.owner_id=? AND n.id=?`, [owner, id]))[0];

  async function writable(db: PoolConnection, user: string, id: string) {
    const [row] = await select<{ owner: string; space: string | null }>(
      db,
      `SELECT n.owner_id AS owner,k.space_id AS space
      FROM notes n JOIN knowledge_nodes k ON k.note_id=n.id JOIN users v ON v.id=? ${audienceJoins}
      WHERE n.id=? AND ${canRead} AND (n.owner_id=v.id OR (sm.access_role='editor' AND n.archived_at IS NULL)) FOR UPDATE`,
      [user, id],
    );
    return row;
  }
  return {
    mysql: pool,
    users: {
      async create(input) {
        const id = randomUUID();
        const now = new Date();
        try {
          await pool.execute(
            'INSERT INTO users (id,email,password_hash,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)',
            [id, input.email, input.passwordHash, input.displayName, now, now],
          );
        } catch (error) {
          if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new EmailTakenError(input.email);
          throw error;
        }
        return { ...input, id, status: 'active', createdAt: now, updatedAt: now };
      },
      async findByEmail(email) {
        return (await select<UserRecord>(pool, `SELECT ${user} FROM users WHERE email=?`, [email]))[0];
      },
      async findById(id) {
        return (await select<UserRecord>(pool, `SELECT ${user} FROM users WHERE id=?`, [id]))[0];
      },
      async updateStatus(id, status, at) {
        await pool.execute('UPDATE users SET status=?,updated_at=? WHERE id=?', [status, at, id]);
      },
    },
    sessions: {
      async create(input) {
        const row = {
          ...input,
          id: randomUUID(),
          deviceLabel: input.deviceLabel ?? null,
          userAgent: input.userAgent ?? null,
          lastUsedAt: input.createdAt,
          revokedAt: null,
        };
        await pool.execute(
          `INSERT INTO sessions
          (id,user_id,token_digest,device_label,user_agent,created_at,last_used_at,expires_at)
          VALUES (?,?,?,?,?,?,?,?)`,
          [
            row.id,
            row.userId,
            row.tokenDigest,
            row.deviceLabel,
            row.userAgent,
            row.createdAt,
            row.lastUsedAt,
            row.expiresAt,
          ],
        );
        return row;
      },
      async findByTokenDigest(digest) {
        return (
          await select<SessionRecord>(pool, `SELECT ${session} FROM sessions WHERE token_digest=?`, [digest])
        )[0];
      },
      async touchLastUsed(id, at) {
        await pool.execute('UPDATE sessions SET last_used_at=? WHERE id=?', [at, id]);
      },
      async revoke(id, at) {
        await pool.execute('UPDATE sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL', [at, id]);
      },
    },
    notes: {
      createNote(input) {
        return transaction(async (db) => {
          const owner = await treeOwner(db, input.ownerId, input.spaceId ?? null);
          const id = randomUUID();
          await db.execute(
            `INSERT INTO notes (id,owner_id,title,content,sort_order,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?)`,
            [id, owner, input.title, input.content, 0, input.createdAt, input.createdAt],
          );
          if (input.spaceId) await db.execute('INSERT INTO space_notes VALUES (?,?)', [id, input.spaceId]);
          await insertNode(
            db,
            owner,
            input.spaceId ?? null,
            id,
            input.title,
            input.parentId ?? null,
            input.createdAt,
            false,
            input.ownerId,
          );
          return (await find(db, owner, id))!;
        });
      },
      listNotesByOwner(owner) {
        return select<NoteRecord>(
          pool,
          `SELECT ${note} WHERE n.owner_id=? AND n.archived_at IS NULL
          ORDER BY k.sort_order,n.created_at,n.id`,
          [owner],
        );
      },
      findNoteById: (owner, id) => find(pool, owner, id),
      updateNote(input) {
        return transaction(async (db) => {
          const target = await writable(db, input.ownerId, input.id);
          if (!target) return undefined;
          if (input.content !== undefined) {
            const [states] = await db.execute<RowDataPacket[]>(
              'SELECT 1 FROM note_states WHERE note_id=? FOR UPDATE',
              [input.id],
            );
            if (states.length) throw errors.validation('此文档已启用协作，请刷新页面', []);
          }
          await db.execute(
            `UPDATE notes SET title=COALESCE(?,title),content=COALESCE(?,content),
            updated_at=${advance} WHERE owner_id=? AND id=?`,
            [input.title ?? null, input.content ?? null, input.updatedAt, target.owner, input.id],
          );
          return find(db, target.owner, input.id);
        });
      },
      moveNote(input) {
        return transaction(async (db) => {
          const target = await writable(db, input.ownerId, input.id);
          if (!target) return undefined;
          await db.execute('SELECT id FROM users WHERE id=? FOR UPDATE', [target.owner]);
          await moveNode(db, target.owner, target.space, input);
          await db.execute(`UPDATE notes SET updated_at=${advance} WHERE id=?`, [input.updatedAt, input.id]);
          return find(db, target.owner, input.id);
        });
      },
      archiveNote(input) {
        return transaction(async (db) => {
          const target = await writable(db, input.ownerId, input.id);
          if (!target) return undefined;
          const [result] = await db.execute<ResultSetHeader>(
            `UPDATE notes SET archived_at=?,updated_at=${advance}
            WHERE owner_id=? AND id=? AND archived_at IS NULL`,
            [input.archivedAt, input.archivedAt, target.owner, input.id],
          );
          return result.affectedRows ? find(db, target.owner, input.id) : undefined;
        });
      },
    },
    close: () => pool.end(),
  };
}
