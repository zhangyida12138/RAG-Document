import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import { audienceJoins, canRead, canManage, canOrganize, role } from '../store/visibility.ts';
import { policy, check } from '../security/access.ts';
/**
 * 笔记（文档）REST：列表、新建、读取、保存、树移动。
 *
 * - 全部需要登录（复用 requireSession），写操作的 CSRF/Origin 校验由 app.ts 的前置中间件统一负责。
 * - 个人文档按所有者隔离。MySQL 共享读取同时检查单篇授权和空间角色。
 * - 时间对外统一 ISO 字符串，字段命名与 @ragdoc/contracts 保持一致。
 * - 列表按 sort_order 返回，前端用 parentId + sortOrder 还原侧栏页面树。
 */

import {
  ERROR_CODES,
  NOTE_BODY_LIMIT_BYTES,
  validateCreateNote,
  validateMoveNote,
  validateUpdateNote,
} from '@ragdoc/contracts';
import type { NoteRecord as NoteDto, NoteSummary } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { HttpError, errors } from '../http/errors.ts';
import { readJsonBody, sendJson, sendNoContent } from '../http/json.ts';
import { NoteTreeInvalidError } from '../store/types.ts';
import type { NoteRecord } from '../store/types.ts';
import { requireSession } from './auth.ts';

export type NotesListResponse = {
  notes: NoteSummary[];
};

export type NoteResponse = {
  note: NoteDto;
};

/** 只接受标准 uuid；非法 id 直接按「不存在」处理，避免把非法文本透传给数据库。 */
const NOTE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function containsBoard(content: string | undefined) {
  if (content === 'ragdoc:canvas:1') return true;
  const prefix = 'ragdoc:tiptap:1\n';
  if (!content?.startsWith(prefix)) return false;
  let found = false;
  try {
    JSON.parse(content.slice(prefix.length), (key, value: unknown) => {
      if (key === 'type' && value === 'inlineBoard') found = true;
      return value;
    });
  } catch {
    /* malformed legacy rich documents are rendered as plain text */
  }
  return found;
}

function noteNotFound(): HttpError {
  return new HttpError(404, ERROR_CODES.noteNotFound, '文档不存在');
}

function readNoteId(ctx: RequestContext): string {
  const id = (ctx.params['id'] ?? '').toLowerCase();
  if (!NOTE_ID_PATTERN.test(id)) {
    throw noteNotFound();
  }
  return id;
}

function toNoteDto(note: NoteRecord): NoteDto {
  return {
    id: note.id,
    ownerId: note.ownerId,
    ...(note.name ? { name: note.name } : {}),
    title: note.title,
    content: note.content,
    parentId: note.parentId,
    sortOrder: note.sortOrder,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
    archivedAt: note.archivedAt === null ? null : note.archivedAt.toISOString(),
  };
}

function toNoteSummary(note: NoteRecord): NoteSummary {
  return {
    id: note.id,
    title: note.title,
    parentId: note.parentId,
    sortOrder: note.sortOrder,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  };
}

/** GET /api/notes：本人未归档文档，按 sort_order（同级）升序。 */
export async function handleListNotes(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read');
  if (ctx.stores.mysql) {
    if (ctx.url.searchParams.has('references')) {
      const [notes] = await ctx.stores.mysql.execute(
        `SELECT n.id,n.title,k.name,k.space_id AS spaceId,s.name AS space,
          n.content='ragdoc:canvas:1' AS board,n.content LIKE 'ragdoc:markdown:1\n%' AS markdown
         FROM knowledge_nodes k JOIN notes n ON n.id=k.note_id JOIN users v ON v.id=?
         LEFT JOIN spaces s ON s.id=k.space_id ${audienceJoins}
         WHERE ${canRead} AND k.archived_at IS NULL AND n.archived_at IS NULL
         ORDER BY n.updated_at DESC,n.id`, [user.id]);
      return sendJson(ctx.res, 200, { notes });
    }
    const [notes] = await ctx.stores.mysql.execute<import('mysql2/promise').RowDataPacket[]>(
      `SELECT k.id,k.name,COALESCE(n.title,k.name) AS title,k.note_id IS NULL AS folder,
      pub.visible,pub.published,${canManage} AS mine,(n.content='ragdoc:canvas:1') AS board,n.content LIKE 'ragdoc:markdown:1\n%' AS markdown,
      org.state AS organization,${canOrganize} AS canOrganize,
      IF(k.owner_id=v.id OR sm.user_id IS NOT NULL,k.parent_id,NULL) AS parentId,k.sort_order AS sortOrder,
      k.created_at AS createdAt,COALESCE(n.updated_at,k.created_at) AS updatedAt,
      COALESCE(sm.access_role,m.access_role) AS sharedRole,k.space_id AS spaceId
      FROM knowledge_nodes k LEFT JOIN notes n ON n.id=k.note_id
      JOIN users v ON v.id=? ${audienceJoins}
      LEFT JOIN article_organization org ON org.node_id=k.id AND org.user_id=v.id
      WHERE ${canRead}
      AND k.archived_at IS NULL AND n.archived_at IS NULL AND (k.space_id <=> ? OR (? IS NULL AND k.space_id IS NOT NULL AND sm.user_id IS NULL AND k.owner_id<>v.id AND m.access_role='reader'))
      ORDER BY m.access_role IS NOT NULL,k.sort_order,k.created_at,k.id`,
      [user.id, ctx.url.searchParams.get('space'), ctx.url.searchParams.get('space')],
    );
    return sendJson(ctx.res, 200, { notes: notes.map(row => ({
      ...row, mine: Boolean(row.mine), canOrganize: Boolean(row.canOrganize),
    })) });
  }
  const notes = await ctx.stores.notes.listNotesByOwner(user.id);
  const body: NotesListResponse = { notes: notes.map(toNoteSummary) };
  sendJson(ctx.res, 200, body);
}

