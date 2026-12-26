import { literalSearch } from '../store/literalSearch.ts';
import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import type { RowDataPacket } from 'mysql2/promise';
import type { SearchHit } from '@ragdoc/contracts';
import { referenceId } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { policy, check } from '../security/access.ts';
import { audienceJoins, canRead, visibleSpaceId } from '../store/visibility.ts';
import { requireSession } from './auth.ts';
import { errors } from '../http/errors.ts';

type Source = Pick<SearchHit, 'id' | 'title' | 'spaceId' | 'name' | 'space'> & { content: string; updatedAt: Date };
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
  const body = await readJsonBody(ctx.req) as Record<string, unknown> | null;
  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query || query.length > 200) return sendJson(ctx.res, 200, { hits: [] });
  const { spaceId: scope, days, favoritesOnly = false } = body ?? {};
  if ((scope != null && (typeof scope !== 'string' || !referenceId.test(scope))) ||
      (days !== undefined && days !== 1 && days !== 7 && days !== 30) ||
      typeof favoritesOnly !== 'boolean') {
    throw errors.validation('搜索筛选条件无效', []);
  }
  const since = days ? new Date(Date.now() - days * 86400000) : null;
  const filters: string[] = [];
  const params: (string | Date | null)[] = [];
  if (scope !== undefined) {
    filters.push(`AND ${visibleSpaceId} <=> ?`);
    params.push(scope);
  }
  if (since) {
    filters.push('AND n.updated_at >= ?');
    params.push(since);
  }
  if (favoritesOnly) {
    filters.push(`AND EXISTS (SELECT 1 FROM document_favorites f
      WHERE f.user_id=v.id AND f.node_id=k.id AND f.starred=1)`);
  }
  let cursor = typeof body?.cursor === 'string' && referenceId.test(body.cursor) ? body.cursor : '';
  const pattern = literalSearch(query);
  const hits: SearchHit[] = [];
  const db = ctx.stores.mysql;
  // 分批读取有权限的文档，限制单次读取的富文本体积。
  do {
    const rows: Source[] = db ? (await db.execute<(RowDataPacket & Source)[]>(
      `SELECT n.id,n.title,n.content,n.updated_at AS updatedAt,k.name,${visibleSpaceId} AS spaceId,s.name AS space
       FROM knowledge_nodes k JOIN notes n ON k.note_id=n.id JOIN users v ON v.id=?
       ${audienceJoins} LEFT JOIN spaces s ON s.id=${visibleSpaceId}
       WHERE ${canRead} AND n.archived_at IS NULL AND k.archived_at IS NULL AND n.id>?
       ${filters.join(' ')}
       ORDER BY n.id LIMIT 16`, [user.id, cursor, ...params]))[0] :
      (await ctx.stores.notes.listNotesByOwner(user.id)).filter(n =>
        !favoritesOnly && scope == null && n.id > cursor && (!since || n.updatedAt >= since))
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
      hits.push({ id, title, name, space, spaceId, updatedAt: row.updatedAt.toISOString(),
        ...(pos < 0 && text ? { preview: text.slice(0, 145).replace(/[\r\n]+/g, ' ') + (text.length > 145 ? '…' : '') } : {}),
        snippet: pos < 0 ? '' : (pos > 32 ? '…' : '') + text.slice(Math.max(0,pos-32), end)
          .replace(/[\r\n]+/g,' ') + (end < text.length ? '…' : '') });
    }
    if (!db || rows.length < 16) break;
  } while (!ctx.res.destroyed);
  sendJson(ctx.res, 200, { hits });
}
