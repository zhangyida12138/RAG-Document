import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { NOTE_DEFAULT_TITLE } from '@ragdoc/contracts';
import type { NoteRecord, NoteSummary } from '@ragdoc/contracts';

import { ApiError } from '../../api/http.ts';
import { createNote, describeNoteError, getNote, listNotes, moveNote, updateNote } from './api.ts';

/** 自动保存的静默窗口：停止输入 800ms 后落库。 */
export const AUTOSAVE_DELAY_MS = 800;

export type DocumentDraft = {
  liveId?: string;
  role?: NoteRecord['role'];
  title: string;
  // 捕获不可变编辑快照，在实际保存时才序列化。
  content: string | (() => string);
};

/** idle=没有在途请求（可能仍有未保存内容）/ saving / saved / error。 */
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export type ListStatus = 'loading' | 'ready' | 'error';

/** idle=没选中任何文档（含列表为空）/ loading / ready / error。 */
export type ActiveStatus = 'idle' | 'loading' | 'ready' | 'error';

export type UseDocumentResult = {
  notes: NoteSummary[];
  listStatus: ListStatus;
  listError: string | null;
  activeId: string | null;
  draft: DocumentDraft | null;
  activeStatus: ActiveStatus;
  activeError: string | null;
  creating: boolean;
  createError: string | null;
  saveStatus: SaveStatus;
  saveError: string | null;
  savedAt: string | null;
  dirty: boolean;
  selectNote: (id: string) => void;
  createDocument: () => void;
  createWith: (title: string, content: string) => void;
  updateDraft: (patch: Partial<DocumentDraft>) => void;
  saveNow: () => Promise<boolean>;
  reloadList: () => void;
  /** 拖拽移动：parentId 为 null 表示顶层，index 为目标父级子列表里的插入位置。 */
  moveDocument: (id: string, parentId: string | null, index: number) => Promise<void>;
};

function sameDraft(a: DocumentDraft | null, b: DocumentDraft | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.title === b.title && a.content === b.content;
}