/** POST /api/notes：允许空 body，标题缺省「无标题文档」。 */
export async function handleCreateNote(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
  const access = await policy(ctx, user.id);
  check(access, 'read', 'create');
  const payload = await readJsonBody(ctx.req, NOTE_BODY_LIMIT_BYTES);
  const validation = validateCreateNote(payload);
  if (!validation.ok) {
    throw errors.validation('文档校验未通过', validation.errors);
  }

  if (access.denied.includes('board') && containsBoard(validation.value.content)) check(access, 'board');
  if (
    ctx.url.searchParams.has('import') ||
    (validation.value.content && validation.value.content !== 'ragdoc:canvas:1' && validation.value.content !== MARKDOWN_PREFIX)
  )
    check(access, 'import');
  const spaceId = ctx.url.searchParams.get('space');
  if (spaceId && !ctx.stores.mysql) throw errors.notFound('空间');
  const parentId = (payload as { parentId?: unknown } | null)?.parentId ?? null;
  if (
    parentId !== null &&
    (!ctx.stores.mysql || typeof parentId !== 'string' || !NOTE_ID_PATTERN.test(parentId))
  )
    throw errors.validation('上级节点无效', []);
  const note = await ctx.stores.notes
    .createNote({
      parentId,
      spaceId,
      ownerId: user.id,
      title: validation.value.title,
      content: validation.value.content,
      createdAt: new Date(ctx.now),
    })
    .catch((error: unknown) => {
      if (error instanceof NoteTreeInvalidError)
        throw new HttpError(400, ERROR_CODES.noteTreeInvalid, error.message);
      throw error;
    });
  const body = {
    note: {
      ...toNoteDto(note),
      live: Boolean(ctx.stores.mysql),
      mine: true,
      visible: true,
      published: false,
      role: note.ownerId === user.id ? 'owner' : 'editor',
      spaceId,
    },
  };
  sendJson(ctx.res, 201, body);
}

/**
 * DELETE /api/notes/:id：软删除（写 archived_at），列表不再返回。
 * 非本人 / 不存在 / 已归档统一 404，避免暴露他人文档是否存在。
 */
export async function handleDeleteNote(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read', 'archive');
  const id = readNoteId(ctx);
  const note = await ctx.stores.notes.archiveNote({
    ownerId: user.id,
    id,
    archivedAt: new Date(ctx.now),
  });
  if (note === undefined) {
    throw noteNotFound();
  }
  sendNoContent(ctx.res);
}

