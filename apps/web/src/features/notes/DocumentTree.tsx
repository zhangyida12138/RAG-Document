import { rememberDeletion } from './UndoArchive.tsx';
import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import { useDocumentClick } from './useDocumentClick.ts';
import { message, ErrorMessage } from '../../components/message.tsx';
import { useCan } from './permissions.ts';
import { ArticleMenu } from './ArticleMenu.tsx';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useLocalStorage } from '@mantine/hooks';
import { postJson } from '../../api/http.ts';
import { changeNode, currentSpaceId } from './api.ts';
import {
  Search,
  X,
  Folder,
  Pin,
  Archive,
  FolderPlus,
  FilePlus2,
  Ellipsis,
  Pencil,
  Trash2,
  FileCode,
  FileText,
  PenTool,
  RotateCw,
} from 'lucide-react';
import { Highlight, Modal, Menu, TextInput, ActionIcon, UnstyledButton } from '@mantine/core';
import { useMemo, useState } from 'react';
import type { CSSProperties, DragEvent } from 'react';

import { Alert, Button, Group, NavLink, ScrollArea, Skeleton, Stack, Text } from '@mantine/core';

import { NOTE_MAX_DEPTH } from '@ragdoc/contracts';
import type { NoteSummary } from '@ragdoc/contracts';

import { PlusIcon } from '../../components/icons.tsx';
import { pageIcons } from '@ragdoc/contracts';

import classes from './notes.module.css';

export type DocumentTreeProps = {
  notes: NoteSummary[];
  activeId: string | null;
  status: 'loading' | 'ready' | 'error';
  errorMessage: string | null;
  readOnly?: boolean;
  creating: boolean;
  onChild: (id: string) => void;
  beforeDelete: () => Promise<boolean>;
  onSelect: (id: string) => void;
  onPage: (title: string, content: string) => void;
  onCreate: () => void;
  onRetry: () => void;
  /** 拖拽落位后调用：parentId 为 null 表示顶层，index 为目标父级子列表里的插入位置。 */
  onMove?: (id: string, parentId: string | null, index: number) => void;
  /** 移动端抽屉里选中文档后关闭抽屉 */
  onNavigate?: () => void;
};

/** 扁平化后的一行：depth 用于渲染缩进，parentId 用于换算拖拽落点的兄弟序号。 */
type TreeRow = {
  note: NoteSummary;
  depth: number;
  parentId: string | null;
};

type DropTarget = {
  rowId: string;
  position: 'before' | 'after' | 'inside';
};

function TreeSkeleton() {
  return (
    <Stack gap={6} p={4}>
      <Skeleton height={40} radius="md" />
      <Skeleton height={40} radius="md" />
      <Skeleton height={40} radius="md" />
    </Stack>
  );
}

/** 个人置顶只改变展示顺序，保留共享目录的 sort_order。 */
function compareSiblings(a: NoteSummary, b: NoteSummary): number {
  const priority = Number(b.organization === 'pinned') - Number(a.organization === 'pinned');
  if (priority) return priority;
  return compareStoredOrder(a, b);
}

function compareStoredOrder(a: NoteSummary, b: NoteSummary): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 把扁平的 notes 还原成 Notion 式的行序列：按 parentId 分组、组内排序后深度优先展开。
 *
 * - 父级不在列表里（已归档 / 数据断链）的行按顶层处理，否则整棵子树会从侧栏消失；
 * - visited 兜住脏数据里的环，避免无限递归。
 */
