import { policy, check } from '../security/access.ts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import type { RequestContext } from '../http/context.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { errors } from '../http/errors.ts';
import { requireSession } from './auth.ts';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export async function spaces(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db && ctx.method === 'GET' && !ctx.params['id'])
    return sendJson(ctx.res, 200, {
      spaces: [],
      admin: false,
      denied: ['folders', 'space', 'join', 'members', 'share', 'restore', 'board'],
    });
  if (!db) throw errors.notFound('空间');
  const data = ctx.method === 'POST' ? await readJsonBody(ctx.req, 4096) : {};
  if (!data || typeof data !== 'object') throw errors.validation('参数错误', []);
  const { op, name, token, role, email } = data as Record<string, unknown>;
  const access = await policy(ctx, user.id);
  const space = ctx.params['id'];
  if (!space) {
    if (op === 'create') {
      check(access, 'space');
      if (typeof name !== 'string' || !name.trim() || name.length > 80)
        throw errors.validation('请输入空间名（最多 80 字）', []);
      const id = randomUUID();
      await db.execute('INSERT INTO spaces (id,owner_id,name) VALUES (?,?,?)', [id, user.id, name.trim()]);
      return sendJson(ctx.res, 201, { id });
    }
    if (op === 'join' && typeof token === 'string') {
      check(access, 'join');
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT i.space_id,i.access_role,s.owner_id FROM invitations i
          JOIN spaces s ON s.id=i.space_id WHERE i.token_hash=? AND i.expires_at>UTC_TIMESTAMP(3) FOR UPDATE`,
          [digest(token)],
        );
        const row = rows[0];
        if (!row || row.owner_id === user.id) throw errors.validation('邀请码不可用或已过期', []);
        await conn.execute(
          `INSERT INTO space_members VALUES (?,?,?) ON DUPLICATE KEY UPDATE
          access_role=IF(access_role='editor','editor',?)`,
          [row.space_id, user.id, row.access_role, row.access_role],
        );
        await conn.execute('DELETE FROM invitations WHERE token_hash=?', [digest(token)]);
        await conn.commit();
        return sendJson(ctx.res, 200, { id: row.space_id });
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
    }
    const [spaces] = await db.execute(
      `SELECT s.id,s.name,IF(s.owner_id=?,'owner',m.access_role) AS role
      FROM spaces s LEFT JOIN space_members m ON m.space_id=s.id AND m.user_id=?
      WHERE s.owner_id=? OR m.user_id IS NOT NULL ORDER BY s.name`,
      [user.id, user.id, user.id],
    );
    return sendJson(ctx.res, 200, { spaces, ...access });
  }
  check(access, 'members');
  const [owned] = await db.execute<RowDataPacket[]>('SELECT id FROM spaces WHERE id=? AND owner_id=?', [
    space,
    user.id,
  ]);
  if (!owned.length) throw errors.notFound('空间');
  if (op === 'invite' && (role === 'editor' || role === 'reader')) {
    const code = randomBytes(24).toString('base64url');
    await db.execute('INSERT INTO invitations VALUES (?,?,?,UTC_TIMESTAMP(3)+INTERVAL 24 HOUR)', [
      digest(code),
      space,
      role,
    ]);
    return sendJson(ctx.res, 200, { code });
  }
  if (op === 'cancel') await db.execute('DELETE FROM invitations WHERE space_id=?', [space]);
  if (typeof email === 'string') {
    const target = await ctx.stores.users.findByEmail(email.trim().toLowerCase());
    if (!target || target.id === user.id) throw errors.validation('请选择其他已注册用户', []);
    if (role === 'remove')
      await db.execute('DELETE FROM space_members WHERE space_id=? AND user_id=?', [space, target.id]);
    else if (role === 'editor' || role === 'reader')
      await db.execute('INSERT INTO space_members VALUES (?,?,?) ON DUPLICATE KEY UPDATE access_role=?', [
        space,
        target.id,
        role,
        role,
      ]);
  }
  const [members] = await db.execute(
    `SELECT u.email,m.access_role AS role FROM space_members m
    JOIN users u ON u.id=m.user_id WHERE m.space_id=?`,
    [space],
  );
  sendJson(ctx.res, 200, { members });
}
