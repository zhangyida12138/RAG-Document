import type { RowDataPacket } from 'mysql2/promise';
import { ERROR_CODES } from '@ragdoc/contracts';
import { errors, HttpError } from '../http/errors.ts';
import { check } from '../security/access.ts';
import { audienceJoins, canRead, visibleSpaceId } from './visibility.ts';
import { project } from './projection.ts';
import type { Pool } from 'mysql2/promise';
import type { AccessPolicy } from '@ragdoc/contracts';
import { literalSearch } from './literalSearch.ts';
import { auditRead, type ReaderIdentity } from '../http/readerAudit.ts';

export type Access = ReaderIdentity & {
  db: Pool;
  permissions: AccessPolicy;
  granted: Set<string>;
  spaces: { id: string; name: string }[];
  base: string;
  cancelled: () => boolean;
};
export type ReadPath =
  | '/spaces'
  | '/spaces/:id'
  | '/spaces/:id/tree'
  | '/documents'
  | '/documents/:id'
  | '/documents/:id/content'
  | '/documents/:id/export'
  | '/recent'
  | '/search';
const spaceSql = `COALESCE(${visibleSpaceId},'personal')`;
const source = `FROM knowledge_nodes k LEFT JOIN notes n ON n.id=k.note_id JOIN users v ON v.id=?
  ${audienceJoins} WHERE ${canRead} AND v.status='active' AND k.archived_at IS NULL AND n.archived_at IS NULL`;

async function tree(access: Access, space: string, documentId?: string) {
  // Limit detail reads to this lineage, then independently check each ancestor.
  const lineage = documentId
    ? `WITH RECURSIVE lineage AS (
    SELECT id,parent_id FROM knowledge_nodes WHERE note_id=?
    UNION DISTINCT SELECT p.id,p.parent_id FROM knowledge_nodes p JOIN lineage l ON l.parent_id=p.id
  )`
    : '';
  const [rows] = await access.db.execute<RowDataPacket[]>(
    `${lineage} SELECT k.id,k.name,k.note_id AS documentId,
    IF(k.owner_id=v.id OR sm.user_id IS NOT NULL,k.parent_id,NULL) AS parentId
    ${source} AND ${spaceSql}=? ${documentId ? 'AND k.id IN (SELECT id FROM lineage)' : ''}
    ORDER BY k.sort_order,k.created_at,k.id`,
    [...(documentId ? [documentId] : []), access.user, space],
  );
  const ids = new Set(rows.map((row) => row.id));
  for (const row of rows) if (!ids.has(row.parentId)) row.parentId = null;
  return rows;
}

// Find UTF-16 slice boundaries without materializing an array of the entire document.
export function readWindow(text: string, offset: number, limit: number) {
  let index = 0;
  function advance(count: number) {
    while (count > 0 && index < text.length) {
      index += text.codePointAt(index)! > 0xffff ? 2 : 1;
      count--;
    }
    return count;
  }
  if (advance(offset)) throw errors.validation('正文偏移量超出范围', []);
  const start = index;
  advance(limit);
  return {
    content: text.slice(start, index),
    offset,
    nextOffset: index < text.length ? offset + limit : null,
  };
}

export async function queryDocuments(
  access: Access,
  path: ReadPath,
  params = new URLSearchParams(),
  id?: string,
) {
  return auditRead(access, path, id ?? params.get('spaceId') ?? undefined, () =>
    readDocuments(access, path, params, id),
  );
}

