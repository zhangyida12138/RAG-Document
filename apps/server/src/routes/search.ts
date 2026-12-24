import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import type { RowDataPacket } from 'mysql2/promise';
import type { SearchHit } from '@ragdoc/contracts';
import { referenceId } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { policy, check } from '../security/access.ts';
import { audienceJoins, canRead } from '../store/visibility.ts';
import { requireSession } from './auth.ts';

type Source = Pick<SearchHit, 'id' | 'title' | 'spaceId' | 'name' | 'space'> & { content: string };
const prefix = 'ragdoc:tiptap:1\n';

// 只检索正文，避免将图片数据、样式、协作属性当作可搜索内容。
export function searchableText(content: string) {
  if (content === 'ragdoc:canvas:1') return '';
  if (content.startsWith(MARKDOWN_PREFIX)) return content.slice(MARKDOWN_PREFIX.length);
  if (!content.startsWith(prefix)) return content;
  const parts: string[] = [];
  function visit(node: { type: string; text?: string; content?: unknown[] }) {
    if (node.type === 'text') parts.push(node.text ?? '');
    else {
      if (Array.isArray(node.content)) node.content.forEach(child => visit(child as typeof node));
      parts.push('\n');
    }
  }
  try {
    visit(JSON.parse(content.slice(prefix.length)));
    return parts.join('');
  } catch { return content; }
}

export async function handleSearch(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read');
  const body = await readJsonBody(ctx.req) as { query?: unknown; cursor?: unknown } | null;
  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query || query.length > 200) return sendJson(ctx.res, 200, { hits: [] });
  let cursor = typeof body?.cursor === 'string' && referenceId.test(body.cursor) ? body.cursor : '';
  const pattern = new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'iu');
  const hits: SearchHit[] = [];
  const db = ctx.stores.mysql;
  // 分批读取有权限的文档，限制单次读取的富文本体积。
  do {
    const rows: Source[] = db ? (await db.execute<(RowDataPacket & Source)[]>(
      `SELECT n.id,n.title,n.content,k.name,k.space_id AS spaceId,s.name AS space
       FROM knowledge_nodes k JOIN notes n ON k.note_id=n.id JOIN users v ON v.id=?
       LEFT JOIN spaces s ON s.id=k.space_id ${audienceJoins}
       WHERE ${canRead} AND n.archived_at IS NULL AND k.archived_at IS NULL AND n.id>?
       ORDER BY n.id LIMIT 16`, [user.id, cursor]))[0] :
      (await ctx.stores.notes.listNotesByOwner(user.id)).filter(n => n.id > cursor)
        .sort((a,b) => a.id.localeCompare(b.id));
    for (const row of rows) {
      if (ctx.res.destroyed) return;
      const { id, title, name, space, spaceId, content } = row;
      cursor = id;
      const text = searchableText(content);
      const pos = text.search(pattern);
      if (pos < 0 && !pattern.test(title) && !pattern.test(name || '')) continue;
      if (hits.length === 30) return sendJson(ctx.res, 200, { hits, cursor: hits.at(-1)?.id });
      const end = pos + query.length + 105;
      hits.push({ id, title, name, space, spaceId,
        ...(pos < 0 && text ? { preview: text.slice(0, 145).replace(/[\r\n]+/g, ' ') + (text.length > 145 ? '…' : '') } : {}),
        snippet: pos < 0 ? '' : (pos > 32 ? '…' : '') + text.slice(Math.max(0,pos-32), end)
          .replace(/[\r\n]+/g,' ') + (end < text.length ? '…' : '') });
    }
    if (!db || rows.length < 16) break;
  } while (!ctx.res.destroyed);
  sendJson(ctx.res, 200, { hits });
}
