/**
 * 两端共享的数据契约与校验。
 *
 * 该模块会被 apps/server 用 Node 原生类型擦除直接运行，因此只允许「可擦除语法」：
 * 不使用 enum、namespace、参数属性（tsconfig 已开启 erasableSyntaxOnly 强制约束）。
 */

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;
export const DISPLAY_NAME_MAX_LENGTH = 40;

export const NOTE_TITLE_MAX_LENGTH = 200;
export const NOTE_CONTENT_MAX_LENGTH = 200_000;
export const referenceModes = ['title', 'url', 'thumbnail'] as const;
export type ReferenceMode = typeof referenceModes[number];
export const referenceId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 单条网页链接，禁止凭据、控制字符和非 HTTP 协议。 */
export function referenceUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 4096 || !/^https?:\/\//i.test(value)
    || /[\s\x00-\x1f\x7f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password || url.href.length > 4096 ? null : url;
  } catch { return null; }
}

export type Backlink = {
  id: string;
  title: string;
  space: string | null;
  spaceId: string | null;
  count: number;
  before: string;
  after: string;
};

export type SearchHit = {
  id: string;
  title: string;
  updatedAt: string;
  name?: string | null;
  space?: string | null;
  spaceId?: string | null;
  snippet: string;
  preview?: string;
};

export type ReferenceTarget = {
  id: string;
  title: string;
  name?: string;
  spaceId?: string | null;
  space?: string | null;
  board?: boolean;
  markdown?: boolean;
  content?: string;
  snapshot?: string;
};
// Reserve space for JSON escaping and collaborative edits below the 1 MiB request limit.
export const MEDIA_LIMIT = 25 * 1024 * 1024;
export const mediaTypes = {
  image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
  video: ['video/mp4', 'video/webm', 'video/ogg'],
  audio: ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/webm', 'audio/flac'],
};
export type MediaKind = keyof typeof mediaTypes;
export type NoteComment = {
  id: string; parentId: string | null; blockId: string | null; excerpt: string;
  author: string; body: string; createdAt: string; resolved: boolean; canResolve: boolean; mine: boolean;
};
export type VersionEntry = {
  seq: number; authorId: string; author: string; time: number; restoredFrom: number | null;
};
export type VersionPreview = { before: string; after: string; revision: number };

export type MediaRef = { id: string; kind: MediaKind; name: string };

export const NOTE_IMAGE_MAX_LENGTH = 700_000;

function fitsRichDocument(raw: string) {
  const prefix = 'ragdoc:tiptap:1\n';
  if (!raw.startsWith(prefix) || raw.length > NOTE_CONTENT_MAX_LENGTH + NOTE_IMAGE_MAX_LENGTH) return false;
  let imageChars = 0;
  try {
    const doc = JSON.parse(raw.slice(prefix.length));
    if (doc?.type !== 'doc') return false;
    const pending = [doc];
    while (pending.length) {
      const node = pending.pop();
      if (node?.type === 'image' && typeof node.attrs?.src === 'string' &&
          /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(node.attrs.src))
        imageChars += node.attrs.src.length;
      if (Array.isArray(node?.content)) for (const child of node.content) pending.push(child);
    }
    return raw.length - imageChars <= NOTE_CONTENT_MAX_LENGTH;
  } catch {
    return false;
  }
}
/** 标题留空时的缺省值（编辑器里清空标题也回落到这里）。 */
export const NOTE_DEFAULT_TITLE = '无标题文档';
/**
 * 笔记接口的请求体上限（1 MiB）。
 * 认证接口仍用 32 KiB；正文上限 200k 字符按 UTF-8 最多约 600 KiB，加上 JSON 转义余量。
 */
export const NOTE_BODY_LIMIT_BYTES = 1024 * 1024;
/**
 * 文档树最大层级：根文档为第 0 层，最深只允许到第 NOTE_MAX_DEPTH 层。
 * 前端限制横向缩进、服务端在移动时校验，两端共用同一个常量，避免各写一个数字漂移。
 */
export const NOTE_MAX_DEPTH = 8;