/** 同级顺序：sort_order → created_at → id，与服务端 order by 一致。 */
function compareSiblings(a: NoteSummary, b: NoteSummary): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 本地 upsert：已存在就地替换（保持拖好的位置），新文档追加到末尾（服务端 sort_order 也是最大值 +1）。 */
function upsertSummary(list: readonly NoteSummary[], note: NoteRecord): NoteSummary[] {
  const summary: NoteSummary = {
    board: note.content === 'ragdoc:canvas:1',
    id: note.id,
    title: note.title,
    parentId: note.parentId,
    sortOrder: note.sortOrder,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
  const index = list.findIndex((item) => item.id === note.id);
  if (index === -1) {
    return [...list, summary];
  }
  const next = [...list];
  next[index] = summary;
  return next;
}

/**
 * 乐观移动：把 id 从原父级摘除、插入目标父级第 index 位，
 * 并把目标父级与原子父级的子节点重排为密排 sortOrder —— 与服务端语义逐条对齐。
 */
function applyMove(
  list: readonly NoteSummary[],
  id: string,
  parentId: string | null,
  index: number,
): NoteSummary[] {
  const moved = list.find((item) => item.id === id);
  if (moved === undefined) return [...list];

  const previousParentId = moved.parentId;
  const rest = list.filter((item) => item.id !== id);
  const targetSiblings = rest.filter((item) => item.parentId === parentId).sort(compareSiblings);
  targetSiblings.splice(Math.min(Math.max(index, 0), targetSiblings.length), 0, moved);

  const orders = new Map<string, number>();
  targetSiblings.forEach((item, position) => orders.set(item.id, position));
  if (previousParentId !== parentId) {
    rest
      .filter((item) => item.parentId === previousParentId)
      .sort(compareSiblings)
      .forEach((item, position) => orders.set(item.id, position));
  }

  return list.map((item) => {
    const order = orders.get(item.id);
    if (order === undefined) return item;
    if (item.id === id) return { ...item, parentId, sortOrder: order };
    return item.sortOrder === order ? item : { ...item, sortOrder: order };
  });
}

/**
 * 文档主路径的状态机：列表 / 选中文档 / 草稿 / 保存。
 *
 * 竞态处理靠两个单调递增的序号：
 * - selectSeq：切换文档、新建文档、重新拉列表都会抢占序号，过期响应直接丢弃，
 *   所以「快速点 A 再点 B」时 A 的 GET 不会把 B 的正文覆盖掉；
 * - saveSeq：保存只认最后一次请求的结果，避免慢请求把状态改回 saving/saved。
 * 保存在途时用户继续输入不会被回写覆盖：只有「草稿与请求快照完全一致」时才用服务端返回的
 * 归一化字段（如标题被 trim、清空回落到「无标题文档」）刷新草稿。
 */
export function useDocument(): UseDocumentResult {
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [listStatus, setListStatus] = useState<ListStatus>('loading');
  const [listError, setListError] = useState<string | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DocumentDraft | null>(null);
  const [lastSaved, setLastSaved] = useState<DocumentDraft | null>(null);
  const [activeStatus, setActiveStatus] = useState<ActiveStatus>('idle');
  const [activeError, setActiveError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const activeIdRef = useRef<string | null>(null);
  const draftRef = useRef<DocumentDraft | null>(null);
  const lastSavedRef = useRef<DocumentDraft | null>(null);
  const selectSeq = useRef(0);
  const saveSeq = useRef(0);
  const listSeq = useRef(0);
  const saveTimer = useRef<number | null>(null);
  const pendingSave = useRef<{ id: string; draft: DocumentDraft } | null>(null);
  const creatingRef = useRef(false);
  const mountedRef = useRef(true);
  /** 列表的同步快照：拖拽乐观更新与失败回滚都基于它（state 更新是异步的，拿不到「调用前」）。 */
  const notesRef = useRef<NoteSummary[]>([]);

  const applyDraft = useCallback((next: DocumentDraft | null) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const applyLastSaved = useCallback((next: DocumentDraft | null) => {
    lastSavedRef.current = next;
    setLastSaved(next);
  }, []);

  const cancelScheduledSave = useCallback(() => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  }, []);

  /** 真正发请求的保存：入参是快照，不读当前 state，所以切换文档后仍然保存到正确的 id 上。 */
  const performSave = useCallback(
    async (noteId: string, snapshot: DocumentDraft): Promise<void> => {
      const seq = ++saveSeq.current;
      const isActive = () => activeIdRef.current === noteId;

      if (isActive()) {
        setSaveStatus('saving');
        setSaveError(null);
      }

      try {
        const note = await updateNote(
          noteId,
          snapshot.liveId
            ? { title: snapshot.title }
            : {
                title: snapshot.title,
                content: typeof snapshot.content === 'string' ? snapshot.content : snapshot.content(),
              },
        );
        if (!mountedRef.current) {
          return;
        }
        setNotes((prev) => upsertSummary(prev, note));

        if (!isActive() || saveSeq.current !== seq) {
          // 用户已经切到别的文档，或又有更新的保存在路上：只更新列表，不动当前编辑区
          return;
        }

        const canonical: DocumentDraft = { ...snapshot, title: note.title, content: note.content };
        if (sameDraft(draftRef.current, snapshot)) {
          applyDraft(canonical);
          applyLastSaved(canonical);
        } else {
          // 保存期间又输入了新内容：保留用户输入，稍后的自动保存会把它送出去
          applyLastSaved(snapshot);
        }
        setSavedAt(note.updatedAt);
        setSaveStatus('saved');
        setSaveError(null);
      } catch (error) {
        if (!mountedRef.current || !isActive() || saveSeq.current !== seq) {
          return;
        }
        setSaveStatus('error');
        setSaveError(describeNoteError(error));
      }
    },
    [applyDraft, applyLastSaved],
  );

  /** 切换/新建前把待保存内容立刻送出去，避免 800ms 窗口内的输入丢失。 */
  const flushPendingSave = useCallback(() => {
    cancelScheduledSave();
    const pending = pendingSave.current;
    pendingSave.current = null;
    if (pending !== null) {
      void performSave(pending.id, pending.draft);
    }
  }, [cancelScheduledSave, performSave]);

  const flushPendingRef = useRef(flushPendingSave);
  flushPendingRef.current = flushPendingSave;

  const applyLoadedNote = useCallback(
    (note: NoteRecord) => {
      const next: DocumentDraft = {
        liveId: note.live ? note.id : undefined,
        role: note.role,
        title: note.title,
        content: note.content,
      };
      activeIdRef.current = note.id;
      setActiveId(note.id);
      applyDraft(next);
      applyLastSaved(next);
      setActiveStatus('ready');
      setActiveError(null);
      setSaveStatus('idle');
      setSaveError(null);
      setSavedAt(note.updatedAt);
    },
    [applyDraft, applyLastSaved],
  );

  const selectNote = useCallback(
    (id: string) => {
      if (id === activeIdRef.current) {
        return;
      }
      flushPendingSave();
      const seq = ++selectSeq.current;

      activeIdRef.current = id;
      setActiveId(id);
      applyDraft(null);
      applyLastSaved(null);
      setActiveStatus('loading');
      setActiveError(null);
      setSaveStatus('idle');
      setSaveError(null);
      setSavedAt(null);

      void (async () => {
        try {
          const note = await getNote(id);
          if (!mountedRef.current || selectSeq.current !== seq) {
            return;
          }
          applyLoadedNote(note);
        } catch (error) {
          if (!mountedRef.current || selectSeq.current !== seq) {
            return;
          }
          setActiveStatus('error');
          setActiveError(describeNoteError(error));
          if (error instanceof ApiError && error.code === 'NOTE_NOT_FOUND') {
            setNotes((prev) => prev.filter((item) => item.id !== id));
          }
        }
      })();
    },
    [applyDraft, applyLastSaved, applyLoadedNote, flushPendingSave],
  );

  const reloadList = useCallback(() => {
    const seq = ++listSeq.current;
    setListStatus('loading');
    setListError(null);
    void (async () => {
      try {
        const items = await listNotes();
        if (!mountedRef.current || listSeq.current !== seq) {
          return;
        }
        setNotes(items);
        setListStatus('ready');
        if (activeIdRef.current === null) {
          const first = items.find((n) => n.id === location.hash.slice(1)) ?? items[0];
          if (first !== undefined) {
            selectNote(first.id);
          }
        }
      } catch (error) {
        if (!mountedRef.current || listSeq.current !== seq) {
          return;
        }
        setListStatus('error');
        setListError(describeNoteError(error));
      }
    })();
  }, [selectNote]);

  useEffect(() => {
    mountedRef.current = true;
    reloadList();
    return () => {
      mountedRef.current = false;
      // 卸载前把待保存内容送出去（例如点退出登录），别丢掉最后一次输入
      flushPendingRef.current();
    };
  }, [reloadList]);

  // 列表变更后同步快照：moveDocument 读它拿「调用前」的树，用于乐观更新与回滚
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const createWith = useCallback(
    (title: string, content: string) => {
      if (creatingRef.current) {
        return;
      }
      flushPendingSave();
      // 新建会抢占序号：创建期间在途的 GET 结果不再回填编辑区
      const seq = ++selectSeq.current;
      creatingRef.current = true;
      setCreating(true);
      setCreateError(null);

      void (async () => {
        try {
          const note = await createNote({ title, content });
          if (!mountedRef.current) {
            return;
          }
          setNotes((prev) => upsertSummary(prev, note));
          if (selectSeq.current === seq) {
            applyLoadedNote(note);
          }
        } catch (error) {
          if (mountedRef.current && selectSeq.current === seq) {
            setCreateError(describeNoteError(error));
          }
        } finally {
          creatingRef.current = false;
          if (mountedRef.current) {
            setCreating(false);
          }
        }
      })();
    },
    [applyLoadedNote, flushPendingSave],
  );

  useEffect(() => {
    if (activeId) history.replaceState(null, '', '#' + activeId);
    const navigate = () => {
      if (notesRef.current.some((n) => n.id === location.hash.slice(1))) selectNote(location.hash.slice(1));
    };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, [activeId, selectNote]);

  const updateDraft = useCallback(
    (patch: Partial<DocumentDraft>) => {
      const noteId = activeIdRef.current;
      const current = draftRef.current;
      if (noteId === null || current === null) {
        return;
      }
      const next: DocumentDraft = {
        ...current,
        title: patch.title ?? current.title,
        content: patch.content ?? current.content,
      };
      applyDraft(next);

      pendingSave.current = { id: noteId, draft: next };
      cancelScheduledSave();
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        const pending = pendingSave.current;
        pendingSave.current = null;
        if (pending !== null) {
          void performSave(pending.id, pending.draft);
        }
      }, AUTOSAVE_DELAY_MS);
    },
    [applyDraft, cancelScheduledSave, performSave],
  );

  const saveNow = useCallback(async (): Promise<boolean> => {
    const noteId = activeIdRef.current;
    const current = draftRef.current;
    if (noteId === null || current === null) {
      return true;
    }
    cancelScheduledSave();
    pendingSave.current = null;
    if (sameDraft(current, lastSavedRef.current)) {
      // 没有新内容：不发无意义的 PATCH（否则 updatedAt 会被顶到列表最前）
      setSaveStatus((prev) => (prev === 'error' ? 'error' : 'saved'));
      return true;
    }
    await performSave(noteId, current);
    return sameDraft(draftRef.current, lastSavedRef.current);
  }, [cancelScheduledSave, performSave]);

  /**
   * 拖拽移动：先乐观更新本地树（立刻看到结果），再发请求；
   * 失败回滚到调用前快照并写 saveError，让顶部/编辑区的状态条提示用户。
   * 成功时用服务端返回行覆盖本地行（服务端会 clamp index、补齐密排 sortOrder）。
   */
  const moveDocument = useCallback(
    async (id: string, parentId: string | null, index: number): Promise<void> => {
      const snapshot = notesRef.current;
      const optimistic = applyMove(snapshot, id, parentId, index);
      notesRef.current = optimistic;
      setNotes(optimistic);

      try {
        const note = await moveNote(id, { parentId, index });
        if (!mountedRef.current) {
          return;
        }
        const synced = upsertSummary(notesRef.current, note);
        notesRef.current = synced;
        setNotes(synced);
      } catch (error) {
        if (!mountedRef.current) {
          return;
        }
        notesRef.current = snapshot;
        setNotes(snapshot);
        setSaveError(describeNoteError(error));
      }
    },
    [],
  );

  const dirty = useMemo(() => !sameDraft(draft, lastSaved), [draft, lastSaved]);

  // 有未保存内容时拦一下刷新/关标签，自动保存只有 800ms 窗口但仍可能被刷新打断
  useEffect(() => {
    if (!dirty) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [dirty]);

  return {
    notes,
    listStatus,
    listError,
    activeId,
    draft,
    activeStatus,
    activeError,
    creating,
    createError,
    saveStatus,
    saveError,
    savedAt,
    dirty,
    selectNote,
    createDocument: () => createWith(NOTE_DEFAULT_TITLE, ''),
    createWith,
    updateDraft,
    saveNow,
    reloadList,
    moveDocument,
  };
}
