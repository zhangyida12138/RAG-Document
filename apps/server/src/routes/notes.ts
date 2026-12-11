/**
 * 笔记（文档）REST：列表、新建、读取、保存、树移动。
 *
 * - 全部需要登录（复用 requireSession），写操作的 CSRF/Origin 校验由 app.ts 的前置中间件统一负责。
 * - 所有者隔离在 store 层保证：非本人文档一律视为不存在 → 404 NOTE_NOT_FOUND。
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
  const notes = await ctx.stores.notes.listNotesByOwner(user.id);
  const body: NotesListResponse = { notes: notes.map(toNoteSummary) };
  sendJson(ctx.res, 200, body);
}

/** POST /api/notes：允许空 body，标题缺省「无标题文档」。 */
export async function handleCreateNote(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
  const payload = await readJsonBody(ctx.req, NOTE_BODY_LIMIT_BYTES);
  const validation = validateCreateNote(payload);
  if (!validation.ok) {
    throw errors.validation('文档校验未通过', validation.errors);
  }

  const note = await ctx.stores.notes.createNote({
    ownerId: user.id,
    title: validation.value.title,
    content: validation.value.content,
    createdAt: new Date(ctx.now),
  });
  const body: NoteResponse = { note: toNoteDto(note) };
  sendJson(ctx.res, 201, body);
}

/**
 * DELETE /api/notes/:id：软删除（写 archived_at），列表不再返回。
 * 非本人 / 不存在 / 已归档统一 404，避免暴露他人文档是否存在。
 */
export async function handleDeleteNote(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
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
  const id = readNoteId(ctx);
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
  const id = readNoteId(ctx);
  const payload = await readJsonBody(ctx.req, NOTE_BODY_LIMIT_BYTES);
  const validation = validateUpdateNote(payload);
  if (!validation.ok) {
    throw errors.validation('文档保存校验未通过', validation.errors);
  }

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
