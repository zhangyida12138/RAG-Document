import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { NOTE_DEFAULT_TITLE } from '@ragdoc/contracts';
import type { NoteRecord, NoteSummary } from '@ragdoc/contracts';

import { ApiError } from '../../api/http.ts';
import {
  changeNode,
  createNote,
  describeNoteError,
  getNote,
  listNotes,
  moveNote,
  updateNote,
} from './api.ts';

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

export const pendingTitle = new Set<string>();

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
  moveError: string | null;
  dismissMoveError: () => void;
  saveStatus: SaveStatus;
  saveError: string | null;
  savedAt: string | null;
  dirty: boolean;
  selectNote: (id: string) => void;
  createDocument: () => void;
  createWith: (title: string, content: string, parentId?: string, imported?: boolean) => Promise<boolean>;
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
    ...(note.mine !== undefined
      ? { mine: note.mine, visible: note.visible, published: note.published, spaceId: note.spaceId }
      : {}),
    name: note.name,
    markdown: note.content.startsWith(MARKDOWN_PREFIX),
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
  next[index] = { ...list[index], ...summary };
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
 * selectSeq 丢弃过期的加载响应。保存串行执行，多个调用共享同一个结果。
 * 保存在途时用户继续输入不会被回写覆盖：只有「草稿与请求快照完全一致」时才用服务端返回的
 * 归一化字段（如标题被 trim、清空回落到「无标题文档」）刷新草稿。
 */
