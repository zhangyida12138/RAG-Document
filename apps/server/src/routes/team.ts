import { audienceJoins, canRead, canManage } from '../store/visibility.ts';
import { policy, check } from '../security/access.ts';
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
  const access = await policy(ctx, user.id);
  check(
    access,
    'read',
    ctx.url.pathname === '/api/trash' ? 'restore' : operation === 'archive' ? 'archive' : 'share',
  );
  if (ctx.url.pathname === '/api/trash') {
    const scope = `FROM knowledge_nodes k JOIN users v ON v.id=? LEFT JOIN notes n ON n.id=k.note_id
      ${audienceJoins} LEFT JOIN spaces sp ON sp.id=k.space_id
      WHERE ${canRead} AND (k.owner_id=v.id OR ${canManage}) AND COALESCE(k.archived_at,n.archived_at) IS NOT NULL`;
    if (ctx.method === 'POST') {
      const { ids = [id], operation: op = 'restore' } = data as Record<string, unknown>;
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        ids.length > 50 ||
        ids.some((x) => typeof x !== 'string' || x.length !== 36) ||
        new Set(ids).size !== ids.length ||
        !['restore', 'purge'].includes(String(op)) ||
        typeof op !== 'string'
      )
        throw errors.validation('请选择 1 至 50 项', []);
      const purge = op === 'purge';
      if (purge) check(access, 'archive', 'purge');
      const marks = ids.map(() => '?').join(',');
      const tx = await db.getConnection();
      try {
        await tx.beginTransaction();
        const [rows] = await tx.execute<RowDataPacket[]>(
          `SELECT k.id,k.note_id ${scope} AND k.id IN (${marks}) ${purge ? 'AND k.owner_id=v.id' : ''} FOR UPDATE`,
          [user.id, ...ids],
        );
        if (rows.length !== ids.length) throw errors.notFound('回收站项目');
        if (purge) {
          // Removing a parent can otherwise expose descendants outside a private folder.
          const [remaining] = await tx.execute<RowDataPacket[]>(
            `SELECT id FROM knowledge_nodes WHERE parent_id IN (${marks}) AND id NOT IN (${marks}) LIMIT 1 FOR UPDATE`,
            [...ids, ...ids],
          );
          if (remaining.length)
            throw errors.validation('仍有下级内容，请先恢复并移出下级内容，或同时选择已回收的下级项目。', []);
        }
        for (const row of rows) {
          const table = row.note_id ? 'notes' : 'knowledge_nodes';
          await tx.execute(
            (purge ? 'DELETE FROM ' + table : 'UPDATE ' + table + ' SET archived_at=NULL') +
              ' WHERE id=? AND archived_at IS NOT NULL',
            [row.note_id ?? row.id],
          );
        }
        await tx.commit();
      } catch (e) {
        await tx.rollback();
        throw e;
      } finally {
        tx.release();
      }
    }
    const [notes] = await db.execute(
      `SELECT k.id,(SELECT icon FROM note_icons WHERE note_id=n.id) AS icon,k.name AS title,sp.name AS space,
      IF(k.note_id IS NULL,'目录',IF(n.content='ragdoc:canvas:1','画板','文档')) AS kind,
      COALESCE(k.archived_at,n.archived_at) AS archivedAt,k.owner_id=v.id AS owned
      ${scope} ORDER BY archivedAt DESC,k.id`,
      [user.id],
    );
    return sendJson(ctx.res, 200, {
      notes,
      canPurge: !access.denied.includes('archive') && !access.denied.includes('purge'),
    });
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
