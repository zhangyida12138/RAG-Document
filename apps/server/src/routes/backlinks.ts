import type { RowDataPacket } from 'mysql2/promise';
import { referenceId, type Backlink } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { sendJson } from '../http/json.ts';
import { errors } from '../http/errors.ts';
import { check, policy } from '../security/access.ts';
import { audienceJoins, canRead, visibleSpaceId } from '../store/visibility.ts';
import { requireSession } from './auth.ts';

const prefix = 'ragdoc:tiptap:1\n';
type Block = { type: string; text?: string; attrs?: { targetId?: string }; content?: Block[] };

// Only structured references count. A pasted UUID or URL in a code block is not a link.
export function mentions(content: string, target: string) {
  if (!content.startsWith(prefix)) return null;
  let count = 0;
  let before = '', after = '';
  function visit(parent: Block) {
    const children = parent.content;
    if (!Array.isArray(children) || parent.type === 'codeBlock') return;
    for (const [index, child] of children.entries()) {
      if (child.type !== 'pageReference') {
        visit(child);
        continue;
      }
      if (child.attrs?.targetId?.toLowerCase() !== target) continue;
      if (++count !== 1) continue;
      const text = (nodes: Block[]) => nodes.map(n => n.type === 'text' ? n.text : ' ').join('');
      before = text(children.slice(0, index)).slice(-60);
      after = text(children.slice(index + 1)).slice(0, 90);
    }
  }
  try {
    const doc = JSON.parse(content.slice(prefix.length));
    if (doc.type === 'doc') visit(doc);
  } catch { return null; }
  return count ? { count, before, after } : null;
}

export async function backlinks(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read');
  const target = ctx.params.id?.toLowerCase();
  const db = ctx.stores.mysql;
  if (!db || !target || !referenceId.test(target)) throw errors.notFound('文档');
  const readable = `FROM knowledge_nodes k JOIN notes n ON n.id=k.note_id JOIN users v ON v.id=?
    ${audienceJoins} LEFT JOIN spaces s ON s.id=${visibleSpaceId}
    WHERE ${canRead} AND n.archived_at IS NULL AND k.archived_at IS NULL`;
  const [access] = await db.execute<RowDataPacket[]>(`SELECT n.id ${readable} AND n.id=?`, [user.id, target]);
  if (!access.length) throw errors.notFound('文档');

  let cursor = ctx.url.searchParams.get('cursor') || '';
  if (cursor && !referenceId.test(cursor)) throw errors.validation('无效的分页位置', []);
  const items: Backlink[] = [];
  while (!ctx.res.destroyed) {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT n.id,n.title,k.name,n.content,s.name AS space,${visibleSpaceId} AS spaceId
       ${readable} AND n.id<>? AND n.id>? AND LOCATE(?, LOWER(n.content))>0
       ORDER BY n.id LIMIT 8`, [user.id, target, cursor, target]);
    for (const row of rows) {
      const summary = mentions(row.content, target);
      if (summary) {
        if (items.length === 20) return sendJson(ctx.res, 200, { items, cursor });
        items.push({ id: row.id, title: row.title || row.name, space: row.space, spaceId: row.spaceId, ...summary });
      }
      cursor = row.id;
    }
    if (rows.length < 8) return sendJson(ctx.res, 200, { items });
  }
}
