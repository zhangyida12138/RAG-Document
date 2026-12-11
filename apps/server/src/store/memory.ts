/** 内存适配器：测试与「本机没有 PostgreSQL」时的本地开发用。 */

import { randomUUID } from 'node:crypto';
import { NOTE_MAX_DEPTH } from '@ragdoc/contracts';
import { EmailTakenError, NoteTreeInvalidError } from './types.ts';
import type {
  ArchiveNoteInput,
  CreateNoteInput,
  CreateSessionInput,
  CreateUserInput,
  MoveNoteInput,
  NoteRecord,
  NoteStore,
  SessionRecord,
  SessionStore,
  Stores,
  UpdateNoteInput,
  UserRecord,
  UserStatus,
  UserStore,
} from './types.ts';

function copyUser(user: UserRecord): UserRecord {
  return { ...user };
}

function copySession(session: SessionRecord): SessionRecord {
  return { ...session };
}

function copyNote(note: NoteRecord): NoteRecord {
  return { ...note };
}

/** updated_at 必须严格大于旧值：同一毫秒内连续保存也要能看出变化。 */
function nextUpdatedAt(previous: Date, requested: Date): Date {
  const requestedMs = requested.getTime();
  if (requestedMs > previous.getTime()) {
    return new Date(requestedMs);
  }
  return new Date(previous.getTime() + 1);
}

/** 同级顺序：sort_order → created_at → id，和服务端 order by 完全一致。 */
function compareSiblings(a: NoteRecord, b: NoteRecord): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  const byCreated = a.createdAt.getTime() - b.createdAt.getTime();
  if (byCreated !== 0) return byCreated;
  return a.id.localeCompare(b.id);
}

/** 密排 0..n-1：只写真正变化的 sort_order，避免无意义的改写。 */
function reorder(siblings: readonly NoteRecord[]): void {
  siblings.forEach((item, position) => {
    if (item.sortOrder !== position) item.sortOrder = position;
  });
}