async function readDocuments(access: Access, path: ReadPath, params: URLSearchParams, id?: string) {
  if (path.includes(':id') && !id) throw errors.notFound('资源');
  const scope =
    path === '/search'
      ? 'documents:search'
      : path === '/spaces' || path === '/spaces/:id'
        ? 'spaces:read'
        : 'documents:read';
  if (!access.granted.has(scope)) throw errors.notFound('资源');
  if (path === '/spaces') return { items: access.spaces };
  if (path.startsWith('/spaces/')) {
    const space = access.spaces.find((s) => s.id === id);
    if (!space) throw errors.notFound('知识库');
    return path.endsWith('/tree') ? { items: await tree(access, space.id) } : space;
  }
  const recent = path === '/recent';
  if (path.endsWith('/export') || params.get('format') === 'markdown') check(access.permissions, 'export');
  const space = params.get('spaceId');
  const search = path === '/search';
  const q = params.get('q')?.trim() ?? '';
  const limit = Number(params.get('limit') ?? 30);
  const since = params.get('updatedSince');
  let cursor = params.get('cursor') ?? '';
  const format = params.get('format') ?? (path.endsWith('/export') ? 'markdown' : 'text');
  const windowed = params.has('maxChars') || params.has('offset');
  const maxChars = params.get('maxChars') ?? '12000';
  const offset = params.get('offset') ?? '0';
  const expected = params.get('version');
  if (
    ((windowed || expected !== null) && path !== '/documents/:id/content') ||
    !/^[1-9]\d{0,4}$/.test(maxChars) ||
    Number(maxChars) > 30000 ||
    !/^(0|[1-9]\d{0,8})$/.test(offset) ||
    (expected !== null && (!expected || expected.length > 64)) ||
    new Set(params.keys()).size !== params.size ||
    (search && (!q || q.length > 200)) ||
    (params.has('limit') && !/^[1-9]\d{0,2}$/.test(params.get('limit')!)) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (cursor && !/^[a-f0-9-]{36}$/i.test(cursor)) ||
    (since !== null && !Number.isFinite(Date.parse(since))) ||
    (format !== 'text' && format !== 'markdown') ||
    (path === '/documents/:id' && format !== 'text')
  )
    throw errors.validation('无效查询参数', []);
  const allowed = access.spaces.map((s) => s.id).filter((s) => space === null || s === space);
  if (!allowed.length) {
    if (id || space !== null) throw errors.notFound('资源');
    return { items: [], cursor: null };
  }
  const pattern = search ? literalSearch(q) : null;
  const items: object[] = [];
  const batch = search ? 16 : recent ? limit : limit + 1;
  let scanned = 0;
  const sql = `SELECT n.id,k.name,n.title,n.updated_at AS updatedAt,${spaceSql} AS spaceId,
    (SELECT revision FROM note_states WHERE note_id=n.id) AS revision,
    (n.content='ragdoc:canvas:1') AS board ${id || search ? ',n.content' : ''}
    ${source} AND ${spaceSql} IN (${allowed.map(() => '?').join(',')})
    AND n.id ${id ? '=' : '>'}? ${since ? 'AND n.updated_at>=?' : ''} ORDER BY ${recent ? 'n.updated_at DESC,n.id' : 'n.id'} LIMIT ${id ? 1 : batch}`;
  do {
    const [rows] = await access.db.execute<RowDataPacket[]>(sql, [
      access.user,
      ...allowed,
      id ?? cursor,
      ...(since ? [new Date(since)] : []),
    ]);
    for (const row of rows) {
      const { id: docId, name, title, updatedAt, spaceId, revision, board } = row;
      const url = access.base + '/' + (spaceId === 'personal' ? '' : '?space=' + spaceId) + '#' + docId;
      const metadata = {
        id: docId,
        name,
        title,
        spaceId,
        updatedAt,
        url,
        version: updatedAt.getTime() + '-' + (revision ?? 0),
        board: !!board,
      };
      if (id) {
        if (expected !== null && expected !== metadata.version)
          throw new HttpError(409, ERROR_CODES.versionConflict, '版本已变化，请从头重新读取');
        const nodes = await tree(access, spaceId, docId);
        const index = new Map(nodes.map((n) => [n.id, n]));
        let current = nodes.find((n) => n.documentId === docId);
        if (!current) throw errors.notFound('文档');
        const names: string[] = [];
        while (current) {
          names.unshift(current.name);
          index.delete(current.id);
          current = index.get(current.parentId);
        }
        const body = project(row.content, format, !windowed || offset === '0');
        if (!windowed) return { ...metadata, path: names, format, ...body };
        const { content, blocks, ...flags } = body;
        return {
          ...metadata,
          path: names,
          format,
          ...flags,
          ...readWindow(content, Number(offset), Number(maxChars)),
          ...(offset === '0'
            ? { blockIds: blocks.slice(0, 100).map((b) => b.id), blockCount: blocks.length }
            : {}),
        };
      }
      let snippet = '';
      if (pattern) {
        const body = project(row.content, 'text', false).content;
        const position = body.search(pattern);
        if (position < 0 && !pattern.test(name) && !pattern.test(title)) {
          cursor = docId;
          continue;
        }
        if (position >= 0) snippet = body.slice(Math.max(0, position - 32), position + q.length + 96);
      }
      if (items.length === limit) return { items, cursor };
      items.push(search ? { ...metadata, snippet } : metadata);
      cursor = docId;
    }
    if (id) throw errors.notFound('文档');
    if (recent || rows.length < batch) break;
    scanned += rows.length;
    // A sparse search can continue from the last examined document without holding a connection indefinitely.
    if (search && scanned >= 256) return { items, cursor };
  } while (!access.cancelled());
  return { items, cursor: null };
}