export const SESSION_COOKIE_NAME = 'rag_sid';
export const CSRF_COOKIE_NAME = 'rag_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ERROR_CODES = {
  validationFailed: 'VALIDATION_ERROR',
  emailTaken: 'EMAIL_TAKEN',
  invalidCredentials: 'INVALID_CREDENTIALS',
  unauthenticated: 'UNAUTHENTICATED',
  forbidden: 'FORBIDDEN',
  accountDisabled: 'ACCOUNT_DISABLED',
  originNotAllowed: 'ORIGIN_NOT_ALLOWED',
  csrfInvalid: 'CSRF_INVALID',
  rateLimited: 'RATE_LIMITED',
  payloadTooLarge: 'PAYLOAD_TOO_LARGE',
  notFound: 'NOT_FOUND',
  noteNotFound: 'NOTE_NOT_FOUND',
  versionConflict: 'VERSION_CONFLICT',
  /** 文档树的移动非法（父级不存在 / 已归档 / 形成环 / 层级过深）。 */
  noteTreeInvalid: 'NOTE_TREE_INVALID',
  methodNotAllowed: 'METHOD_NOT_ALLOWED',
  internal: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export type FieldError = {
  field: string;
  message: string;
};

/** 对外暴露的用户视图，绝不包含 password_hash。 */
export type PublicUser = {
  id: string;
  email: string;
  displayName: string;
  avatarKey?: string;
  bio?: string;
  createdAt: string;
};

export type RegisterRequest = {
  email: string;
  password: string;
  displayName: string;
};

export type LoginRequest = {
  email: string;
  password: string;
};

export type AuthResponse = {
  user: PublicUser;
};

export type CsrfResponse = {
  csrfToken: string;
};

export type ApiErrorBody = {
  error: {
    requestId?: string;
    code: ErrorCode;
    message: string;
    details?: FieldError[];
  };
};

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };

/** 邮箱统一按「去首尾空白 + 小写」存储与比较。 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function readObject(payload: unknown): Record<string, unknown> | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return undefined;
  }
  return payload as Record<string, unknown>;
}

function readString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

function checkEmail(raw: string | undefined, errors: FieldError[]): string | undefined {
  const email = normalizeEmail(raw ?? '');
  if (email.length === 0) {
    errors.push({ field: 'email', message: '邮箱不能为空' });
    return undefined;
  }
  if (email.length > EMAIL_MAX_LENGTH) {
    errors.push({ field: 'email', message: `邮箱最长 ${EMAIL_MAX_LENGTH} 个字符` });
    return undefined;
  }
  if (!EMAIL_PATTERN.test(email)) {
    errors.push({ field: 'email', message: '邮箱格式不正确' });
    return undefined;
  }
  return email;
}

function checkPassword(raw: string | undefined, errors: FieldError[]): string | undefined {
  if (raw === undefined || raw.length === 0) {
    errors.push({ field: 'password', message: '密码不能为空' });
    return undefined;
  }
  if (raw.length < PASSWORD_MIN_LENGTH) {
    errors.push({ field: 'password', message: `密码至少 ${PASSWORD_MIN_LENGTH} 位` });
    return undefined;
  }
  if (raw.length > PASSWORD_MAX_LENGTH) {
    errors.push({ field: 'password', message: `密码最长 ${PASSWORD_MAX_LENGTH} 位` });
    return undefined;
  }
  return raw;
}

export function checkDisplayName(raw: string | undefined, errors: FieldError[]): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || /[\r\n\t]/.test(trimmed)) {
    errors.push({ field: 'displayName', message: '请输入有效昵称' });
    return undefined;
  }
  if (trimmed.length > DISPLAY_NAME_MAX_LENGTH) {
    errors.push({
      field: 'displayName',
      message: `昵称最长 ${DISPLAY_NAME_MAX_LENGTH} 个字符`,
    });
    return undefined;
  }
  return trimmed;
}

export function validateRegister(payload: unknown): ValidationResult<RegisterRequest> {
  const body = readObject(payload);
  if (body === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体必须是 JSON 对象' }] };
  }
  const errors: FieldError[] = [];
  const email = checkEmail(readString(body, 'email'), errors);
  const password = checkPassword(readString(body, 'password'), errors);
  const displayName = checkDisplayName(readString(body, 'displayName'), errors);
  if (errors.length > 0 || email === undefined || password === undefined || displayName === undefined) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: { email, password, displayName },
  };
}

export function validateLogin(payload: unknown): ValidationResult<LoginRequest> {
  const body = readObject(payload);
  if (body === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体必须是 JSON 对象' }] };
  }
  const errors: FieldError[] = [];
  const email = checkEmail(readString(body, 'email'), errors);
  const password = checkPassword(readString(body, 'password'), errors);
  if (errors.length > 0 || email === undefined || password === undefined) {
    return { ok: false, errors };
  }
  return { ok: true, value: { email, password } };
}

/** 对外的笔记（文档）视图，时间统一为 ISO 字符串。 */
export type NoteRecord = {
  mine?: boolean;
  visible?: boolean;
  published?: boolean;
  name?: string;
  revision?: number;
  spaceId?: string | null;
  live?: boolean;
  role?: 'reader' | 'editor' | 'owner';
  id: string;
  ownerId: string;
  title: string;
  content: string;
  /** 父文档 id；null 表示顶层文档。 */
  parentId: string | null;
  /** 同父级内的顺序（密排 0..n-1）。 */
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
};