export function createMemoryStores(): Stores {
  const usersById = new Map<string, UserRecord>();
  const userIdByEmail = new Map<string, string>();
  const sessionsById = new Map<string, SessionRecord>();
  const sessionIdByDigest = new Map<string, string>();
  const notesById = new Map<string, NoteRecord>();

  const users: UserStore = {
    async create(input: CreateUserInput): Promise<UserRecord> {
      if (userIdByEmail.has(input.email)) {
        throw new EmailTakenError(input.email);
      }
      const now = new Date();
      const user: UserRecord = {
        id: randomUUID(),
        email: input.email,
        passwordHash: input.passwordHash,
        displayName: input.displayName,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };
      usersById.set(user.id, user);
      userIdByEmail.set(user.email, user.id);
      return copyUser(user);
    },

    async findByEmail(email: string): Promise<UserRecord | undefined> {
      const id = userIdByEmail.get(email);
      if (id === undefined) return undefined;
      const user = usersById.get(id);
      return user === undefined ? undefined : copyUser(user);
    },

    async findById(id: string): Promise<UserRecord | undefined> {
      const user = usersById.get(id);
      return user === undefined ? undefined : copyUser(user);
    },

    async updateStatus(id: string, status: UserStatus, updatedAt: Date): Promise<void> {
      const user = usersById.get(id);
      if (user === undefined) return;
      user.status = status;
      user.updatedAt = updatedAt;
    },
  };

  const sessions: SessionStore = {
    async create(input: CreateSessionInput): Promise<SessionRecord> {
      if (sessionIdByDigest.has(input.tokenDigest)) {
        throw new Error('会话令牌摘要冲突');
      }
      const session: SessionRecord = {
        id: randomUUID(),
        userId: input.userId,
        tokenDigest: input.tokenDigest,
        deviceLabel: input.deviceLabel ?? null,
        userAgent: input.userAgent ?? null,
        createdAt: input.createdAt,
        lastUsedAt: input.createdAt,
        expiresAt: input.expiresAt,
        revokedAt: null,
      };
      sessionsById.set(session.id, session);
      sessionIdByDigest.set(session.tokenDigest, session.id);
      return copySession(session);
    },

    async findByTokenDigest(tokenDigest: string): Promise<SessionRecord | undefined> {
      const id = sessionIdByDigest.get(tokenDigest);
      if (id === undefined) return undefined;
      const session = sessionsById.get(id);
      return session === undefined ? undefined : copySession(session);
    },

    async touchLastUsed(id: string, at: Date): Promise<void> {
      const session = sessionsById.get(id);
      if (session === undefined) return;
      session.lastUsedAt = at;
    },

    async revoke(id: string, at: Date): Promise<void> {
      const session = sessionsById.get(id);
      if (session === undefined) return;
      session.revokedAt = at;
    },
  };

  /** 同父级子文档（本人 + 未归档），返回的是存储里的活引用，顺序即列表顺序。 */
  function childrenOf(ownerId: string, parentId: string | null): NoteRecord[] {
    const children: NoteRecord[] = [];
    for (const candidate of notesById.values()) {
      if (candidate.ownerId !== ownerId) continue;
      if (candidate.archivedAt !== null) continue;
      if (candidate.parentId !== parentId) continue;
      children.push(candidate);
    }
    return children.sort(compareSiblings);
  }

  /** 新文档追加到顶层末尾：同级最大值 +1（含归档行，避免与既有 sort_order 撞车）。 */
  function nextTopLevelSortOrder(ownerId: string): number {
    let next = 0;
    for (const existing of notesById.values()) {
      if (existing.ownerId !== ownerId || existing.parentId !== null) continue;
      if (existing.sortOrder + 1 > next) next = existing.sortOrder + 1;
    }
    return next;
  }

  const notes: NoteStore = {
    async createNote(input: CreateNoteInput): Promise<NoteRecord> {
      const note: NoteRecord = {
        id: randomUUID(),
        ownerId: input.ownerId,
        title: input.title,
        content: input.content,
        parentId: null,
        sortOrder: nextTopLevelSortOrder(input.ownerId),
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
        archivedAt: null,
      };
      notesById.set(note.id, note);
      return copyNote(note);
    },

    async listNotesByOwner(ownerId: string): Promise<NoteRecord[]> {
      const owned: NoteRecord[] = [];
      for (const note of notesById.values()) {
        if (note.ownerId === ownerId && note.archivedAt === null) {
          owned.push(copyNote(note));
        }
      }
      return owned.sort(compareSiblings);
    },

    async findNoteById(ownerId: string, id: string): Promise<NoteRecord | undefined> {
      const note = notesById.get(id);
      if (note === undefined || note.ownerId !== ownerId) return undefined;
      return copyNote(note);
    },

    async updateNote(input: UpdateNoteInput): Promise<NoteRecord | undefined> {
      const note = notesById.get(input.id);
      if (note === undefined || note.ownerId !== input.ownerId) return undefined;
      if (input.title !== undefined) note.title = input.title;
      if (input.content !== undefined) note.content = input.content;
      note.updatedAt = nextUpdatedAt(note.updatedAt, input.updatedAt);
      return copyNote(note);
    },

    async moveNote(input: MoveNoteInput): Promise<NoteRecord | undefined> {
      const note = notesById.get(input.id);
      // 不存在 / 非本人 / 已归档：统一按「查不到」处理，路由映射 404
      if (note === undefined || note.ownerId !== input.ownerId || note.archivedAt !== null) {
        return undefined;
      }

      // 目标父级校验：存在、同属 owner、未归档、非自身、非自身后代、深度不超限
      let parentDepth = 0;
      if (input.parentId !== null) {
        const parent = notesById.get(input.parentId);
        if (parent === undefined || parent.ownerId !== input.ownerId) {
          throw new NoteTreeInvalidError('parent-missing', '目标父级文档不存在');
        }
        if (parent.archivedAt !== null) {
          throw new NoteTreeInvalidError('parent-archived', '目标父级文档已归档');
        }
        if (parent.id === note.id) {
          throw new NoteTreeInvalidError('cycle', '不能把文档移动到自身之下');
        }
        // 沿父链上溯：链上出现自身说明目标是自身后代；seen 兜住脏数据里既有的环
        const seen = new Set<string>([parent.id]);
        let cursor: NoteRecord = parent;
        while (cursor.parentId !== null) {
          if (cursor.parentId === note.id) {
            throw new NoteTreeInvalidError('cycle', '不能把文档移动到自己的子文档之下');
          }
          const next = notesById.get(cursor.parentId);
          if (next === undefined || seen.has(next.id)) break;
          seen.add(next.id);
          parentDepth += 1;
          cursor = next;
        }
        if (parentDepth + 1 > NOTE_MAX_DEPTH) {
          throw new NoteTreeInvalidError('too-deep', `文档树最多 ${NOTE_MAX_DEPTH} 层`);
        }
      }

      const previousParentId = note.parentId;
      // index 语义：相对「已摘除自身」的目标子列表，越界一律 clamp
      const targetSiblings = childrenOf(input.ownerId, input.parentId).filter(
        (item) => item.id !== note.id,
      );
      const index = Math.min(Math.max(input.index, 0), targetSiblings.length);
      targetSiblings.splice(index, 0, note);

      note.parentId = input.parentId;
      note.updatedAt = nextUpdatedAt(note.updatedAt, input.updatedAt);
      reorder(targetSiblings);
      if (previousParentId !== input.parentId) {
        // 原父级少了一个子节点，需要补密排（此时 note 已换父级，不会出现在这个列表里）
        reorder(childrenOf(input.ownerId, previousParentId));
      }
      return copyNote(note);
    },
    async archiveNote(input: ArchiveNoteInput): Promise<NoteRecord | undefined> {
      const note = notesById.get(input.id);
      if (note === undefined || note.ownerId !== input.ownerId || note.archivedAt !== null) {
        return undefined;
      }
      note.archivedAt = input.archivedAt;
      note.updatedAt = nextUpdatedAt(note.updatedAt, input.archivedAt);
      return copyNote(note);
    },
  };

  return {
    users,
    sessions,
    notes,
    async close(): Promise<void> {
      usersById.clear();
      userIdByEmail.clear();
      sessionsById.clear();
      sessionIdByDigest.clear();
      notesById.clear();
    },
  };
}
