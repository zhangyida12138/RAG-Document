/**
 * 笔记（文档）REST 封装：只负责拼路径、取契约字段、把错误码翻成中文提示。
 *
 * 会话 Cookie、CSRF 头、错误体归一全部复用 ../../api/http.ts，不在这里另起一套请求逻辑。
 * 路径与响应体见 apps/server/src/routes/notes.ts。
 */

import type {
  CreateNoteRequest,
  MoveNoteRequest,
  NoteRecord,
  NoteSummary,
  UpdateNoteRequest,
} from '@ragdoc/contracts';

import { ApiError, patchJson, postJson, requestJson } from '../../api/http.ts';

type NotesListResponse = {
  notes: NoteSummary[];
};

type NoteResponse = {
  note: NoteRecord;
};

export const currentSpaceId = () => new URLSearchParams(location.search).get('space');
function spacePath(path: string) {
  const spaceId = currentSpaceId();
  return spaceId ? path + '?space=' + encodeURIComponent(spaceId) : path;
}

/** GET /api/notes：本人未归档文档，服务端按 parentId + sortOrder 返回树顺序。 */
export async function listNotes(): Promise<NoteSummary[]> {
  const body = await requestJson<NotesListResponse>(spacePath('/api/notes'), { method: 'GET' });
  return body.notes;
}

export type ShareLinkResponse = { token: string; url: string; expiresAt: string; expiresInSeconds: number };
/** POST /api/share：申请 10 分钟有效的临时只读链接。 */
export async function createShareLink(noteId: string): Promise<ShareLinkResponse> {
  return postJson<ShareLinkResponse>('/api/share', { noteId });
}

export function claimShare(token: string) {
  return postJson<{ noteId: string; spaceId: string | null }>('/api/share/' + encodeURIComponent(token), {});
}

/** GET /api/notes/:id */
export async function getNote(id: string, exporting = false): Promise<NoteRecord> {
  const body = await requestJson<NoteResponse>(
    `/api/notes/${encodeURIComponent(id)}${exporting ? '?export=1' : ''}`,
    {
      method: 'GET',
    },
  );
  return body.note;
}

/** POST /api/notes：省略字段时服务端补缺省标题与空正文。 */
export async function createNote(
  input: Partial<CreateNoteRequest> = {},
  imported = false,
): Promise<NoteRecord> {
  const body = await postJson<NoteResponse>(
    spacePath('/api/notes') + (imported ? (currentSpaceId() ? '&' : '?') + 'import=1' : ''),
    input,
  );
  return body.note;
}

/** PATCH /api/notes/:id：只提交需要变更的字段。 */
export async function updateNote(id: string, input: UpdateNoteRequest): Promise<NoteRecord> {
  const body = await patchJson<NoteResponse>(`/api/notes/${encodeURIComponent(id)}`, input);
  return body.note;
}

/** PATCH /api/notes/:id/tree：拖拽后把文档移动到目标父级的第 index 位。 */
export async function moveNote(id: string, input: MoveNoteRequest): Promise<NoteRecord> {
  const body = await patchJson<NoteResponse>(`/api/notes/${encodeURIComponent(id)}/tree`, input);
  return body.note;
}

function describeValidationError(error: ApiError): string {
  const first = error.details[0];
  return first === undefined ? '内容未通过校验，请检查后重试。' : first.message;
}

/** 把 notes 相关错误码翻译成可操作的中文提示（错误码见 packages/contracts 的 ERROR_CODES）。 */
export function describeNoteError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'INTERNAL_ERROR':
      case 'FORBIDDEN':
        return error.message;
      case 'NOTE_NOT_FOUND':
        return '文档不存在或已被删除。';
      case 'NOTE_TREE_INVALID':
        return '不能移动到该位置：层级过深或会形成环。';
      case 'VALIDATION_ERROR':
        return describeValidationError(error);
      case 'UNAUTHENTICATED':
        return '会话已失效，请重新登录。';
      case 'CSRF_INVALID':
        return '安全令牌已刷新，请再试一次。';
      case 'RATE_LIMITED':
        return error.retryAfterSeconds === null
          ? '操作过于频繁，请稍后再试。'
          : `操作过于频繁，请在 ${error.retryAfterSeconds} 秒后重试。`;
      case 'PAYLOAD_TOO_LARGE':
        return '文档内容过大，服务端拒绝保存，请拆分后再试。';
      case 'NETWORK_ERROR':
        return '无法连接服务端，改动仍保留在当前页面。';
      default:
        return `操作失败（${error.code}），请稍后重试。`;
    }
  }
  return '操作失败，请稍后重试。';
}

export function changeNode(input: {
  op: 'rename' | 'create' | 'archive' | 'move';
  id?: string;
  name?: string;
  parentId?: string | null;
  index?: number;
}) {
  return postJson(spacePath('/api/nodes'), input);
}