/** 列表只给文档树需要的字段，不带正文。 */
export const MARKDOWN_PREFIX = 'ragdoc:markdown:1\n';
// Persisted in pageAppearance by index. Append new symbols without reordering.
export const pageIcons = ['📖','🍃','🗂️','💡','📝','🌱','🎯','💬','🚀','🧩'] as const;
export type NoteSummary = {
  icon?: number | null;
  organization?: 'pinned' | 'filed' | null;
  canOrganize?: boolean;
  mine?: boolean;
  visible?: boolean;
  published?: boolean;
  name?: string;
  folder?: boolean;
  board?: boolean;
  markdown?: boolean;
  sharedRole?: 'reader' | 'editor' | null;
  spaceId?: string | null;
  live?: boolean;
  role?: 'reader' | 'editor' | 'owner';
  id: string;
  title: string;
  /** 侧栏靠 parentId + sortOrder 还原整棵树。 */
  parentId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

/** 新建的入参：校验后标题与正文都已补齐缺省值。 */
export type CreateNoteRequest = {
  parentId?: string | null;
  title: string;
  content: string;
};

/** 保存的入参：至少带一个字段，缺省字段保持不变。 */
export type UpdateNoteRequest = {
  title?: string;
  content?: string;
};

const NOTE_FIELD_LABELS: Record<string, string> = { title: '标题', content: '正文' };

/** 字段存在就必须是字符串；缺省或 null 视为未提供，避免静默丢掉类型错误。 */
function readNoteField(
  source: Record<string, unknown>,
  key: string,
  errors: FieldError[],
): string | undefined {
  const value = source[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    errors.push({ field: key, message: `${NOTE_FIELD_LABELS[key] ?? key}必须是字符串` });
    return undefined;
  }
  return value;
}

function checkNoteTitle(raw: string | undefined, errors: FieldError[]): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return NOTE_DEFAULT_TITLE;
  if (trimmed.length > NOTE_TITLE_MAX_LENGTH) {
    errors.push({ field: 'title', message: `标题最长 ${NOTE_TITLE_MAX_LENGTH} 个字符` });
    return undefined;
  }
  return trimmed;
}

function checkNoteContent(raw: string | undefined, errors: FieldError[]): string | undefined {
  if (raw === undefined) return undefined;
  if (raw.length > NOTE_CONTENT_MAX_LENGTH && !fitsRichDocument(raw)) {
    errors.push({ field: 'content', message: `正文最长 ${NOTE_CONTENT_MAX_LENGTH} 个字符` });
    return undefined;
  }
  return raw;
}

/** 新建允许空 body：标题回落 "无标题文档"，正文回落空串。 */
export function validateCreateNote(payload: unknown): ValidationResult<CreateNoteRequest> {
  const body = payload === undefined ? {} : readObject(payload);
  if (body === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体必须是 JSON 对象' }] };
  }
  const errors: FieldError[] = [];
  const title = checkNoteTitle(readNoteField(body, 'title', errors), errors) ?? NOTE_DEFAULT_TITLE;
  const content = checkNoteContent(readNoteField(body, 'content', errors), errors) ?? '';
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: { title, content } };
}

/** 保存至少要带 title 或 content，空 body 视为 VALIDATION_ERROR。 */
export function validateUpdateNote(payload: unknown): ValidationResult<UpdateNoteRequest> {
  if (payload === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体不能为空，至少要包含 title 或 content' }] };
  }
  const body = readObject(payload);
  if (body === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体必须是 JSON 对象' }] };
  }
  const errors: FieldError[] = [];
  const title = checkNoteTitle(readNoteField(body, 'title', errors), errors);
  const content = checkNoteContent(readNoteField(body, 'content', errors), errors);
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  if (title === undefined && content === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体不能为空，至少要包含 title 或 content' }] };
  }
  const value: UpdateNoteRequest = {};
  if (title !== undefined) value.title = title;
  if (content !== undefined) value.content = content;
  return { ok: true, value };
}

/** 移动请求的 index 上限：覆盖极端大纲，又不给脏值留空间。 */
const NOTE_MOVE_INDEX_MAX = 100_000;
/** parentId 是 uuid 文本（36 位），上限 64 给未来的 id 方案留余量。 */
const NOTE_PARENT_ID_MAX_LENGTH = 64;

/** 文档树移动入参：拖到哪个父级下的第几位。 */
export type MoveNoteRequest = {
  /** 目标父文档 id；null 表示移动到顶层。 */
  parentId: string | null;
  /** 目标父级子列表里的插入位置（0 起）；越界由存储适配器 clamp。 */
  index: number;
};