function flattenTree(notes: readonly NoteSummary[], collapsed: Set<string>): TreeRow[] {
  const knownIds = new Set(notes.map((note) => note.id));
  const childrenByParent = new Map<string | null, NoteSummary[]>();
  for (const note of notes) {
    const parentId = note.parentId !== null && knownIds.has(note.parentId) ? note.parentId : null;
    const bucket = childrenByParent.get(parentId);
    if (bucket === undefined) {
      childrenByParent.set(parentId, [note]);
    } else {
      bucket.push(note);
    }
  }
  for (const bucket of childrenByParent.values()) {
    bucket.sort(compareSiblings);
  }

  const rows: TreeRow[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number): void => {
    const bucket = childrenByParent.get(parentId);
    if (bucket === undefined) return;
    for (const note of bucket) {
      if (visited.has(note.id)) continue;
      visited.add(note.id);
      rows.push({ note, depth, parentId });
      if (!collapsed.has(note.id)) walk(note.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

/** candidateId 是否就是 ancestorId 或它的后代（不能把节点放进自己的子树里）。 */
function isSelfOrDescendant(notes: readonly NoteSummary[], ancestorId: string, candidateId: string): boolean {
  if (ancestorId === candidateId) return true;
  const byId = new Map(notes.map((note) => [note.id, note]));
  const seen = new Set<string>();
  let cursor = byId.get(candidateId);
  while (cursor !== undefined && cursor.parentId !== null) {
    if (cursor.parentId === ancestorId) return true;
    if (seen.has(cursor.parentId)) return false;
    seen.add(cursor.parentId);
    cursor = byId.get(cursor.parentId);
  }
  return false;
}

/** 排序始终以目标行的实际父级为准，只有中间区域允许改变为目标的下级。 */
function dropPosition(event: DragEvent<HTMLElement>, row: TreeRow): DropTarget['position'] {
  const rect = event.currentTarget.getBoundingClientRect();
  const fraction = (event.clientY - rect.top) / rect.height;
  if (row.depth < NOTE_MAX_DEPTH && fraction >= 0.35 && fraction <= 0.65) return 'inside';
  return fraction < 0.5 ? 'before' : 'after';
}

export function DocumentTree({
  notes,
  activeId,
  status,
  errorMessage,
  readOnly,
  creating,
  onSelect,
  onChild,
  beforeDelete,
  onPage,
  onCreate,
  onRetry,
  onMove,
  onNavigate,
}: DocumentTreeProps) {
  const can = useCan();
  const documentClick = useDocumentClick();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const [folded, setFolded] = useLocalStorage<string[]>({
    key: 'ragdoc.folds.' + (currentSpaceId() ?? 'personal'),
    defaultValue: [],
  });
  const collapsed = useMemo(() => new Set(folded), [folded]);
  const visible = useMemo(() => notes.filter(n => n.organization !== 'filed'), [notes]);
  const parents = useMemo(() => new Set(visible.map((n) => n.parentId)), [visible]);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!query) return flattenTree(visible, collapsed);
    return flattenTree(visible, new Set()).filter(({ note }) =>
      !note.folder && [note.name, note.title].some(name => name?.toLowerCase().includes(query)));
  }, [visible, collapsed, query]);
  function toggle(id: string) {
    setFolded((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]));
  }
  const [menu, setMenu] = useState<string | null>(null);
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const [dialog, setDialog] = useState<{ op: 'rename' | 'create' | 'archive'; note?: NoteSummary } | null>(
    null,
  );
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const display = (note: NoteSummary) => note.name ?? note.title;
  function show(op: 'rename' | 'create' | 'archive', note?: NoteSummary) {
    setMenu(null);
    setName(op === 'rename' && note ? display(note) : '');
    setDialog({ op, note });
  }
  function reveal(id?: string) {
    setFolded((prev) => prev.filter((key) => key !== 'root' && key !== id));
  }
  async function submit() {
    if (!dialog || busy) return;
    const { op, note } = dialog;
    setBusy(true);
    try {
      if (op === 'archive' && note && !note.folder) {
        if (activeId === note.id && !(await beforeDelete())) throw Error('仍有改动等待保存');
        await postJson('/api/notes/' + note.id + '/members', { operation: 'archive' });
        rememberDeletion(note.id);
        if (activeId === note.id) {
          location.reload();
          return;
        }
      } else if (op === 'create') {
        await changeNode({ op, name, parentId: note?.id ?? null });
        reveal(note?.id);
      } else if (note) await changeNode({ op, id: note.id, name });
      setDialog(null);
      onRetry();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const draggable = !query && onMove !== undefined;

  // 排到展开的分支后方时，指示线应紧跟其最后一个可见后代。
  const anchor = rows.findIndex(row => row.note.id === dropTarget?.rowId);
  let marker = anchor;
  const targetRow = rows[anchor];
  if (targetRow && dropTarget?.position === 'after') {
    while ((rows[marker + 1]?.depth ?? -1) > targetRow.depth) marker++;
  }

  function handleDragStart(event: DragEvent<HTMLElement>, note: NoteSummary): void {
    if (!draggable || (note.sharedRole && !note.spaceId)) {
      event.preventDefault();
      return;
    }
    setDraggingId(note.id);
    setDropTarget(null);
    event.dataTransfer.effectAllowed = 'move';
    // Firefox 只有 setData 之后才会真正开始拖拽
    event.dataTransfer.setData('text/plain', note.id);
  }

  function validTarget(id: string, row: TreeRow) {
    return !(!row.note.spaceId && row.note.sharedRole) && !isSelfOrDescendant(notes, id, row.note.id);
  }

  function handleDragOver(event: DragEvent<HTMLElement>, row: TreeRow): void {
    if (!draggingId || !validTarget(draggingId, row)) {
      setDropTarget(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const position = dropPosition(event, row);
    if (dropTarget?.rowId !== row.note.id || dropTarget.position !== position) {
      setDropTarget({ rowId: row.note.id, position });
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>, row: TreeRow): void {
    event.preventDefault();
    handleDragEnd();
    if (!draggingId || !onMove || !validTarget(draggingId, row)) return;
    const position = dropPosition(event, row);
    const inside = position === 'inside';
    const parentId = inside ? row.note.id : row.note.parentId;
    // 置顶和归档仅改变个人视图，服务端序号包含所有实际兄弟节点。
    const siblings = notes.filter(n => n.id !== draggingId && n.parentId === parentId &&
      !(!n.spaceId && n.sharedRole)).sort(compareStoredOrder);
    const at = siblings.findIndex(n => n.id === row.note.id);
    if (!inside && at < 0) return;
    if (inside) reveal(row.note.id);
    onMove(draggingId, parentId, inside ? siblings.length : at + Number(position === 'after'));
  }

  function handleDragEnd(): void {
    setDraggingId(null);
    setDropTarget(null);
  }

  return (
    <Stack gap="sm" className={classes.tree} onContextMenu={event => {
      if (readOnly || !can('create') || (event.target as Element).closest('input,button,[data-tree-row],[role=menu]')) return;
      event.preventDefault();
      setPoint({ x: event.clientX, y: event.clientY });
    }}>
      <Menu opened={!!point} onClose={() => setPoint(undefined)} position="bottom-start" offset={0}>
        <Menu.Target>
          <span style={{ position: 'fixed', left: point?.x, top: point?.y }} />
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<FileText size={16} />} onClick={onCreate}>新建文档</Menu.Item>
          {can('board') && <Menu.Item leftSection={<PenTool size={16} />}
            onClick={() => onPage('无标题画板', 'ragdoc:canvas:1')}>新建画板</Menu.Item>}
          <Menu.Item leftSection={<FileCode size={16} />}
            onClick={() => onPage('无标题 Markdown', MARKDOWN_PREFIX)}>新建 Markdown</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <Group justify="space-between" gap="xs" wrap="nowrap" className={classes.treeHeader}>
        <UnstyledButton
          aria-expanded={!collapsed.has('root')}
          onClick={() => toggle('root')}
          aria-label={collapsed.has('root') ? '展开知识库' : '收起知识库'}
        >
          <Group gap={5} c="var(--app-muted)">
            {collapsed.has('root') ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            <Text size="xs" fw={600}>
              知识库
            </Text>
          </Group>
        </UnstyledButton>
        <Group gap={2}>
          {visible.length < notes.length && (
            <ActionIcon component="a" href="/library#archived" target="_blank" rel="noopener"
              title="已归档" aria-label="已归档" size="sm" variant="subtle" color="gray">
              <Archive size={15} />
            </ActionIcon>
          )}
          {!readOnly && can('folders') && (
            <ActionIcon
              aria-label="新建知识库"
              title="新建知识库"
              size="sm"
              color="gray"
              variant="subtle"
              onClick={() => show('create')}
            >
              <FolderPlus size={15} />
            </ActionIcon>
          )}
          <ActionIcon
            aria-label="刷新列表"
            title="刷新列表"
            variant="subtle"
            size="sm"
            color="gray"
            onClick={onRetry}
          >
            <RotateCw size={13} />
          </ActionIcon>
          {!readOnly && can('create') && (
            <ActionIcon
              aria-label="新建文档"
              title="新建文档"
              size="sm"
              color="gray"
              variant="subtle"
              disabled={readOnly}
              loading={creating}
              onClick={() => {
                reveal();
                onCreate();onNavigate?.();
              }}
            >
              <PlusIcon size={15} />
            </ActionIcon>
          )}
        </Group>
      </Group>

      <TextInput variant="unstyled" size="xs" aria-label="搜索文档名" placeholder="搜索文档名" value={search}
        leftSection={<Search size={14} />}
        onChange={event => setSearch(event.currentTarget.value)}
        onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) setSearch(''); }}
        rightSection={search && (
          <ActionIcon size="xs" variant="subtle" color="gray" aria-label="清空文档搜索" onClick={() => setSearch('')}>
            <X size={14} />
          </ActionIcon>
        )} />
      {(query || !collapsed.has('root')) && (
        <ScrollArea className={classes.treeScroll} type="hover" offsetScrollbars>
          {status === 'loading' ? <TreeSkeleton /> : null}

          {status === 'error' ? (
            <>
              <ErrorMessage text={errorMessage || "文档列表加载失败"} />
              <Button size="compact-xs" variant="light" onClick={onRetry}>
                  重试
              </Button>
            </>
          ) : null}

          {status === 'ready' && rows.length === 0 ? (
            <Stack gap={4} align="center" className={classes.treeEmpty}>
              <Text size="sm" fw={500}>
                {query ? '没有匹配的文档' : '还没有文档'}
              </Text>
            </Stack>
          ) : null}

          {status === 'ready' && rows.length > 0 ? (
            <Stack gap={0} className={classes.treeList} onDragLeave={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
            }}>
              {rows.map((row, index) => {
                const item = row.note;
                const personal = !item.folder && Boolean(item.canOrganize || item.mine);
                const writable =
                  (can('create') || can('folders') || can('rename') || can('archive')) &&
                  !readOnly &&
                  !(!item.spaceId && item.sharedRole) &&
                  item.sharedRole !== 'reader';
                const label = query && !display(item).toLowerCase().includes(query) ? item.title : display(item);
                const isDragging = row.note.id === draggingId;
                const drop = marker === index ? dropTarget?.position : undefined;
                const style = { '--row-depth': query ? 0 : row.depth, '--drop-depth': targetRow?.depth } as CSSProperties;
                return (
                  <div
                    key={row.note.id}
                    data-tree-row="" className={classes.branch}
                    data-drop={drop}
                    onDragOver={event => handleDragOver(event, row)}
                    onDrop={event => handleDrop(event, row)}
                    style={style}
                    onContextMenu={(event) => {
                      if (!writable && !personal) return;
                      event.preventDefault();
                      setMenu(item.id);
                    }}
                    onKeyDown={(event) => {
                      if ((writable || personal) && event.shiftKey && event.key === 'F10') {
                        event.preventDefault();
                        setMenu(item.id);
                      }
                    }}
                  >
                    {!query && parents.has(row.note.id) ? (
                      <ActionIcon
                        aria-label={(collapsed.has(row.note.id) ? '展开' : '收起') + label}
                        aria-expanded={!collapsed.has(row.note.id)}
                        variant="subtle"
                        color="gray"
                        size="xs"
                        onClick={() => toggle(row.note.id)}
                      >
                        {collapsed.has(row.note.id) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      </ActionIcon>
                    ) : (
                      <span />
                    )}
                    <NavLink
                      component="button"
                      type="button"
                      variant="light"
                      active={row.note.id === activeId}
                      aria-current={row.note.id === activeId ? 'true' : undefined}
                      noWrap
                      className={isDragging ? classes.treeItem + ' ' + classes.treeDragging : classes.treeItem}
                      classNames={{ label: classes.treeItemLabel }}
                      leftSection={
                        item.organization === 'pinned' ? (
                          <><Pin size={14} aria-label="已置顶" color="var(--mantine-primary-color-filled)" />
                            {item.icon != null && <span aria-hidden="true">{pageIcons[item.icon]}</span>}</>
                        ) : item.folder ? (
                          <Folder size={16} />
                        ) : item.icon != null ? (
                          <span aria-hidden="true">{pageIcons[item.icon]}</span>
                        ) : row.note.markdown ? (
                          <FileCode size={16} aria-label="Markdown" />
                        ) : row.note.board ? (
                          <PenTool size={16} />
                        ) : (
                          <FileText size={16} />
                        )
                      }
                      label={query ? <Highlight component="span" inherit highlight={search.trim()}>{label}</Highlight>
                        : (row.note.sharedRole ? '共享 · ' : '') + label}
                      rightSection={
                        item.mine && !item.published ? (
                          <span aria-label="草稿" title="草稿" className={classes.draftDot}/>
                        ) : undefined
                      }

                      title={label}

                      draggable={draggable && !(!item.spaceId && item.sharedRole)}
                      onDragStart={(event) => {
                        handleDragStart(event, row.note);
                      }}
                      onDragEnd={handleDragEnd}
                      onClick={event => {
                        if (item.folder) {
                          toggle(item.id);
                          return;
                        }
                        documentClick(event, location.pathname + location.search + '#' + item.id, () => {
                          onSelect(item.id);
                          onNavigate?.();
                        });
                      }}
                    />
                    {(writable || personal) && (
                      <Menu
                        opened={menu === item.id}
                        onChange={(v) =>
                          setMenu((current) => (v ? item.id : current === item.id ? null : current))
                        }
                        position="bottom-end"
                        shadow="md"
                        width={166}
                        withinPortal
                      >
                        <Menu.Target>
                          <ActionIcon
                            className={classes.more}
                            aria-label={'更多操作 · ' + label}
                            variant="subtle"
                            color="gray"
                            size="xs"
                          >
                            <Ellipsis size={16} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          {personal && <ArticleMenu item={item} refresh={onRetry} />}
                          {personal && writable && <Menu.Divider />}
                          {writable && can('create') && (
                            <Menu.Item
                              leftSection={<FilePlus2 size={15} />}
                              disabled={creating || row.depth >= NOTE_MAX_DEPTH}
                              onClick={() => {
                                reveal(item.id);
                                onChild(item.id);
                                onNavigate?.();
                              }}
                            >
                              新建子文档
                            </Menu.Item>
                          )}
                          {writable && can('folders') && (
                            <Menu.Item
                              leftSection={<FolderPlus size={15} />}
                              disabled={row.depth >= NOTE_MAX_DEPTH}
                              onClick={() => show('create', item)}
                            >
                              新建子目录
                            </Menu.Item>
                          )}
                          {writable && (can('create') || can('folders')) && (can('rename') || can('archive')) && (
                            <Menu.Divider />
                          )}
                          {writable && can('rename') && (
                            <Menu.Item
                              leftSection={<Pencil size={15} />}
                              onClick={() => show('rename', item)}
                            >
                              重命名
                            </Menu.Item>
                          )}
                          {writable && can('archive') && (
                            <Menu.Item
                              leftSection={<Trash2 size={15} />}
                              color="red"
                              onClick={() => show('archive', item)}
                            >
                              删除
                            </Menu.Item>
                          )}
                        </Menu.Dropdown>
                      </Menu>
                    )}
                  </div>
                );
              })}
            </Stack>
          ) : null}
        </ScrollArea>
      )}
      <Modal
        opened={!!dialog && can(dialog.op === 'create' ? 'folders' : dialog.op)}
        onClose={() => {
          if (!busy) setDialog(null);
        }}
        centered
        size="sm"
        title={
          dialog?.op === 'archive'
            ? '移入回收站'
            : dialog?.op === 'rename'
              ? '重命名'
              : dialog?.note
                ? '新建子目录'
                : '新建知识库'
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Stack>
            {dialog?.op === 'archive' && dialog.note ? (
              <Text size="sm">
                删除「{display(dialog.note)}」？
                {parents.has(dialog.note.id) && '下级内容会保留并显示在顶层。'}
              </Text>
            ) : (
              <TextInput
                data-autofocus
                label="名称"
                maxLength={200}
                value={name}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setName(e.currentTarget.value)}
              />
            )}

            <Group justify="end">
              <Button variant="default" disabled={busy} onClick={() => setDialog(null)}>
                取消
              </Button>
              <Button
                type="submit"
                color={dialog?.op === 'archive' ? 'red' : undefined}
                loading={busy}
                disabled={dialog?.op !== 'archive' && !name.trim()}
              >
                {dialog?.op === 'archive' ? '确认删除' : dialog?.op === 'rename' ? '保存' : '创建'}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}