export function useDocument(enabled = true): UseDocumentResult {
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
  const inFlight = useRef<Promise<boolean> | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const moving = useRef(false);
  const listSeq = useRef(0);
  const saveTimer = useRef<number | null>(null);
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
    async (noteId: string, snapshot: DocumentDraft): Promise<boolean> => {
      const isActive = () => mountedRef.current && activeIdRef.current === noteId;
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
        if (!isActive()) return false;
        // 保存响应可能早于节点移动或发布，仅合并本次编辑的字段。
        setNotes((prev) =>
          prev.map((item) =>
            item.id === note.id ? { ...item, title: note.title, updatedAt: note.updatedAt } : item,
          ),
        );
        const canonical: DocumentDraft = { ...snapshot, title: note.title, content: note.content };
        if (sameDraft(draftRef.current, snapshot)) {
          applyDraft(canonical);
          applyLastSaved(canonical);
        } else {
          // 保存期间又输入了新内容：保留用户输入，稍后的自动保存会把它送出去
          applyLastSaved(snapshot);
        }
        setSavedAt(note.updatedAt);
        setSaveStatus(sameDraft(draftRef.current, lastSavedRef.current) ? 'saved' : 'saving');
        setSaveError(null);
        return true;
      } catch (error) {
        if (isActive()) {
          // 响应丢失时服务器可能已经提交。旧快照不能再用作跳过下一次保存的依据。
          if (!(error instanceof ApiError) || !error.status || error.status >= 500) applyLastSaved(null);
          setSaveStatus('error');
          setSaveError(describeNoteError(error));
        }
        return false;
      }
    },
    [applyDraft, applyLastSaved],
  );

  const saveNow = useCallback((): Promise<boolean> => {
    cancelScheduledSave();
    if (inFlight.current) return inFlight.current;
    const id = activeIdRef.current;
    if (!id || !draftRef.current) return Promise.resolve(true);
    if (sameDraft(draftRef.current, lastSavedRef.current)) {
      if (!mountedRef.current) return Promise.resolve(true);
      setSaveError(null);
      setSaveStatus('saved');
      return Promise.resolve(true);
    }
    // 即使用户改回原值，也要等在途请求完成，再比较服务端已确认的版本。
    const drain = async () => {
      try {
        while (
          activeIdRef.current === id &&
          draftRef.current &&
          !sameDraft(draftRef.current, lastSavedRef.current)
        ) {
          cancelScheduledSave();
          if (!(await performSave(id, draftRef.current))) return false;
        }
        return mountedRef.current && activeIdRef.current === id;
      } finally {
        inFlight.current = null;
      }
    };
    inFlight.current = drain();
    return inFlight.current;
  }, [cancelScheduledSave, performSave]);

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
    async (id: string) => {
      const seq = ++selectSeq.current;
      if (id === activeIdRef.current && draftRef.current) return;
      const saved = await saveNow();
      if (!mountedRef.current || seq !== selectSeq.current) return;
      if (!saved) {
        if (activeIdRef.current) history.replaceState(history.state, '', '#' + activeIdRef.current);
        return;
      }
      setCreateError(null);
      activeIdRef.current = id;
      setActiveId(id);
      applyDraft(null);
      applyLastSaved(null);
      setActiveStatus('loading');
      setActiveError(null);
      setSaveStatus('idle');
      setSaveError(null);
      setSavedAt(null);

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
    },
    [applyDraft, applyLastSaved, applyLoadedNote, saveNow],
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
          const documents = items.filter((n) => !n.folder);
          const first = documents.find((n) => n.id === location.hash.slice(1))
            ?? documents.find(n => n.organization === 'pinned')
            ?? documents.find(n => n.organization !== 'filed');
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
    if (enabled) reloadList();
    return () => {
      mountedRef.current = false;
      // 卸载前把待保存内容送出去（例如点退出登录），别丢掉最后一次输入
      void saveNow();
    };
  }, [reloadList, enabled, saveNow]);

  // 列表变更后同步快照：moveDocument 读它拿「调用前」的树，用于乐观更新与回滚
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const createWith = useCallback(
    async (title: string, content: string, parentId?: string, imported = false) => {
      if (creatingRef.current) return false;
      const seq = selectSeq.current;
      creatingRef.current = true;
      setCreating(true);
      setCreateError(null);
      try {
        if (!(await saveNow()) || !mountedRef.current || selectSeq.current !== seq) return false;
        const note = await createNote({ title, content, parentId }, imported);
        if (!mountedRef.current) return true;
        setNotes((prev) => upsertSummary(prev, note));
        // 创建期间仍可编辑原文。已创建成功时，即使无法切换也不能提示重复导入。
        if (
          selectSeq.current === seq &&
          (await saveNow()) &&
          mountedRef.current &&
          selectSeq.current === seq
        ) {
          ++selectSeq.current;
          if (!imported) pendingTitle.add(note.id);
          applyLoadedNote(note);
        }
        return true;
      } catch (error) {
        if (mountedRef.current && selectSeq.current === seq) setCreateError(describeNoteError(error));
        return false;
      } finally {
        creatingRef.current = false;
        if (mountedRef.current) setCreating(false);
      }
    },
    [applyLoadedNote, saveNow],
  );

  useEffect(() => {
    if (activeId) history.replaceState(history.state, '', '#' + activeId);
    const navigate = () => {
      if (notesRef.current.some((n) => !n.folder && n.id === location.hash.slice(1)))
        selectNote(location.hash.slice(1));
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

      cancelScheduledSave();
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        void saveNow();
      }, AUTOSAVE_DELAY_MS);
    },
    [applyDraft, cancelScheduledSave, saveNow],
  );

  const moveDocument = useCallback(
    async (id: string, parentId: string | null, index: number): Promise<void> => {
      if (moving.current) {
        setMoveError('上一次移动尚未完成，请稍后再拖动。');
        return;
      }
      moving.current = true;
      setMoveError(null);
      const snapshot = notesRef.current;
      const optimistic = applyMove(snapshot, id, parentId, index);
      notesRef.current = optimistic;
      setNotes(optimistic);

      try {
        if (snapshot.find((n) => n.id === id)?.folder) {
          await changeNode({ op: 'move', id, parentId, index });
          return;
        }
        const note = await moveNote(id, { parentId, index });
        if (!mountedRef.current) {
          return;
        }
        setNotes((prev) =>
          prev.map((item) =>
            item.id === id ? { ...item, parentId: note.parentId, sortOrder: note.sortOrder } : item,
          ),
        );
      } catch (error) {
        if (!mountedRef.current) return;
        // 只回滚位置，保留期间新建的节点和标题等并发修改。
        const positions = new Map(snapshot.map((n) => [n.id, n]));
        setNotes((prev) =>
          prev.map((item) => {
            const old = positions.get(item.id);
            return old ? { ...item, parentId: old.parentId, sortOrder: old.sortOrder } : item;
          }),
        );
        setMoveError(describeNoteError(error));
      } finally {
        moving.current = false;
      }
    },
    [],
  );

  const dirty = useMemo(() => !sameDraft(draft, lastSaved), [draft, lastSaved]);

  // 有未保存内容时拦一下刷新/关标签，自动保存只有 800ms 窗口但仍可能被刷新打断
  useEffect(() => {
    if (!dirty && saveStatus !== 'saving') {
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
  }, [dirty, saveStatus]);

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
    moveError,
    dismissMoveError: () => setMoveError(null),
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
