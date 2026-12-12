import { requireSession } from './auth.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { errors } from '../http/errors.ts';
import type { RequestContext } from '../http/context.ts';

export async function admin(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db || user.id !== ctx.config.adminUserId) throw errors.notFound('后台管理');
  if (ctx.method === 'POST') {
    const data = await readJsonBody(ctx.req, 2048);
    if (!data || typeof data !== 'object') throw errors.validation('参数错误', []);
    const { id, status } = data as Record<string, unknown>;
    if (
      typeof id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(id) ||
      id === user.id ||
      (status !== 'disabled' && status !== 'active')
    )
      throw errors.validation('无法更改此账号', []);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute('UPDATE users SET status=?,updated_at=UTC_TIMESTAMP(3) WHERE id=?', [status, id]);
      if (status === 'disabled')
        await conn.execute(
          'UPDATE sessions SET revoked_at=UTC_TIMESTAMP(3) WHERE user_id=? AND revoked_at IS NULL',
          [id],
        );
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }
  const [accounts] = await db.execute(
    'SELECT id,email,display_name AS name,status FROM users WHERE id<>? ORDER BY created_at DESC LIMIT 200',
    [user.id],
  );
  sendJson(ctx.res, 200, {
    accounts,
    uptime: Math.floor(process.uptime()),
    memory: Math.round(process.memoryUsage().rss / 1048576),
  });
}
