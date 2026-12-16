import { randomUUID } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { ERROR_CODES, referenceId } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { errors, HttpError } from '../http/errors.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { blockExcerpt } from '../store/blockExcerpt.ts';
import { audienceJoins, canRead, role } from '../store/visibility.ts';
import { requireSession } from './auth.ts';

async function excerpt(db: PoolConnection, viewer: string, snapshot: Buffer, block: string): Promise<string> {
  const quote = await blockExcerpt(snapshot, block, async target => {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT n.title,n.content='ragdoc:canvas:1' AS board
       FROM knowledge_nodes k JOIN notes n ON n.id=k.note_id JOIN users v ON v.id=?
       ${audienceJoins}
       WHERE n.id=? AND ${canRead} AND k.archived_at IS NULL AND n.archived_at IS NULL`,
      [viewer, target]);
    const row = rows[0];
    return row ? { title: typeof row.title === 'string' ? row.title : '', board: Boolean(row.board) } : null;
  });
  if (quote === null) throw errors.validation('内容块已删除或尚未保存，请重新定位', []);
  return quote;
}

type Input = { body?: string; blockId?: string; parentId?: string; thread?: string; resolved?: boolean; commentId?: string };

export async function comments(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const id = ctx.params.id ?? '';
  const edit = ctx.method === 'PATCH';
  const write = ctx.method === 'POST' || edit;
  if (!ctx.stores.mysql || !referenceId.test(id)) throw errors.notFound('文章');
  const input = write ? await readJsonBody(ctx.req) as Input : undefined;
  if (write) {
    const rate = ctx.limiter.consume('comment:' + user.id, { limit: 60, windowMs: 60000 }, ctx.now);
    if (!rate.allowed) throw errors.rateLimited(rate.retryAfterSeconds);
    if (!input || [input.blockId, input.parentId, input.thread, input.commentId].some(v =>
      v != null && (typeof v !== 'string' || !referenceId.test(v))))
      throw errors.validation('批注目标无效', []);
    if (edit) {
      if (!input.commentId) throw errors.validation('批注目标无效', []);
      if (typeof input.body !== 'string' || !input.body.trim() || input.body.length > 2000)
        throw errors.validation('批注不能为空，最多 2000 字', []);
    } else if (input.thread ? typeof input.resolved !== 'boolean' :
      typeof input.body !== 'string' || !input.body.trim() || input.body.length > 2000)
      throw errors.validation('批注不能为空，最多 2000 字', []);
  }
  const db = await ctx.stores.mysql.getConnection();
  let result: unknown;
  try {
    await db.beginTransaction();
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT ${role} AS accessRole,v.display_name AS author,a.denied
       FROM notes n JOIN knowledge_nodes k ON k.note_id=n.id JOIN users v ON v.id=?
       LEFT JOIN user_access a ON a.user_id=v.id ${audienceJoins}
       WHERE n.id=? AND v.status='active' AND n.archived_at IS NULL AND k.archived_at IS NULL
         AND ${canRead} ${write ? 'FOR UPDATE' : ''}`, [user.id, id]);
    const viewer = rows[0];
    const denied: string[] = user.id === ctx.config.adminUserId ? [] : viewer?.denied ?? [];
    if (!viewer || denied.includes('read')) throw errors.notFound('文章');
    const editor = !denied.includes('edit') && ['owner', 'editor'].includes(viewer.accessRole);
    if (!input) {
      if (ctx.url.searchParams.has('summary')) {
        const [threads] = await db.execute<RowDataPacket[]>(
          'SELECT block_id AS blockId FROM note_comments WHERE note_id=? AND parent_id IS NULL AND resolved=0', [id]);
        result = { blocks: threads.map(t => t.blockId) };
      } else {
        const [items] = await db.execute<RowDataPacket[]>(
          `SELECT id,parent_id AS parentId,block_id AS blockId,excerpt,author_name AS author,
           body,created_at AS createdAt,resolved,author_id=? AS mine FROM note_comments
           WHERE note_id=? ORDER BY created_at,id`, [user.id,id]);
        result = { items: items.map((entry) => ({
          ...entry, mine: !!entry.mine, resolved: !!entry.resolved, canResolve: editor || !!entry.mine,
        })) };
      }
    } else if (edit) {
      const commentId = input.commentId!;
      const [rows] = await db.execute<RowDataPacket[]>(
        'SELECT author_id FROM note_comments WHERE note_id=? AND id=? FOR UPDATE',
        [id, commentId]);
      const target = rows[0];
      if (!target) throw errors.notFound('批注');
      if (!editor && target.author_id !== user.id)
        throw new HttpError(403, ERROR_CODES.forbidden, '仅批注作者或编辑者可修改批注');
      await db.execute('UPDATE note_comments SET body=? WHERE id=?', [input.body!.trim(), commentId]);
      result = { ok: true };
    } else {
      const thread = input.thread ?? input.parentId;
      if (thread) {
        const [roots] = await db.execute<RowDataPacket[]>(
          'SELECT author_id,resolved FROM note_comments WHERE note_id=? AND id=? AND parent_id IS NULL FOR UPDATE',
          [id, thread]);
        const root = roots[0];
        if (!root) throw errors.notFound('批注');
        if (input.thread) {
          if (!editor && root.author_id !== user.id)
            throw new HttpError(403, ERROR_CODES.forbidden, '仅发起人或编辑者可更改批注状态');
          await db.execute('UPDATE note_comments SET resolved=? WHERE id=?', [!!input.resolved, thread]);
        } else if (root.resolved) throw errors.validation('该批注已解决，请先重新打开', []);
      }
      if (!input.thread) {
        const block = input.parentId ? null : input.blockId ?? null;
        let quote = '';
        if (block) {
          const [states] = await db.execute<RowDataPacket[]>('SELECT snapshot FROM note_states WHERE note_id=?', [id]);
          if (!states[0]) throw errors.notFound('内容块');
          quote = await excerpt(db, user.id, states[0].snapshot, block);
        }
        await db.execute(
          `INSERT INTO note_comments(id,note_id,parent_id,block_id,excerpt,author_id,author_name,body,created_at)
           VALUES(?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3))`,
          [randomUUID(),id,input.parentId ?? null,block,quote,user.id,viewer.author,input.body!.trim()]);
      }
      result = { ok: true };
    }
    await db.commit();
  } catch (err) {
    await db.rollback();
    throw err;
  } finally { db.release(); }
  if (write) await ctx.broadcast?.(id);
  sendJson(ctx.res, 200, result);
}