/** GET /api/notes/:id */
export async function handleGetNote(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
  check(
    await policy(ctx, user.id),
    'read',
    ...(ctx.url.searchParams.has('export') ? ['export' as const] : []),
  );
  const id = readNoteId(ctx);
  if (ctx.stores.mysql) {
    const reference = ctx.url.searchParams.get('reference');
    if (reference) {
      const preview = reference === 'thumbnail';
      const [targets] = await ctx.stores.mysql.execute<import('mysql2/promise').RowDataPacket[]>(
        `SELECT n.id,n.title,k.name,k.space_id AS spaceId,n.content='ragdoc:canvas:1' AS board,n.content LIKE 'ragdoc:markdown:1\n%' AS markdown
          ${preview ? ",n.content,IF(n.content='ragdoc:canvas:1',states.snapshot,NULL) AS snapshot" : ''}
         FROM knowledge_nodes k JOIN notes n ON n.id=k.note_id JOIN users v ON v.id=?
         ${audienceJoins}
         ${preview ? 'LEFT JOIN note_states states ON states.note_id=n.id' : ''}
         WHERE n.id=? AND ${canRead} AND k.archived_at IS NULL AND n.archived_at IS NULL`, [user.id, id]);
      const target = targets[0];
      if (!target) throw noteNotFound();
      if (target.snapshot) target.snapshot = target.snapshot.toString('base64');
      return sendJson(ctx.res, 200, { note: target });
    }
    const [rows] = await ctx.stores.mysql.execute<import('mysql2/promise').RowDataPacket[]>(
      `SELECT n.id,k.name,n.title,n.owner_id AS ownerId,
      IF(n.owner_id=v.id OR sm.user_id IS NOT NULL,k.parent_id,NULL) AS parentId,k.sort_order AS sortOrder,
      n.created_at AS createdAt,n.updated_at AS updatedAt,n.archived_at AS archivedAt,
      n.content,n.archived_at IS NULL AS live,states.revision,
      pub.visible,pub.published,${canManage} AS mine,${role} AS role,k.space_id AS spaceId
      FROM notes n JOIN knowledge_nodes k ON k.note_id=n.id JOIN users v ON v.id=?
      ${audienceJoins}
      LEFT JOIN note_states states ON states.note_id=n.id
      WHERE n.id=? AND ${canRead} AND (n.owner_id=v.id OR n.archived_at IS NULL)`,
      [user.id, id],
    );
    if (!rows[0]) throw noteNotFound();
    return sendJson(ctx.res, 200, { note: { ...rows[0], mine: Boolean(rows[0].mine) } });
  }
  const note = await ctx.stores.notes.findNoteById(user.id, id);
  if (note === undefined) {
    throw noteNotFound();
  }
  const body: NoteResponse = { note: toNoteDto(note) };
  sendJson(ctx.res, 200, body);
}

/** PATCH /api/notes/:id：body 至少包含 title 或 content，缺省字段保持不变。 */
export async function handleUpdateNote(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
  const access = await policy(ctx, user.id);
  check(access, 'read', 'edit');
  const id = readNoteId(ctx);
  const payload = await readJsonBody(ctx.req, NOTE_BODY_LIMIT_BYTES);
  const validation = validateUpdateNote(payload);
  if (!validation.ok) {
    throw errors.validation('文档保存校验未通过', validation.errors);
  }

  if (access.denied.includes('board') && containsBoard(validation.value.content)) check(access, 'board');
  const note = await ctx.stores.notes.updateNote({
    ownerId: user.id,
    id,
    title: validation.value.title,
    content: validation.value.content,
    updatedAt: new Date(ctx.now),
  });
  if (note === undefined) {
    throw noteNotFound();
  }
  const body: NoteResponse = { note: toNoteDto(note) };
  sendJson(ctx.res, 200, body);
}

/**
 * PATCH /api/notes/:id/tree：把文档移动到 parentId 下的第 index 位（同级重排 + 缩进）。
 *
 * - body 走 validateMoveNote：parentId 为 null（顶层）或非空字符串，index 为 0..100000 整数；
 * - store 返回 undefined（不存在 / 非本人 / 已归档）→ 404 NOTE_NOT_FOUND；
 * - 父级非法（不存在、已归档、自身、自身后代）或层级超过 NOTE_MAX_DEPTH → 400 NOTE_TREE_INVALID。
 */
export async function handleMoveNote(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read', 'move');
  const id = readNoteId(ctx);
  const payload = await readJsonBody(ctx.req, NOTE_BODY_LIMIT_BYTES);
  const validation = validateMoveNote(payload);
  if (!validation.ok) {
    throw errors.validation('文档移动校验未通过', validation.errors);
  }

  let note: NoteRecord | undefined;
  try {
    note = await ctx.stores.notes.moveNote({
      ownerId: user.id,
      id,
      parentId: validation.value.parentId,
      index: validation.value.index,
      updatedAt: new Date(ctx.now),
    });
  } catch (error) {
    if (error instanceof NoteTreeInvalidError) {
      throw new HttpError(400, ERROR_CODES.noteTreeInvalid, error.message);
    }
    throw error;
  }
  if (note === undefined) {
    throw noteNotFound();
  }
  const body: NoteResponse = { note: toNoteDto(note) };
  sendJson(ctx.res, 200, body);
}
