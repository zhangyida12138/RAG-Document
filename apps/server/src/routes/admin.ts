import { writeLog } from '../http/log.ts';
import type { RowDataPacket } from 'mysql2/promise';
import { permissionLabels, type ManagedUser } from '@ragdoc/contracts';
import { requireSession } from './auth.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { errors } from '../http/errors.ts';
import type { RequestContext } from '../http/context.ts';
import { policy } from '../security/access.ts';

export async function admin(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db || !(await policy(ctx, user.id)).admin) throw errors.notFound('后台管理');
  if (ctx.method === 'POST') {
    const data = await readJsonBody(ctx.req, 4096);
    if (!data || typeof data !== 'object') throw errors.validation('操作无效', []);
    const { id, op, status, admin, denied } = data as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw errors.validation('请选择有效记录', []);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      // Serialize changes to the acting and target accounts before rechecking admin status.
      const [accounts] = await conn.execute<RowDataPacket[]>(
        `SELECT u.id,u.status,a.is_admin FROM users u
      LEFT JOIN user_access a ON a.user_id=u.id WHERE u.id IN (?,?) ORDER BY u.id FOR UPDATE`,
        [user.id, id],
      );
      const actor = accounts.find((a) => a.id === user.id);
      if (actor?.status !== 'active' || (!actor.is_admin && user.id !== ctx.config.adminUserId))
        throw errors.notFound('后台管理');
      if (op === 'archive' || op === 'restore') {
        const [rows] = await conn.execute<RowDataPacket[]>(
          'SELECT id FROM notes JOIN publications ON node_id=id WHERE id=? AND published=1 AND visible=1 FOR UPDATE',
          [id],
        );
        if (!rows.length) throw errors.notFound('文档');
        await conn.execute('UPDATE notes SET archived_at=?,updated_at=UTC_TIMESTAMP(3) WHERE id=?', [
          op === 'archive' ? new Date() : null,
          id,
        ]);
      } else {
        if (id === user.id || id === ctx.config.adminUserId || !accounts.some((a) => a.id === id))
          throw errors.validation('该账号不可修改', []);
        if (
          op === 'access' &&
          typeof admin === 'boolean' &&
          Array.isArray(denied) &&
          denied.every((v) => typeof v === 'string' && Object.hasOwn(permissionLabels, v))
        ) {
          const json = JSON.stringify([...new Set(denied)]);
          await conn.execute(
            `INSERT INTO user_access(user_id,is_admin,denied) VALUES(?,?,?)
         ON DUPLICATE KEY UPDATE is_admin=?,denied=?`,
            [id, admin, json, admin, json],
          );
        } else if ((op === 'status' || op === undefined) && (status === 'disabled' || status === 'active')) {
          await conn.execute('UPDATE users SET status=?,updated_at=UTC_TIMESTAMP(3) WHERE id=?', [
            status,
            id,
          ]);
          if (status === 'disabled')
            await conn.execute(
              'UPDATE sessions SET revoked_at=UTC_TIMESTAMP(3) WHERE user_id=? AND revoked_at IS NULL',
              [id],
            );
        } else throw errors.validation('管理操作无效', []);
      }
      await conn.commit();
      writeLog({
        time: new Date().toISOString(),
        action: op ?? 'status',
        actor: user.id,
        target: id,
        ...(op === 'access' ? { admin, denied } : op === 'status' ? { status } : {}),
      });
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
    return sendJson(ctx.res, 200, { ok: true });
  }
  const query = (ctx.url.searchParams.get('q') ?? '').trim().slice(0, 200);
  const page = Math.min(100000, Math.max(0, Math.floor(Number(ctx.url.searchParams.get('page')) || 0)));
  const offset = page * 25;
  if (ctx.url.searchParams.get('tab') === 'articles') {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT n.id,n.title,k.name,u.email,n.archived_at IS NOT NULL AS archived,
    n.content='ragdoc:canvas:1' AS board FROM notes n JOIN publications p ON p.node_id=n.id AND p.published=1 AND p.visible=1 JOIN users u ON u.id=p.author_id JOIN knowledge_nodes k ON k.note_id=n.id
    WHERE LOCATE(?,LOWER(CONCAT_WS(' ',n.title,k.name,u.email)))>0 ORDER BY n.updated_at DESC,n.id LIMIT 26 OFFSET ${offset}`,
      [query.toLowerCase()],
    );
    return sendJson(ctx.res, 200, {
      articles: rows.slice(0, 25).map((r) => ({ ...r, board: !!r.board, archived: !!r.archived })),
      more: rows.length > 25,
    });
  }
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT u.id,u.email,u.display_name AS name,u.status,a.is_admin,a.denied FROM users u
 LEFT JOIN user_access a ON a.user_id=u.id WHERE LOCATE(?,LOWER(CONCAT_WS(' ',u.display_name,u.email)))>0
 ORDER BY u.created_at DESC,u.id LIMIT 26 OFFSET ${offset}`,
    [query.toLowerCase()],
  );
  const accounts: ManagedUser[] = rows.slice(0, 25).map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    status: r.status,
    admin: !!r.is_admin || r.id === ctx.config.adminUserId,
    denied: r.id === ctx.config.adminUserId ? [] : (r.denied ?? []),
    protected: r.id === user.id || r.id === ctx.config.adminUserId,
  }));
  sendJson(ctx.res, 200, { accounts, more: rows.length > 25 });
}