/**
 * 拖拽移动校验：body 必须是 JSON 对象；
 * parentId 只接受 null（顶层）或非空短字符串；index 只接受 0..100000 的整数。
 */
export function validateMoveNote(payload: unknown): ValidationResult<MoveNoteRequest> {
  const body = readObject(payload);
  if (body === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体必须是 JSON 对象' }] };
  }
  const errors: FieldError[] = [];

  // parentId 缺省视为未提供：显式 null 才是「移动到顶层」，避免 undefined 被静默当成 null
  const rawParentId = body['parentId'];
  let parentId: string | null | undefined;
  if (rawParentId === null) {
    parentId = null;
  } else {
    const text = readString(body, 'parentId');
    if (text === undefined) {
      errors.push({ field: 'parentId', message: 'parentId 必须是 null 或字符串' });
    } else if (text.length === 0) {
      errors.push({ field: 'parentId', message: 'parentId 不能为空字符串，移动到顶层请传 null' });
    } else if (text.length > NOTE_PARENT_ID_MAX_LENGTH) {
      errors.push({
        field: 'parentId',
        message: `parentId 最长 ${NOTE_PARENT_ID_MAX_LENGTH} 个字符`,
      });
    } else {
      parentId = text;
    }
  }

  const rawIndex = body['index'];
  let index: number | undefined;
  if (typeof rawIndex !== 'number' || !Number.isInteger(rawIndex)) {
    errors.push({ field: 'index', message: 'index 必须是整数' });
  } else if (rawIndex < 0 || rawIndex > NOTE_MOVE_INDEX_MAX) {
    errors.push({ field: 'index', message: `index 必须在 0 到 ${NOTE_MOVE_INDEX_MAX} 之间` });
  } else {
    index = rawIndex;
  }

  if (errors.length > 0 || parentId === undefined || index === undefined) {
    return { ok: false, errors };
  }
  return { ok: true, value: { parentId, index } };
}

export const permissionLabels = {
  read: '查看文档与画板',
  create: '新建文档与画板',
  edit: '编辑标题与正文',
  board: '创建与编辑画板',
  folders: '创建知识库与目录',
  rename: '重命名节点',
  move: '移动与排序',
  archive: '移入回收站',
  restore: '查看回收站与恢复',
  purge: '永久删除回收站项目',
  publish: '发布与可见范围',
  share: '共享文档',
  space: '创建团队空间',
  join: '加入团队空间',
  members: '管理成员与邀请',
  import: '导入 Markdown',
  export: '导出文档与画板',
} as const;
export type Permission = keyof typeof permissionLabels;
export type AccessPolicy = { admin: boolean; denied: Permission[] };
export type ManagedUser = AccessPolicy & {
  id: string;
  name: string;
  email: string;
  status: 'active' | 'disabled';
  protected: boolean;
};
export type ManagedArticle = {
  icon?: number | null;
  id: string;
  name: string;
  title: string;
  email: string;
  archived: boolean;
  board: boolean;
};

export const blockTypes = [
  'paragraph',
  'heading',
  'codeBlock',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'horizontalRule',
  'inlineBoard',
  'columns',
  'column',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
];

export type SequenceData = {
  actors: string[];
  messages: { from: number; to: number; label: string; reply: boolean }[];
};
export function validSequence(data: unknown): data is SequenceData {
  if (!data || typeof data !== 'object') return false;
  const { actors, messages } = data as SequenceData;
  const name = (s: unknown, max: number) => typeof s === 'string' && !!s.trim() && s.length <= max;
  if (!Array.isArray(actors) || actors.length < 2 || actors.length > 16 || !actors.every((a) => name(a, 24)))
    return false;
  const actor = (n: number) => Number.isInteger(n) && n >= 0 && n < actors.length;
  return (
    Array.isArray(messages) &&
    messages.length <= 100 &&
    messages.every(
      (m) => m && actor(m.from) && actor(m.to) && name(m.label, 80) && typeof m.reply === 'boolean',
    )
  );
}

export type MarkdownCodeNode = {
  attrs?: { language?: string | null };
  content?: { text?: string | null }[];
};

/** 代码块 Markdown 序列化：忽略行内 mark，只输出纯文本，避免代码围栏里混入 `**` 等标记。 */
export function renderCodeBlockMarkdown(node: MarkdownCodeNode) {
  const language = node.attrs?.language || '';
  const text = (node.content ?? []).map(child => child.text ?? '').join('');
  return `\`\`\`${language}\n${text}\n\`\`\``;
}
