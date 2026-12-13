import { NOTE_MAX_DEPTH } from '@ragdoc/contracts';
import { NoteTreeInvalidError, type MoveNoteInput, type NoteRecord } from './types.ts';

export type TreeEntry = Pick<NoteRecord, 'id' | 'parentId' | 'sortOrder' | 'createdAt' | 'archivedAt'>;

function compareSiblings(a: TreeEntry, b: TreeEntry): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  const byCreated = a.createdAt.getTime() - b.createdAt.getTime();
  if (byCreated !== 0) return byCreated;
  return a.id.localeCompare(b.id);
}

/** index 越界一律 clamp 到 0..length（NaN 之类脏值兜底为 0）。 */
function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.min(Math.max(Math.trunc(index), 0), length);
}

export function planMove(rows: TreeEntry[], input: MoveNoteInput) {
  // byId 含归档行：用来识别「父级已归档」与脏数据断链；live 才是可参与排序的行
  const byId = new Map(rows.map((row) => [row.id, row]));
  const live = rows.filter((row) => row.archivedAt === null);
  const note = live.find((row) => row.id === input.id);
  if (note === undefined) {
    // 不存在 / 非本人（不在锁范围内）/ 已归档：统一按查不到处理，路由映射 404
    return undefined;
  }

  // 目标父级校验：存在、同属 owner（在锁范围内）、未归档、非自身、非自身后代、深度不超限
  let parentDepth = 0;
  if (input.parentId !== null) {
    const parent = byId.get(input.parentId);
    if (parent === undefined) {
      throw new NoteTreeInvalidError('parent-missing', '目标父级文档不存在');
    }
    if (parent.archivedAt !== null) {
      throw new NoteTreeInvalidError('parent-archived', '目标父级文档已归档');
    }
    if (parent.id === note.id) {
      throw new NoteTreeInvalidError('cycle', '不能把文档移动到自身之下');
    }
    const seen = new Set<string>([parent.id]);
    let cursor: TreeEntry = parent;
    while (cursor.parentId !== null) {
      if (cursor.parentId === note.id) {
        throw new NoteTreeInvalidError('cycle', '不能把文档移动到自己的子文档之下');
      }
      const next = byId.get(cursor.parentId);
      if (next === undefined || seen.has(next.id)) break;
      seen.add(next.id);
      parentDepth += 1;
      cursor = next;
    }
    // 移动整棵树时也要把子孙的高度计算在内。
    const children = new Map<string, string[]>();
    for (const row of rows) {
      if (!row.parentId) continue;
      const group = children.get(row.parentId) ?? [];
      group.push(row.id);
      children.set(row.parentId, group);
    }
    let height = 0;
    let level = [note.id];
    while (height <= NOTE_MAX_DEPTH) {
      const next = level.flatMap((id) => children.get(id) ?? []);
      if (!next.length) break;
      level = next;
      height++;
    }
    if (parentDepth + 1 + height > NOTE_MAX_DEPTH) {
      throw new NoteTreeInvalidError('too-deep', `文档树最多 ${NOTE_MAX_DEPTH} 层`);
    }
  }

  const previousParentId = note.parentId;
  const siblingsOf = (parentId: string | null): TreeEntry[] =>
    live.filter((row) => row.parentId === parentId).sort(compareSiblings);

  // index 语义：相对「已摘除自身」的目标子列表，越界一律 clamp
  const targetSiblings = siblingsOf(input.parentId).filter((row) => row.id !== note.id);
  targetSiblings.splice(clampIndex(input.index, targetSiblings.length), 0, note);

  // 目标父级重排为密排 0..n-1；跨父级时原父级也要补密排
  const orders = new Map<string, number>();
  targetSiblings.forEach((row, position) => orders.set(row.id, position));
  if (previousParentId !== input.parentId) {
    siblingsOf(previousParentId)
      .filter((row) => row.id !== note.id)
      .forEach((row, position) => orders.set(row.id, position));
  }

  return { note, orders };
}
