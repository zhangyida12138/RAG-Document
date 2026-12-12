import type { RowDataPacket } from 'mysql2/promise';
import type { RequestContext } from '../http/context.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { errors } from '../http/errors.ts';
import { requireSession } from './auth.ts';

export async function team(ctx: RequestContext) {
  const { user, session } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db) throw errors.notFound('MySQL');
  const data = ctx.method === 'POST' ? await readJsonBody(ctx.req, 4096) : {};
  if (!data || typeof data !== 'object') throw errors.validation('参数错误', []);
  const { id, email, role, operation } = data as Record<string, unknown>;
  if (ctx.url.pathname === '/api/devices') {
    if (ctx.method === 'POST') {
      if (typeof id !== 'string') throw errors.validation('设备无效', []);
      await db.execute(
        `UPDATE sessions SET revoked_at=UTC_TIMESTAMP(3) WHERE user_id=? AND revoked_at IS NULL
        AND (id=? OR ?='all')`,
        [user.id, id, id],
      );
    }
    const [devices] = await db.execute(
      `SELECT id,user_agent AS agent,last_used_at AS lastUsed,
      id=? AS currentDevice FROM sessions WHERE user_id=? AND revoked_at IS NULL
      AND expires_at>UTC_TIMESTAMP(3) ORDER BY last_used_at DESC`,
      [session.id, user.id],
    );
    return sendJson(ctx.res, 200, { devices });
  }
  if (ctx.url.pathname === '/api/trash') {
    if (ctx.method === 'POST' && typeof id === 'string') {
      await db.execute('UPDATE notes SET archived_at=NULL WHERE owner_id=? AND id=?', [user.id, id]);
    }
    const [notes] = await db.execute(
      'SELECT id,title FROM notes WHERE owner_id=? AND archived_at IS NOT NULL ORDER BY archived_at DESC',
      [user.id],
    );
    return sendJson(ctx.res, 200, { notes });
  }
  const noteId = ctx.params['id']!;
  if (operation === 'archive') {
    const result = await ctx.stores.notes.archiveNote({
      ownerId: user.id,
      id: noteId,
      archivedAt: new Date(),
    });
    if (!result) throw errors.notFound('文档');
    return sendJson(ctx.res, 200, { ok: true });
  }
  if (!(await ctx.stores.notes.findNoteById(user.id, noteId))) throw errors.notFound('文档');
  const [scope] = await db.execute<RowDataPacket[]>('SELECT 1 FROM space_notes WHERE note_id=?', [noteId]);
  if (scope.length) throw errors.validation('请通过空间管理成员', []);
  if (ctx.method === 'POST') {
    if (typeof email !== 'string') throw errors.validation('请输入邮箱', []);
    const target = await ctx.stores.users.findByEmail(email.trim().toLowerCase());
    if (!target || target.id === user.id) throw errors.validation('请选择其他已注册账号', []);
    if (role === 'remove')
      await db.execute('DELETE FROM note_shares WHERE note_id=? AND user_id=?', [noteId, target.id]);
    else if (role === 'editor' || role === 'reader') {
      await db.execute(
        `INSERT INTO note_shares(note_id,user_id,access_role) VALUES(?,?,?)
        ON DUPLICATE KEY UPDATE access_role=?`,
        [noteId, target.id, role, role],
      );
    } else throw errors.validation('角色无效', []);
  }
  const [members] = await db.execute<RowDataPacket[]>(
    `SELECT u.email,m.access_role AS role FROM note_shares m
    JOIN users u ON u.id=m.user_id WHERE m.note_id=?`,
    [noteId],
  );
  sendJson(ctx.res, 200, { members });
}
